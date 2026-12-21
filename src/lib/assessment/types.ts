// ══════════════════════════════════════════════════════════════
//  Phase 3B — Corporate Assessment & Development contracts
//
//  Doctrine carried over from Phase 3A:
//    • Missing information is NEVER zero, never compliance, never a
//      perfect score — insufficient criteria stay INSUFFICIENT_DATA.
//    • A completed action is not an effective action.
//    • Critical findings are never hidden by high scores.
//    • AI/advisory output is labeled, non-authoritative, and must be
//      validated by a human before it becomes a confirmed result.
//
//  §REUSE — canonical engines are READ here, never re-implemented:
//    risk-intelligence (factors), KPI values, CAPA workflow, Phase 3A
//    compliance rows + evidence validity, organization scope engine.
// ══════════════════════════════════════════════════════════════

// ── Assessment levels & dimensions ─────────────────────────────

export type AssessmentLevel =
  | 'employee' | 'team' | 'department' | 'process' | 'workflow' | 'organization';

export type AssessmentDimension =
  | 'performance' | 'compliance' | 'risk' | 'process_quality'
  | 'management_maturity' | 'improvement_effectiveness';

export const DIMENSION_LABELS: Record<AssessmentDimension, string> = {
  performance: 'الأداء',
  compliance: 'الامتثال',
  risk: 'المخاطر',
  process_quality: 'جودة العمليات',
  management_maturity: 'النضج الإداري',
  improvement_effectiveness: 'فاعلية التحسين',
};

// ── Data sufficiency doctrine ──────────────────────────────────

/** State of ONE criterion's data — missing data is never zero. */
export type CriterionDataState =
  | 'EVALUATED'              // deterministic score from verified inputs
  | 'INSUFFICIENT_DATA'      // evidence inadequate — excluded from score, kept visible
  | 'PENDING_VERIFICATION'   // inputs exist but unverified (evidence/confirmation pending)
  | 'NOT_MEASURABLE'         // no suitable data type exists for this criterion (§4.2)
  | 'NOT_APPLICABLE';        // excluded per documented method (justified + approved)

/** State of the WHOLE assessment run. */
export type AssessmentCompleteness =
  | 'COMPLETE'
  | 'PARTIAL'
  | 'INSUFFICIENT_DATA'
  | 'PENDING_CLARIFICATION';

export type ConfidenceBand = 'HIGH' | 'MEDIUM' | 'LOW';

/**
 * Deterministic, documented confidence breakdown (§6.6) — every factor
 * is measurable and testable; no arbitrary AI percentage.
 *   confidence = 100 × (0.40·coverage + 0.20·freshness
 *                     + 0.20·evidenceVerification + 0.20·answerReliability)
 */
export interface ConfidenceBreakdown {
  /** evaluated-verified weight ÷ applicable weight (0..1) */
  coverage: number;
  /** share of criterion results assessed in the current period (0..1) */
  freshness: number;
  /** share of cited evidence VERIFIED / confirmations confirmed (0..1) */
  evidenceVerification: number;
  /** 1 − (critical unanswered ÷ max(1, critical questions)) (0..1) */
  answerReliability: number;
  /** unanswered critical question ids — the visible penalty reasons */
  criticalUnansweredIds: string[];
  score: number;
  band: ConfidenceBand;
}

// ── Framework (department-specific, configurable, versioned) ────

export type CriterionMeasurement =
  | 'manual_band'        // assessor selects an observable band + justification
  | 'clarification'      // deterministic mapping from clarification answers
  | 'compliance_link'    // reads Phase 3A requirement assessment rows (standardCode)
  | 'risk_link'          // reads canonical risk factor outputs for the scope
  | 'kpi_link';          // reads the canonical KPI engine employee report (§4.4)

