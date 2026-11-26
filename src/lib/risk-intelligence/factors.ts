// ══════════════════════════════════════════════════════════════
//  RISK INTELLIGENCE — Factor Counting (Phase 3)
//
//  PURE extraction of the factor-counting rules that lived inline in
//  GET /api/risk-center. The CANONICAL ENGINE (computeRisk in
//  lib/metrics/riskMetrics) is untouched — this module only derives
//  the SAME RiskInput counts the route always derived, from the SAME
//  scope-filtered tables, under the SAME month-attribution rules.
//  There is still exactly ONE risk formula and ONE counting rule-set:
//  the route and the new trend/trace endpoints now share THIS module
//  instead of each holding a private copy.
//
//  TRACEABILITY (Phase 3 §6.4): every factor carries the record ids
//  that produced its count, so any reported risk score can be traced
//  to its supporting source records (follow-ups, deductions,
//  complaints, CAPA cases, attendance results).
//
//  Extraction parity guarantees (mirrored verbatim from the route):
//    • month attribution uses each table's OWN stored date fields
//      (attendance.date, qualityDeductions month/date, hrDeductions
//      month/deductionDate, followUps.date, complaints.createdAt,
//      capaCases.createdAt) with YYYY-MM / DD/MM/YYYY / MM/YYYY
//      shape tolerance;
//    • §WORKFLOW — only EFFECTIVE quality deductions count
//      (isEffectiveDeduction);
//    • follow-up activity: open = open/under_follow_up/under_review,
//      high/critical by priorityLevel, repeated = same type within
//      the 30-day window ending at `thirtyDaysAgoStr` reference;
//    • complaints: canonical isOpenComplaintStatus, direct link only;
//    • CAPA: canonical isTerminalCAPA / isOverdueCAPA / priority /
//      reopened, via employeeId + relatedEmployeeIds.
// ══════════════════════════════════════════════════════════════

import { isOpenComplaintStatus } from '@/lib/complaints/complaint-status';
import { isEffectiveDeduction } from '@/lib/quality-deductions/domain';
import {
  computeRisk,
  isOverdueCAPA,
  isTerminalCAPA,
  type RiskInput,
  type RiskResult,
} from '@/lib/metrics';

// ─────────────────────────────────────────────────────────────
//  Input tables (already employee-scope filtered by the caller)
// ─────────────────────────────────────────────────────────────

/** Loose record shapes — RTDB rows read as-is, no fabrication. */
export interface RiskSourceTables {
  attendance: ReadonlyArray<Record<string, any>>;
  qualityDeductions: ReadonlyArray<Record<string, any>>;
  hrDeductions: ReadonlyArray<Record<string, any>>;
  followUps: ReadonlyArray<Record<string, any>>;
  complaints: ReadonlyArray<Record<string, any>>;
  capaCases: ReadonlyArray<Record<string, any>>;
}

/** Identity resolver — the route's §IDENTITY dedupe (code/name key). */
export type IdentityKeyOf = (employeeId: string | null | undefined) => string | null;

/** The record ids behind each canonical factor (traceability). */
export interface RiskFactorRecords {
  delay: string[];
  absence: string[];
  quality: string[];
  hr: string[];
  openFollowUp: string[];
  highPriorityFollowUp: string[];
  criticalFollowUp: string[];
  complaint: string[];
  repeatedIssue: string[];
  openCapa: string[];
  overdueCapa: string[];
  criticalCapa: string[];
  reopenedCapa: string[];
}

function emptyFactorRecords(): RiskFactorRecords {
  return {
    delay: [],
    absence: [],
    quality: [],
    hr: [],
    openFollowUp: [],
    highPriorityFollowUp: [],
    criticalFollowUp: [],
    complaint: [],
    repeatedIssue: [],
    openCapa: [],
    overdueCapa: [],
    criticalCapa: [],
    reopenedCapa: [],
  };
}

/** Per-identity factor bundle: canonical counts + source record ids. */
export interface EmployeeRiskFactors {
  input: RiskInput;
  records: RiskFactorRecords;
  /** Latest business-date across factor tables ('' when none). */
  lastActivity: string;
  /** Canonical result — computeRisk output, verbatim. */
  result: RiskResult;
  /** CAPA case ids linked to the employee (any status, for navigation). */
  capaIds: string[];
}

// ─────────────────────────────────────────────────────────────
//  Month attribution (route parity — each table's OWN fields)
// ─────────────────────────────────────────────────────────────

/**
 * A record belongs to the month when one of its stored date fields
 * falls inside it. Shapes tolerated verbatim from the route:
 * YYYY-MM* prefixes, DD/MM/YYYY display dates, MM/YYYY labels.
 */
