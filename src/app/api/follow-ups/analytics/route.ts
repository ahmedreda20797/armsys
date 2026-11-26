import { NextRequest, NextResponse } from 'next/server';
import { getAll, getEmployeeMap } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { authScopeViewer, filterEmployeesInScope, filterRowsByEmployeeScope, resolveEmployeeScopeFromDb } from '@/lib/scope/server';
import { loadOrgIndex, resolveEmployeeOrgLabelsMap } from '@/lib/reports/employee-org';
import { getSimpleListLabels } from '@/lib/master-data/simple-lists';
import { buildMonitoringAnalytics, recordInPeriod, type MonitoringPeriod } from '@/lib/followup-intelligence/monitoring';

/**
 * GET /api/follow-ups/analytics — Phase 3 §5.4/§5.5 monitoring reporting.
 *
 * Deterministic Quality-monitoring ACTIVITY analytics over the
 * scope-authorized followUps records (internal quality monitoring of
 * employees — never Sales customer follow-up):
 *   • activity series (day / week / month) from the canonical record date;
 *   • category / status / priority distributions;
 *   • recurring observations (employeeId + type grouping, ≥2 occurrences);
 *   • Quality-team workload with explicit ACTIVITY definitions
 *     (volume ≠ quality/effectiveness — the basis banner travels in
 *     the response and is rendered verbatim);
 *   • monitoring coverage over the authorized employee population.
 *
 * Query: month=YYYY-MM (default current) OR from=YYYY-MM-DD&to=YYYY-MM-DD,
 * department=<stored label> (optional), team=<org team label> (optional).
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const permCheck = await verifyPermission(request, 'followUps', 'view');
    if (!permCheck.allowed) {
      return NextResponse.json({ error: permCheck.error }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const month = searchParams.get('month');
    const from = searchParams.get('from');
    const to = searchParams.get('to');
    const department = searchParams.get('department');
    const team = searchParams.get('team');

    // ── Period resolution (month bounds or explicit day range) ──
    let period: MonitoringPeriod;
    if (from && to && /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && from <= to) {
      period = { from, to, label: `${from} → ${to}` };
    } else if (month && /^\d{4}-\d{2}$/.test(month)) {
      const [y, m] = month.split('-').map(Number);
      const ny = m === 12 ? y + 1 : y;
      const nm = m === 12 ? 1 : m + 1;
      period = {
        from: `${month}-01`,
        to: `${ny}-${String(nm).padStart(2, '0')}-01`,
        label: month,
      };
    } else {
      const now = new Date();
      const y = now.getFullYear();
      const m = now.getMonth() + 1;
      const key = `${y}-${String(m).padStart(2, '0')}`;
      const ny = m === 12 ? y + 1 : y;
      const nm = m === 12 ? 1 : m + 1;
      period = {
        from: `${key}-01`,
        to: `${ny}-${String(nm).padStart(2, '0')}-01`,
        label: key,
      };
    }

    // ── READ SCOPE (M0.5) — before any filter/aggregation ──
    const scopeCtx = await resolveEmployeeScopeFromDb(authScopeViewer(auth), undefined, auth.permissions);
    const [records, employees, orgIndex, typeLabels] = await Promise.all([
      getAll('followUps'),
      getEmployeeMap(),
      loadOrgIndex(),
      // §DYNAMIC-LABELS — one cached master-data read (never per-record).
      getSimpleListLabels('followUpTypes'),
    ]);
    const scopedRows = filterRowsByEmployeeScope(records as Array<{ employeeId?: string | null }>, scopeCtx);
    const scopedEmployees = filterEmployeesInScope([...employees.values()] as Array<{ id: string }>, scopeCtx);

    // Team filter — the REAL org-team label via the shared resolver.
    const empLabels = resolveEmployeeOrgLabelsMap(orgIndex, scopedEmployees as Array<{ id: string }>);
    const teamEmployeeIds = team
      ? new Set(scopedEmployees.filter((e: any) => empLabels.get(e.id)?.team === team).map((e: any) => e.id))
      : null;

    let filtered = scopedRows.filter((r: any) => recordInPeriod(r, period));
    if (department) filtered = filtered.filter((r: any) => r.department === department);
    if (teamEmployeeIds) filtered = filtered.filter((r: any) => teamEmployeeIds.has(r.employeeId));

    const employeeNames = new Map<string, string>();
    for (const e of scopedEmployees as Array<{ id: string; name?: string }>) {
      employeeNames.set(e.id, typeof e.name === 'string' ? e.name : e.id);
    }

    const analytics = buildMonitoringAnalytics({
      records: filtered,
      period,
      now: new Date(),
      totalEmployees: scopedEmployees.length,
      employeeNames,
      typeLabels,
    });

    return NextResponse.json({
      analytics,
      filters: { department: department ?? null, team: team ?? null },
      basis: 'month-attributed record date',
    });
  } catch (error) {
    console.error('[GET /api/follow-ups/analytics] Error:', error);
    return NextResponse.json({ error: 'Failed to load monitoring analytics' }, { status: 500 });
  }
}
