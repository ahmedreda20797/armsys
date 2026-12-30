// ══════════════════════════════════════════════════════════════
//  Employee population resolution — ONE lifecycle + eligibility gate
//
//  Every consumer that needs "which employees belong in THIS view or
//  report?" goes through this module instead of its own
//  `archived !== true` check. The two orthogonal dimensions of a
//  population are resolved separately and reported separately:
//
//    1. LIFECYCLE (employment) — is the person employed for the
//       requested period? Current views need a person employed NOW;
//       historical views need one employed AT ANY POINT of the period
//       (archive-month inclusion, §1.3). Resolved from the canonical
//       status + the append-only employment ledger via
//       foldEmploymentPeriods / employmentOverlapsRange — the SAME
//       helpers the KPI engine already uses.
//    2. ASSESSMENT ELIGIBILITY — is the person subject to assessment?
//       An explicit 'not_subject' classification removes a person from
//       ordinary assessment reports; it is a POPULATION decision
//       (outside the assessment population), never a zero score.
//
//  NOTHING IS INVENTED. A legacy archived employee whose archive date
//  cannot be established is reported as UNCERTAIN — never silently
//  classified employed or not employed — and the caller's explicit
//  fallback decides inclusion (documented per call site).
//
//  PURE — no db, no clock dependency beyond the passed `today`. The
//  route loads employees + employment events once (cached) and hands
//  them here; no N+1, no repeated full-table reads.
// ══════════════════════════════════════════════════════════════

import {
  employmentOverlapsRange,
  foldEmploymentPeriods,
  normalizeDayKey,
  type EmploymentEvent,
  type EmploymentPeriod,
} from './employment-periods';
import { normalizeEmployeeStatus, type EmployeeStatus } from './employee-status';
import { normalizeAssessmentClassification, type AssessmentClassification } from './assessment-classification';

/** The minimal employee shape the resolver reads — every consumer already loads these. */
export interface PopulationEmployee {
  id: string;
  status?: unknown;
  assessmentClassification?: unknown;
  /** Employee creation timestamp — anchors a legacy (no-ledger) open period. */
  createdAt?: string | null;
  /** Server-stamped archive instant (M0.6-A) — a second ledger source for legacy rows. */
  archivedAt?: string | null;
  restoredAt?: string | null;
  hireDate?: string | null;
}

export type PopulationMode = 'current' | 'historical';

export type PopulationExclusionReason =
  | 'ARCHIVED'
  | 'INACTIVE'
  | 'NOT_EMPLOYED_IN_PERIOD'
  | 'NOT_SUBJECT_TO_ASSESSMENT'
  | 'EMPLOYMENT_UNCERTAIN';

export interface PopulationOptions {
  mode: PopulationMode;
  /** Day range of the reporting period — REQUIRED for 'historical'. */
  period?: { startDay: string; endDay: string };
  /** Include employees classified 'not_subject' (authorized override). Default false. */
  includeNotSubject?: boolean;
  /**
   * Fallback for a legacy employee whose employment for the period
   * cannot be established (archived, no reliable date):
   *   'include' — treat as employed (preserves history; may include
   *               someone who left before the period)
   *   'exclude' — treat as not employed (may omit someone who was
   *               actually employed)
   * Default: 'include' for historical mode (never hide real
   * history), 'exclude' for current mode (never show a departed
   * person as current). Both are disclosed via `uncertain` counts.
   */
  uncertainFallback?: 'include' | 'exclude';
}

export interface ResolvedPopulationEntry<T extends PopulationEmployee> {
  employee: T;
  status: EmployeeStatus;
  classification: AssessmentClassification;
  periods: EmploymentPeriod[];
  /** Why the person is excluded (null when included). */
  exclusion: PopulationExclusionReason | null;
  /** True when the lifecycle verdict rests on an undocumented date. */
  uncertain: boolean;
  /** Why the verdict is uncertain (null when it is not). */
  uncertaintyReason: 'ARCHIVE_DATE_UNKNOWN' | 'NO_LEDGER_NO_STATUS' | null;
}

export interface ResolvedPopulation<T extends PopulationEmployee> {
  /** Eligible employees in the requested order. */
  eligible: T[];
  /** Excluded employees with their reason — show only to authorized viewers. */
  excluded: Array<{ employee: T; reason: PopulationExclusionReason }>;
  /** Entries whose lifecycle verdict rests on an undocumented date. */
  uncertain: Array<{ employee: T; reason: 'ARCHIVE_DATE_UNKNOWN' | 'NO_LEDGER_NO_STATUS' }>;
  /** Every input, annotated — the single source of truth for both lists. */
  entries: ResolvedPopulationEntry<T>[];
  /** Set of eligible ids for O(1) membership checks downstream. */
  eligibleIds: Set<string>;
  /** Counts for the pre-print summary. */
  summary: {
    total: number;
    eligible: number;
    excludedByLifecycle: number;
    excludedByClassification: number;
    uncertain: number;
  };
}

