// ══════════════════════════════════════════════════════════════
//  FOLLOW-UP INTELLIGENCE — Quality Monitoring Analytics (Phase 3 §5)
//
//  The `followUps` collection is the INTERNAL QUALITY MONITORING
//  record of company employees (§FOLLOWUP-DOMAINS). This module is a
//  READ-ONLY analytical layer over it — it NEVER merges Sales
//  customer/deal follow-up data (travelDeals) and NEVER feeds any
//  customer-facing metric.
//
//  Metrics are ACTIVITY metrics with explicit, defensible
//  definitions (Phase 3 §5.5):
//    • created / closed / open counts — record volumes as stored;
//    • closure rate — terminal records / total records of the
//      period (operational throughput, NOT monitoring quality);
//    • avg closure days — createdAt→updatedAt over terminal records
//      carrying both timestamps;
//    • overdue — canonical isOverdueFollowUp (nextFollowUpDate rule);
//    • monitoring coverage — employees with ≥1 record / employees in
//      the authorized population (a COVERAGE figure, never a target
//      to maximize volume against);
//    • recurring observations — deterministic grouping on stored
//      keys (employeeId + followUpType) with count ≥ minOccurrences.
//  Volume is never presented as monitoring EFFECTIVENESS — the
//  response labels the metrics explicitly.
//
//  PURE: no db access, fully testable. Predicates come from the
//  canonical metric layer (lib/metrics/followUpMetrics) — never
//  redefined here.
// ══════════════════════════════════════════════════════════════

import {
  isActiveFollowUp,
  isTerminalFollowUp,
  isOverdueFollowUp,
  isDueToday,
  followUpOverdueDays,
} from '@/lib/metrics/followUpMetrics';

/** Loose follow-up record shape (RTDB row). */
export type MonitoringFollowUp = Record<string, any>;

export interface MonitoringPeriod {
  /** Inclusive lower bound — "YYYY-MM-DD" (or '' for open start). */
  from: string;
  /** Inclusive upper bound — "YYYY-MM-DD" (or '' for open end). */
  to: string;
  label: string;
}

export interface MonitoringSeriesPoint {
  /** Bucket key — "YYYY-MM-DD" (day/week start) or "YYYY-MM". */
  key: string;
  count: number;
}

export interface RecurringObservationGroup {
  /** Deterministic grouping key: employeeId + '|' + followUpType. */
  key: string;
  employeeId: string;
  employeeName: string;
  /** Stored category key (filter identity — never relabeled). */
  type: string;
  /** §DYNAMIC-LABELS — the configured display label when resolvable. */
  typeLabel: string;
  count: number;
  firstDate: string;
  lastDate: string;
  recordIds: string[];
}

export interface MonitorWorkloadRow {
  /** Actor id (createdById or responsiblePerson as stored). */
  actorId: string;
  actorName: string;
  recordsCreated: number;
  distinctEmployees: number;
  activeRecords: number;
  closedRecords: number;
  /** Percent terminal of the actor's period records. */
  closureRate: number | null;
  /** Mean days createdAt→updatedAt over the actor's terminal records. */
  avgClosureDays: number | null;
  /** Canonical overdue records among the actor's period records. */
  overdueRecords: number;
}

export interface MonitoringCoverage {
  /** Employees with ≥1 monitoring record in the period. */
  monitoredEmployees: number;
  /** Employees in the authorized population. */
  totalEmployees: number;
  coveragePercent: number | null;
  /** Employees monitored at least once — the IDs (traceability). */
  monitoredEmployeeIds: string[];
}

