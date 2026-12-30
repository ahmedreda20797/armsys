// ══════════════════════════════════════════════════════════════
//  Report Runner — Follow-ups (Qnalys milestone §24/§25 · REDESIGNED
//  by the Global Fix task · Part 3 into an analytical management report)
//
//  DETERMINISTIC reporting over the canonical followUps store:
//    • every number derives from real stored records via the
//      canonical metric predicates (lib/metrics/followUpMetrics) —
//      the SAME helpers the dashboard and the page use;
//    • NO LLM/AI, no invented "smart" conclusions — every pattern in
//      the analytics payload is arithmetic on the filtered dataset
//      and carries its own numbers;
//    • insufficient data is reported honestly (empty rows + zero
//      metrics + "بيانات غير كافية"); missing data is NEVER zero.
//
//  §DATA-SEMANTICS (unchanged): Daily Follow-up is the internal
//  Quality-team process for monitoring EMPLOYEES — the monitored
//  employee (employeeId) is the SUBJECT; the monitoring actor
//  (createdById) is a different person; responsiblePerson is the
//  operational owner and is NOT part of these reports (removed per
//  the redesign spec). No customer/prospect/lead concept exists here.
//
//  §RESOLUTION-TIME — closedAt − createdAt through the canonical
//  followUpResolutionMs gates (resolution status + real stamps +
//  closedAt ≥ createdAt). Unmeasurable ⇒ null ⇒ "لم تُحل" — never a
//  fabricated duration from updatedAt or the generation date.
//
//  §RISK (Global Fix · Part 4) — the canonical Risk Engine
//  (lib/metrics computeRisk — the ONLY formula in the system)
//  applied to the FOLLOW-UP-DOMAIN inputs of the report's own scope:
//  open / high-priority / critical follow-up counts + the repeated
//  issue flag, counted with the SAME shapes lib/risk-intelligence/
//  factors.ts uses (the report period replaces that rolling 30-day
//  window as the counting window — documented scope adaptation).
//  This is explicitly the follow-up-domain risk WITHIN THE REPORT
//  PERIOD — presented as such, never as the employee's overall
//  Risk Center score (which aggregates every risk domain).
//
//  §DYNAMIC-LABELS (Global Fix · Part 5) — follow-up TYPE labels
//  resolve through the master-data vocabulary (getSimpleListLabels —
//  the canonical server resolver the Employee-360 and risk-trace
//  routes use), falling back to the static historical map, then to
//  the verbatim stored value. Renamed categories keep their meaning;
//  deactivated ones keep resolving; raw keys never reach a report.
//
//  Two registered shapes (one data path):
//    • follow-ups            — one row per follow-up record
//    • follow-ups-employee   — one row per EMPLOYEE (records, main
//      categories, recurrence, resolution, risk)
// ══════════════════════════════════════════════════════════════

import { getAll } from '@/lib/db';
import type { EvidenceItem, FollowUp } from '@/types';
import {
  isActiveFollowUp,
  followUpResolutionMs,
  isOverdueFollowUp,
  isResolutionStatus,
} from '@/lib/metrics/followUpMetrics';
import { normalizeEvidenceItems } from '@/lib/evidence-items';
import { formatEvidenceItemsAsText } from '@/lib/evidence/presentation';
import {
  computeRisk,
  levelForScore,
  type RiskLevel,
} from '@/lib/metrics/riskMetrics';
import { getSimpleListLabels } from '@/lib/master-data/simple-lists';
import { applyEmployeeScope } from '../scope';
import type { ResolvedReportRequest } from '../scope';
import { loadEmployeeOrgRefs, employeeMatchesSearch, narrowToPopulation, type EmployeeOrgRef } from '../employee-org';
import type { ReportRunnerContext } from '../registry';
import type { ReportDataModeInfo, ReportMetricAvailability, ReportRunnerResult } from '../types';
// ── risk-v2 (docs/RISK-METHODOLOGY.md §11) — carried beside the
//    legacy follow-up-domain scores. The canonical classification and
//    pending-verification count describe the CURRENT 3-month frame of
//    the report's own population; the legacy riskScore/riskLevel rows
//    are UNCHANGED. ──
import { loadConsumerRiskAssessments, type ConsumerRiskResult } from '@/lib/risk-assessment/data/consumer';
import { monthKeyOfDate } from '@/lib/risk-assessment/frame';
import { CONFIG_FINGERPRINT, RISK_CONSUMER_AUTHORITY } from '@/lib/risk-assessment/methodology.v2';
import type { RiskConsumerAuthority } from '@/lib/risk-assessment/consumer';
import type { AssessmentMode, AssessmentStatus, RiskClassification } from '@/lib/risk-assessment/types';

export const FOLLOW_UPS_SOURCE = 'followUps';

/** Arabic labels for the canonical status vocabulary (internal — statuses are NOT printed). */
export const FOLLOW_UP_STATUS_LABELS: Record<string, string> = {
  open: 'مفتوحة',
  under_review: 'قيد المراجعة',
  under_follow_up: 'قيد المتابعة',
  resolved: 'تم الحل',
  closed: 'مغلقة',
  cancelled: 'ملغاة',
};

/**
 * §DYNAMIC-LABELS — the STATIC historical fallback for follow-up type
 * labels (the seed vocabulary). The runner resolves labels through the
 * master-data table FIRST (getSimpleListLabels) so administrator
 * renames/additions always present correctly; this map only covers a
 * missing/unavailable table, and unknown keys fall through to the
 * verbatim stored value (legacy free-text keeps its meaning).
 */
export const FOLLOW_UP_TYPE_LABELS: Record<string, string> = {
  quality: 'جودة',
  behavior: 'سلوك',
  attendance: 'حضور',
  productivity: 'إنتاجية',
  training: 'تدريب',
  coaching: 'توجيه',
  complaint: 'شكوى',
  positive: 'إيجابي',
  improvement: 'تحسين',
  other: 'أخرى',
};

/** Priority is a canonical enum (not master-data) — static Arabic labels. */
export const FOLLOW_UP_PRIORITY_LABELS: Record<string, string> = {
  low: 'منخفضة',
  medium: 'متوسطة',
  high: 'عالية',
  critical: 'حرجة',
};

/** Canonical risk-level vocabulary (RISK_LEVEL_BANDS classification). */
export const RISK_LEVEL_AR: Record<RiskLevel, string> = {
  low: 'منخفض',
  medium: 'متوسط',
  high: 'مرتفع',
  critical: 'حرج',
};