export interface FrameworkCriterion {
  id: string;
  dimension: AssessmentDimension;
  title: string;
  description?: string;
  measurement: CriterionMeasurement;
  /** positive weight; validated on save (weights sum warning at dimension level) */
  weight: number;
  /** which assessment levels this criterion applies to */
  levels: AssessmentLevel[];
  /** compliance_link: which standard's rows feed this criterion */
  standardCode?: string;
  /** clarification method: deterministic answer→band mapping */
  answerBandMap?: Record<string, number>;
  /** question asked when this criterion needs data */
  questionTemplate?: string;
  /** evidence attachment strongly recommended for this criterion */
  evidenceRequired?: boolean;
  /**
   * Criterion-specific Arabic maturity hints — what each of the 5 bands
   * MEANS for THIS criterion (§6: Optimized for sales targets ≠ Optimized
   * for document control). index 0 = Initial … index 4 = Optimized.
   */
  maturityHints?: string[];
  /**
   * Canonical data source this criterion draws its automatic context
   * from (§4.1 mapping). Drives the data preview and probe collection.
   */
  dataBinding?: 'kpi' | 'performance' | 'risk' | 'compliance' | 'complaints' | 'capa' | 'observations' | 'hr' | 'profile';
  status: 'active' | 'inactive';
}

export interface AssessmentFramework {
  id: string;
  departmentKey: string;            // 'hr' | 'sales' | 'finance' | 'cs' | 'operations' | 'quality' | 'organization' | custom
  departmentLabel: string;
  title: string;
  version: number;                  // bumped on criteria modification — history preserved
  criteria: FrameworkCriterion[];
  status: 'active' | 'inactive';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  history: Array<{ at: string; actorId: string; field: string; from: string | null; to: string | null; note?: string }>;
}

// ── Assessment run ─────────────────────────────────────────────

export interface AssessmentScopeRef {
  type: AssessmentLevel;
  /** employee id / department key / process id / null for organization */
  refId: string | null;
  label: string;
}

// ── Assessment period (§3 — temporal intelligence) ─────────────
//  Resolved by the PURE engine in ./period — persisted ON the
//  assessment so historical runs keep the exact window they were
//  built from. Legacy assessments without `period` normalize to a
//  single-month period from their periodLabel (never rewritten).

export type { AssessmentPeriod, AssessmentPeriodKind } from './period';
export type { PeriodClassification } from './period';

// ── Evidence Collection Layer (§4 — source manifest) ────────────
//  Every collected source carries a TRANSPARENT status. A failed
//  collection is never an empty dataset; missing data is never zero.

export type EvidenceSourceStatus =
  | 'LOADED_WITH_DATA'      // records found (in-period counts disclosed)
  | 'LOADED_NO_DATA'        // source read fine; subject has zero records
  | 'NOT_AVAILABLE'         // no such data exists in QNALYS (honest absence)
  | 'INSUFFICIENT_DATA'     // some data, but too little for the dimension
  | 'ACCESS_DENIED'         // caller is not authorized for this source
  | 'COLLECTION_FAILED'     // the read itself failed — never an empty set
  | 'NOT_APPLICABLE';       // source does not apply to this subject/level

export type EvidenceSourceClassification = 'PERIOD_BOUND' | 'CONTEXTUAL';

/** Source-specific derived facts consumed by gap detection (§5.A). */
export interface EvidenceFacts {
  /** record ids backing the facts (traceability; capped). */
  recordIds: string[];
  /** source-specific payload — see evidence.ts collectors. */
  [key: string]: unknown;
}

export interface EvidenceSourceManifest {
  key: string;
  label: string;
  sourcePath: string;
  classification: EvidenceSourceClassification;
  status: EvidenceSourceStatus;
  /** records linked to the subject across ALL history. */
  recordCount: number;
  /** records attributed INSIDE the selected period. */
  inPeriodCount: number;
  /** linked records that exist but fall OUTSIDE the period. */
  outsidePeriodCount: number;
  /** latest in-period event date (freshness). */
  latestAt: string | null;
  applicableDimensions: AssessmentDimension[];
  /** Arabic summary of what was found (rendered verbatim). */
  summary: string;
  /** Arabic freshness note (in-period latest vs window). */
  freshnessNote: string | null;
  /** collection error message when status === 'COLLECTION_FAILED'. */
  error: string | null;
  /** documented exclusion reason when status === 'NOT_APPLICABLE'. */
  exclusionReason: string | null;
  /** derived, deterministic facts for gap detection. */
  facts: EvidenceFacts | null;
}

