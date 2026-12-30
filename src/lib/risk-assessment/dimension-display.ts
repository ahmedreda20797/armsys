// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT — Dimension display states (approved §1.1)
//
//  Every employee assessment represents the COMPLETE five-dimension
//  methodology set — Quality, Operational, Attendance, Conduct,
//  Customer — with one explicit state each:
//
//    ASSESSED_WITH_RISK     active scenarios exist (canonical values shown)
//    PENDING_VERIFICATION   unresolved records map to the dimension
//    NO_IDENTIFIED_RISK     no scenarios, no pending, and the
//                           systematic coverage exists to support the
//                           conclusion (never "zero risk")
//    INSUFFICIENT_DATA      neither scenarios nor systematic coverage
//
//  DERIVED FROM ACTUAL EVIDENCE AND COVERAGE FACTS — the absence of a
//  scenario alone is NEVER "no identified risk" (approved rule). No
//  score is fabricated for a dimension without eligible evidence, and
//  the canonical overall calculation is untouched: the display rows
//  never feed a score, a level or an index.
//
//  RESTRICTED-SOURCE PROJECTION (§9): the input is the PROJECTED
//  assessment — scenarios and pending items already filtered to what
//  the viewer may see. A dimension whose only evidence is restricted
//  therefore degrades to NO_IDENTIFIED_RISK / INSUFFICIENT_DATA for
//  that viewer and never reveals that hidden evidence exists. The
//  'process' dimension belongs to the organizational rollup (§10) and
//  is deliberately not part of the employee display set.
//
//  PURE — no db, no React.
// ══════════════════════════════════════════════════════════════

import { dimensionOfCategory } from './methodology.v2';
import type { PendingItem, RiskClassification, RiskDimension } from './types';
import type { ProjectedAssessment, ProjectedDimension } from './projection';

/** The five employee-risk dimensions — in methodology order (§5.8). */
export const EMPLOYEE_RISK_DIMENSIONS: readonly RiskDimension[] = [
  'quality',
  'operational',
  'attendance',
  'conduct',
  'customer',
];

/** The four explicit business states of a dimension display row. */
export type DimensionDisplayState =
  | 'ASSESSED_WITH_RISK'
  | 'NO_IDENTIFIED_RISK'
  | 'PENDING_VERIFICATION'
  | 'INSUFFICIENT_DATA';

/** Stable reason code behind a row's state — localized in the UI. */
export type DimensionDisplayReason =
  | 'ACTIVE_SCENARIOS'
  | 'UNRESOLVED_RECORDS'
  | 'SYSTEMATIC_COVERAGE_NO_INCIDENTS'
  | 'NO_SYSTEMATIC_COVERAGE';

export interface DimensionDisplayRow {
  dimension: RiskDimension;
  state: DimensionDisplayState;
  /** Canonical values — set ONLY for ASSESSED_WITH_RISK, never fabricated. */
  classification: RiskClassification | null;
  index: number | null;
  /** Viewer-visible scenario count (0 unless assessed). */
  scenarioCount: number;
  /** Viewer-visible unresolved records mapping to this dimension. */
  pendingCount: number;
  reason: DimensionDisplayReason;
}

interface DisplayInput {
  dimensions: ReadonlyArray<ProjectedDimension>;
  pendingItems: ReadonlyArray<PendingItem>;
  coverage: { attendance: boolean; kpi: boolean };
}

const scenarioDimension = (scenario: { category: string }): RiskDimension => dimensionOfCategory(scenario.category);

/**
 * Build the five display rows. The overall assessment is NOT derived
 * from these rows — callers must keep reading classification/index
 * from the canonical assessment fields.
 */
export function buildDimensionDisplayRows(input: DisplayInput): DimensionDisplayRow[] {
  const byDimension = new Map<RiskDimension, ProjectedDimension>();
  for (const dimension of input.dimensions) byDimension.set(dimension.dimension, dimension);

  // Pending records map to a dimension through their stored category —
  // the same mapping the engine uses for scoring.
  const pendingByDimension = new Map<RiskDimension, number>();
  for (const item of input.pendingItems) {
    const dimension = dimensionOfCategory(item.category);
    pendingByDimension.set(dimension, (pendingByDimension.get(dimension) ?? 0) + 1);
  }

  const systematicCoverage = input.coverage.attendance || input.coverage.kpi;

  return EMPLOYEE_RISK_DIMENSIONS.map((dimension) => {
    const projected = byDimension.get(dimension);
    const scenarios: ReadonlyArray<{ category: string }> = projected?.scenarios ?? [];
    const scenarioCount = scenarios.length;
    const pendingCount = pendingByDimension.get(dimension) ?? 0;

    if (scenarioCount > 0) {
      return {
        dimension,
        state: 'ASSESSED_WITH_RISK' as const,
        classification: projected?.classification ?? null,
        index: projected?.index ?? null,
        scenarioCount,
        pendingCount,
        reason: 'ACTIVE_SCENARIOS' as const,
      };
    }
    if (pendingCount > 0) {
      return {
        dimension,
        state: 'PENDING_VERIFICATION' as const,
        classification: null,
        index: null,
        scenarioCount: 0,
        pendingCount,
        reason: 'UNRESOLVED_RECORDS' as const,
      };
    }
    if (systematicCoverage) {
      return {
        dimension,
        state: 'NO_IDENTIFIED_RISK' as const,
        classification: null,
        index: null,
        scenarioCount: 0,
        pendingCount: 0,
        reason: 'SYSTEMATIC_COVERAGE_NO_INCIDENTS' as const,
      };
    }
    return {
      dimension,
      state: 'INSUFFICIENT_DATA' as const,
      classification: null,
      index: null,
      scenarioCount: 0,
      pendingCount: 0,
      reason: 'NO_SYSTEMATIC_COVERAGE' as const,
    };
  });
}

/** Convenience wrapper over a projected assessment. */
export function dimensionDisplayRowsOf(assessment: ProjectedAssessment): DimensionDisplayRow[] {
  return buildDimensionDisplayRows({
    dimensions: assessment.dimensions,
    pendingItems: assessment.pendingVerification.items,
    coverage: assessment.coverage,
  });
}
