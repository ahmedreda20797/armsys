import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { authScopeViewer, resolveEmployeeScopeFromDb } from '@/lib/scope/server';
import { resolveEmployee360SectionGate } from '@/lib/permissions/employee360-access';
import {
  buildExecutiveInsightsForScope,
  insightsMonthWindow,
} from '@/lib/executive-insights';

/**
 * GET /api/executive-insights — Phase 3 §G management insights.
 *
 * Deterministic, evidence-backed insight FACTS over the caller's
 * authorized scope (records are scope-intersected BEFORE analysis;
 * KPI values verbatim from official snapshots; risk from the
 * canonical layer). Advisory-only: every insight carries evidence,
 * limitations and suggested investigation — never an automated
 * decision, never causation claims.
 *
 * Permission: kpiReports:view (the management-reporting audience —
 * the same key the management report route gates on).
 * Query: months=3..12 (default 6) — window ending at the current month.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const permCheck = await verifyPermission(request, 'kpiReports', 'view');
    if (!permCheck.allowed) {
      return NextResponse.json({ error: permCheck.error }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const monthsParam = Number(searchParams.get('months') ?? 6);
    const now = new Date();
    const windowMonths = insightsMonthWindow(Number.isFinite(monthsParam) ? monthsParam : 6, now);

    const scopeCtx = await resolveEmployeeScopeFromDb(authScopeViewer(auth), undefined, auth.permissions);
    const gate = resolveEmployee360SectionGate(permCheck.user!.permissions);

    const result = await buildExecutiveInsightsForScope({
      windowMonths,
      scopeCtx,
      now,
      hrAuthorized: gate.hrDeductions === true,
    });

    return NextResponse.json(result);
  } catch (error) {
    console.error('[GET /api/executive-insights] Error:', error);
    return NextResponse.json({ error: 'Failed to load executive insights' }, { status: 500 });
  }
}