export interface PreliminaryFinding {
  key: string;
  dimension: AssessmentDimension;
  kind: FindingKind;
  severity: FindingSeverity;
  /** Arabic observation text (deterministic, from the facts only). */
  text: string;
  /** evidence basis: source keys + record ids (capped). */
  basisSources: string[];
  basisRecordIds: string[];
  /** ALWAYS true — preliminary findings are never validated conclusions. */
  preliminary: true;
}

export interface EvidenceManifestCoverage {
  loadedWithData: number;
  loadedNoData: number;
  notAvailable: number;
  insufficient: number;
  accessDenied: number;
  collectionFailed: number;
  notApplicable: number;
}

/** Historical org attribution (§3 — historical accuracy). */
export interface HistoricalAttribution {
  /** months whose closed snapshot carried the subject's org snapshot. */
  monthsResolved: string[];
  /** distinct department names observed WITHIN the period window. */
  departmentsInPeriod: string[];
  /** true when only the CURRENT org assignment is known. */
  currentOnly: boolean;
  /** Arabic note (rendered verbatim; discloses uncertainty). */
  note: string;
}

export interface EvidenceManifest {
  level: AssessmentLevel;
  refId: string | null;
  period: import('./period').AssessmentPeriod;
  subject: AssessmentSubjectSnapshot | null;
  /** subtree employee ids covered by the subject (employee → [id]). */
  employeeIds: string[];
  sources: EvidenceSourceManifest[];
  coverage: EvidenceManifestCoverage;
  historicalAttribution: HistoricalAttribution;
  /** deterministic preliminary observations (§8 step 5) — display only. */
  preliminaryFindings: PreliminaryFinding[];
  /** which clarification probes the records already answer (no re-asking). */
  answeredByRecords: { hasApprovedTarget?: boolean; hasJobDescription?: boolean; hasProcedure?: boolean };
  collectedAt: string;
}

/**
 * Canonical subject identity + organizational context snapshot (§3):
 * subjects are selected from REAL QNALYS records by canonical id, and
 * the applicable context is preserved at creation time so historical
 * assessments never silently reinterpret who/what was assessed.
 */
export interface AssessmentSubjectSnapshot {
  /** canonical record id from the source module (employees / org nodes) */
  refId: string;
  source: 'employees' | 'org_nodes' | 'organization_wide';
  name: string;
  code?: string | null;
  jobTitle?: string | null;
  department?: string | null;
  team?: string | null;
  manager?: string | null;
  employmentStatus?: 'active' | 'inactive' | 'archived' | 'unknown' | null;
}

/** One line of the pre-assessment data preview (§4.3). */
export interface DataSourceItem {
  key: string;
  label: string;
  /** where the data came from — shown to the manager, clickable when authorized */
  sourcePath: string;
  status: 'available' | 'partial' | 'missing' | 'not_applicable';
  recordCount?: number;
  /** most recent record date within the period (freshness) */
  latestAt?: string | null;
  /** deep-linkable QNALYS location (targetPage + optional query) */
  link?: { page: string; query?: string } | null;
  /** human summary of what was found (Arabic) */
  summary?: string;
}

/** The §4.3 pre-assessment overview — built from verified records only. */
export interface AssessmentDataPack {
  level: AssessmentLevel;
  refId: string | null;
  periodLabel: string;
  subject: AssessmentSubjectSnapshot | null;
  items: DataSourceItem[];
  collectedAt: string;
  /** which clarification probes these records already answer (no re-asking) */
  answeredByRecords: { hasApprovedTarget?: boolean; hasJobDescription?: boolean; hasProcedure?: boolean };
}

/** Data-based effectiveness comparison (§11) — measured, not asserted. */
export interface EffectivenessDataCheck {
  metric: string;
  baselineLabel: string;
  currentLabel: string;
  baseline: number | null;
  current: number | null;
  /** desired direction for improvement: 'down' (fewer complaints) or 'up' */
  desiredDirection: 'down' | 'up';
  improved: boolean | null;         // null = insufficient data on either side
  sufficient: boolean;
  note: string;
}

export interface RcaMethodRecommendation {
  method: RCAMethod;
  reason: string;
}