export function followUpStatusLabel(status: string | null | undefined): string {
  if (!status) return '—';
  return FOLLOW_UP_STATUS_LABELS[status] ?? status;
}

/**
 * The type label with the full resolution chain (§DYNAMIC-LABELS):
 * DB current label → static historical map → verbatim stored value.
 */
export function followUpTypeLabelFromLabels(
  type: string | null | undefined,
  dbLabels: Readonly<Record<string, string>> | undefined,
): string {
  if (!type) return FOLLOW_UP_TYPE_LABELS.other;
  if (dbLabels?.[type]) return dbLabels[type];
  if (FOLLOW_UP_TYPE_LABELS[type]) return FOLLOW_UP_TYPE_LABELS[type];
  return type; // legacy free-text — verbatim, never invented
}

export function followUpPriorityLabel(priority: string | null | undefined): string {
  if (!priority) return FOLLOW_UP_PRIORITY_LABELS.low;
  return FOLLOW_UP_PRIORITY_LABELS[priority] ?? priority;
}

// ─────────────────────────────────────────────────────────────
//  §RESOLUTION-TIME presentation — one consistent unit policy:
//    < 1 h → "أقل من ساعة" · < 24 h → hours · ≥ 24 h → Arabic-plural days
// ─────────────────────────────────────────────────────────────

export function followUpResolutionLabel(ms: number | null): string {
  if (ms === null) return 'لم تُحل';
  const hours = ms / 3_600_000;
  if (hours < 1) return 'أقل من ساعة';
  if (hours < 24) return `${Math.round(hours)} ساعة`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'يوم واحد';
  if (days === 2) return 'يومان';
  if (days <= 10) return `${days} أيام`;
  return `${days} يوماً`;
}

/** Fractional days (1 decimal) — the ANALYTICS unit for avg/median/min/max. */
function resolutionDaysFractional(ms: number): number {
  return Math.round((ms / 86_400_000) * 10) / 10;
}

// ─────────────────────────────────────────────────────────────
//  One flat report row: one stored follow-up, employee-annotated.
//  §REPORT-FIELDS — the four operational fields the redesign REMOVES
//  (nextFollowUpDate / overdueDays / status-as-column / responsible)
//  no longer exist here; status stays as an internal key so the
//  resolution metrics stay verifiable, and never prints.
// ─────────────────────────────────────────────────────────────

export interface FollowUpReportRow {
  id: string;
  employeeId: string;
  employeeName: string;
  department: string | null;
  team: string | null;
  date: string;
  /** Raw stored category key (grouping identity). */
  typeKey: string;
  /** Human-readable category label (§DYNAMIC-LABELS chain). */
  type: string;
  /** §RECORD-PRESENTATION (Part 5.1) — the SHORT title only. Never the description. */
  subject: string;
  /** §RECORD-PRESENTATION — the detailed explanation of the incident (detailedDescription). */
  description: string;
  /**
   * §RECORD-PRESENTATION — recorded notes. Kept for existing consumers;
   * the separated `positiveNotes` / `negativeNotes` fields below are the
   * source of truth and carry NO baked-in presentation text.
   */
  observations: string;
  /** Positive observations exactly as recorded (empty string when none). */
  positiveNotes: string;
  /** Negative observations exactly as recorded (empty string when none). */
  negativeNotes: string;
  /** Raw stored priority key (internal). */
  priorityKey: string;
  /** Human-readable priority label. */
  priority: string;
  /** Internal status key (NOT a printed column). */
  statusKey: string;
  /** Human-readable status label (Part 5.1 — "Status" is a record field). */
  statusLabel: string;
  /** §RESOLUTION — exact duration in ms; null = not measurable. */
  resolutionMs: number | null;
  /** §RESOLUTION — floor-days for the table; null = not resolved. */
  resolutionDays: number | null;
  /** §RESOLUTION — humanized duration ("3 أيام") or "لم تُحل". */
  resolutionLabel: string;
  /**
   * §RECORD-PRESENTATION (Part 5.1) — Corrective Action: what was done
   * to resolve the issue (actionTaken), exactly as recorded.
   */
  correctiveAction: string;
  /** §RECORD-PRESENTATION — the recorded root cause (empty when none). */
  rootCause: string;
  /**
   * §RECORD-PRESENTATION — Outcome: the actual result. Derived ONLY
   * from the record's own resolution state — never invented.
   */
  outcome: string;
  /**
   * §EVIDENCE-SEPARATION (Part 5.2/5.3) — the COMPLETE canonical evidence
   * collection of THIS record (legacy evidence/attachments normalized at
   * read, exactly like the Quality Deductions report). Empty = no
   * supporting attachments; it does NOT mean the record is undocumented.
   */
  evidenceItems: EvidenceItem[];
  /** True when the record carries at least one supporting attachment. */
  hasEvidence: boolean;
  /** §EVIDENCE-SEPARATION — printable numbered text for Excel/print; null when none. */
  evidence: string | null;
  /** §RISK — canonical computeRisk over THIS row's employee, follow-up-domain, report scope. */
  riskScore: number;
  /** Canonical risk-level label (Arabic, RISK_LEVEL_BANDS). */
  riskLevel: string;
}

/**
 * Pure period filtering — ISO `date` compare for ranges, month
 * prefix for month scopes. Records with unusable dates in a range
 * context are excluded (cannot verify inclusion).
 */
export function followUpInPeriod(rec: FollowUp, resolved: ResolvedReportRequest): boolean {
  const monthKeys = resolved.period.monthKeys ? new Set(resolved.period.monthKeys) : null;
  const date = typeof rec.date === 'string' ? rec.date : '';
  if (resolved.period.range) {
    if (date.length < 7) return false;
    const month = date.slice(0, 7);
    if (monthKeys && !monthKeys.has(month)) return false;
    if (date.length === 10) {
      return date >= resolved.period.range.fromDate && date <= resolved.period.range.toDate;
    }
    return true; // month matches; day-level not verifiable
  }
  if (monthKeys) return monthKeys.has(date.slice(0, 7));
  return true;
}