export function recordInMonth(record: Record<string, any>, fields: readonly string[], monthKey: string): boolean {
  for (const field of fields) {
    const v = record[field];
    if (typeof v === 'string') {
      if (/^\d{4}-\d{2}/.test(v) && v.slice(0, 7) === monthKey) return true;
      const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v);
      if (m && `${m[3]}-${m[2]}` === monthKey) return true;
      const mm = /^(\d{2})\/(\d{4})$/.exec(v);
      if (mm && `${mm[2]}-${mm[1]}` === monthKey) return true;
    }
  }
  return false;
}

/** The per-table attribution fields (route parity, single source now). */
export const RISK_MONTH_FIELDS = {
  attendance: ['date'],
  qualityDeductions: ['month', 'date'],
  hrDeductions: ['month', 'deductionDate'],
  followUps: ['date'],
  complaints: ['createdAt'],
  capaCases: ['createdAt'],
} as const;

function tablesForMonth(tables: RiskSourceTables, monthKey: string | null): RiskSourceTables {
  if (monthKey === null) return tables;
  return {
    attendance: tables.attendance.filter((r) => recordInMonth(r, RISK_MONTH_FIELDS.attendance, monthKey)),
    qualityDeductions: tables.qualityDeductions.filter((r) => recordInMonth(r, RISK_MONTH_FIELDS.qualityDeductions, monthKey)),
    hrDeductions: tables.hrDeductions.filter((r) => recordInMonth(r, RISK_MONTH_FIELDS.hrDeductions, monthKey)),
    followUps: tables.followUps.filter((r) => recordInMonth(r, RISK_MONTH_FIELDS.followUps, monthKey)),
    complaints: tables.complaints.filter((r) => recordInMonth(r, RISK_MONTH_FIELDS.complaints, monthKey)),
    capaCases: tables.capaCases.filter((r) => recordInMonth(r, RISK_MONTH_FIELDS.capaCases, monthKey)),
  };
}

// ─────────────────────────────────────────────────────────────
//  Factor counting — the ONE shared implementation
// ─────────────────────────────────────────────────────────────

export interface BuildFactorsOptions {
  /** null = rolling (all history); 'YYYY-MM' = month-attributed mode. */
  monthKey: string | null;
  now: Date;
  /** Pre-computed 30-day lower bound (YYYY-MM-DD) for the repeated rule. */
  thirtyDaysAgoStr: string;
}

/**
 * Build per-identity factor bundles (counts + trace ids) from the
 * scope-filtered tables. Mirrors the route's counting loops exactly;
 * the only addition is collecting the record ids per factor.
 */
