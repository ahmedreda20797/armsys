// ══════════════════════════════════════════════════════════════
//  GET /api/assessment/data-preview — §4.3 pre-assessment overview
//
//  Query: level · refId · periodLabel
//  Scope-enforced server-side: requesting an out-of-scope employee
//  returns 403 before any operational records are read.
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { authScopeViewer, employeeInScope, resolveEmployeeScopeFromDb } from '@/lib/scope/server';
import { collectAssessmentDataPack } from '@/lib/assessment/data-collection';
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
    const periodLabel = searchParams.get('periodLabel') || new Date().toISOString().slice(0, 7);

    if (!VALID_LEVELS.includes(level)) {
      return NextResponse.json({ error: 'مستوى تقييم غير صالح' }, { status: 400 });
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

    const pack = await collectAssessmentDataPack({
      level,
      refId,
      periodLabel,
      now: new Date().toISOString(),
    });
    return NextResponse.json(pack);
  } catch (error) {
    console.error('[GET /api/assessment/data-preview] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