/** Compose the observations cell: labeled positive/negative notes. */
function composeObservations(rec: FollowUp): string {
  const parts: string[] = [];
  const positive = typeof rec.positiveNotes === 'string' ? rec.positiveNotes.trim() : '';
  const negative = typeof rec.negativeNotes === 'string' ? rec.negativeNotes.trim() : '';
  if (positive) parts.push(`إيجابيات: ${positive}`);
  if (negative) parts.push(`ملاحظات: ${negative}`);
  return parts.join('\n');
}

/**
 * §RECORD-PRESENTATION (Part 5.1) — Outcome. Stated ONLY from what the
 * record itself says: a resolved/closed record has an outcome, an
 * active one is still open, a cancelled one was withdrawn. Never a
 * fabricated "resolved" for a record that is merely old.
 */
export function followUpOutcomeLabel(status: string | null | undefined, resolutionMs: number | null): string {
  if (status === 'cancelled') return 'أُلغيت';
  if (isResolutionStatus(status)) {
    return resolutionMs !== null ? `تم الحل خلال ${followUpResolutionLabel(resolutionMs)}` : 'تم الحل';
  }
  return 'قيد المعالجة';
}

/**
 * §RISK — canonical per-employee follow-up-domain risk over the
 * report's own rows. The counting mirrors lib/risk-intelligence/
 * factors.ts EXACTLY (open statuses; high/critical by priorityLevel;
 * repeated = a 0/1 flag per identity) with the report period as the
 * counting window. computeRisk does the scoring — no second formula.
 */
export function buildFollowUpsRiskIndex(
  rows: ReadonlyArray<Pick<FollowUpReportRow, 'employeeId' | 'typeKey' | 'priorityKey' | 'statusKey'>>,
): Map<string, { score: number; level: RiskLevel; label: string }> {
  const inputs = new Map<string, {
    open: number; high: number; critical: number; repeated: number;
    typeCounts: Map<string, number>;
  }>();
  for (const row of rows) {
    let input = inputs.get(row.employeeId);
    if (!input) {
      input = { open: 0, high: 0, critical: 0, repeated: 0, typeCounts: new Map() };
      inputs.set(row.employeeId, input);
    }
    if (isActiveFollowUp({ status: row.statusKey })) input.open += 1;
    // factors.ts counts high/critical by STORED priorityLevel (any status).
    if (row.priorityKey === 'high') input.high += 1;
    if (row.priorityKey === 'critical') input.critical += 1;
    input.typeCounts.set(row.typeKey, (input.typeCounts.get(row.typeKey) ?? 0) + 1);
  }
  const index = new Map<string, { score: number; level: RiskLevel; label: string }>();
  for (const [employeeId, input] of inputs) {
    // factors.ts repeated semantics: ONE flag per identity — any type
    // occurring more than once inside the counting window.
    const repeated = [...input.typeCounts.values()].some((c) => c > 1) ? 1 : 0;
    const { score } = computeRisk({
      delayCount: 0, absenceCount: 0, qualityCount: 0, hrCount: 0,
      openFollowUpCount: input.open,
      highPriorityFollowUpCount: input.high,
      criticalFollowUpCount: input.critical,
      openComplaintCount: 0,
      repeatedIssueCount: repeated,
      openCapaCount: 0, overdueCapaCount: 0, criticalCapaCount: 0, reopenedCapaCount: 0,
    });
    const level = levelForScore(score);
    index.set(employeeId, { score, level, label: RISK_LEVEL_AR[level] });
  }
  return index;
}

/**
 * Pure filter → rows (scope + department + team + search + status + type + period),
 * annotated with resolution + per-employee canonical risk.
 */
export function filterFollowUpRecords(
  records: ReadonlyArray<FollowUp>,
  employees: ReadonlyArray<EmployeeOrgRef>,
  resolved: ResolvedReportRequest,
  typeLabels?: Readonly<Record<string, string>>,
): FollowUpReportRow[] {
  const scopedEmployees = applyEmployeeScope(
    employees.filter((e) => employeeMatchesSearch(e, resolved.search)),
    resolved.employeeScope,
    resolved.department,
    resolved.team,
  );
  const byId = new Map(scopedEmployees.map((e) => [e.id, e]));

  const statusFilter = typeof resolved.filters.status === 'string' && resolved.filters.status ? resolved.filters.status : null;
  const typeFilter = typeof resolved.filters.type === 'string' && resolved.filters.type ? resolved.filters.type : null;

  const base: Array<Omit<FollowUpReportRow, 'riskScore' | 'riskLevel'>> = [];
  for (const rec of records) {
    const emp = byId.get(rec.employeeId);
    if (!emp) continue;
    if (!followUpInPeriod(rec, resolved)) continue;
    if (statusFilter && rec.status !== statusFilter) continue;
    if (typeFilter && rec.followUpType !== typeFilter) continue;

    const ms = followUpResolutionMs(rec);
    // §EVIDENCE-SEPARATION — normalize ONCE through the canonical
    // adapter (same path as Quality Deductions): the complete collection
    // for screen surfaces + printable text for Excel/print cells.
    const evidenceItems = normalizeEvidenceItems(rec, 'followup');
    base.push({
      id: rec.id,
      employeeId: rec.employeeId,
      employeeName: emp.name,
      department: emp.department ?? null,
      team: emp.team ?? null,
      date: rec.date,
      typeKey: rec.followUpType,
      type: followUpTypeLabelFromLabels(rec.followUpType, typeLabels),
      // §RECORD-PRESENTATION — subject / description / notes are FOUR
      // separate stored fields; none is copied into another.
      subject: typeof rec.subject === 'string' ? rec.subject.trim() : '',
      description: typeof rec.detailedDescription === 'string' ? rec.detailedDescription.trim() : '',
      observations: composeObservations(rec),
      positiveNotes: typeof rec.positiveNotes === 'string' ? rec.positiveNotes.trim() : '',
      negativeNotes: typeof rec.negativeNotes === 'string' ? rec.negativeNotes.trim() : '',
      priorityKey: rec.priorityLevel ?? 'low',
      priority: followUpPriorityLabel(rec.priorityLevel),
      statusKey: rec.status ?? '',
      statusLabel: followUpStatusLabel(rec.status),
      resolutionMs: ms,
      resolutionDays: ms === null ? null : Math.floor(ms / 86_400_000),
      resolutionLabel: followUpResolutionLabel(ms),
      correctiveAction: typeof rec.actionTaken === 'string' ? rec.actionTaken.trim() : '',
      rootCause: typeof rec.rootCause === 'string' ? rec.rootCause.trim() : '',
      outcome: followUpOutcomeLabel(rec.status, ms),
      evidenceItems,
      hasEvidence: evidenceItems.length > 0,
      evidence: formatEvidenceItemsAsText(evidenceItems) || null,
    });
  }

  base.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return a.employeeName.localeCompare(b.employeeName, 'ar');
  });

  // §RISK — one canonical pass over the final filtered rows.
  const riskIndex = buildFollowUpsRiskIndex(base);
  return base.map((row) => {
    const risk = riskIndex.get(row.employeeId);
    return {
      ...row,
      riskScore: risk?.score ?? 0,
      riskLevel: risk?.label ?? RISK_LEVEL_AR.low,
    };
  });
}