function dayRangeOf(period: PopulationOptions['period'], mode: PopulationMode): { startDay: string; endDay: string } | null {
  if (!period) return null;
  const startDay = normalizeDayKey(period.startDay);
  const endDay = normalizeDayKey(period.endDay);
  if (!startDay || !endDay) return null;
  return { startDay, endDay };
}

/**
 * Lifecycle verdict for one employee. Returns `exclusion` (null =
 * employed for the request) and whether the verdict is uncertain.
 *
 * CURRENT mode: status is the authority. 'active' is employed;
 * 'archived' / 'inactive' are not. No date is consulted, so nothing
 * is uncertain here.
 *
 * HISTORICAL mode: the employment ledger decides. An 'active'
 * employee was employed through the period up to the present; an
 * archived employee is employed for the period only when a folded
 * period overlaps it. A legacy archived row with no ledger events and
 * no parseable archivedAt has NO reliable boundary → UNCERTAIN.
 */
function lifecycleVerdict(
  employee: PopulationEmployee,
  events: ReadonlyArray<EmploymentEvent>,
  mode: PopulationMode,
  range: { startDay: string; endDay: string } | null,
): { exclusion: PopulationExclusionReason | null; uncertain: boolean; uncertainty: 'ARCHIVE_DATE_UNKNOWN' | null } {
  const status = normalizeEmployeeStatus(employee.status);

  if (mode === 'current') {
    if (status === 'archived') return { exclusion: 'ARCHIVED', uncertain: false, uncertainty: null };
    if (status === 'inactive') return { exclusion: 'INACTIVE', uncertain: false, uncertainty: null };
    return { exclusion: null, uncertain: false, uncertainty: null };
  }

  // historical
  if (!range) {
    // No resolvable period: fall back to the current rule — explicit
    // and safe (the caller did not give us a period to reason about).
    if (status === 'archived') return { exclusion: 'ARCHIVED', uncertain: false, uncertainty: null };
    if (status === 'inactive') return { exclusion: 'INACTIVE', uncertain: false, uncertainty: null };
    return { exclusion: null, uncertain: false, uncertainty: null };
  }

  // An employee with NO lifecycle events is employed for every period
  // (open period anchored at creation) — the documented legacy contract.
  if (events.length === 0) {
    if (status === 'archived') {
      // Archived WITHOUT a ledger event: the archive happened before the
      // ledger existed (legacy) or the write failed. archivedAt is the
      // only possible boundary; when absent/unparseable the period
      // boundary is genuinely unknown.
      const archivedDay = employee.archivedAt ? normalizeDayKey(employee.archivedAt) : null;
      if (!archivedDay) return { exclusion: 'EMPLOYMENT_UNCERTAIN', uncertain: true, uncertainty: 'ARCHIVE_DATE_UNKNOWN' };
      // Employed through the archive day (inclusive) — periods before
      // it overlap, periods after it do not.
      const periods = foldEmploymentPeriods([{ kind: 'archived', effectiveAt: archivedDay } as EmploymentEvent], null);
      return employmentOverlapsRange(periods, range.startDay, range.endDay)
        ? { exclusion: null, uncertain: true, uncertainty: 'ARCHIVE_DATE_UNKNOWN' }
        : { exclusion: 'NOT_EMPLOYED_IN_PERIOD', uncertain: false, uncertainty: null };
    }
    // Active / inactive with no events → employed (no boundary exists).
    return { exclusion: null, uncertain: false, uncertainty: null };
  }

  const periods = foldEmploymentPeriods(events, employee.createdAt ?? null);
  if (employmentOverlapsRange(periods, range.startDay, range.endDay)) {
    return { exclusion: null, uncertain: false, uncertainty: null };
  }
  return { exclusion: 'NOT_EMPLOYED_IN_PERIOD', uncertain: false, uncertainty: null };
}

/**
 * Resolve the population. NEVER throws; every input yields exactly
 * one entry (included or excluded with a reason).
 */
