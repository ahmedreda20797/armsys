// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Matrix, index, breadth (§6.6–§6.8)
//
//  Pure helpers over the validated parameter set. The index is an
//  exact integer lookup (10 achievable values) — never a runtime
//  division, never a probability. Every engine-produced index maps
//  back to the classification of its own matrix cell (test-pinned).
// ══════════════════════════════════════════════════════════════

import {
  CLASSIFICATION_RANK,
  type Likelihood,
  type RiskClassification,
  type Severity,
} from './types';
import {
  BREADTH_MIN_DIMENSIONS,
  EXACT_INDEX,
  MATRIX,
  RAISE_SNAP,
  SEVERITY_WEIGHTS,
  classificationOfIndex,
} from './methodology.v2';

export interface MatrixPosition {
  cell: number;
  classification: RiskClassification;
  index: number;
}

/** The matrix position of one (severity, likelihood) pair. */
export function cellOf(severity: Severity, likelihood: Likelihood): MatrixPosition {
  const cell = SEVERITY_WEIGHTS[severity] * likelihood;
  const classification = MATRIX[severity - 1][likelihood - 1];
  const index = EXACT_INDEX[cell];
  if (index === undefined) {
    throw new Error(`risk-v2: unachievable matrix cell ${cell}`);
  }
  // Engine invariant: the index range agrees with the cell classification.
  const viaIndex = classificationOfIndex(index);
  if (viaIndex !== classification) {
    throw new Error(`risk-v2: index ${index} class ${viaIndex} disagrees with cell class ${classification}`);
  }
  return { cell, classification, index };
}

export { classificationOfIndex };

export function rankOfClassification(c: RiskClassification | null): number {
  return c ? CLASSIFICATION_RANK[c] : -1;
}

/** One band up — never above critical. */
const NEXT_BAND: Record<Exclude<RiskClassification, 'critical'>, RiskClassification> = {
  low: 'medium',
  medium: 'high',
  high: 'critical',
};

/**
 * Breadth rule (§6.8): scenarios at Medium or above in ≥ 2 distinct
 * dimensions raise the overall band one step; the index snaps to the
 * lowest achievable value of the raised band (13 / 25 / 50).
 */
export function applyBreadthRule(
  dimensionResults: ReadonlyArray<{ dimension: string; classification: RiskClassification | null }>,
  current: RiskClassification | null,
): { classification: RiskClassification | null; index: number | null; raised: boolean } {
  if (!current || current === 'critical') {
    return { classification: current, index: null, raised: false };
  }
  const elevatedDimensions = new Set(
    dimensionResults
      .filter((d) => d.classification && CLASSIFICATION_RANK[d.classification] >= CLASSIFICATION_RANK.medium)
      .map((d) => d.dimension),
  );
  if (elevatedDimensions.size < BREADTH_MIN_DIMENSIONS) {
    return { classification: current, index: null, raised: false };
  }
  const raised: RiskClassification = NEXT_BAND[current];
  return { classification: raised, index: RAISE_SNAP[raised], raised: true };
}