/**
 * Summary metric keys — exactly the declared availableMetrics ids.
 *
 * §METRIC-DEFINITIONS (Part 3.3/3.4) — a metric with no honest value
 * is OMITTED and declared in `metricAvailability`; it is never written
 * as 0. So an average over zero measurable records reports
 * NOT_MEASURABLE, and a rate over zero records reports NOT_MEASURABLE —
 * distinct from a real calculated zero.
 */
export interface FollowUpsSummary {
  summary: Record<string, number>;
  metricAvailability: Partial<Record<string, ReportMetricAvailability>>;
}

export function summarizeFollowUps(
  rows: ReadonlyArray<FollowUpReportRow>,
  dueDates: ReadonlyMap<string, string | null> = new Map(),
  now: Date = new Date(),
): FollowUpsSummary {
  const total = rows.length;
  const employees = new Set(rows.map((r) => r.employeeId)).size;
  const departments = new Set(rows.map((r) => r.department).filter((d): d is string => !!d)).size;
  const categories = new Set(rows.map((r) => r.typeKey)).size;
  const measurable = rows.filter((r) => r.resolutionMs !== null);
  // §3.4 — every count uses the canonical predicates over the SAME
  // rows (one employee attribution: the row's employeeId).
  const open = rows.filter((r) => isActiveFollowUp({ status: r.statusKey })).length;
  const closed = rows.filter((r) => isResolutionStatus(r.statusKey)).length;
  const cancelled = rows.filter((r) => r.statusKey === 'cancelled').length;
  const overdue = rows.filter((r) =>
    isOverdueFollowUp({ status: r.statusKey, nextFollowUpDate: dueDates.get(r.id) ?? null }, now),
  ).length;
  const nonCancelled = total - cancelled;

  const summary: Record<string, number> = {
    totalCount: total,
    openCount: open,
    closedCount: closed,
    overdueCount: overdue,
    employees,
    departments,
    categories,
    measurableResolutions: measurable.length,
    unmeasuredCount: total - measurable.length,
  };

  const metricAvailability: Partial<Record<string, ReportMetricAvailability>> = {};

  // Rate over zero records is NOT 0% — it is not measurable.
  if (nonCancelled > 0) {
    summary.completionRate = Math.round((closed / nonCancelled) * 1000) / 10;
  } else {
    metricAvailability.completionRate = 'NOT_MEASURABLE';
  }
  if (total > 0) {
    summary.measurableResolutionPct = Math.round((measurable.length / total) * 100);
  } else {
    metricAvailability.measurableResolutionPct = 'NOT_MEASURABLE';
  }
  // Average over zero measurable records is NOT 0 days.
  if (measurable.length > 0) {
    summary.avgResolutionDays = Math.round(
      (measurable.reduce((s, r) => s + resolutionDaysFractional(r.resolutionMs!), 0) / measurable.length) * 10,
    ) / 10;
  } else {
    metricAvailability.avgResolutionDays = 'NOT_MEASURABLE';
  }

  return { summary, metricAvailability };
}

/** Internal (non-printed) due-date index for the canonical overdue predicate. */
export function followUpDueDates(records: ReadonlyArray<FollowUp>): Map<string, string | null> {
  return new Map(records.map((r) => [r.id, r.nextFollowUpDate ?? null]));
}

/** One report row per EMPLOYEE — the aggregated analytical view. */
export interface FollowUpEmployeeReportRow {
  employeeId: string;
  employeeName: string;
  department: string | null;
  team: string | null;
  /** Follow-up records of this employee within the report scope. */
  followUpCount: number;
  /** Top categories "label × count" (multi-line, top 3). */
  mainCategories: string;
  /** Category types occurring more than once in the scope (recurrence). */
  repeatedIssues: number;
  /** Measurable resolution durations (resolved/closed with real stamps). */
  measurableResolutions: number;
  /** Mean resolution in fractional days over measurable records; null when none. */
  avgResolutionDays: number | null;
  /** §RISK — canonical follow-up-domain risk within the report scope. */
  riskScore: number;
  riskLevel: string;
}

/** Pure per-employee aggregation over the SAME verified flat rows. */
export function groupFollowUpsByEmployee(
  rows: ReadonlyArray<FollowUpReportRow>,
): FollowUpEmployeeReportRow[] {
  const byEmployee = new Map<string, FollowUpEmployeeReportRow>();
  const labelCountByEmployee = new Map<string, Map<string, number>>();

  for (const row of rows) {
    let group = byEmployee.get(row.employeeId);
    if (!group) {
      group = {
        employeeId: row.employeeId,
        employeeName: row.employeeName,
        department: row.department,
        team: row.team,
        followUpCount: 0,
        mainCategories: '',
        repeatedIssues: 0,
        measurableResolutions: 0,
        avgResolutionDays: null,
        riskScore: row.riskScore,
        riskLevel: row.riskLevel,
      };
      byEmployee.set(row.employeeId, group);
    }
    group.followUpCount += 1;
    if (row.resolutionMs !== null) group.measurableResolutions += 1;

    const counts = labelCountByEmployee.get(row.employeeId) ?? new Map<string, number>();
    counts.set(row.type, (counts.get(row.type) ?? 0) + 1);
    labelCountByEmployee.set(row.employeeId, counts);
  }

  const groups = [...byEmployee.values()];
  for (const g of groups) {
    const counts = labelCountByEmployee.get(g.employeeId) ?? new Map<string, number>();
    const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    g.mainCategories = sorted.slice(0, 3).map(([type, count]) => `${type}: ${count}`).join('\n');
    g.repeatedIssues = [...counts.values()].filter((c) => c > 1).length;

    const measurable = rows.filter((r) => r.employeeId === g.employeeId && r.resolutionMs !== null);
    if (measurable.length > 0) {
      const totalMs = measurable.reduce((s, r) => s + (r.resolutionMs ?? 0), 0);
      g.avgResolutionDays = Math.round((totalMs / measurable.length / 86_400_000) * 10) / 10;
    }
  }

  groups.sort((a, b) => {
    if (a.followUpCount !== b.followUpCount) return b.followUpCount - a.followUpCount;
    if (a.riskScore !== b.riskScore) return b.riskScore - a.riskScore;
    return a.employeeName.localeCompare(b.employeeName, 'ar');
  });
  return groups;
}

