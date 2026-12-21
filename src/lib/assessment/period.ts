// ══════════════════════════════════════════════════════════════
//  Phase 3D — Assessment Period & Temporal Intelligence (§3).
//
//  PURE module — no DB access, no AI. The assessment period is an
//  EXPLICIT, PERSISTED selection made before an assessment is created:
//    • current month (default, editable)
//    • previous month
//    • last 3 / 6 / 12 months
//    • custom month range (from..to — validated, bounded)
//    • complete historical record (unbounded — collectors disclose
//      the window actually covered)
//
//  Doctrine:
//    • month keys are 'YYYY-MM'; windows are inclusive month lists;
//    • custom ranges are HARD-BOUNDED (MAX_PERIOD_MONTHS) — a range
//      beyond the bound is a caller error, never silently clipped;
//    • 'full_history' carries an EMPTY month list = "no month filter";
//      every consumer discloses the months it actually saw;
//    • the previous-equivalent period has the SAME LENGTH immediately
//      before the window — comparisons never mix incompatible spans;
//    • record→month attribution uses each table's OWN date fields
//      with the SAME shape tolerance as risk-intelligence (YYYY-MM*,
//      DD/MM/YYYY, MM/YYYY) — one shared rule, no per-module variants.
// ══════════════════════════════════════════════════════════════

export const PERIOD_KINDS = [
  'month',
  'previous_month',
  'last_3_months',
  'last_6_months',
  'last_12_months',
  'custom_range',
  'full_history',
] as const;

export type AssessmentPeriodKind = (typeof PERIOD_KINDS)[number];

/** Hard cap for materialized month windows (bounded collection). */
export const MAX_PERIOD_MONTHS = 24;
/** Hard cap for full-history materialization (disclosed, not silent). */
export const MAX_FULL_HISTORY_MONTHS = 60;

export interface AssessmentPeriod {
  kind: AssessmentPeriodKind;
  /** inclusive window start 'YYYY-MM' ('0000-00' marker is never used —
   *  full_history keeps the kind marker and an empty month list). */
  fromMonth: string;
  /** inclusive window end 'YYYY-MM'. */
  toMonth: string;
  /** ascending month keys actually covered ([] = full history — unbounded). */
  months: string[];
  /** persisted machine label — 'YYYY-MM' for a single month, else 'from..to'. */
  label: string;
}

export class PeriodError extends Error {
  constructor(message: string, public readonly errorKey: string) {
    super(message);
  }
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isMonthKey(value: unknown): value is string {
  return typeof value === 'string' && MONTH_RE.test(value);
}

export function currentMonthKey(now: Date = new Date()): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Shift a 'YYYY-MM' key by whole months (delta may be negative). */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const total = (y * 12 + (m - 1)) + delta;
  const ny = Math.floor(total / 12);
  const nm = (total % 12 + 12) % 12;
  return `${ny}-${String(nm + 1).padStart(2, '0')}`;
}

/** Inclusive ascending month list, bounded by `maxMonths`. */
export function monthRange(fromMonth: string, toMonth: string, maxMonths = MAX_PERIOD_MONTHS): string[] {
  if (toMonth < fromMonth) return [];
  const months: string[] = [];
  let cursor = fromMonth;
  while (cursor <= toMonth && months.length < maxMonths) {
    months.push(cursor);
    cursor = shiftMonth(cursor, 1);
  }
  return months;
}

function monthsBetween(fromMonth: string, toMonth: string): number {
  const [fy, fm] = fromMonth.split('-').map(Number);
  const [ty, tm] = toMonth.split('-').map(Number);
  return (ty * 12 + tm) - (fy * 12 + fm) + 1;
}

export interface ResolvePeriodInput {
  kind: AssessmentPeriodKind;
  /** anchor month for month/previous_month/last_N kinds (default: now). */
  anchorMonth?: string | null;
  /** custom_range bounds (also the anchor override for 'month'). */
  fromMonth?: string | null;
  toMonth?: string | null;
  now?: Date;
}

/**
 * Resolve the canonical period from an explicit selection. Throws a
 * PeriodError for invalid input — the route maps it to 400. The result
 * is deterministic and testable.
 */
