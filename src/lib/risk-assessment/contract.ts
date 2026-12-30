// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Response contract
//
//  The JSON shape the three Risk Center routes return under
//  `riskAssessment`:
//
//    GET /api/risk-center        → V2ListAssessment
//    GET /api/risk-center/trace  → V2TraceAssessment
//    GET /api/risk-center/trend  → V2TrendAssessment
//
//  Every envelope states the same things a consumer can rely on:
//    • `available` — false with an explicit `unavailableReason` when
//      the v2 engine did not run. The data fields are then null, never
//      empty arrays or zeros (missing ≠ none).
//    • status / classification / index / confidence — canonical, the
//      same for every viewer of the same employee (§9).
//    • evidence detail — projected through the viewer's section gate;
//      `restrictedSources` is a viewer-level constant.
//    • `frame` — stated explicitly; `?month=` is its END month.
//    • methodologyVersion + configFingerprint — which rules produced it.
//
//  PURE — no db, no React, no server-only imports. Client components
//  import these types directly; data/dto.ts builds them on the server.
// ══════════════════════════════════════════════════════════════

import type { OrganizationalRiskAssessment } from './organizational-risk';
import type { ProjectedAssessment } from './projection';
import type { DimensionDisplayRow } from './dimension-display';
import type {
  AssessmentFrame,
  AssessmentMode,
  AssessmentStatus,
  Confidence,
  ConfidenceLevel,
  CorrectiveEffectiveness,
  EvidenceReason,
  EvidenceState,
  KpiSignal,
  PendingItem,
  Responsibility,
  ResponsibilityBasis,
  RiskCategory,
  RiskClassification,
  RiskDimension,
  RiskSource,
  Severity,
  TrendComparison,
  VerificationLevel,
} from './types';

/** Whether a source table could be read (`unavailable` = read failure, never "empty"). */
export type SourceReadStatus = 'available' | 'unavailable';

/**
 * The canonical, viewer-INDEPENDENT summary of one assessment. It
 * carries no evidence detail — only what every viewer of the same
 * employee sees identically (§9) — so any consumer surface (HR
 * Decision, Performance Hub, reports) may hold it without a projection.
 */
export interface RiskAssessmentSummary {
  methodologyVersion: string;
  configFingerprint: string;
  assessmentMode: AssessmentMode;
  frame: AssessmentFrame;
  status: AssessmentStatus;
  classification: RiskClassification | null;
  /** Matrix position — مؤشر الخطر, never a probability; null when not assessed. */
  index: number | null;
  breadthRaised: boolean;
  confidence: Confidence;
  /** Verified employee-attributable incidents counted in the frame — an aggregate count, never identity. */
  incidentCount: number;
}

export type V2UnavailableReason = 'INVALID_MONTH' | 'ENGINE_UNAVAILABLE' | 'NO_ASSESSMENT';

/** Shown when the viewer's section gate restricts one or more sources. */
export const RESTRICTED_SOURCES_NOTICE =
  'بعض مصادر الأدلة غير مصرح لك بعرضها — التصنيف والحالة والمؤشر والثقة نفسها لكل المشاهدين';

export interface V2EnvelopeBase {
  methodologyVersion: string;
  configFingerprint: string;
  /** false → the v2 engine did not run; every data field is null. */
  available: boolean;
  unavailableReason: V2UnavailableReason | null;
  assessmentMode: AssessmentMode | null;
  /** The assessed frame `{ from, to, months }` — always stated explicitly. */
  frame: AssessmentFrame | null;
  frameMonths: number;
  computedAt: string;
  /** Viewer-level constant — permissions only, never data. */
  restrictedSources: RiskSource[];
  notice: string | null;
  /** Which sources were readable for the frame. */
  sourcesStatus: Partial<Record<RiskSource, SourceReadStatus>> | null;
}

// ─────────────────────────────────────────────────────────────
//  List
// ─────────────────────────────────────────────────────────────

export interface V2DimensionRow {
  dimension: RiskDimension;
  /** Canonical — the worst over ALL scenarios, shown or restricted. */
  classification: RiskClassification | null;
  index: number | null;
  /** Visible scenarios only. */
  scenarioCount: number;
}

/** One employee's v2 result for the list — compact, viewer-projected. */
export interface V2EmployeeRow {
  employeeId: string;
  status: AssessmentStatus;
  classification: RiskClassification | null;
  /** Matrix position — مؤشر الخطر, never a probability; null when not assessed. */
  index: number | null;
  breadthRaised: boolean;
  confidence: Confidence;
  /** Viewer-visible unresolved records. */
  pendingCount: number;
  /** Viewer-visible incidents whose responsibility is still undetermined. */
  undeterminedCount: number;
  dimensions: V2DimensionRow[];
  /**
   * §1.1 — the COMPLETE five-dimension display set with an explicit
   * state each (ASSESSED_WITH_RISK / NO_IDENTIFIED_RISK /
   * PENDING_VERIFICATION / INSUFFICIENT_DATA). Derived from actual
   * evidence + coverage facts; never a score source; the overall
   * assessment above stays canonical.
   */
  dimensionStates: DimensionDisplayRow[];
  kpiSignal: KpiSignal | null;
  correctiveEffectiveness: CorrectiveEffectiveness | null;
}