// ─────────────────────────────────────────────────────────────
//  §ANALYTICS — the management payload (server-built, traceable).
// ─────────────────────────────────────────────────────────────

export interface FollowUpsCategoryParetoRow {
  type: string;
  typeKey: string;
  count: number;
  sharePct: number;
  cumulativePct: number;
}

export interface FollowUpsDepartmentRow {
  department: string;
  count: number;
  sharePct: number;
  employees: number;
}

export interface FollowUpsTrendRow {
  monthKey: string;
  count: number;
  topCategory: string | null;
}

export interface FollowUpsResolutionByGroupRow {
  group: string;
  records: number;
  measurable: number;
  avgDays: number | null;
  medianDays: number | null;
}

export interface FollowUpsInsight {
  severity: 'info' | 'warning' | 'critical';
  message: string;
}

/**
 * §REPORT-ANALYTICS (Part 10.4) — one management-attention priority.
 * Deterministic arithmetic over the report's own rows; `recordIds`
 * link the finding to its source records (evidence-linked, capped —
 * the count is shown when more exist). NO causation claims.
 */
export interface FollowUpsAttentionItem {
  severity: 'info' | 'warning' | 'critical';
  title: string;
  detail: string;
  /** Source record ids behind this finding (up to 12; count shown when more). */
  recordIds: string[];
}

/**
 * §REPORT-ANALYTICS (Part 10.3) — corrective-action outcome CONTEXT.
 * Counts only — the block never claims the action CAUSED the outcome
 * (correlation ≠ causation, Part 10.3). Null when no record in scope
 * carries a corrective action (absent, never zero-filled).
 */
export interface FollowUpsCorrectiveActionsBlock {
  /** Records in scope that record an action taken. */
  recordsWithAction: number;
  /** Of those: resolved/closed. */
  resolvedWithAction: number;
  /** Of those: still active. */
  openWithAction: number;
  /** Records WITHOUT a recorded action (context for the above). */
  recordsWithoutAction: number;
  note: string;
}

// ─────────────────────────────────────────────────────────────
//  risk-v2 block (§11) — the canonical classification of the report's
//  own population, carried BESIDE the legacy follow-up-domain scores.
//  Counts are over PEOPLE (duplicate records collapse); a non-assessed
//  person has no classification and is never read as "low".
// ─────────────────────────────────────────────────────────────

export interface FollowUpsRiskAssessmentBlock {
  methodologyVersion: string;
  configFingerprint: string;
  assessmentMode: AssessmentMode | null;
  frame: { from: string; to: string; months: readonly string[] } | null;
  /** Over ASSESSED people only. */
  byClassification: { low: number; medium: number; high: number; critical: number };
  /** People with an engine result but no classification. */
  notAssessed: number;
  /** People awaiting verification (PENDING_VERIFICATION). */
  pendingVerification: number;
  /** Employee RECORD id → canonical result (every record of a person maps alike). */
  byEmployeeId: Record<string, { status: AssessmentStatus; classification: RiskClassification | null; index: number | null }>;
}

/**
 * Pure projection of the canonical loader result over the report's
 * employee ids. null when the engine did not run (the block is then
 * absent — never an empty claim).
 */
export function summarizeFollowUpsRiskAssessment(
  loaded: ConsumerRiskResult,
  employeeIds: ReadonlyArray<string>,
): FollowUpsRiskAssessmentBlock | null {
  if (!loaded.available) return null;
  const byEmployeeId: FollowUpsRiskAssessmentBlock['byEmployeeId'] = {};
  const byClassification = { low: 0, medium: 0, high: 0, critical: 0 };
  let notAssessed = 0;
  let pendingVerification = 0;
  const seen = new Set<unknown>();
  for (const id of employeeIds) {
    const person = loaded.byEmployeeId.get(id);
    if (!person) continue;
    byEmployeeId[id] = { status: person.status, classification: person.classification, index: person.index };
    if (seen.has(person)) continue; // one unit per person
    seen.add(person);
    if (person.status === 'PENDING_VERIFICATION') pendingVerification += 1;
    if (person.status === 'ASSESSED' && person.classification) byClassification[person.classification] += 1;
    else notAssessed += 1;
  }
  return {
    methodologyVersion: loaded.methodologyVersion,
    configFingerprint: CONFIG_FINGERPRINT,
    assessmentMode: loaded.assessmentMode,
    frame: loaded.frame
      ? { from: loaded.frame.from, to: loaded.frame.to, months: [...loaded.frame.months] }
      : null,
    byClassification,
    notAssessed,
    pendingVerification,
    byEmployeeId,
  };
}

export interface FollowUpsReportAnalytics {
  scopeNote: string;
  /** risk-v2 (§11) — null when the canonical engine did not run. */
  riskAssessment: FollowUpsRiskAssessmentBlock | null;
  executive: {
    totalRecords: number;
    employees: number;
    departments: number;
    categories: number;
    measurableResolutions: number;
    measurableResolutionPct: number;
    avgResolutionDays: number | null;
    medianResolutionDays: number | null;
    minResolutionDays: number | null;
    maxResolutionDays: number | null;
  };
  categoryPareto: FollowUpsCategoryParetoRow[];
  departmentDistribution: FollowUpsDepartmentRow[];
  monthlyTrend: FollowUpsTrendRow[];
  resolutionByCategory: FollowUpsResolutionByGroupRow[];
  resolutionByDepartment: FollowUpsResolutionByGroupRow[];
  insights: FollowUpsInsight[];
  /** §REPORT-ANALYTICS — the prioritized attention list (may be empty). */
  managementAttention: FollowUpsAttentionItem[];
  /** §REPORT-ANALYTICS — corrective-action outcome context (null when none carry an action). */
  correctiveActions: FollowUpsCorrectiveActionsBlock | null;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const raw = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Math.round(raw * 10) / 10;
}

