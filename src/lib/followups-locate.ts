// ══════════════════════════════════════════════════════════════
//  Follow-ups deep-link LOCATE — resolve a record's period + the
//  filters that would hide it
//  (§UNIFIED-NOTIFICATIONS-FINAL · Improvement 3)
//
//  A follow-up linked from a centralized surface (Home queue, the
//  notification center, global search, a timeline) may belong to a
//  month other than the page's selected period. Record lookup on
//  /api/follow-ups is PERIOD-BOUNDED (the 50-record pagination
//  contract), so the highlight could never resolve for cross-month
//  records. The fix is targeted:
//
//    1. GET /api/follow-ups/locate?id=… answers, for ONE record inside
//       the CALLER'S AUTHORIZED SCOPE: its month (from the canonical
//       `date`) + the few fields the page's server filters test.
//       Scope still applies — an out-of-scope or unknown record is
//       `found: false` with no fields (no existence leak, no payload
//       expansion: the list API is untouched and stays paginated).
//    2. planFollowUpsLocateAdoption (BELOW, pure) turns that answer
//       into the smallest client change: adopt the record's month,
//       and clear ONLY what would exclude the record — the active
//       status/type/priority/department/search filters via the same
//       field comparisons the server applies, overdue/dueToday via the
//       SAME canonical predicates the server uses, and a custom date
//       range that does not contain the record (a range overrides the
//       month in the list request).
//
//  Year boundaries are inherent (the month key is "YYYY-MM"); invalid
//  or missing dates resolve to month:null and the client gives up
//  quietly instead of navigating somewhere wrong.
// ══════════════════════════════════════════════════════════════

import { isDueToday, isOverdueFollowUp } from '@/lib/metrics/followUpMetrics';
import { isValidMonthKey } from '@/lib/month-utils';
import type { FollowUpLike } from '@/lib/metrics/followUpMetrics';

export interface FollowUpsLocateRecord {
  /** Canonical day key "YYYY-MM-DD" — what a custom date range tests. */
  date?: string | null;
  status?: string | null;
  followUpType?: string | null;
  priorityLevel?: string | null;
  department?: string | null;
  employeeId?: string | null;
  subject?: string | null;
  detailedDescription?: string | null;
  employeeName?: string | null;
  nextFollowUpDate?: string | null;
}

export interface FollowUpsLocateResponse {
  found: boolean;
  id: string;
  /** "YYYY-MM" of the record's canonical `date` — null when unusable. */
  month?: string | null;
  record?: FollowUpsLocateRecord | null;
}

/** The page's server-side filters (the same shape useFollowUpsList sends). */
export interface FollowUpsActiveFilters {
  status: string;
  type: string;
  priority: string;
  department: string;
  q: string;
  overdue: boolean;
  dueToday: boolean;
}

/** The page's custom date window, when one is active. */
export interface FollowUpsActiveRange {
  start?: string | null;
  end?: string | null;
}

export interface FollowUpsLocatePlan {
  /** Switch the page to this month ("YYYY-MM"); null = keep the current one. */
  adoptMonth: string | null;
  /** Which active filters would EXCLUDE the record — clear exactly these. */
  clear: {
    status: boolean;
    type: boolean;
    priority: boolean;
    department: boolean;
    q: boolean;
    overdue: boolean;
    dueToday: boolean;
  };
  /**
   * The custom date range does not hold the record (or would override
   * an adopted month — a range wins over the month in the list request).
   */
  clearRange: boolean;
  /** False when there is nothing the page can do to surface the record. */
  resolvable: boolean;
}

const CLEAR_NONE: FollowUpsLocatePlan['clear'] = {
  status: false, type: false, priority: false, department: false, q: false, overdue: false, dueToday: false,
};

/**
 * Does the record fall inside a custom date range? Mirrors the server:
 * `date >= startDate` and `date <= endDate` (day-key string comparison);
 * an absent bound is open. A missing record date is never "in range".
 */
function recordInRange(record: FollowUpsLocateRecord, range: FollowUpsActiveRange | null): boolean {
  const start = range?.start || '';
  const end = range?.end || '';
  if (!start && !end) return true;
  const date = typeof record.date === 'string' ? record.date : '';
  if (!date) return false;
  return (!start || date >= start) && (!end || date <= end);
}

/**
 * Would the record survive the page's active server filters?
 * The comparisons mirror GET /api/follow-ups exactly: select filters
 * are equality against 'all' = no filter; `q` matches the SAME four
 * text fields the server searches; overdue/dueToday run through the
 * CANONICAL predicates (never re-implemented here).
 */
export function recordSurvivesFollowUpsFilters(
  record: FollowUpsLocateRecord,
  filters: FollowUpsActiveFilters,
): FollowUpsLocatePlan['clear'] {
  const q = (filters.q ?? '').trim().toLowerCase();
  const haystack = [record.subject, record.detailedDescription, record.employeeName, record.employeeId]
    .map((v) => String(v ?? '').toLowerCase());
  const like = record as unknown as FollowUpLike;
  return {
    status: filters.status !== 'all' && (record.status ?? '') !== filters.status,
    type: filters.type !== 'all' && (record.followUpType ?? '') !== filters.type,
    priority: filters.priority !== 'all' && (record.priorityLevel ?? '') !== filters.priority,
    department: filters.department !== 'all' && (record.department ?? '') !== filters.department,
    q: q !== '' && !haystack.some((h) => h.includes(q)),
    overdue: filters.overdue && !isOverdueFollowUp(like),
    dueToday: filters.dueToday && !isDueToday(like),
  };
}

/**
 * The adoption plan for one locate answer. Pure: same inputs → same
 * plan, so the page can never loop (it applies a plan at most once per
 * highlight intent and the plan is idempotent).
 */
export function planFollowUpsLocateAdoption(
  locate: FollowUpsLocateResponse,
  currentMonth: string,
  filters: FollowUpsActiveFilters,
  range: FollowUpsActiveRange | null = null,
): FollowUpsLocatePlan {
  if (!locate.found || !locate.record) {
    return { adoptMonth: null, clear: { ...CLEAR_NONE }, clearRange: false, resolvable: false };
  }
  const clear = recordSurvivesFollowUpsFilters(locate.record, filters);
  const month = isValidMonthKey(locate.month) ? locate.month : null;
  const adoptMonth = month && month !== currentMonth ? month : null;
  // A custom range overrides the month in the list request, so it is
  // cleared when the record's month must be adopted, or when the range
  // simply does not contain the record. A range that DOES contain the
  // record is preserved (never cleared blindly). Only for a usable month —
  // an unusable date must not wipe the user's range for nothing.
  const rangeActive = Boolean(range?.start || range?.end);
  const clearRange = rangeActive && month !== null
    && (Boolean(adoptMonth) || !recordInRange(locate.record, range));
  return {
    adoptMonth,
    clear,
    clearRange,
    // "The page has something to do" — adopt a month, drop a blocking
    // range, or clear a filter. Otherwise it is a no-op (the containing-
    // page locate should have found the record; the client gives up).
    resolvable: Boolean(adoptMonth) || clearRange || Object.values(clear).some(Boolean),
  };
}