export interface DimensionResult {
  dimension: AssessmentDimension;
  /** weighted band 0..4 of EVALUATED criteria only — never zero-filled */
  band: number | null;
  maturity: 'Initial' | 'Developing' | 'Defined' | 'Managed' | 'Optimized' | 'INSUFFICIENT_DATA';
  /** evaluated weight ÷ (total − notApplicable) weight, 0..1 */
  coverage: number;
  evaluatedWeight: number;
  applicableWeight: number;
  insufficientCriteria: string[];
  criticalFindings: number;
}

export interface CorporateAssessment {
  id: string;
  frameworkId: string;
  frameworkVersion: number;         // snapshot identity — criteria edits never rewrite it
  frameworkCriteriaSnapshot: Array<{
    id: string; dimension: AssessmentDimension; title: string; weight: number; measurement: CriterionMeasurement;
    standardCode?: string;
  }>;
  title: string;
  level: AssessmentLevel;
  scope: AssessmentScopeRef;
  /** canonical subject identity + org context preserved at creation (§3) */
  subjectSnapshot?: AssessmentSubjectSnapshot | null;
  /** purpose of this assessment round (selection/planning/promotion/audit/…) */
  purpose?: string | null;
  periodLabel: string;
  /** §3 — the explicit, persisted assessment period (resolved by ./period). */
  period?: import('./period').AssessmentPeriod | null;
  ownerId: string;
  status: 'draft' | 'in_review' | 'approved';
  completeness: AssessmentCompleteness;
  confidence: ConfidenceBreakdown | null;
  dimensionResults: DimensionResult[];
  criticalFindingsCount: number;
  provisionalFindingsCount: number;
  limitations: string[];
  approvedById: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  history: Array<{ at: string; actorId: string; field: string; from: string | null; to: string | null; note?: string }>;
}

export interface AssessmentCriterionResult {
  id: string;
  assessmentId: string;
  criterionId: string;
  criterionTitle: string;
  dimension: AssessmentDimension;
  weight: number;
  dataState: CriterionDataState;
  /** band 0..4 — present only when dataState === 'EVALUATED' */
  band: number | null;
  justification: string;
  evidenceIds: string[];
  /** clarification question ids feeding this criterion */
  clarificationIds: string[];
  /** risk_link / compliance_link provenance (ids read from canonical engines) */
  sourceRefs: Record<string, string>;
  assessedBy: string | null;
  assessedAt: string | null;
  naJustification: string | null;
  naApprovedBy: string | null;
  history: Array<{ at: string; actorId: string; field: string; from: string | null; to: string | null; note?: string }>;
  createdAt: string;
  updatedAt: string;
}

// ── Findings (confirmed vs provisional — never merged) ─────────

export type FindingKind = 'strength' | 'weakness' | 'risk' | 'improvement_opportunity' | 'compliance_gap';
export type FindingSeverity = 'low' | 'medium' | 'high' | 'critical';
export type FindingVerification = 'confirmed' | 'provisional' | 'unverified';

