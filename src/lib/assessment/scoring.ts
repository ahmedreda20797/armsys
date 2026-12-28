// ══════════════════════════════════════════════════════════════
//  Phase 3B — Deterministic scoring, maturity, completeness,
//  and confidence (§6.5, §6.6, §7).
//
//  ALL functions here are PURE and testable — routes do the IO and
//  feed verified inputs in. No AI anywhere in this file: AI may
//  explain results but never computes authoritative scores.
//
//  §7 doctrine:
//    • Insufficient data is never converted to zero — it is excluded
//      from the weighted average and reported as coverage loss.
//    • Not-applicable criteria are excluded from BOTH numerator and
//      denominator (documented method — requires justification).
//    • A dimension with coverage < 0.5 stays INSUFFICIENT_DATA.
//    • Critical findings never disappear into a dimension average.
// ══════════════════════════════════════════════════════════════

import { RISK_CONSUMER_AUTHORITY } from '@/lib/risk-assessment/methodology.v2';
import type { RiskConsumerAuthority } from '@/lib/risk-assessment/consumer';
import { DIMENSION_LABELS, TOPIC_KEYWORDS } from './types';
import type {
  AssessmentCompleteness, AssessmentCriterionResult, AssessmentDimension,
  AssessmentFinding, ClarificationQuestion, ConfidenceBreakdown,
  DimensionResult, FindingTopicKey,
} from './types';

export const BAND_MIN = 0;
export const BAND_MAX = 4;

/** Observable maturity labels (§7) — band thresholds, no opinions. */
export function maturityFromBand(band: number | null): DimensionResult['maturity'] {
  if (band === null) return 'INSUFFICIENT_DATA';
  if (band < 1) return 'Initial';
  if (band < 2) return 'Developing';
  if (band < 3) return 'Defined';
  if (band < 4) return 'Managed';
  return 'Optimized';
}

/** Deterministic Phase 3A compliance ratio → band (compliance_link). */
export function bandFromComplianceRows(
  rows: Array<{ result: string }>,
): { band: number | null; evaluatedShare: number } {
  if (rows.length === 0) return { band: null, evaluatedShare: 0 };
  const assessed = rows.filter((r) => r.result === 'COMPLIANT' || r.result === 'PARTIALLY_COMPLIANT');
  const evaluatedShare = assessed.length / rows.length;
  if (evaluatedShare < 0.5) return { band: null, evaluatedShare };
  const ratio = assessed.reduce(
    (s, r) => s + (r.result === 'COMPLIANT' ? 1 : r.result === 'PARTIALLY_COMPLIANT' ? 0.5 : 0),
    0,
  ) / rows.length;
  const band = ratio >= 0.9 ? 4 : ratio >= 0.7 ? 3 : ratio >= 0.5 ? 2 : ratio > 0 ? 1 : 0;
  return { band, evaluatedShare };
}

/** Canonical RiskResult.level → band (risk_link reads canonical output verbatim). */
export function bandFromRiskLevels(
  levels: Array<'low' | 'medium' | 'high' | 'critical'>,
): number | null {
  if (levels.length === 0) return null;
  const points: number[] = levels.map((l) => (l === 'low' ? 3 : l === 'medium' ? 2 : l === 'high' ? 1 : 0));
  const avg = points.reduce((s: number, p: number) => s + p, 0) / points.length;
  return Math.round(avg * 100) / 100;
}

// ─────────────────────────────────────────────────────────────
//  Risk link — WHICH engine's levels feed the band
//  (docs/RISK-METHODOLOGY.md §11 consumer authority)
//
//  risk-v1 (shipped): the legacy level of every employee with a
//  legacy result — exactly today's behaviour.
//  risk-v2: the canonical classification of ASSESSED employees ONLY.
//  A non-assessed employee has no classification, is never read as
//  "low", and is reported as a count. When the canonical engine is
//  unavailable the legacy levels run and the fallback is disclosed.
// ─────────────────────────────────────────────────────────────

export type RiskLinkLevel = 'low' | 'medium' | 'high' | 'critical';

