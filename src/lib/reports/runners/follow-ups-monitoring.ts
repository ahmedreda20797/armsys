// ══════════════════════════════════════════════════════════════
//  Report Runner — Follow-ups Monitoring Activity (Phase 3 §5.5)
//
//  One row per MONITORING ACTOR (Quality-team member who CREATED the
//  records, or the assigned responsible person) over the canonical
//  followUps store — the internal employee quality-monitoring domain
//  ONLY (never Sales customer follow-up).
//
//  ACTIVITY metrics with explicit definitions (from
//  lib/followup-intelligence/monitoring.ts): volumes, closure rate,
//  closure days, overdue, monitoring coverage. Volume is NOT
//  monitoring quality — the report description states this and the
//  UI renders the basis banner.
// ══════════════════════════════════════════════════════════════

import { getAll } from '@/lib/db';
import type { FollowUp } from '@/types';
import { getSimpleListLabels } from '@/lib/master-data/simple-lists';
import { buildMonitoringAnalytics, recordInPeriod, type MonitoringFollowUp, type MonitoringPeriod } from '@/lib/followup-intelligence/monitoring';
import { applyEmployeeScope } from '../scope';
import type { ResolvedReportRequest } from '../scope';
import { loadEmployeeOrgRefs, employeeMatchesSearch, narrowToPopulation, type EmployeeOrgRef } from '../employee-org';
import type { ReportRunnerContext } from '../registry';
import type { ReportDataModeInfo, ReportRunnerResult } from '../types';

const FOLLOW_UPS_SOURCE = 'followUps';

/** One report row: monitoring ACTIVITY of one actor. */
export interface FollowUpsMonitoringRow {
  actorId: string;
  actorName: string;
  /** 'creator' = فريق الجودة (سجّل الرصد) | 'responsible' = مسؤول المتابعة. */
  role: string;
  recordsCreated: number;
  distinctEmployees: number;
  activeRecords: number;
  closedRecords: number;
  closureRate: number | null;
  avgClosureDays: number | null;
  overdueRecords: number;
}

/** Resolve the runner period bounds from the resolved report period. */
function periodBoundsOf(resolved: ResolvedReportRequest): MonitoringPeriod {
  const range = resolved.period.range;
  if (range) return { from: range.fromDate, to: range.toDate, label: resolved.period.label };
  const keys = resolved.period.monthKeys ?? [];
  if (keys.length === 0) return { from: '', to: '', label: resolved.period.label };
  // monthKeys are most-recent-first — the bounds are min/max.
  const sorted = [...keys].sort();
  return {
    from: `${sorted[0]}-01`,
    to: lastDayKey(sorted[sorted.length - 1]),
    label: resolved.period.label,
  };
}

/** Last day of a YYYY-MM month as a YYYY-MM-DD key. */
function lastDayKey(month: string): string {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0));
  const d = String(last.getUTCDate()).padStart(2, '0');
  return `${month}-${d}`;
}

export async function runFollowUpsMonitoringReport(
  resolved: ResolvedReportRequest,
  population?: ReportRunnerContext['population'],
): Promise<ReportRunnerResult<FollowUpsMonitoringRow>> {
  const [records, allEmployees, typeLabels] = await Promise.all([
    getAll<FollowUp>(FOLLOW_UPS_SOURCE),
    loadEmployeeOrgRefs(),
    // §DYNAMIC-LABELS — configured category labels (one cached read).
    getSimpleListLabels('followUpTypes'),
  ]);
  // §4E — the resolved population (lifecycle + eligibility) gates the
  // employee list; the report stays org-wide by methodology — this
  // only removes departed / non-assessed people from its population.
  const employees = narrowToPopulation(allEmployees, population);

  // ── Employee scope (M0.5 parity with the other follow-ups reports) ──
  const scopedEmployees = applyEmployeeScope(
    employees.filter((e) => employeeMatchesSearch(e, resolved.search)),
    resolved.employeeScope,
    resolved.department,
    resolved.team,
  );
  const scopedIds = new Set(scopedEmployees.map((e) => e.id));
  const employeeNames = new Map(scopedEmployees.map((e) => [e.id, e.name] as const));

  const period = periodBoundsOf(resolved);
  const statusFilter = typeof resolved.filters.status === 'string' && resolved.filters.status ? resolved.filters.status : null;
  const typeFilter = typeof resolved.filters.type === 'string' && resolved.filters.type ? resolved.filters.type : null;

  const rows: MonitoringFollowUp[] = (records as unknown as MonitoringFollowUp[]).filter((rec) => {
    if (!rec || !scopedIds.has(rec.employeeId)) return false;
    if (!recordInPeriod(rec, period)) return false;
    if (statusFilter && rec.status !== statusFilter) return false;
    if (typeFilter && rec.followUpType !== typeFilter) return false;
    return true;
  });

  const actorRoleFilter = typeof resolved.filters.actorRole === 'string' ? resolved.filters.actorRole : 'creator';

  const analytics = buildMonitoringAnalytics({
    records: rows,
    period,
    now: new Date(),
    totalEmployees: scopedIds.size,
    employeeNames,
    typeLabels,
  });

  const sourceWorkload = actorRoleFilter === 'responsible' ? analytics.byResponsible : analytics.byCreator;
  const roleLabel = actorRoleFilter === 'responsible' ? 'مسؤول المتابعة' : 'فريق الجودة (مُنشئ السجل)';

  const reportRows: FollowUpsMonitoringRow[] = sourceWorkload.map((w) => ({
    actorId: w.actorId,
    actorName: w.actorName,
    role: roleLabel,
    recordsCreated: w.recordsCreated,
    distinctEmployees: w.distinctEmployees,
    activeRecords: w.activeRecords,
    closedRecords: w.closedRecords,
    closureRate: w.closureRate,
    avgClosureDays: w.avgClosureDays,
    overdueRecords: w.overdueRecords,
  }));

  const summary: Record<string, number> = {
    actors: reportRows.length,
    records: analytics.totals.records,
    activeRecords: analytics.totals.active,
    closedRecords: analytics.totals.closed,
    overdueRecords: analytics.totals.overdue,
    monitoredEmployees: analytics.coverage.monitoredEmployees,
    totalEmployees: analytics.coverage.totalEmployees,
    coveragePercent: analytics.coverage.coveragePercent ?? 0,
    recurringGroups: analytics.recurring.length,
  };

  const dataMode: ReportDataModeInfo = {
    dataMode: 'live',
    scopeLabel: resolved.period.label,
    source: FOLLOW_UPS_SOURCE,
  };
  // §REPORT-ANALYTICS — the monitoring payload (basis banner, coverage,
  // activity series, distributions, recurring groups) travels verbatim
  // so the workspace renders monitoring-process analytics without a
  // second data path.
  return {
    rows: reportRows,
    summary,
    hasData: reportRows.length > 0,
    dataMode,
    analytics: analytics as unknown as Record<string, unknown>,
  };
}
