// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Consumer rule input (pure)
//
//  Every module that consumes risk as an INPUT to its own rules (HR
//  status escalation, Performance Hub, AOCC, Executive Insights, …)
//  asks THIS one function which classification its rules read:
//
//    authority 'risk-v1' (default, during validation)
//        → the legacy level, exactly as today. The v2 summary is
//          still handed back so the consumer can carry it in its
//          output, but it decides nothing.
//    authority 'risk-v2'
//        → the canonical classification, and only when the
//          assessment's status is ASSESSED. A non-assessed status
//          (no identified risk / pending verification / insufficient
//          data) has no classification and NEVER escalates.
//
//  If v2 is the authority but could not be computed, the caller is
//  told explicitly (`fellBack`) which engine was read instead — a
//  missing result is reported, never read as "no risk".
//
//  PURE — no db, no clock.
// ══════════════════════════════════════════════════════════════

import type { RiskAssessmentSummary } from './contract';
import { RISK_CONSUMER_AUTHORITY } from './methodology.v2';
import type { RiskClassification } from './types';

export type RiskConsumerAuthority = typeof RISK_CONSUMER_AUTHORITY;

export interface RiskRuleInput {
  /** The engine whose result `level` was read from. */
  basis: RiskConsumerAuthority;
  /** The classification the consumer's rules read; null = nothing assessed. */
  level: RiskClassification | null;
  /** True only when `level` is a real, assessed classification. */
  assessed: boolean;
  /** The canonical v2 summary when it could be computed. */
  assessment: RiskAssessmentSummary | null;
  /** True when the active authority could not be honoured and the other engine was read. */
  fellBack: boolean;
}

export function resolveRiskRuleInput(input: {
  /** The legacy engine's level (the same four classification names). */
  v1Level: RiskClassification | null;
  /** The canonical v2 summary, or null when it could not be computed. */
  v2: RiskAssessmentSummary | null;
  /** Defaults to RISK_CONSUMER_AUTHORITY; tests pass it explicitly. */
  authority?: RiskConsumerAuthority;
}): RiskRuleInput {
  const authority = input.authority ?? RISK_CONSUMER_AUTHORITY;
  const v1: RiskRuleInput = {
    basis: 'risk-v1',
    level: input.v1Level,
    assessed: input.v1Level !== null,
    assessment: input.v2,
    fellBack: false,
  };
  if (authority === 'risk-v1') return v1;
  if (input.v2 === null) return { ...v1, fellBack: true };

  const assessed = input.v2.status === 'ASSESSED';
  return {
    basis: 'risk-v2',
    level: assessed ? input.v2.classification : null,
    assessed,
    assessment: input.v2,
    fellBack: false,
  };
}