/**
 * All analytics derive from the SAME verified flat rows (no second
 * data path). Every insight embeds its own numbers — no unsupported
 * conclusions; small datasets only produce honestly-scoped findings.
 */
export function buildFollowUpsAnalytics(
  rows: ReadonlyArray<FollowUpReportRow>,
  groups: ReadonlyArray<FollowUpEmployeeReportRow>,
  resolved: ResolvedReportRequest,
  riskAssessment: FollowUpsRiskAssessmentBlock | null = null,
  riskAuthority: RiskConsumerAuthority = RISK_CONSUMER_AUTHORITY,
  dueDates: ReadonlyMap<string, string | null> = new Map(),
  now: Date = new Date(),
): FollowUpsReportAnalytics {
  const total = rows.length;

  // ── Resolution values (fractional days) over MEASURABLE rows only ──
  // The row carries the EXACT duration (resolutionMs) — analytics never
  // re-derives numbers from display labels.
  const measurableRows = rows.filter((r) => r.resolutionMs !== null);
  const measurableDayValues = measurableRows.map((r) => resolutionDaysFractional(r.resolutionMs!));
  const avgResolutionDays = measurableDayValues.length > 0
    ? Math.round((measurableDayValues.reduce((s, d) => s + d, 0) / measurableDayValues.length) * 10) / 10
    : null;
  const medianResolutionDays = median(measurableDayValues);
  const minResolutionDays = measurableDayValues.length > 0 ? Math.min(...measurableDayValues) : null;
  const maxResolutionDays = measurableDayValues.length > 0 ? Math.max(...measurableDayValues) : null;

  // ── Category Pareto ──
  const byType = new Map<string, { type: string; count: number }>();
  for (const row of rows) {
    const entry = byType.get(row.typeKey) ?? { type: row.type, count: 0 };
    entry.count += 1;
    byType.set(row.typeKey, entry);
  }
  const paretoSorted = [...byType.entries()].sort((a, b) => b[1].count - a[1].count);
  let cumulative = 0;
  const categoryPareto: FollowUpsCategoryParetoRow[] = paretoSorted.map(([typeKey, { type, count }]) => {
    const sharePct = total > 0 ? Math.round((count / total) * 1000) / 10 : 0;
    cumulative = Math.round(Math.min(100, cumulative + sharePct) * 10) / 10;
    return { type, typeKey, count, sharePct, cumulativePct: cumulative };
  });

  // ── Department distribution ──
  const byDept = new Map<string, { count: number; employees: Set<string> }>();
  for (const row of rows) {
    const dept = row.department || 'بدون قسم';
    const entry = byDept.get(dept) ?? { count: 0, employees: new Set<string>() };
    entry.count += 1;
    entry.employees.add(row.employeeId);
    byDept.set(dept, entry);
  }
  const departmentDistribution: FollowUpsDepartmentRow[] = [...byDept.entries()]
    .map(([department, { count, employees }]) => ({
      department,
      count,
      sharePct: total > 0 ? Math.round((count / total) * 1000) / 10 : 0,
      employees: employees.size,
    }))
    .sort((a, b) => b.count - a.count);

  // ── Monthly trend (from the canonical record date) ──
  const byMonth = new Map<string, Map<string, number>>();
  for (const row of rows) {
    const monthKey = typeof row.date === 'string' && row.date.length >= 7 ? row.date.slice(0, 7) : 'غير محدد';
    const types = byMonth.get(monthKey) ?? new Map<string, number>();
    types.set(row.type, (types.get(row.type) ?? 0) + 1);
    byMonth.set(monthKey, types);
  }
  const monthlyTrend: FollowUpsTrendRow[] = [...byMonth.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([monthKey, types]) => ({
      monthKey,
      count: [...types.values()].reduce((s, c) => s + c, 0),
      topCategory: [...types.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
    }));

  // ── Resolution performance by category / department (measurable only) ──
  const resolutionBy = (keyOf: (r: FollowUpReportRow) => string): FollowUpsResolutionByGroupRow[] => {
    const buckets = new Map<string, number[]>();
    for (const row of measurableRows) {
      const key = keyOf(row) || 'غير محدد';
      const values = buckets.get(key) ?? [];
      values.push(resolutionDaysFractional(row.resolutionMs!));
      buckets.set(key, values);
    }
    return [...buckets.entries()]
      .map(([group, values]) => ({
        group,
        records: rows.filter((r) => keyOf(r) === group).length,
        measurable: values.length,
        avgDays: values.length > 0 ? Math.round((values.reduce((s, d) => s + d, 0) / values.length) * 10) / 10 : null,
        medianDays: median(values),
      }))
      .sort((a, b) => (a.avgDays ?? -1) < (b.avgDays ?? -1) ? 1 : -1);
  };
  const resolutionByCategory = resolutionBy((r) => r.type);
  const resolutionByDepartment = resolutionBy((r) => r.department || 'بدون قسم');

  // ── Insights (threshold rules; each carries its own numbers) ──
  const insights: FollowUpsInsight[] = [];
  if (total >= 5) {
    const topCategory = categoryPareto[0];
    if (topCategory && topCategory.sharePct >= 40 && topCategory.count >= 3) {
      insights.push({
        severity: topCategory.sharePct >= 60 ? 'critical' : 'warning',
        message: `فئة «${topCategory.type}» تمثل ${topCategory.sharePct}% من متابعات الفترة (${topCategory.count} من ${total}) — مرشّحة أولى لجهود التحسين.`,
      });
    }
    const topDept = departmentDistribution[0];
    if (topDept && topDept.sharePct >= 40 && topDept.count >= 3 && departmentDistribution.length > 1) {
      insights.push({
        severity: 'warning',
        message: `قسم «${topDept.department}» يستحوذ على ${topDept.sharePct}% من السجلات (${topDept.count}) عبر ${topDept.employees} موظف — تركّز ملائم للتحقيق.`,
      });
    }
    if (avgResolutionDays !== null) {
      const slowest = resolutionByCategory.find(
        (c) => c.measurable >= 3 && c.avgDays !== null && avgResolutionDays > 0 && c.avgDays >= avgResolutionDays * 2,
      );
      if (slowest) {
        insights.push({
          severity: 'warning',
          message: `فئة «${slowest.group}» تُحل في متوسط ${slowest.avgDays} يوم — ضعف المتوسط العام (${avgResolutionDays} يوم) على ${slowest.measurable} حالة قابلة للقياس.`,
        });
      }
    }
    if (groups.length > 0 && total >= 10) {
      const repeatedEmployees = groups.filter((g) => g.repeatedIssues > 0);
      const repeatedRecords = rows.filter((r) => repeatedEmployees.some((g) => g.employeeId === r.employeeId)).length;
      const share = Math.round((repeatedRecords / total) * 100);
      if (share >= 60) {
        insights.push({
          severity: 'info',
          message: `${share}% من السجلات تنتمي إلى ${repeatedEmployees.length} موظف لديهم أنماط متكررة داخل الفترة — التركيز على أنماط هؤلاء الموظفين يعالج معظم السجلات.`,
        });
      }
    }
    if (monthlyTrend.length >= 2) {
      const prev = monthlyTrend[monthlyTrend.length - 1];
      const before = monthlyTrend[monthlyTrend.length - 2];
      if (before.count > 0 && prev.count >= Math.ceil(before.count * 1.25)) {
        insights.push({
          severity: 'info',
          message: `ارتفاع في حجم التسجيل: ${prev.monthKey} (${prev.count} سجل) مقابل ${before.monthKey} (${before.count}) — زيادة ≥ 25%.`,
        });
      }
    }
    const activeShare = total > 0
      ? Math.round((rows.filter((r) => isActiveFollowUp({ status: r.statusKey })).length / total) * 100)
      : 0;
    if (activeShare >= 50) {
      insights.push({
        severity: 'info',
        message: `${activeShare}% من سجلات الفترة ما زالت نشطة (غير محلولة/مغلقة) — حجم المعالجة القائم.`,
      });
    }
  } else if (total > 0) {
    insights.push({
      severity: 'info',
      message: `عدد السجلات (${total}) أقل من الحد الذي تُشتق منه الأنماط (5) — الأقسام التحليلية أدناه تعرض الأرقام الفعلية دون استنتاجات.`,
    });
  }

  // ── §REPORT-ANALYTICS (Part 10.4) — management attention ──
  // A short, prioritized, EVIDENCE-LINKED list built by arithmetic on
  // the same rows; every item carries its own record ids and numbers.
  // Rules are ordered by operational urgency; at most four items.
  const managementAttention: FollowUpsAttentionItem[] = [];
  const idsOf = (picked: FollowUpReportRow[]): string[] => picked.map((r) => r.id);
  const cap = (picked: FollowUpReportRow[]): string[] => idsOf(picked).slice(0, 12);

  // 1. Overdue — active records past their own next-follow-up date.
  const overdueRows = rows.filter((r) =>
    isOverdueFollowUp({ status: r.statusKey, nextFollowUpDate: dueDates.get(r.id) ?? null }, now));
  if (overdueRows.length > 0) {
    managementAttention.push({
      severity: 'critical',
      title: 'متابعات متأخرة',
      detail: `${overdueRows.length} ${overdueRows.length === 1 ? 'سجل' : 'سجلات'} تجاوز موعد المتابعة التالية وما زال نشطاً — تحتاج معالجة فورية.`,
      recordIds: cap(overdueRows),
    });
  }

  // 2. Open high/critical priority.
  const highOpen = rows.filter(
    (r) => (r.priorityKey === 'high' || r.priorityKey === 'critical') && isActiveFollowUp({ status: r.statusKey }),
  );
  if (highOpen.length > 0) {
    managementAttention.push({
      severity: highOpen.some((r) => r.priorityKey === 'critical') ? 'critical' : 'warning',
      title: 'أولويات عالية مفتوحة',
      detail: `${highOpen.length} ${highOpen.length === 1 ? 'سجل' : 'سجلات'} بأولوية عالية/حرجة ما زالت قيد المعالجة.`,
      recordIds: cap(highOpen),
    });
  }

  // 3. Repeated patterns — employees with a recurring category; the
  //    finding lists THAT employee-category pairs' records (no double
  //    counting: each record appears once even under multiple rules).
  const repeatedEmployees = new Set(groups.filter((g) => g.repeatedIssues > 0).map((g) => g.employeeId));
  if (repeatedEmployees.size > 0) {
    const repeatedRows = rows.filter((r) => repeatedEmployees.has(r.employeeId));
    managementAttention.push({
      severity: 'warning',
      title: 'أنماط متكررة',
      detail: `${repeatedEmployees.size} ${repeatedEmployees.size === 1 ? 'موظف لديه' : 'موظفين لديهم'} فئة تكررت لديهم داخل الفترة (${repeatedRows.length} سجل) — التركيز على النمط يعالج المجموعة.`,
      recordIds: cap(repeatedRows),
    });
  }

  // 4. Slow measurable categories — a category resolving at ≥ 2× the
  //    overall average (measurable rows only, ≥ 3 measurable records).
  if (avgResolutionDays !== null) {
    const slowest = resolutionByCategory.find(
      (c) => c.measurable >= 3 && c.avgDays !== null && c.avgDays >= avgResolutionDays * 2,
    );
    if (slowest) {
      const slowRows = rows.filter((r) => r.type === slowest.group && r.resolutionMs !== null);
      managementAttention.push({
        severity: 'warning',
        title: 'فئة بطيئة الحل',
        detail: `فئة «${slowest.group}» تُحل في متوسط ${slowest.avgDays} يوم مقابل ${avgResolutionDays} يوم عاماً (${slowest.measurable} حالة مقيسة).`,
        recordIds: cap(slowRows),
      });
    }
  }

  // ── §REPORT-ANALYTICS (Part 10.3) — corrective-action outcome CONTEXT ──
  // Counts only. The note says explicitly that the counts do NOT claim
  // the action caused the outcome (correlation ≠ causation; attribution
  // stays with each record's own workflow).
  const withAction = rows.filter((r) => r.correctiveAction !== '');
  const correctiveActions: FollowUpsCorrectiveActionsBlock | null = withAction.length > 0
    ? {
        recordsWithAction: withAction.length,
        resolvedWithAction: withAction.filter((r) => isResolutionStatus(r.statusKey)).length,
        openWithAction: withAction.filter((r) => isActiveFollowUp({ status: r.statusKey })).length,
        recordsWithoutAction: total - withAction.length,
        note: 'الأعداد سياق إداري فقط — لا تدعي أن الإجراء هو سبب الحل أو استمرار المشكلة؛ الإسناد الفعلي يبقى في سجل كل حالة.',
      }
    : null;

  const analytics: FollowUpsReportAnalytics = {
    scopeNote: 'درجة المخاطر هنا = مخاطر المتابعات المحسوبة بالمحرك القانوني (computeRisk) من مدخلات المتابعات ضمن نطاق هذا التقرير فقط — وليست درجة المخاطر الإجمالية لمركز المخاطر.',
    riskAssessment,
    executive: {
      totalRecords: total,
      employees: new Set(rows.map((r) => r.employeeId)).size,
      departments: new Set(rows.map((r) => r.department).filter((d): d is string => !!d)).size,
      categories: byType.size,
      measurableResolutions: measurableRows.length,
      measurableResolutionPct: total > 0 ? Math.round((measurableRows.length / total) * 100) : 0,
      avgResolutionDays,
      medianResolutionDays,
      minResolutionDays,
      maxResolutionDays,
    },
    categoryPareto,
    departmentDistribution,
    monthlyTrend,
    resolutionByCategory,
    resolutionByDepartment,
    insights,
    managementAttention,
    correctiveActions,
  };

  // §11 — the scope note is REWRITTEN only under the risk-v2 authority;
  // under the shipped risk-v1 it stays byte-identical to today's text.
  if (riskAuthority === 'risk-v2') {
    analytics.scopeNote = riskAssessment
      ? `التصنيف وعدد «بانتظار التحقق» هنا من التقييم المنهجي ${riskAssessment.methodologyVersion} للإطار ${riskAssessment.frame?.from ?? ''}..${riskAssessment.frame?.to ?? ''}: ` +
        `${riskAssessment.byClassification.low + riskAssessment.byClassification.medium + riskAssessment.byClassification.high + riskAssessment.byClassification.critical} موظفاً مقيَّماً ` +
        `(حرج ${riskAssessment.byClassification.critical} / مرتفع ${riskAssessment.byClassification.high} / متوسط ${riskAssessment.byClassification.medium} / منخفض ${riskAssessment.byClassification.low})، ` +
        `${riskAssessment.pendingVerification} بانتظار التحقق، ${riskAssessment.notAssessed} بدون تقييم مقيَّم — ` +
        'درجات المخاطر المعروضة بجانبها تبقى مخاطر المتابعات المحلية (computeRisk) ضمن نطاق هذا التقرير.'
      : 'التقييم المنهجي risk-v2 غير متاح — العرض هنا هو مخاطر المتابعات المحلية المحسوبة بالمحرك القانوني (computeRisk) ضمن نطاق هذا التقرير فقط.';
  }
  return analytics;
}

// ─────────────────────────────────────────────────────────────
//  Orchestrators — two batched reads (+1 cached label read), no N+1.
// ─────────────────────────────────────────────────────────────

/** Flat report orchestrator. */
export async function runFollowUpsReport(
  resolved: ResolvedReportRequest,
  population?: ReportRunnerContext['population'],
): Promise<ReportRunnerResult<FollowUpReportRow>> {
  const [records, allEmployees, typeLabels] = await Promise.all([
    getAll<FollowUp>(FOLLOW_UPS_SOURCE),
    loadEmployeeOrgRefs(),
    getSimpleListLabels('followUpTypes').catch(() => undefined as unknown as Record<string, string>),
  ]);
  // §4E — the resolved population gates the employee list BEFORE the
  // request's own selection narrows it (one population for rows,
  // aggregates and exports).
  const employees = narrowToPopulation(allEmployees, population);
  const rows = filterFollowUpRecords(records, employees, resolved, typeLabels);
  const groups = groupFollowUpsByEmployee(rows);
  // §METRIC-DEFINITIONS — due dates come from the SAME record set the
  // rows were built from, so the canonical overdue predicate sees exactly
  // the scoped rows (no record outside the population can contribute).
  const summarized = summarizeFollowUps(rows, followUpDueDates(records));
  const summary = summarized.summary;

  // ── risk-v2 (§11) — the canonical classification of the report's own
  //    population (the people in the rows), in ONE engine pass. The
  //    report scope IS the read boundary: only these people's records
  //    can reach the result, so the block is viewer-independent. Never
  //    throws — a failure leaves the block null (disclosed, never zero). ──
  const scopedIds = [...new Set(rows.map((r) => r.employeeId))];
  const riskAssessment = scopedIds.length > 0
    ? summarizeFollowUpsRiskAssessment(
        await loadConsumerRiskAssessments({
          endMonth: monthKeyOfDate(new Date()),
          now: new Date(),
          employeeIds: scopedIds,
          scope: { employeeRecordIds: new Set(scopedIds) },
          logTag: 'reports/follow-ups',
        }),
        scopedIds,
      )
    : null;

  const analytics = buildFollowUpsAnalytics(rows, groups, resolved, riskAssessment, RISK_CONSUMER_AUTHORITY, followUpDueDates(records));
  const dataMode: ReportDataModeInfo = {
    dataMode: 'live',
    scopeLabel: resolved.period.label,
    source: FOLLOW_UPS_SOURCE,
  };
  return {
    rows,
    summary,
    metricAvailability: summarized.metricAvailability,
    hasData: rows.length > 0,
    dataMode,
    analytics: analytics as unknown as Record<string, unknown>,
  };
}

/** Per-employee report orchestrator — consumes the SAME flat rows. */
export async function runFollowUpsEmployeeReport(
  resolved: ResolvedReportRequest,
  population?: ReportRunnerContext['population'],
): Promise<ReportRunnerResult<FollowUpEmployeeReportRow>> {
  const flat = await runFollowUpsReport(resolved, population);
  const groups = groupFollowUpsByEmployee(flat.rows);
  // The per-employee view's "employees" metric is the number of ROWS
  // (one per employee with records) — every other metric is inherited
  // verbatim from the flat summary, including its availability states.
  return {
    rows: groups,
    summary: { ...flat.summary, employees: groups.length },
    metricAvailability: flat.metricAvailability,
    hasData: groups.length > 0,
    dataMode: flat.dataMode,
    analytics: flat.analytics,
  };
}
