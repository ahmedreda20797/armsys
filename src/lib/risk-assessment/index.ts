// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT ENGINE risk-v2 — public barrel
//
//  THE canonical employee-risk assessment (domain B) and the
//  organizational/process rollup (domain C). One engine, every
//  consumer — no module may re-implement the methodology.
//
//    docs/RISK-METHODOLOGY.md     — the written methodology
//    methodology.v2.ts            — THE parameter set
//    assessEmployeeRisk()         — one employee, one frame
//    assessOrganizationalRisk()   — departments / process view
//    compareAssessments()         — frame-to-frame trend
//
//  Purity: no db, no React. Data retrieval lives in ./data (server).
//  The legacy v1 engine (lib/metrics/riskMetrics) is untouched and
//  remains authoritative until v2 is validated.
// ══════════════════════════════════════════════════════════════

export { assessEmployeeRisk, compareAssessments, summarizeAssessment } from './assessment';
export type { AssessEmployeeInput, AssessEmployeeResult } from './assessment';

// Consumer rule input — the ONE place that decides which engine a
// consuming module's own rules read (compat plan §11).
export { resolveRiskRuleInput } from './consumer';
export type { RiskRuleInput, RiskConsumerAuthority } from './consumer';

// The response + summary contract — pure, shared with the client.
export * from './contract';

export { projectAssessment } from './projection';
export type { ProjectedAssessment, ProjectedDimension, ProjectedScenario, ProjectionOptions, SourceVisibility } from './projection';

export { frameFor, shiftMonth, precedingFrames, windowMonthsOf, isValidMonthKey } from './frame';

export { assessOrganizationalRisk } from './organizational-risk';
export type { AssessOrganizationalInput, OrganizationalRiskAssessment, OrganizationalScenario } from './organizational-risk';

export { buildIncidents } from './incidents';
export { attributeIncidents, isUndeterminedIncident } from './attribution';
export { buildScenarios } from './scenarios';
export { buildRecommendations } from './recommendations';

export { cellOf, applyBreadthRule, classificationOfIndex, rankOfClassification } from './matrix';
export { evaluateKpiSignal } from './evidence/kpi';

export * from './evidence';

export {
  RISK_METHODOLOGY_VERSION,
  CONFIG_FINGERPRINT,
  CONFIG_PARAMETERS,
  RISK_CONSUMER_AUTHORITY,
  FRAME_MONTHS,
  likelihoodForCount,
  dimensionOfCategory,
  severityOfScale,
} from './methodology.v2';

export {
  CLASSIFICATION_AR,
  DIMENSION_AR,
  SOURCE_AR,
  STATUS_AR,
  STATUS_HINT_AR,
  CONFIDENCE_LEVEL_AR,
  CONFIDENCE_REASON_AR,
  RESPONSIBILITY_AR,
  CORRECTIVE_AR,
  KPI_SIGNAL_AR,
  TREND_AR,
  EVIDENCE_REASON_AR,
  INDEX_LABEL_AR,
  INDEX_EXPLANATION_AR,
  labelOf,
} from './labels';

export type * from './types';
