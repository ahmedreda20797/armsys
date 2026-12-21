// ══════════════════════════════════════════════════════════════
//  GET  /api/assessment — list runs (employee-level rows follow the
//        caller's scope; others are organizational content)
//  POST /api/assessment — create a run from a framework (§4)
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { getAll, getById } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { authScopeViewer, employeeInScope, resolveEmployeeScopeFromDb } from '@/lib/scope/server';
import {
  createAssessment, filterAssessmentsBySubjectScope, normalizeAssessment, TABLES,
} from '@/lib/assessment/service';
import { resolveSubjectSnapshot } from '@/lib/assessment/subjects';
import type { CorporateAssessment } from '@/lib/assessment/types';

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'corporateAssessment', 'view');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const { searchParams } = new URL(request.url);
    const level = searchParams.get('level');
    const department = searchParams.get('department');

    let rows = (await getAll<CorporateAssessment>(TABLES.assessments)).map(normalizeAssessment);

    // §3/§16 — every subject follows the caller's scope (employee level
    // by the canonical employee engine; units fail-closed over their
    // subtree), not just employee rows. Approve authority sees all.
    const approveGate = await verifyPermission(request, 'corporateAssessment', 'approve');
    rows = await filterAssessmentsBySubjectScope(rows, auth, approveGate.allowed);
    if (level) rows = rows.filter((a) => a.level === level);
    if (department) rows = rows.filter((a) => a.scope.label.includes(department));
    const sorted = rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return NextResponse.json({ data: sorted, total: sorted.length });
  } catch (error) {
    console.error('[GET /api/assessment] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'corporateAssessment', 'create');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const body = await request.json();
    const { frameworkId, title, level, scopeRefId, subjectRefId, scopeLabel, periodLabel, purpose, period } = body as {
      frameworkId?: string; title?: string; level?: string;
      scopeRefId?: string | null; subjectRefId?: string | null;
      scopeLabel?: string; periodLabel?: string; purpose?: string | null;
      period?: { kind?: string; fromMonth?: string | null; toMonth?: string | null; anchorMonth?: string | null } | null;
    };
    const resolvedRefId = subjectRefId ? String(subjectRefId) : scopeRefId ? String(scopeRefId) : null;
    if (!frameworkId || !title || !level || (!scopeLabel && !resolvedRefId)) {
      return NextResponse.json({ error: 'frameworkId و title و level والكيان المختار إلزامية' }, { status: 400 });
    }
    const validLevels = ['employee', 'team', 'department', 'process', 'workflow', 'organization'];
    if (!validLevels.includes(level)) {
      return NextResponse.json({ error: 'مستوى تقييم غير صالح' }, { status: 400 });
    }

    // §3 — the period is EXPLICIT and resolved server-side (the client
    // selection is never trusted verbatim). A legacy month-only body
    // still works: periodLabel 'YYYY-MM' → month kind.
    const { resolveAssessmentPeriod, PERIOD_KINDS, isMonthKey, PeriodError } =
      await import('@/lib/assessment/period');
    let resolvedPeriod: import('@/lib/assessment/period').AssessmentPeriod | null = null;
    try {
      if (period && typeof period.kind === 'string' && (PERIOD_KINDS as readonly string[]).includes(period.kind)) {
        resolvedPeriod = resolveAssessmentPeriod({
          kind: period.kind as never,
          fromMonth: period.fromMonth ?? null,
          toMonth: period.toMonth ?? null,
          anchorMonth: period.anchorMonth ?? null,
        });
      } else if (periodLabel && isMonthKey(periodLabel)) {
        resolvedPeriod = resolveAssessmentPeriod({ kind: 'month', fromMonth: periodLabel });
      } else if (period && period.kind) {
        return NextResponse.json({ error: 'نوع فترة التقييم غير صالح' }, { status: 400 });
      }
    } catch (e) {
      if (e instanceof PeriodError) {
        return NextResponse.json({ error: e.message, errorKey: e.errorKey }, { status: 400 });
      }
      throw e;
    }

    // §3/§16 — the subject must be a REAL record inside the caller's
    // authorized scope: employees via the canonical employee engine,
    // units fail-closed over their subtree employees.
    let resolvedScopeLabel = scopeLabel ? String(scopeLabel).trim() : '';
    if (level === 'employee') {
      if (!resolvedRefId) {
        return NextResponse.json({ error: 'يجب اختيار موظف من سجلات النظام' }, { status: 400 });
      }
      const inScope = await employeeInScope(authScopeViewer(auth), auth.permissions, resolvedRefId);
      if (!inScope) {
        return NextResponse.json({ error: 'الموظف المختار خارج نطاق صلاحياتك' }, { status: 403 });
      }
      const emp = await getById<{ id: string; name?: string }>('employees', resolvedRefId);
      if (!emp) {
        return NextResponse.json({ error: 'سجل الموظف غير موجود' }, { status: 404 });
      }
      if (!resolvedScopeLabel) resolvedScopeLabel = String(emp.name ?? emp.id);
    } else if (level !== 'organization' && resolvedRefId) {
      const snapshot = await resolveSubjectSnapshot(level as CorporateAssessment['level'], resolvedRefId);
      if (!snapshot) {
        return NextResponse.json({ error: 'الوحدة التنظيمية المختارة غير موجودة في الهيكل' }, { status: 404 });
      }
      const scopeCtx = await resolveEmployeeScopeFromDb(authScopeViewer(auth), undefined, auth.permissions);
      const { unitEmployeeIds, unitWithinScope } = await import('@/lib/assessment/subjects');
      if (!unitWithinScope(await unitEmployeeIds(resolvedRefId), scopeCtx)) {
        return NextResponse.json({ error: 'الوحدة المختارة خارج نطاق صلاحياتك' }, { status: 403 });
      }
      if (!resolvedScopeLabel) resolvedScopeLabel = snapshot.name;
    }

    const { assessment, rows } = await createAssessment({
      frameworkId: String(frameworkId),
      title: String(title),
      level: level as CorporateAssessment['level'],
      scopeRefId: resolvedRefId,
      subjectRefId: resolvedRefId,
      scopeLabel: resolvedScopeLabel || resolvedRefId || '',
      periodLabel: periodLabel ? String(periodLabel) : new Date().toISOString().slice(0, 7),
      period: resolvedPeriod,
      purpose: purpose ? String(purpose) : null,
      ownerId: auth.userId,
      now: new Date().toISOString(),
    });
    return NextResponse.json({ assessment, criterionRows: rows.length }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && 'errorKey' in (error as { errorKey?: string })) {
      const e = error as Error & { errorKey: string };
      return NextResponse.json({ error: e.message, errorKey: e.errorKey }, { status: 400 });
    }
    console.error('[POST /api/assessment] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
