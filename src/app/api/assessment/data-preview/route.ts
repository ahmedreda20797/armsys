// ══════════════════════════════════════════════════════════════
//  GET /api/assessment/data-preview — §4.3 pre-assessment overview
//  + §4 Evidence Collection MANIFEST (Phase 3D).
//
//  Query: level · refId · periodLabel (legacy single month)
//         · kind (month|previous_month|last_3_months|last_6_months|
//           last_12_months|custom_range|full_history)
//         · fromMonth · toMonth (custom_range / anchors)
//
//  Scope-enforced server-side: requesting an out-of-scope employee
//  returns 403 before any operational records are read. Each source is
//  additionally gated by its OWN page permission (§11) — an unauthorized
//  source appears as ACCESS_DENIED in the manifest and is never read.
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { authScopeViewer, employeeInScope, resolveEmployeeScopeFromDb } from '@/lib/scope/server';
import { collectEvidenceManifest, manifestToDataPack, describeCoverage, sourceAuthorizerFor } from '@/lib/assessment/evidence';
import {
  resolveAssessmentPeriod, PERIOD_KINDS, isMonthKey, PeriodError, type AssessmentPeriod,
} from '@/lib/assessment/period';
import { unitEmployeeIds, unitWithinScope } from '@/lib/assessment/subjects';
import type { AssessmentLevel } from '@/lib/assessment/types';

const VALID_LEVELS: AssessmentLevel[] = ['employee', 'team', 'department', 'process', 'workflow', 'organization'];

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'corporateAssessment', 'view');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const { searchParams } = new URL(request.url);
    const level = (searchParams.get('level') ?? 'employee') as AssessmentLevel;
    const refId = searchParams.get('refId') ? String(searchParams.get('refId')) : null;
    const periodLabel = searchParams.get('periodLabel');
    const kindParam = searchParams.get('kind');
    const fromMonth = searchParams.get('fromMonth');
    const toMonth = searchParams.get('toMonth');

    if (!VALID_LEVELS.includes(level)) {
      return NextResponse.json({ error: 'مستوى تقييم غير صالح' }, { status: 400 });
    }

    // §3 — the explicit period resolves server-side; legacy month-only
    // callers (periodLabel) keep working unchanged.
    let period: AssessmentPeriod;
    try {
      if (kindParam && (PERIOD_KINDS as readonly string[]).includes(kindParam)) {
        period = resolveAssessmentPeriod({
          kind: kindParam as never,
          fromMonth: fromMonth ?? (periodLabel && isMonthKey(periodLabel) ? periodLabel : null),
          toMonth: toMonth ?? (periodLabel && isMonthKey(periodLabel) ? periodLabel : null),
        });
      } else {
        period = resolveAssessmentPeriod({
          kind: 'month',
          fromMonth: periodLabel && isMonthKey(periodLabel) ? periodLabel : null,
        });
      }
    } catch (e) {
      if (e instanceof PeriodError) {
        return NextResponse.json({ error: e.message, errorKey: e.errorKey }, { status: 400 });
      }
      throw e;
    }

    // §16 — enforce subject scope BEFORE reading any operational records:
    // employees via the canonical engine; units fail-closed over their
    // subtree employees (a partially visible unit is never aggregated).
    if (level === 'employee') {
      if (!refId) return NextResponse.json({ error: 'يجب اختيار موظف من سجلات النظام' }, { status: 400 });
      const inScope = await employeeInScope(authScopeViewer(auth), auth.permissions, refId);
      if (!inScope) return NextResponse.json({ error: 'الموظف المختار خارج نطاق صلاحياتك' }, { status: 403 });
    } else if (level !== 'organization' && refId) {
      const scopeCtx = await resolveEmployeeScopeFromDb(authScopeViewer(auth), undefined, auth.permissions);
      if (!unitWithinScope(await unitEmployeeIds(refId), scopeCtx)) {
        return NextResponse.json({ error: 'الوحدة المختارة خارج نطاق صلاحياتك' }, { status: 403 });
      }
    }

    // §11 — every evidence source is gated by its OWN page permission
    // (ACCESS_DENIED is a status, never a silent skip); the resolver is
    // built from the already-authenticated caller — pure, no extra reads.
    const manifest = await collectEvidenceManifest({
      level,
      refId,
      period,
      sourceAuthorized: sourceAuthorizerFor(auth),
      now: new Date(),
    });
    const pack = manifestToDataPack(manifest);
    return NextResponse.json({
      ...pack,
      manifest,
      preliminaryFindings: manifest.preliminaryFindings,
      coverageSummary: describeCoverage(manifest.coverage),
      historicalAttribution: manifest.historicalAttribution,
    });
  } catch (error) {
    console.error('[GET /api/assessment/data-preview] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