export function resolveAssessmentPeriod(input: ResolvePeriodInput): AssessmentPeriod {
  const now = input.now ?? new Date();
  const anchor = input.anchorMonth && isMonthKey(input.anchorMonth)
    ? input.anchorMonth
    : (input.toMonth && isMonthKey(input.toMonth) ? input.toMonth : currentMonthKey(now));

  switch (input.kind) {
    case 'month': {
      const m = input.fromMonth && isMonthKey(input.fromMonth) ? input.fromMonth : anchor;
      return { kind: 'month', fromMonth: m, toMonth: m, months: [m], label: m };
    }
    case 'previous_month': {
      const m = shiftMonth(anchor, -1);
      return { kind: 'previous_month', fromMonth: m, toMonth: m, months: [m], label: m };
    }
    case 'last_3_months':
    case 'last_6_months':
    case 'last_12_months': {
      const n = input.kind === 'last_3_months' ? 3 : input.kind === 'last_6_months' ? 6 : 12;
      const from = shiftMonth(anchor, -(n - 1));
      return {
        kind: input.kind,
        fromMonth: from,
        toMonth: anchor,
        months: monthRange(from, anchor),
        label: `${from}..${anchor}`,
      };
    }
    case 'custom_range': {
      const from = input.fromMonth;
      const to = input.toMonth ?? input.anchorMonth;
      if (!from || !isMonthKey(from) || !to || !isMonthKey(to)) {
        throw new PeriodError('النطاق المخصص يحتاج شهر بداية ونهاية صالحين (YYYY-MM).', 'PERIOD_RANGE_INVALID');
      }
      if (to < from) {
        throw new PeriodError('شهر نهاية النطاق يجب أن يكون بعد شهر البداية.', 'PERIOD_RANGE_REVERSED');
      }
      if (monthsBetween(from, to) > MAX_PERIOD_MONTHS) {
        throw new PeriodError(`النطاق المخصص يتجاوز ${MAX_PERIOD_MONTHS} شهراً — قسّم الفترة إلى نطاقات أصغر.`, 'PERIOD_RANGE_TOO_LARGE');
      }
      return { kind: 'custom_range', fromMonth: from, toMonth: to, months: monthRange(from, to), label: `${from}..${to}` };
    }
    case 'full_history':
      // Unbounded by design — collectors disclose the window they saw.
      return { kind: 'full_history', fromMonth: '', toMonth: '', months: [], label: 'full-history' };
    default:
      throw new PeriodError('نوع فترة تقييم غير معروف.', 'PERIOD_KIND_INVALID');
  }
}

/**
 * The previous EQUIVALENT period — same length immediately before the
 * window (month → previous month; last 6 → the 6 months before it;
 * full history → null, no compatible equivalent exists).
 */
export function previousEquivalentPeriod(period: AssessmentPeriod): AssessmentPeriod | null {
  if (period.kind === 'full_history' || period.months.length === 0) return null;
  const length = period.months.length;
  const to = shiftMonth(period.fromMonth, -1);
  const from = shiftMonth(to, -(length - 1));
  return { kind: 'custom_range', fromMonth: from, toMonth: to, months: monthRange(from, to), label: `${from}..${to}` };
}

/** Backward-compatible normalization: legacy assessments carry only
 *  `periodLabel` ('YYYY-MM'). Derive a month-kind period from it —
 *  never rewrite history, never guess beyond what is stored. */
export function normalizeAssessmentPeriod(
  period: AssessmentPeriod | null | undefined,
  periodLabel: string,
): AssessmentPeriod {
  if (period && period.kind && Array.isArray(period.months)) return period;
  if (isMonthKey(periodLabel)) {
    return { kind: 'month', fromMonth: periodLabel, toMonth: periodLabel, months: [periodLabel], label: periodLabel };
  }
  // Non-month legacy labels (free text) — full-history semantics with
  // the stored label preserved verbatim for display.
  return { kind: 'full_history', fromMonth: '', toMonth: '', months: [], label: periodLabel || 'full-history' };
}

// ── Record → month attribution (route/risk parity, ONE rule) ────

/**
 * Extract the attribution month of a record from the FIRST date-like
 * field that carries one. Shape tolerance matches
 * risk-intelligence/recordInMonth exactly (YYYY-MM*, DD/MM/YYYY,
 * MM/YYYY) so period filtering and the risk engine can never disagree
 * about which month a record belongs to.
 */
export function monthKeyOfRecord(record: Record<string, unknown>, fields: readonly string[]): string | null {
  for (const field of fields) {
    const v = record[field];
    if (typeof v === 'string') {
      if (/^\d{4}-\d{2}/.test(v)) return v.slice(0, 7);
      const dmy = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v);
      if (dmy) return `${dmy[3]}-${dmy[2]}`;
      const my = /^(\d{2})\/(\d{4})$/.exec(v);
      if (my) return `${my[2]}-${my[1]}`;
    }
  }
  return null;
}

/**
 * Does the record's attribution month fall INSIDE the period?
 * full_history (empty months) matches every attributed record; records
 * with NO attributable month never match a bounded period (they are
 * reported as unattributed by the collector, never silently counted).
 */
export function recordInPeriod(
  record: Record<string, unknown>,
  fields: readonly string[],
  period: AssessmentPeriod,
): boolean {
  if (period.months.length === 0) return true;
  const m = monthKeyOfRecord(record, fields);
  return m !== null && period.months.includes(m);
}

/**
 * Period-bound vs contextual classification (§3 temporal rules) —
 * the ONE mapping every collector reads. Period-bound records are
 * filtered to the selected window by their event dates; contextual
 * records are loaded regardless of the window (they describe the
 * subject, not events in it).
 */
export type PeriodClassification = 'PERIOD_BOUND' | 'CONTEXTUAL';

export function periodClassificationOf(sourceKey: string): PeriodClassification {
  const CONTEXTUAL = new Set(['profile', 'org_history', 'job_description', 'prior_assessments', 'standards']);
  return CONTEXTUAL.has(sourceKey) ? 'CONTEXTUAL' : 'PERIOD_BOUND';
}

/** Per-table attribution fields (route parity with RISK_MONTH_FIELDS). */
export const PERIOD_MONTH_FIELDS = {
  attendance: ['date'],
  attendanceResults: ['month'],
  qualityObservations: ['observationDate', 'month'],
  qualityDeductions: ['month', 'date'],
  hrDeductions: ['month', 'deductionDate'],
  followUps: ['date'],
  complaints: ['createdAt'],
  capaCases: ['createdAt'],
  travelDeals: ['dealClosedAt', 'departureDate'],
  complianceAssessments: ['createdAt'],
} as const;
