// ═══════════════════════════════════════════════════════════════
//  AOCC × risk-v2 — the consumer authority helpers (§11)
//
//  AOCC's operational heuristics read the RISK CENTER's employee
//  rows. Under the shipped risk-v1 authority every helper returns
//  exactly today's values; under risk-v2 the canonical assessment
//  drives them:
//    • rules read the classification of an ASSESSED result only —
//      a non-assessed employee never escalates;
//    • the composite input is the ordinal rank × 25 (four equally
//      spaced ordered classes — NOT a quantity, never the raw index);
//    • sorting is classification rank first, then the index;
//    • evidence text names التصنيف/المؤشر/الحالة, not a score.
//  Every helper defaults to the shipped authority — call sites need
//  no changes; tests pass the explicit authority.
// ═══════════════════════════════════════════════════════════════

import type { RiskConsumerAuthority } from '@/lib/risk-assessment/consumer';
import { RISK_CONSUMER_AUTHORITY } from '@/lib/risk-assessment/methodology.v2';
import { CLASSIFICATION_RANK } from '@/lib/risk-assessment/types';

/** The canonical employee row AOCC reads from the Risk Center v2 block. */
export interface AoccRiskAssessmentRow {
  employeeId: string;
  status: string;
  classification: string | null;
  index: number | null;
}

/** Arabic labels for the canonical statuses (evidence text, not a score). */
export const AOCC_RISK_STATUS_LABELS: Record<string, string> = {
  ASSESSED: 'مُقيَّم',
  NO_IDENTIFIED_RISK: 'لا خطر مُحدد',
  PENDING_VERIFICATION: 'بانتظار التحقق',
  INSUFFICIENT_DATA: 'بيانات غير كافية',
};

/** Arabic labels for the canonical classifications. */
export const AOCC_RISK_CLASSIFICATION_LABELS: Record<string, string> = {
  critical: 'حرج',
  high: 'مرتفع',
  medium: 'متوسط',
  low: 'منخفض',
};

export function aoccRiskAuthority(authority?: RiskConsumerAuthority): RiskConsumerAuthority {
  return authority ?? RISK_CONSUMER_AUTHORITY;
}

/** The canonical row of an employee — null when the engine did not run for them. */
export function aoccRiskRowOf(
  rows: ReadonlyArray<AoccRiskAssessmentRow> | null | undefined,
  employeeId: string,
): AoccRiskAssessmentRow | null {
  if (!rows) return null;
  return rows.find((r) => r && r.employeeId === employeeId) ?? null;
}

/**
 * The risk level AOCC's rules may read:
 *   risk-v1 → the legacy level verbatim;
 *   risk-v2 → the canonical classification of an ASSESSED result only,
 *             otherwise null (never read as "low").
 */
export function aoccEffectiveRiskLevel(
  legacyLevel: string | null | undefined,
  canonical: AoccRiskAssessmentRow | null,
  authority?: RiskConsumerAuthority,
): string | null {
  if (aoccRiskAuthority(authority) === 'risk-v1') return legacyLevel ?? null;
  if (!canonical || canonical.status !== 'ASSESSED' || canonical.classification === null) return null;
  return canonical.classification;
}

/**
 * The composite scorer's risk input:
 *   risk-v1 → the legacy score (0-100) verbatim;
 *   risk-v2 → ordinal rank × 25 (low 0 / medium 25 / high 50 /
 *             critical 75); a non-assessed employee contributes 0.
 */
export function aoccRiskCompositeInput(
  legacyScore: number,
  canonical: AoccRiskAssessmentRow | null,
  authority?: RiskConsumerAuthority,
): number {
  if (aoccRiskAuthority(authority) === 'risk-v1') return legacyScore || 0;
  if (!canonical || canonical.status !== 'ASSESSED' || canonical.classification === null) return 0;
  return CLASSIFICATION_RANK[canonical.classification as 'low' | 'medium' | 'high' | 'critical'] * 25;
}

/** Arabic evidence statement about an employee's risk (v1 = today's text). */
export function aoccRiskStatement(
  legacyScore: number,
  canonical: AoccRiskAssessmentRow | null,
  authority?: RiskConsumerAuthority,
): string {
  if (aoccRiskAuthority(authority) === 'risk-v1' || !canonical) {
    return `درجة المخاطر ${legacyScore || 0}`;
  }
  if (canonical.status === 'ASSESSED' && canonical.classification) {
    const label = AOCC_RISK_CLASSIFICATION_LABELS[canonical.classification] ?? canonical.classification;
    return canonical.index !== null && canonical.index !== undefined
      ? `التصنيف المنهجي: ${label} — مؤشر الخطر ${canonical.index}`
      : `التصنيف المنهجي: ${label}`;
  }
  return `حالة التقييم: ${AOCC_RISK_STATUS_LABELS[canonical.status] ?? canonical.status}`;
}

/** The canonical row as carried on a correlation (riskStatus / riskClassification / riskIndex). */
export function aoccRiskRowFromCorrelation(c: {
  employeeId: string;
  riskStatus?: string | null;
  riskClassification?: string | null;
  riskIndex?: number | null;
}): AoccRiskAssessmentRow | null {
  if (!c.riskStatus) return null;
  return { employeeId: c.employeeId, status: c.riskStatus, classification: c.riskClassification ?? null, index: c.riskIndex ?? null };
}

/**
 * Sort keys for "top risk" surfaces:
 *   risk-v1 → [legacy score, 0];
 *   risk-v2 → [classification rank, index], non-assessed LAST (rank −1).
 */
export function aoccRiskSortKey(
  legacyScore: number,
  canonical: AoccRiskAssessmentRow | null,
  authority?: RiskConsumerAuthority,
): [number, number] {
  if (aoccRiskAuthority(authority) === 'risk-v1') return [legacyScore || 0, 0];
  if (!canonical || canonical.status !== 'ASSESSED' || canonical.classification === null) return [-1, -1];
  return [
    CLASSIFICATION_RANK[canonical.classification as 'low' | 'medium' | 'high' | 'critical'],
    canonical.index ?? -1,
  ];
}