export interface MonitoringAnalytics {
  period: MonitoringPeriod;
  /** The defensible-definitions banner (surfaced by the UI verbatim). */
  metricsBasis: string;
  totals: {
    records: number;
    active: number;
    closed: number;
    overdue: number;
    dueToday: number;
    /** Period records completion rate (terminal / total). */
    completionRate: number | null;
  };
  byDay: MonitoringSeriesPoint[];
  byWeek: MonitoringSeriesPoint[];
  byMonth: MonitoringSeriesPoint[];
  byCategory: Array<{ type: string; typeLabel: string; count: number }>;
  byStatus: Array<{ status: string; count: number }>;
  byPriority: Array<{ priority: string; count: number }>;
  recurring: RecurringObservationGroup[];
  /** Quality-team activity workload (defensible definitions above). */
  byCreator: MonitorWorkloadRow[];
  byResponsible: MonitorWorkloadRow[];
  coverage: MonitoringCoverage;
  byDepartment: Array<{ department: string; count: number; monitoredEmployees: number }>;
  generatedAt: string;
}

// ─────────────────────────────────────────────────────────────
//  Period helpers — pure string comparisons on the canonical
//  record `date` (YYYY-MM-DD day key), no UTC arithmetic.
// ─────────────────────────────────────────────────────────────

export function recordInPeriod(rec: MonitoringFollowUp, period: MonitoringPeriod): boolean {
  const date = typeof rec.date === 'string' ? rec.date : '';
  if (date.length < 10) return false;
  if (period.from && date < period.from) return false;
  if (period.to && date > period.to) return false;
  return true;
}