export interface RiskLinkLevels {
  basis: RiskConsumerAuthority;
  /** risk-v2 is the authority but produced no usable result → the legacy levels ran. */
  fellBack: boolean;
  /** The levels `bandFromRiskLevels` reads. */
  levels: RiskLinkLevel[];
  /** In-scope employees WITHOUT an assessment (0 under risk-v1). */
  notAssessed: number;
}

export function resolveRiskLinkLevels(input: {
  /** Legacy levels (risk-intelligence) — one per employee with a legacy result. */
  v1Levels: ReadonlyArray<RiskLinkLevel>;
  /** The canonical frame result — null when the engine did not run. */
  v2: { available: boolean; levels: ReadonlyArray<RiskLinkLevel>; employees: number } | null;
  authority?: RiskConsumerAuthority;
}): RiskLinkLevels {
  const authority = input.authority ?? RISK_CONSUMER_AUTHORITY;
  if (authority === 'risk-v1') return { basis: 'risk-v1', fellBack: false, levels: [...input.v1Levels], notAssessed: 0 };
  if (!input.v2?.available) return { basis: 'risk-v1', fellBack: true, levels: [...input.v1Levels], notAssessed: 0 };
  return {
    basis: 'risk-v2',
    fellBack: false,
    levels: [...input.v2.levels],
    notAssessed: Math.max(0, input.v2.employees - input.v2.levels.length),
  };
}

/**
 * Canonical KPI achievement ratio → band (§4.4 — the KPI engine is
 * read verbatim; this is only the documented band mapping):
 *   ≥90% → 4 · ≥75% → 3 · ≥60% → 2 · >0 → 1 · no ratio → null
 * A RESOLVED report with a measured 0 IS a measured zero; a missing
 * or non-resolved report is null (never zero).
 */
export function bandFromKpiRatio(ratio: number | null): number | null {
  if (ratio === null || !Number.isFinite(ratio)) return null;
  if (ratio >= 0.9) return 4;
  if (ratio >= 0.75) return 3;
  if (ratio >= 0.6) return 2;
  if (ratio > 0) return 1;
  return 0;
}

export function clampBand(band: number): number {
  return Math.min(BAND_MAX, Math.max(BAND_MIN, Math.round(band * 100) / 100));
}

// ── Dimension aggregation (§7.4–7.6) ───────────────────────────

export function aggregateDimension(
  dimension: AssessmentDimension,
  results: AssessmentCriterionResult[],
): DimensionResult {
  const applicable = results.filter((r) => r.dataState !== 'NOT_APPLICABLE');
  const evaluated = applicable.filter((r) => r.dataState === 'EVALUATED' && r.band !== null);
  const applicableWeight = applicable.reduce((s, r) => s + r.weight, 0);
  const evaluatedWeight = evaluated.reduce((s, r) => s + r.weight, 0);
  const coverage = applicableWeight > 0 ? Math.min(1, evaluatedWeight / applicableWeight) : 0;
  const insufficientCriteria = applicable
    .filter((r) => r.dataState === 'INSUFFICIENT_DATA' || r.dataState === 'PENDING_VERIFICATION' || r.dataState === 'NOT_MEASURABLE')
    .map((r) => r.criterionId);
  const criticalFindings = 0; // filled by the caller from findings (kept pure per-dimension)
  if (applicableWeight === 0 || coverage < 0.5 || evaluated.length === 0) {
    return {
      dimension, band: null, maturity: 'INSUFFICIENT_DATA', coverage,
      evaluatedWeight, applicableWeight, insufficientCriteria, criticalFindings,
    };
  }
  const band = clampBand(
    evaluated.reduce((s, r) => s + (r.band as number) * r.weight, 0) / evaluatedWeight,
  );
  return {
    dimension, band, maturity: maturityFromBand(band), coverage,
    evaluatedWeight, applicableWeight, insufficientCriteria, criticalFindings,
  };
}

// ── Assessment-level completeness (§6.5) — deterministic ───────