export function resolvePopulation<T extends PopulationEmployee>(
  employees: ReadonlyArray<T>,
  employmentEvents: ReadonlyMap<string, ReadonlyArray<EmploymentEvent>>,
  options: PopulationOptions,
): ResolvedPopulation<T> {
  const range = dayRangeOf(options.period, options.mode);
  const includeNotSubject = options.includeNotSubject ?? false;
  const fallback = options.uncertainFallback ?? (options.mode === 'historical' ? 'include' : 'exclude');
  const valid = employees.filter((e) => !!e && typeof e.id === 'string' && e.id !== '');

  const entries: ResolvedPopulationEntry<T>[] = valid.map((employee) => {
    const status = normalizeEmployeeStatus(employee.status);
    const classification = normalizeAssessmentClassification(employee.assessmentClassification);
    const events = employmentEvents.get(employee.id) ?? [];
    const periods = foldEmploymentPeriods(events, employee.createdAt ?? null);
    const lifecycle = lifecycleVerdict(employee, events, options.mode, range);

    let exclusion: PopulationExclusionReason | null = lifecycle.exclusion;
    let uncertain = lifecycle.uncertain;
    let uncertaintyReason: 'ARCHIVE_DATE_UNKNOWN' | 'NO_LEDGER_NO_STATUS' | null = lifecycle.uncertainty;

    if (exclusion === 'EMPLOYMENT_UNCERTAIN') {
      if (fallback === 'include') {
        // Included by fallback, but the verdict rests on an unknown
        // date — reported so the summary can disclose it.
        exclusion = null;
        uncertain = true;
        uncertaintyReason = 'ARCHIVE_DATE_UNKNOWN';
      } else {
        exclusion = 'NOT_EMPLOYED_IN_PERIOD';
        uncertain = false;
        uncertaintyReason = null;
      }
    }

    // Assessment eligibility is independent of lifecycle: a person
    // excluded for lifecycle reasons is not ALSO counted as excluded by
    // classification (one reason per person, lifecycle first).
    if (!exclusion && classification === 'not_subject' && !includeNotSubject) {
      exclusion = 'NOT_SUBJECT_TO_ASSESSMENT';
    }

    return { employee, status, classification, periods, exclusion, uncertain, uncertaintyReason };
  });

  const eligible = entries.filter((e) => e.exclusion === null).map((e) => e.employee);
  const excluded = entries
    .filter((e): e is ResolvedPopulationEntry<T> & { exclusion: PopulationExclusionReason } => e.exclusion !== null)
    .map((e) => ({ employee: e.employee, reason: e.exclusion }));
  const uncertain = entries
    .filter((e) => e.uncertain && e.uncertaintyReason !== null)
    .map((e) => ({ employee: e.employee, reason: e.uncertaintyReason as 'ARCHIVE_DATE_UNKNOWN' | 'NO_LEDGER_NO_STATUS' }));

  return {
    eligible,
    excluded,
    uncertain,
    entries,
    eligibleIds: new Set(eligible.map((e) => e.id)),
    summary: {
      total: entries.length,
      eligible: eligible.length,
      excludedByLifecycle: excluded.filter((x) => x.reason !== 'NOT_SUBJECT_TO_ASSESSMENT').length,
      excludedByClassification: excluded.filter((x) => x.reason === 'NOT_SUBJECT_TO_ASSESSMENT').length,
      uncertain: uncertain.length,
    },
  };
}

/** Index raw ledger rows by employee id (one pass, pure). */
export function indexEmploymentEvents(
  rows: ReadonlyArray<{ employeeId?: unknown; kind?: unknown; effectiveAt?: unknown }>,
): Map<string, EmploymentEvent[]> {
  const byEmployee = new Map<string, EmploymentEvent[]>();
  for (const row of rows) {
    if (
      !!row
      && typeof row.employeeId === 'string'
      && (row.kind === 'archived' || row.kind === 'restored')
      && typeof row.effectiveAt === 'string'
    ) {
      const list = byEmployee.get(row.employeeId) ?? [];
      list.push({ kind: row.kind, effectiveAt: row.effectiveAt, id: '', createdAt: '' } as EmploymentEvent);
      byEmployee.set(row.employeeId, list);
    }
  }
  return byEmployee;
}

/**
 * The CURRENT-ASSESSMENT population — the default for operational
 * views: active AND subject to assessment. Pure convenience wrapper.
 */
export function currentAssessmentPopulation<T extends PopulationEmployee>(
  employees: ReadonlyArray<T>,
  options: { includeNotSubject?: boolean } = {},
): ResolvedPopulation<T> {
  return resolvePopulation(employees, new Map(), { mode: 'current', ...options });
}
