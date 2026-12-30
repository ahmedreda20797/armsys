// ══════════════════════════════════════════════════════════════
//  Report population — the lifecycle + eligibility gate for reports
//
//  ONE resolution per execution (the unified run route calls this
//  once and hands the result to the runner), built on the SAME pure
//  resolver the Risk Center and Executive Insights use (§1.3):
//
//    mode        current (period = the current month) → active
//                employees only; historical → everyone the
//                employment ledger employed within the period
//                (archive-month inclusion; legacy rows without a
//                reliable date are included and DISCLOSED).
//    eligibility 'not_subject' employees are excluded from ordinary
//                assessment populations unless the caller presents
//                an authorized override (§1.2/§5 — the route checks
//                the permission; this module only consumes the flag).
//
//  The result is the SINGLE source of truth a runner narrows with the
//  request's own selection (employeeIds / department / team / search
//  through applyEmployeeScope) — rows, aggregates and exports all
//  derive from it; nothing computes over a larger population (§4E).
// ══════════════════════════════════════════════════════════════

import { getAll, TTL } from '@/lib/db';
import {
  resolvePopulation,
  type PopulationExclusionReason,
} from '@/lib/organization/population';
import {
  loadEmploymentEventIndex,
  monthRangeOf,
} from '@/lib/organization/population-server';
import type { ResolvedReportRequest } from './scope';

export interface ReportPopulationEntry {
  id: string;
  name: string | null;
  code: string | null;
}

export interface ReportPopulationExclusion extends ReportPopulationEntry {
  reason: PopulationExclusionReason;
}

/** Summary counts for the pre-print configuration summary (§4C). */
export interface ReportPopulationSummary {
  mode: 'current' | 'historical';
  /** Inclusive day range the lifecycle was resolved against. */
  period: { startDay: string; endDay: string } | null;
  /** Everyone in the ORIGINAL authorized input (pre-lifecycle). */
  total: number;
  eligible: number;
  excludedByLifecycle: number;
  excludedByClassification: number;
  /** Lifecycle verdicts resting on an undocumented date (§1.3 legacy rule). */
  uncertain: number;
}

export interface ReportPopulation {
  summary: ReportPopulationSummary;
  /** Eligible employee identities — the population every row derives from. */
  eligible: ReportPopulationEntry[];
  /** O(1) membership for runner filtering. */
  eligibleIds: ReadonlySet<string>;
  /** Excluded identities + reasons (authorized viewers only — the route gates). */
  excluded: ReportPopulationExclusion[];
}

/**
 * Resolve the population for one report execution. `resolved` must
 * already be the VALIDATED request (resolveReportRequest). Never
 * throws — a ledger read failure degrades to status-based resolution.
 */
/**
 * The PURE period/mode derivation behind a report population:
 * a single-month period equal to the current month is CURRENT
 * (active employees only); past months, multi-month windows and
 * date ranges are HISTORICAL (the employment ledger decides).
 */
export function reportPeriodContext(
  resolved: Pick<ResolvedReportRequest, 'period'>,
  now: Date,
): { mode: 'current' | 'historical'; period: { startDay: string; endDay: string } | null } {
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const monthKeys = resolved.period.monthKeys;

  let period: { startDay: string; endDay: string } | null = null;
  let mode: 'current' | 'historical' = 'current';
  if (monthKeys && monthKeys.length > 0) {
    const sorted = [...monthKeys].sort();
    if (sorted.length === 1 && sorted[0] === currentMonth) {
      mode = 'current';
    } else {
      mode = 'historical';
      const first = monthRangeOf(sorted[0]);
      const last = monthRangeOf(sorted[sorted.length - 1]);
      if (first && last) period = { startDay: first.startDay, endDay: last.endDay };
    }
  } else if (resolved.period.range) {
    mode = 'historical';
    period = { startDay: resolved.period.range.fromDate, endDay: resolved.period.range.toDate };
  }
  return { mode, period };
}

export async function resolveReportPopulation(
  resolved: ResolvedReportRequest,
  options: { now: Date; includeNotSubject?: boolean },
): Promise<ReportPopulation> {
  const { mode, period } = reportPeriodContext(resolved, options.now);

  const [employees, events] = await Promise.all([
    getAll<{ id: string; name?: unknown; code?: unknown; status?: unknown; assessmentClassification?: unknown; createdAt?: string | null; archivedAt?: string | null }>('employees', TTL.MEDIUM),
    loadEmploymentEventIndex(),
  ]);

  const population = resolvePopulation(employees, events, {
    mode,
    period: period ?? undefined,
    includeNotSubject: options.includeNotSubject ?? false,
    // Historical fallback: preserve history, disclose the uncertainty
    // (the approved legacy rule); current mode never shows departed
    // people.
    uncertainFallback: mode === 'historical' ? 'include' : 'exclude',
  });

  const entryOf = (row: { id: string; name?: unknown; code?: unknown }): ReportPopulationEntry => ({
    id: row.id,
    name: typeof row.name === 'string' ? row.name : null,
    code: typeof row.code === 'string' ? row.code : null,
  });

  return {
    summary: {
      mode,
      period,
      total: population.summary.total,
      eligible: population.summary.eligible,
      excludedByLifecycle: population.summary.excludedByLifecycle,
      excludedByClassification: population.summary.excludedByClassification,
      uncertain: population.summary.uncertain,
    },
    eligible: population.eligible.map(entryOf),
    eligibleIds: population.eligibleIds,
    excluded: population.excluded.map((x) => ({ ...entryOf(x.employee), reason: x.reason })),
  };
}

/** Arabic labels for the exclusion reasons (pre-print summary). */
export const POPULATION_EXCLUSION_AR: Record<PopulationExclusionReason, string> = {
  ARCHIVED: 'مؤرشف (خارج فترة التوظيف)',
  INACTIVE: 'غير نشط',
  NOT_EMPLOYED_IN_PERIOD: 'لم يكن موظفاً خلال فترة التقرير',
  NOT_SUBJECT_TO_ASSESSMENT: 'غير خاضع للتقييم (تصنيف صريح)',
  EMPLOYMENT_UNCERTAIN: 'فترة توظيف غير محددة التاريخ',
};