/** ISO week start (Monday) day key of a YYYY-MM-DD string. */
export function weekStartKey(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay(); // 0 = Sunday
  const diff = dow === 0 ? 6 : dow - 1;
  dt.setUTCDate(dt.getUTCDate() - diff);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function seriesFrom(dates: string[], bucket: 'day' | 'week' | 'month'): MonitoringSeriesPoint[] {
  const counts = new Map<string, number>();
  for (const date of dates) {
    const key =
      bucket === 'day' ? date
      : bucket === 'month' ? date.slice(0, 7)
      : weekStartKey(date);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([key, count]) => ({ key, count }));
}

const TERMINAL_STATUS_AR: Record<string, string> = {
  resolved: 'تم الحل',
  closed: 'مغلقة',
  cancelled: 'ملغاة',
};

/** Days between two ISO timestamps (whole days; null when unusable). */
function daysBetween(fromIso: unknown, toIso: unknown): number | null {
  if (typeof fromIso !== 'string' || typeof toIso !== 'string') return null;
  const a = Date.parse(fromIso);
  const b = Date.parse(toIso);
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return null;
  return Math.floor((b - a) / (24 * 60 * 60 * 1000));
}

// ─────────────────────────────────────────────────────────────
//  The analytics builder
// ─────────────────────────────────────────────────────────────

export interface BuildMonitoringInput {
  /** Scope-filtered followUps (already authorized for the caller). */
  records: ReadonlyArray<MonitoringFollowUp>;
  period: MonitoringPeriod;
  /** Canonical overdue/due-today reference time. */
  now: Date;
  /** Authorized employee population size (coverage denominator). */
  totalEmployees: number;
  /** Employee names for recurring-group labels (id → name). */
  employeeNames?: ReadonlyMap<string, string>;
  /** §DYNAMIC-LABELS — configured category labels (key → label) from
   *  the master-data table. Dynamic/renamed categories present their
   *  configured label; an unknown key falls back to the raw value. */
  typeLabels?: Readonly<Record<string, string>>;
  /** Minimum occurrences to qualify as recurring (default 2). */
  minOccurrences?: number;
}

/** §DYNAMIC-LABELS — resolve a stored type key through the configured
 *  labels; falls back to the key itself (never invented, never merged). */
export function typeLabelOf(
  type: string,
  labels?: Readonly<Record<string, string>>,
): string {
  return (type && labels?.[type]) || type;
}

export function buildMonitoringAnalytics(input: BuildMonitoringInput): MonitoringAnalytics {
  const { records, period, now, totalEmployees, employeeNames, typeLabels } = input;
  const minOccurrences = input.minOccurrences ?? 2;

  const inPeriod = records.filter((r) => recordInPeriod(r, period));

  // ── Totals (canonical predicates only) ──
  const active = inPeriod.filter((r) => isActiveFollowUp(r));
  const closed = inPeriod.filter((r) => isTerminalFollowUp(r));
  const overdue = inPeriod.filter((r) => isOverdueFollowUp(r, now));
  const dueToday = inPeriod.filter((r) => isDueToday(r, now));

  // ── Activity series from the canonical record date ──
  const dates = inPeriod.map((r) => String(r.date)).filter((d) => d.length >= 10).sort();
  const byDay = seriesFrom(dates, 'day');
  const byWeek = seriesFrom(dates, 'week');
  const byMonth = seriesFrom(dates, 'month');

  // ── Category / status / priority distributions ──
  const countByKey = (keyOf: (r: MonitoringFollowUp) => string): Array<{ key: string; count: number }> => {
    const counts = new Map<string, number>();
    for (const r of inPeriod) {
      const key = keyOf(r);
      if (!key) continue;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      .map(([key, count]) => ({ key, count }));
  };
  const byCategory = countByKey((r) => (typeof r.followUpType === 'string' && r.followUpType ? r.followUpType : 'other'))
    .map(({ key, count }) => ({ type: key, typeLabel: typeLabelOf(key, typeLabels), count }));
  const byStatus = countByKey((r) => (typeof r.status === 'string' && r.status ? r.status : 'unknown'))
    .map(({ key, count }) => ({ status: key, count }));
  const byPriority = countByKey((r) => (typeof r.priorityLevel === 'string' && r.priorityLevel ? r.priorityLevel : 'low'))
    .map(({ key, count }) => ({ priority: key, count }));

  // ── Recurring observations — deterministic employee+type grouping ──
  const groupMap = new Map<string, { employeeId: string; type: string; dates: string[]; ids: string[] }>();
  for (const r of inPeriod) {
    const employeeId = typeof r.employeeId === 'string' ? r.employeeId : '';
    const type = typeof r.followUpType === 'string' && r.followUpType ? r.followUpType : 'other';
    if (!employeeId) continue;
    const key = `${employeeId}|${type}`;
    let g = groupMap.get(key);
    if (!g) {
      g = { employeeId, type, dates: [], ids: [] };
      groupMap.set(key, g);
    }
    g.dates.push(String(r.date));
    g.ids.push(String(r.id ?? ''));
  }
  const recurring: RecurringObservationGroup[] = [];
  for (const [key, g] of groupMap) {
    if (g.dates.length < minOccurrences) continue;
    const sorted = [...g.dates].sort();
    recurring.push({
      key,
      employeeId: g.employeeId,
      employeeName: employeeNames?.get(g.employeeId) ?? g.employeeId,
      type: g.type,
      typeLabel: typeLabelOf(g.type, typeLabels),
      count: g.dates.length,
      firstDate: sorted[0],
      lastDate: sorted[sorted.length - 1],
      recordIds: g.ids,
    });
  }
  recurring.sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : 1));

  // ── Quality-team ACTIVITY workload (explicit definitions) ──
  const workloadOf = (actorKeyOf: (r: MonitoringFollowUp) => { id: string; name: string } | null): MonitorWorkloadRow[] => {
    const byActor = new Map<string, { name: string; records: MonitoringFollowUp[] }>();
    for (const r of inPeriod) {
      const actor = actorKeyOf(r);
      if (!actor || !actor.id) continue;
      let entry = byActor.get(actor.id);
      if (!entry) {
        entry = { name: actor.name, records: [] };
        byActor.set(actor.id, entry);
      }
      entry.records.push(r);
    }
    const rows: MonitorWorkloadRow[] = [];
    for (const [actorId, entry] of byActor) {
      const rs = entry.records;
      const closedRecords = rs.filter((r) => isTerminalFollowUp(r));
      const closureDays = closedRecords
        .map((r) => daysBetween(r.createdAt, r.updatedAt))
        .filter((d): d is number => d !== null);
      const overdueCount = rs.filter((r) => isOverdueFollowUp(r, now)).length;
      rows.push({
        actorId,
        actorName: entry.name || actorId,
        recordsCreated: rs.length,
        distinctEmployees: new Set(rs.map((r) => r.employeeId).filter(Boolean)).size,
        activeRecords: rs.filter((r) => isActiveFollowUp(r)).length,
        closedRecords: closedRecords.length,
        closureRate: rs.length > 0 ? Math.round((closedRecords.length / rs.length) * 1000) / 10 : null,
        avgClosureDays: closureDays.length > 0
          ? Math.round((closureDays.reduce((s, d) => s + d, 0) / closureDays.length) * 10) / 10
          : null,
        overdueRecords: overdueCount,
      });
    }
    return rows.sort((a, b) => b.recordsCreated - a.recordsCreated || a.actorName.localeCompare(b.actorName, 'ar'));
  };

  const byCreator = workloadOf((r) => {
    if (typeof r.createdById !== 'string' || !r.createdById) return null;
    return { id: r.createdById, name: typeof r.createdByName === 'string' && r.createdByName ? r.createdByName : r.createdById };
  });
  const byResponsible = workloadOf((r) => {
    if (typeof r.responsiblePerson !== 'string' || !r.responsiblePerson) return null;
    return { id: r.responsiblePerson, name: typeof r.responsiblePersonName === 'string' && r.responsiblePersonName ? r.responsiblePersonName : r.responsiblePerson };
  });

  // ── Monitoring coverage (a coverage figure — not a volume target) ──
  const monitoredEmployeeIds = [...new Set(inPeriod.map((r) => r.employeeId).filter((id): id is string => typeof id === 'string' && id.length > 0))];
  const coverage: MonitoringCoverage = {
    monitoredEmployees: monitoredEmployeeIds.length,
    totalEmployees,
    coveragePercent: totalEmployees > 0 ? Math.round((monitoredEmployeeIds.length / totalEmployees) * 1000) / 10 : null,
    monitoredEmployeeIds,
  };

  // ── Department distribution (stored snapshot field on records) ──
  const deptMap = new Map<string, { count: number; employees: Set<string> }>();
  for (const r of inPeriod) {
    const dept = typeof r.department === 'string' && r.department ? r.department : 'بدون قسم';
    let entry = deptMap.get(dept);
    if (!entry) {
      entry = { count: 0, employees: new Set() };
      deptMap.set(dept, entry);
    }
    entry.count += 1;
    if (typeof r.employeeId === 'string' && r.employeeId) entry.employees.add(r.employeeId);
  }
  const byDepartment = [...deptMap.entries()]
    .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0], 'ar'))
    .map(([department, v]) => ({ department, count: v.count, monitoredEmployees: v.employees.size }));

  const total = inPeriod.length;
  const overdueDays = overdue.map((r) => followUpOverdueDays(r, now)).filter((d) => d > 0);

  return {
    period,
    metricsBasis:
      'مؤشرات نشاط الرصد: أحجام السجلات كما هي محفوظة ومعدل الإغلاق وزمن الإغلاق والتغطية الرصدية — لا يقيس هذا التقرير جودة أو فاعلية الرصد، وحجم السجلات ليس هدفاً بحد ذاته.',
    totals: {
      records: total,
      active: active.length,
      closed: closed.length,
      overdue: overdue.length,
      dueToday: dueToday.length,
      completionRate: total > 0 ? Math.round((closed.length / total) * 1000) / 10 : null,
    },
    byDay,
    byWeek,
    byMonth,
    byCategory,
    byStatus,
    byPriority,
    recurring,
    byCreator,
    byResponsible,
    coverage,
    byDepartment,
    generatedAt: now.toISOString(),
  };
}

/** Terminal-status Arabic label helper (canonical vocabulary). */
export function terminalStatusLabel(status: string): string {
  return TERMINAL_STATUS_AR[status] ?? status;
}