export interface AssessmentFinding {
  id: string;
  assessmentId: string;
  dimension: AssessmentDimension;
  criterionId: string | null;
  kind: FindingKind;
  title: string;
  description: string;
  severity: FindingSeverity;
  verification: FindingVerification;
  /** deterministic dedup signature: dimension + normalized topic + scope — powers recurrence detection */
  signature: string;
  /** id of an earlier finding this one recurs on (set by recurrence detection) */
  recurrenceOf: string | null;
  /** link to canonical engines — never a duplicate workflow */
  capaId: string | null;
  riskRefId: string | null;
  evidenceIds: string[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  history: Array<{ at: string; actorId: string; field: string; from: string | null; to: string | null; note?: string }>;
}

// ── Adaptive clarification engine (§6) ─────────────────────────

export type GapImpact = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
export type GapKind =
  | 'missing_approved_target'
  | 'missing_job_description'
  | 'missing_procedure'
  | 'external_dependency_attribution'
  | 'missing_corrective_evidence'
  | 'compliance_evidence_gap'
  | 'manager_confirmation'
  | 'missing_scope_definition'
  | 'kpi_unexplained_decline'
  | 'kpi_missing_months'
  | 'complaints_unresolved'
  | 'attendance_pattern'
  | 'custom';

export interface ClarificationQuestion {
  id: string;
  assessmentId: string;
  /** deterministic dedup key: gapKind + scopeRef + period */
  gapKey: string;
  gapKind: GapKind;
  impact: GapImpact;
  /** the criterion this gap affects (why the answer matters) */
  criterionId: string | null;
  dimension: AssessmentDimension | null;
  /** why this question exists — shown verbatim to the user (§6.8) */
  generationReason: string;
  /** Arabic summary of the triggering evidence (shown under the reason). */
  evidenceSummary?: string | null;
  /** source record ids the gap rests on (traceability §5.A, capped). */
  evidenceBasis?: string[];
  question: string;
  answerType:
    | 'yes_no' | 'single_choice' | 'multi_choice' | 'numeric' | 'percentage'
    | 'date' | 'short_text' | 'detailed_text' | 'evidence' | 'manager_confirmation';
  options?: string[];
  validation?: { min?: number; max?: number; minLength?: number; maxLength?: number; required?: boolean };
  /** adaptive flow: only asked after these (questionId → accepted answers) */
  conditionedOn?: { questionId: string; answerIn: string[] } | null;
  priorityOrder: number;
  status:
    | 'PENDING' | 'ANSWERED' | 'SKIPPED' | 'VOIDED'   // VOIDED = unnecessary after other answers
    | 'CONFIRMED';                                    // manager_confirmation approved
  answer: unknown;
  answerLabel: string | null;
  answeredAt: string | null;
  respondentId: string | null;
  /** evidence documentRef (existing attachment architecture) */
  evidenceRefs: string[];
  verification: 'UNVERIFIED' | 'CONFIRMED';
  /** conclusions re-evaluated because of this answer (audit trail §6.7) */
  conclusionImpact: Array<{ at: string; note: string }>;
  /** question creator: 'clarification_engine' | user id — never attributed to AI silently */
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  /** lifecycle trail (generation, voiding, re-assignment) — never deleted */
  history: Array<{ at: string; actorId: string; field: string; from: string | null; to: string | null; note?: string }>;
}

// ── Responsibility & causality classification (§6) ─────────────
//  ADISORY, evidence-based attribution — negative results are never
//  automatically attributed to the employee. Classification is derived
//  deterministically from attribution answers + collected facts and is
//  ALWAYS labeled as requiring human validation.

export type ResponsibilityClassification =
  | 'EMPLOYEE_RELATED'
  | 'DIRECT_MANAGER_RELATED'
  | 'DEPARTMENT_RELATED'
  | 'PROCESS_RELATED'
  | 'ORGANIZATION_RELATED'
  | 'EXTERNAL_FACTOR'
  | 'UNDETERMINED';

export interface ResponsibilityAssessment {
  classification: ResponsibilityClassification;
  /** Arabic rationale citing the answers/facts it rests on. */
  rationale: string;
  /** question ids / record ids backing the classification. */
  basisRefs: string[];
  /** always advisory — a human confirms before any HR use. */
  source: 'clarification_engine';
  requiresValidation: true;
}

// ── Root cause analysis (§8) ───────────────────────────────────

export type RCAMethod = 'five_whys' | 'fishbone' | 'pareto' | 'fmea' | 'recurrence' | 'dependency';

export interface AssessmentRootCause {
  id: string;
  assessmentId: string;
  findingId: string | null;
  method: RCAMethod;
  /** method-specific structured payload — see rca.ts builders */
  payload: Record<string, unknown>;
  /** AI/engine-suggested causes — labeled, require human validation */
  suggestedCauses: Array<{ category: string; description: string; source: 'clarification_engine' | 'ai_advisory' | 'user' }>;
  /** validated by a human — only these may drive improvement plans */
  confirmedCauses: Array<{ category: string; description: string; validatedBy: string; validatedAt: string }>;
  correlationNote: string | null;
  capaId: string | null;
  auditFindingId: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

// ── Improvement planning (§9) + effectiveness (§10) ────────────

export type PlanCadence = 'weekly' | 'monthly';

/** 8-state lifecycle — completion alone is never effectiveness. */
export type ImprovementActionStatus =
  | 'CREATED' | 'ASSIGNED' | 'STARTED' | 'COMPLETED'
  | 'EVIDENCE_SUBMITTED' | 'EVIDENCE_VERIFIED'
  | 'EFFECTIVENESS_EVALUATED' | 'IMPROVEMENT_CONFIRMED'
  | 'REJECTED' | 'DEFERRED' | 'CANCELLED';

export type EffectivenessVerdict = 'confirmed' | 'partially_effective' | 'questionable' | 'not_effective' | 'pending';

export interface ImprovementAction {
  id: string;
  assessmentId: string;
  findingId: string | null;
  rootCauseId: string | null;
  planCadence: PlanCadence;
  /** the week/month bucket this plan belongs to, e.g. 2026-W49 / 2026-11 */
  planBucket: string;
  title: string;
  description: string;
  priority: 'critical' | 'high' | 'medium' | 'low';
  expectedResult: string;
  responsibleId: string | null;
  supportingDepartment: string | null;
  startDate: string | null;
  dueDate: string | null;
  requiredResources: string;
  successIndicator: string;
  baselineValue: string | null;
  targetValue: string | null;
  verificationMethod: string;
  evidenceRequirements: string;
  status: ImprovementActionStatus;
  /** formal corrective/preventive action goes through the CAPA module — we link, never duplicate */
  capaId: string | null;
  proposedBy: string;
  decidedBy: string | null;
  decisionNote: string | null;
  effectiveness: {
    verdict: EffectivenessVerdict;
    evaluatedAt: string | null;
    evaluatedBy: string | null;
    measuredResult: string | null;
    note: string | null;
    recurrenceDetected: boolean;
  };
  history: Array<{ at: string; actorId: string; field: string; from: string | null; to: string | null; note?: string }>;
  createdAt: string;
  updatedAt: string;
}

// ── Advisory layer (§12) — labeled, non-authoritative ──────────

export type AdvisoryKind =
  | 'data_summary' | 'pattern_explanation' | 'suggested_root_causes'
  | 'suggested_questions' | 'plan_draft' | 'trend_note';

export interface AdvisoryOutput {
  id: string;
  assessmentId: string;
  kind: AdvisoryKind;
  /** every advisory item cites the finding/criterion/answer ids it rests on */
  basedOn: string[];
  text: string;
  /** ALWAYS advisory — deterministic engine output labeled for the UI */
  source: 'clarification_engine' | 'ai_advisory';
  requiresValidation: boolean;
  validatedBy: string | null;
  createdAt: string;
}

// ── Dashboard payloads (§11) ───────────────────────────────────

export interface AssessmentDashboard {
  scopeLabel: string;
  basis: string;
  disclaimers: string[];
  dimensions: Array<{
    dimension: AssessmentDimension;
    band: number | null;
    maturity: string;
    coverage: number;
    criticalFindings: number;
  }>;
  findings: {
    total: number; confirmed: number; provisional: number; critical: number;
    byKind: Record<string, number>;
  };
  plans: {
    weekly: { total: number; confirmed: number; overdue: number; effectivenessConfirmed: number };
    monthly: { total: number; confirmed: number; overdue: number; effectivenessConfirmed: number };
  };
  clarification: { pending: number; criticalPending: number; answered: number };
  completeness: { complete: number; partial: number; insufficient: number; pendingClarification: number };
  confidence: { avgScore: number | null; low: number; medium: number; high: number };
}

/** Normalized finding topic used to build the recurrence signature. */
export type FindingTopicKey =
  | 'delays' | 'errors' | 'rework' | 'documentation' | 'compliance_gap'
  | 'attendance' | 'communication' | 'handover' | 'customer' | 'other';

export const TOPIC_KEYWORDS: Record<FindingTopicKey, string[]> = {
  delays: ['تأخير', 'تأخر', 'delay'],
  errors: ['خطأ', 'أخطاء', 'error'],
  rework: ['إعادة عمل', 'rework', 'تصحيح'],
  documentation: ['توثيق', 'سجل', 'وثيق', 'documentation'],
  compliance_gap: ['امتثال', 'نقص', 'انتهاك', 'compliance'],
  attendance: ['حضور', 'انقطاع', 'attendance'],
  communication: ['تواصل', 'بلاغ', 'communication'],
  handover: ['تسليم', 'handover', 'مناوبة'],
  customer: ['عميل', 'شكوى', 'customer'],
  other: [],
};