export function buildRiskFactors(
  tables: RiskSourceTables,
  identityOf: IdentityKeyOf,
  options: BuildFactorsOptions,
): Map<string, EmployeeRiskFactors> {
  const scoped = tablesForMonth(tables, options.monthKey);

  const byIdentity = new Map<string, {
    input: RiskInput;
    records: RiskFactorRecords;
    lastActivity: string;
    capaIds: Set<string>;
  }>();

  const bundleOf = (key: string) => {
    let b = byIdentity.get(key);
    if (!b) {
      b = {
        input: {
          delayCount: 0, absenceCount: 0, qualityCount: 0, hrCount: 0,
          openFollowUpCount: 0, highPriorityFollowUpCount: 0, criticalFollowUpCount: 0,
          openComplaintCount: 0, repeatedIssueCount: 0,
          openCapaCount: 0, overdueCapaCount: 0, criticalCapaCount: 0, reopenedCapaCount: 0,
        },
        records: emptyFactorRecords(),
        lastActivity: '',
        capaIds: new Set<string>(),
      };
      byIdentity.set(key, b);
    }
    return b;
  };

  // ── Attendance: delay/absence counters + last date ──
  for (const r of scoped.attendance) {
    const key = identityOf(r.employeeId);
    if (!key) continue;
    const b = bundleOf(key);
    if (r.status === 'late') { b.input.delayCount += 1; b.records.delay.push(String(r.id ?? '')); }
    if (r.status === 'absent') { b.input.absenceCount += 1; b.records.absence.push(String(r.id ?? '')); }
    if (r.date > b.lastActivity) b.lastActivity = r.date;
  }

  // ── Quality deductions (§WORKFLOW — effective only, caller-filtered) ──
  for (const q of scoped.qualityDeductions) {
    const key = identityOf(q.employeeId);
    if (!key) continue;
    const b = bundleOf(key);
    b.input.qualityCount += 1;
    b.records.quality.push(String(q.id ?? ''));
  }

  // ── HR deductions ──
  for (const h of scoped.hrDeductions) {
    const key = identityOf(h.employeeId);
    if (!key) continue;
    const b = bundleOf(key);
    b.input.hrCount += 1;
    b.records.hr.push(String(h.id ?? ''));
  }

  // ── Follow-ups: open/high/critical + repeated (30-day same-type) ──
  for (const f of scoped.followUps) {
    const key = identityOf(f.employeeId);
    if (!key) continue;
    const b = bundleOf(key);
    if (f.status === 'open' || f.status === 'under_follow_up' || f.status === 'under_review') {
      b.input.openFollowUpCount += 1;
      b.records.openFollowUp.push(String(f.id ?? ''));
    }
    if (f.priorityLevel === 'high') {
      b.input.highPriorityFollowUpCount += 1;
      b.records.highPriorityFollowUp.push(String(f.id ?? ''));
    }
    if (f.priorityLevel === 'critical') {
      b.input.criticalFollowUpCount += 1;
      b.records.criticalFollowUp.push(String(f.id ?? ''));
    }
    // Repeated: same type within the 30-day window (route parity —
    // the window reference is the caller's thirtyDaysAgoStr, whether
    // or not a month attribution is active).
    const recentSameType = scoped.followUps.filter(
      (other) =>
        other.employeeId === f.employeeId &&
        other.followUpType === f.followUpType &&
        other.date >= options.thirtyDaysAgoStr &&
        other.id !== f.id,
    );
    if (recentSameType.length > 0 && b.records.repeatedIssue.length === 0) {
      // Route parity: repeated is a 0/1 flag per identity; the trace
      // carries BOTH contributing record ids when first detected.
      b.input.repeatedIssueCount = 1;
      b.records.repeatedIssue.push(String(f.id ?? ''), ...recentSameType.map((o) => String(o.id ?? '')));
    }
    if (f.date > b.lastActivity) b.lastActivity = f.date;
  }

  // ── Complaints (canonical open predicate; direct link only) ──
  for (const c of scoped.complaints) {
    if (!c.employeeId) continue;
    const key = identityOf(c.employeeId);
    if (!key) continue;
    const b = bundleOf(key);
    if (isOpenComplaintStatus(c.status)) {
      b.input.openComplaintCount += 1;
      b.records.complaint.push(String(c.id ?? ''));
    }
    if ((c.createdAt || '') > b.lastActivity) b.lastActivity = c.createdAt || '';
  }

  // ── CAPA (canonical terminal/overdue rules; primary + indirect) ──
  for (const c of scoped.capaCases) {
    const linkedIds: string[] = [];
    if (c.employeeId) linkedIds.push(c.employeeId);
    if (c.relatedEmployeeIds && Array.isArray(c.relatedEmployeeIds)) {
      linkedIds.push(...c.relatedEmployeeIds);
    }
    const terminal = isTerminalCAPA(c);
    for (const eid of linkedIds) {
      const key = identityOf(eid);
      if (!key) continue;
      const b = bundleOf(key);
      if (!terminal) {
        b.input.openCapaCount += 1;
        b.records.openCapa.push(String(c.id ?? ''));
        if (isOverdueCAPA(c, options.now)) {
          b.input.overdueCapaCount += 1;
          b.records.overdueCapa.push(String(c.id ?? ''));
        }
        if (c.priority === 'critical') {
          b.input.criticalCapaCount += 1;
          b.records.criticalCapa.push(String(c.id ?? ''));
        }
        if (c.status === 'reopened') {
          b.input.reopenedCapaCount += 1;
          b.records.reopenedCapa.push(String(c.id ?? ''));
        }
      }
      if (!b.capaIds.has(c.id)) b.capaIds.add(c.id);
      if ((c.updatedAt || c.createdAt || '') > b.lastActivity) {
        b.lastActivity = c.updatedAt || c.createdAt || '';
      }
    }
  }

  // ── Canonical engine over the collected counts ──
  const out = new Map<string, EmployeeRiskFactors>();
  for (const [key, b] of byIdentity) {
    out.set(key, {
      input: b.input,
      records: b.records,
      lastActivity: b.lastActivity,
      result: computeRisk(b.input),
      capaIds: [...b.capaIds],
    });
  }
  return out;
}

/** ISO YYYY-MM-DD of 30 days before `now` (route parity helper). */
export function thirtyDaysAgoKey(now: Date): string {
  const d = new Date(now);
  d.setDate(d.getDate() - 30);
  return d.toISOString().split('T')[0];
}