export function computeCompleteness(
  results: AssessmentCriterionResult[],
  clarifications: ClarificationQuestion[],
): { completeness: AssessmentCompleteness; limitations: string[] } {
  const applicable = results.filter((r) => r.dataState !== 'NOT_APPLICABLE');
  const evaluated = applicable.filter((r) => r.dataState === 'EVALUATED');
  const applicableWeight = applicable.reduce((s, r) => s + r.weight, 0);
  const evaluatedWeight = evaluated.reduce((s, r) => s + r.weight, 0);
  const coverage = applicableWeight > 0 ? evaluatedWeight / applicableWeight : 0;
  const criticalPending = clarifications.filter((q) => q.impact === 'CRITICAL' && q.status === 'PENDING');
  const insufficient = applicable.filter(
    (r) => r.dataState === 'INSUFFICIENT_DATA' || r.dataState === 'PENDING_VERIFICATION' || r.dataState === 'NOT_MEASURABLE',
  );

  const limitations: string[] = [];
  let completeness: AssessmentCompleteness;
  if (applicable.length === 0) {
    completeness = 'INSUFFICIENT_DATA';
    limitations.push('لا توجد معايير قابلة للتقييم في نطاق هذا التقييم.');
  } else if (criticalPending.length > 0) {
    completeness = 'PENDING_CLARIFICATION';
    limitations.push(`${criticalPending.length} سؤال توضيحي حرج بلا إجابة — النتائج المتأثرة استرشادية.`);
  } else if (coverage < 0.5) {
    completeness = 'INSUFFICIENT_DATA';
    limitations.push('تغطية البيانات أقل من 50% من الأوزان القابلة للتقييم — النتائج غير موثوقة.');
  } else if (evaluated.length === applicable.length) {
    completeness = 'COMPLETE';
  } else {
    completeness = 'PARTIAL';
    limitations.push(`${insufficient.length} معياراً ببيانات غير كافية — استُبعد من المتوسط ولم يُعتبر صفراً.`);
  }
  return { completeness, limitations };
}

// ── Confidence (§6.6) — documented, deterministic, testable ────
//
//   confidence = 100 × (0.40·coverage + 0.20·freshness
//                     + 0.20·evidenceVerification + 0.20·answerReliability)
//
//   coverage            — evaluated weight ÷ applicable weight
//   freshness           — share of EVALUATED criteria assessed within 45 days
//   evidenceVerification— share of cited evidence VERIFIED + confirmations
//                         CONFIRMED (0.5 neutral when nothing is cited)
//   answerReliability   — 1 − criticalUnanswered ÷ max(1, criticalTotal)
//
//   Bands: ≥75 HIGH · ≥45 MEDIUM · else LOW.

const FRESHNESS_WINDOW_DAYS = 45;