/** Counts — never an average of an ordinal index (§10, §11). */
export interface V2CountSummary {
  employees: number;
  byStatus: Record<AssessmentStatus, number>;
  /** Over ASSESSED people only — a non-assessed person has no classification. */
  byClassification: Record<RiskClassification, number>;
  byConfidence: Record<ConfidenceLevel, number>;
  breadthRaised: number;
  /** People with ≥ 1 viewer-visible unresolved record. */
  pendingVerification: number;
}

/** GET /api/risk-center → `riskAssessment`. */
export interface V2ListAssessment extends V2EnvelopeBase {
  /** One row per person (identity primary record id — joins the v1 rows). */
  employees: V2EmployeeRow[] | null;
  /** Counts over the rows returned. */
  summary: V2CountSummary | null;
  organizationalRisk: OrganizationalRiskAssessment | null;
}

// ─────────────────────────────────────────────────────────────
//  Trace — why the assessment is what it is
// ─────────────────────────────────────────────────────────────

export interface TraceMember {
  key: string;
  source: RiskSource;
  recordId: string;
  state: EvidenceState;
  stateReason: EvidenceReason | null;
  /** A legacy record counted effective with no approval event on record. */
  legacyNoApproval: boolean;
}

export interface TraceIncident {
  key: string;
  category: RiskCategory;
  /** Resolved business label of the category — raw keys never render (§1.4). */
  categoryLabel?: string;
  dimension: RiskDimension;
  severity: Severity | null;
  isoDay: string | null;
  monthKey: string | null;
  /** 1 employee · 0.5 shared · 0 attributed elsewhere. */
  weight: number;
  responsibility: Responsibility;
  responsibilityBasis: ResponsibilityBasis;
  verification: VerificationLevel | null;
  possibleOverlap: boolean;
  /** The scenario category counting this incident (included list only). */
  scenarioCategory: RiskCategory | null;
  members: TraceMember[];
}

export interface TraceExcludedItem {
  key: string;
  source: RiskSource;
  recordId: string;
  reason: EvidenceReason;
  isoDay: string | null;
}

export interface TraceEvidence {
  /** Scored incidents inside the frame — the ones the assessment counts. */
  included: TraceIncident[];
  /** Verified incidents in the two preceding frames — the recurrence context (R2), not counted in this frame. */
  history: TraceIncident[];
  /** Linked records whose analysis attributed the incident away from the employee — visible, never scored. */
  organizational: TraceIncident[];
  /** Unresolved records (approval, root cause, attribution, corroboration). */
  pending: PendingItem[];
  /** Records that are not evidence of risk, each with its reason. */
  excluded: TraceExcludedItem[];
  excludedByReason: Partial<Record<EvidenceReason, number>>;
  /** Older than the recurrence window — kept, never scored by this frame. */
  outsideWindow: number;
  /** The months the trace lists (frame + two preceding frames). */
  window: { from: string; to: string };
}

/**
 * Presentation-only summaries of exactly the traced, visible records.
 * Every stored enum/key field carries its resolved `*Label` sibling —
 * raw ids/keys stay for traceability and navigation but are never a
 * business-facing label (§1.4).
 */
export interface TraceRecordSummaries {
  followUps: unknown[];
  observations: unknown[];
  qualityDeductions: unknown[];
  hrDeductions: unknown[];
  complaints: unknown[];
  capaCases: unknown[];
  attendance: unknown[];
}

/** GET /api/risk-center/trace → `riskAssessment`. */
export interface V2TraceAssessment extends V2EnvelopeBase {
  employeeId: string | null;
  assessment: ProjectedAssessment | null;
  evidence: TraceEvidence | null;
  records: TraceRecordSummaries | null;
}

// ─────────────────────────────────────────────────────────────
//  Trend — per-frame series
// ─────────────────────────────────────────────────────────────

export interface V2TrendEmployeePoint {
  monthKey: string;
  frame: AssessmentFrame;
  assessmentMode: AssessmentMode;
  status: AssessmentStatus;
  classification: RiskClassification | null;
  index: number | null;
  breadthRaised: boolean;
  confidence: Confidence;
  dimensions: V2DimensionRow[];
  kpiSignal: KpiSignal | null;
  correctiveEffectiveness: CorrectiveEffectiveness | null;
  pendingCount: number;
}

export interface V2TrendPopulationPoint {
  monthKey: string;
  frame: AssessmentFrame;
  assessmentMode: AssessmentMode;
  /** People in the viewer's scope the engine assessed. */
  employees: number;
  byStatus: Record<AssessmentStatus, number>;
  /** Over ASSESSED people only — a non-assessed person has no classification. */
  byClassification: Record<RiskClassification, number>;
  byConfidence: Record<ConfidenceLevel, number>;
  breadthRaised: number;
  /** People with ≥ 1 viewer-visible unresolved record. */
  pendingVerification: number;
}

/** Frame-to-frame direction with the months it was read between (§6.10). */
export interface V2TrendComparison extends TrendComparison {
  fromMonthKey: string;
  toMonthKey: string;
}

export interface V2TrendComparisons {
  vsFirst: V2TrendComparison | null;
  vsPrevious: V2TrendComparison | null;
}

/** GET /api/risk-center/trend → `riskAssessment`. */
export interface V2TrendAssessment extends V2EnvelopeBase {
  mode: 'employee' | 'organization';
  employeeId: string | null;
  /** Ascending frame-end months. */
  months: string[] | null;
  series: Array<V2TrendEmployeePoint | V2TrendPopulationPoint> | null;
  comparisons: V2TrendComparisons | null;
}