export function computeConfidence(args: {
  results: AssessmentCriterionResult[];
  clarifications: ClarificationQuestion[];
  /** status of every cited evidence id from the canonical evidence store */
  evidenceStatusById: Map<string, string>;
  now: string;
}): ConfidenceBreakdown {
  const { results, clarifications, evidenceStatusById, now } = args;
  const applicable = results.filter((r) => r.dataState !== 'NOT_APPLICABLE');
  const evaluated = applicable.filter((r) => r.dataState === 'EVALUATED');
  const applicableWeight = applicable.reduce((s, r) => s + r.weight, 0);
  const evaluatedWeight = evaluated.reduce((s, r) => s + r.weight, 0);
  const coverage = applicableWeight > 0 ? Math.min(1, evaluatedWeight / applicableWeight) : 0;

  const nowMs = new Date(now).getTime();
  const freshness = evaluated.length === 0 ? 0
    : evaluated.filter((r) => r.assessedAt && nowMs - new Date(r.assessedAt).getTime() <= FRESHNESS_WINDOW_DAYS * 86400_000).length / evaluated.length;

  const citedEvidenceIds = new Set<string>();
  for (const r of results) for (const id of r.evidenceIds ?? []) citedEvidenceIds.add(id);
  const verifiedEvidence = [...citedEvidenceIds].filter((id) => evidenceStatusById.get(id) === 'VERIFIED').length;
  const confirmedAnswers = clarifications.filter((q) => q.verification === 'CONFIRMED').length;
  const evidenceVerification = citedEvidenceIds.size === 0 && confirmedAnswers === 0
    ? 0.5 // neutral when nothing cited — documented, not a hidden penalty
    : (verifiedEvidence + confirmedAnswers) / (citedEvidenceIds.size + confirmedAnswers);

  const criticalTotal = clarifications.filter((q) => q.impact === 'CRITICAL').length;
  const criticalUnansweredIds = clarifications
    .filter((q) => q.impact === 'CRITICAL' && q.status === 'PENDING')
    .map((q) => q.id);
  const answerReliability = 1 - criticalUnansweredIds.length / Math.max(1, criticalTotal);

  const score = Math.round(100 * (
    0.4 * coverage + 0.2 * freshness + 0.2 * evidenceVerification + 0.2 * answerReliability
  ) * 100) / 100;
  const band: ConfidenceBreakdown['band'] = score >= 75 ? 'HIGH' : score >= 45 ? 'MEDIUM' : 'LOW';
  return {
    coverage: Math.round(coverage * 1000) / 1000,
    freshness: Math.round(freshness * 1000) / 1000,
    evidenceVerification: Math.round(evidenceVerification * 1000) / 1000,
    answerReliability: Math.round(answerReliability * 1000) / 1000,
    criticalUnansweredIds,
    score,
    band,
  };
}

// ── Full recompute (used by finalize + every mutation) ─────────

export function recomputeAssessment(args: {
  results: AssessmentCriterionResult[];
  clarifications: ClarificationQuestion[];
  findings: AssessmentFinding[];
  evidenceStatusById: Map<string, string>;
  now: string;
}): {
  dimensionResults: DimensionResult[];
  completeness: AssessmentCompleteness;
  confidence: ConfidenceBreakdown;
  criticalFindingsCount: number;
  provisionalFindingsCount: number;
  limitations: string[];
} {
  const { results, clarifications, findings, evidenceStatusById, now } = args;
  const dimensions: AssessmentDimension[] = [
    'performance', 'compliance', 'risk', 'process_quality', 'management_maturity', 'improvement_effectiveness',
  ];
  const dimensionResults = dimensions.map((d) => {
    const dim = aggregateDimension(d, results.filter((r) => r.dimension === d));
    return {
      ...dim,
      criticalFindings: findings.filter((f) => f.dimension === d && f.severity === 'critical' && f.kind !== 'strength').length,
    };
  });
  const { completeness, limitations } = computeCompleteness(results, clarifications);
  const confidence = computeConfidence({ results, clarifications, evidenceStatusById, now });
  return {
    dimensionResults,
    completeness,
    confidence,
    criticalFindingsCount: findings.filter((f) => f.severity === 'critical' && f.kind !== 'strength').length,
    provisionalFindingsCount: findings.filter((f) => f.verification === 'provisional').length,
    limitations,
  };
}

// ── Finding signature (recurrence detection — §10) ─────────────

/** Normalized topic from the finding text — deterministic bucketing. */
export function findingTopic(title: string, description: string): FindingTopicKey {
  const text = `${title} ${description}`;
  for (const [topic, keywords] of Object.entries(TOPIC_KEYWORDS) as Array<[FindingTopicKey, string[]]>) {
    if (topic === 'other') continue;
    if (keywords.some((k) => text.includes(k))) return topic;
  }
  return 'other';
}

/** dimension + topic + kind — two findings share a signature when the
 *  SAME problem type appears again in the SAME dimension. */
export function findingSignature(
  dimension: AssessmentDimension,
  kind: string,
  title: string,
  description: string,
): string {
  const topic = findingTopic(title, description);
  return `sig:${dimension}:${kind}:${topic}`;
}

export function dimensionLabel(d: AssessmentDimension): string {
  return DIMENSION_LABELS[d];
}
