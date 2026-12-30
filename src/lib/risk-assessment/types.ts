// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT (risk-v2) — Type vocabulary
//
//  The three assessment domains (methodology doc §3):
//    A. Employee Performance — the canonical KPI engine, untouched.
//    B. Employee Risk        — THIS module.
//    C. Department / Process / Organizational Risk — organizational-risk.ts.
//
//  Methodological contract (docs/RISK-METHODOLOGY.md):
//    • Every parameter lives in methodology.v2.ts with its rationale.
//    • Missing data is NEVER zero — null or an explicit status.
//    • The index is a position on the risk matrix (مؤشر الخطر),
//      never a probability.
//    • Record approval, incident verification and responsibility are
//      three distinct ideas (§5.4) and all three are carried here.
//
//  PURE — no db, no React, no server-only imports. Every source
//  record type is a structural `import type` (erased at runtime).
// ══════════════════════════════════════════════════════════════

import type { CAPACase, CustomerComplaint, FollowUp, HrDeduction, QualityDeduction } from '@/types';
import type { QualityObservation } from '@/types/quality-kpi';
import type { StoredAttendanceResult } from '@/lib/attendance/monthly-results';

// ─────────────────────────────────────────────────────────────
//  Classification, severity, likelihood
// ─────────────────────────────────────────────────────────────

/** Matrix classification. `null` means "not assessed" — never "zero". */
export type RiskClassification = 'low' | 'medium' | 'high' | 'critical';

/** Ordinal rank for comparisons and breadth rules (null = not assessed). */
export const CLASSIFICATION_RANK: Record<RiskClassification, number> = {
  low: 0,
  medium: 1,
  high: 2,
  critical: 3,
};

/** Severity class 1–4 (§6.2) — always from the record's own stored scale. */
export type Severity = 1 | 2 | 3 | 4;

/** Likelihood level 1–4 (§6.3) after base counting and modifiers. */
export type Likelihood = 1 | 2 | 3 | 4;

// ─────────────────────────────────────────────────────────────
//  Dimensions and categories (§5.8)
// ─────────────────────────────────────────────────────────────

/** A dimension groups categories for management display and modifiers. */
export type RiskDimension = 'quality' | 'operational' | 'attendance' | 'conduct' | 'customer' | 'process';

/** Stable category keys shared across sources (§5.8). Dynamic keys:
 *  `obs:<categoryId>` (observation category), `cmp:<complaintType>`,
 *  `fu:<followUpType>` (unmapped dynamic follow-up type). */
export type RiskCategory = string;

// ─────────────────────────────────────────────────────────────
//  Evidence states (§5.2)
// ─────────────────────────────────────────────────────────────

export type EvidenceState =
  /** Verified and attributable to the employee (full) or shared (half). */
  | 'ELIGIBLE'
  /** Verified but attributed to a non-employee factor — domain C only. */
  | 'ORGANIZATIONAL'
  /** Unresolved: awaiting approval, root cause, attribution or corroboration. */
  | 'PENDING'
  /** Not evidence of risk (stateReason says why). Trace only. */
  | 'EXCLUDED'
  /** The source could not be read. Never treated as empty. */
  | 'UNAVAILABLE';

/** Why a record is PENDING / EXCLUDED — stable reason codes for the UI. */
export type EvidenceReason =
  // follow-ups — §4 RECORD-DOCTRINE (Strategic Reporting Upgrade):
  // a Daily Follow-up IS a documented internal record; external
  // attachments are SUPPORTING evidence, never a condition for
  // recognizing the record. Pending reasons state the ACTUAL cause —
  // never "unsupported/undocumented". UNCORROBORATED is retained for
  // historical snapshots that already carry it.
  | 'UNCORROBORATED'
  | 'INTERNAL_PENDING_VERIFICATION'
  | 'MISSING_EMPLOYEE_ATTRIBUTION'
  | 'INSUFFICIENT_INCIDENT_DETAILS'
  | 'CANCELLED'
  | 'NON_INCIDENT_TYPE'
  // deductions
  | 'AWAITING_APPROVAL'
  | 'REJECTED'
  | 'ARCHIVED'
  | 'MIGRATED_DUPLICATE'
  // observations
  | 'BONUS'
  | 'NOT_A_DEDUCTION'
  // complaints / CAPA
  | 'ATTRIBUTION_UNDETERMINED'
  | 'UNLINKED'
  | 'RCA_PENDING'
  | 'NO_ASSOCIATED_EMPLOYEE'
  // attendance
  | 'AWAITING_FINALIZATION'
  | 'APPROVED'
  | 'WAIVED'
  | 'ALLOWANCE'
  | 'NO_RECORD'
  | 'NON_EVENT'
  // infrastructure
  | 'SOURCE_UNAVAILABLE'
  | 'SOURCE_UNAUTHORIZED'
  // a record dated after the assessment moment — not evidence yet (§6.1)
  | 'FUTURE_DATED';

// ─────────────────────────────────────────────────────────────
//  Verification and responsibility (§5.4–§5.7)
// ─────────────────────────────────────────────────────────────

/**
 * What actually verified the incident (§5.5). Three distinct ideas:
 * approval ≠ analysis ≠ objective determination.
 */
export type VerificationLevel =
  /** An authorized approver accepted the record and its personal consequence. */
  | 'RECORD_APPROVAL'
  /** The canonical attendance engine's objective determination. */
  | 'ENGINE_DETERMINATION'
  /** Root cause as recorded by the CAPA analyst — not independently approved. */
  | 'RCA_RECORDED'
  /** Pre-workflow record treated as effective by the domain rule. */
  | 'LEGACY_LIVE';

export type Responsibility =
  | 'EMPLOYEE_RESPONSIBLE'
  | 'SHARED_RESPONSIBILITY'
  | 'DEPARTMENT_RESPONSIBLE'
  | 'PROCESS_RESPONSIBLE'
  | 'MANAGEMENT_RESPONSIBLE'
  | 'SYSTEM_RESPONSIBLE'
  | 'EXTERNAL_FACTOR'
  | 'UNDETERMINED';

/** How the responsibility was established (§5.7 rules A1–A7). */
export type ResponsibilityBasis =
  | 'RCA_RECORDED'
  /** Root cause overrode a formal record approval (A2). */
  | 'ANALYSIS_OVERRIDE'
  /** The organization approved a personal consequence (A3). */
  | 'RECORD_APPROVAL'
  /** The attendance engine determined the violation (A4). */
  | 'ENGINE_DETERMINATION'
  | 'NONE';

// ─────────────────────────────────────────────────────────────
//  Normalized evidence
// ─────────────────────────────────────────────────────────────

export type RiskSource =
  | 'followUp'
  | 'observation'
  | 'qualityDeduction'
  | 'hrDeduction'
  | 'attendance'
  | 'complaint'
  | 'capa';

/** Severity provenance — an unreviewed priority never raises severity (§6.2). */
export interface SeverityValue {
  value: Severity;
  /** true when taken from a verified record; false = unreviewed priority. */
  verified: boolean;
}

/**
 * One source record normalized into the evidence model. Attribution is
 * provisionally set by the source normalizer and finalized per INCIDENT
 * by attribution.ts (rules A1–A7).
 */
export interface NormalizedEvidence {
  /** `${source}:${recordId}` — stable within one assessment run. */
  key: string;
  source: RiskSource;
  recordId: string;
  category: RiskCategory;
  dimension: RiskDimension;
  state: EvidenceState;
  stateReason: EvidenceReason | null;
  severity: SeverityValue | null;
  /** Business month YYYY-MM (null = unattributable — never guessed). */
  monthKey: string | null;
  /** ISO day YYYY-MM-DD when derivable (null otherwise). */
  isoDay: string | null;
  /** Associated employee (CAPA "الموظف المرتبط" semantics — NOT responsibility). */
  employeeId: string | null;
  /** Stored department label on the record (CAPA/observation/follow-up) — for org rollups. */
  departmentLabel: string | null;
  responsibility: Responsibility;
  responsibilityBasis: ResponsibilityBasis;
  verification: VerificationLevel | null;
  /** Explicit stored links (§5.6 rule 1) as `${source}:${id}` keys. */
  links: string[];
  /** Set when a migration marker identifies the canonical counterpart. */
  migratedSourceKey: string | null;
  /** true when a legacy record was counted effective without an approval event. */
  legacyNoApproval: boolean;
  /** Root-cause category as recorded on a CAPA (the analysis record). Absent elsewhere. */
  cause?: string | null;
}

// ─────────────────────────────────────────────────────────────
//  Incidents (§5.6)
// ─────────────────────────────────────────────────────────────

/**
 * One underlying occurrence. Records merge ONLY via explicit stored
 * links or migration markers — never by employee/category/date alone.
 */
export interface Incident {
  /** Key of the representative member (deterministic). */
  key: string;
  members: NormalizedEvidence[];
  category: RiskCategory;
  dimension: RiskDimension;
  /** Max verified severity (unreviewed priorities never raise it). */
  severity: SeverityValue | null;
  /** Earliest business day among members (occurrence estimate). */
  isoDay: string | null;
  monthKey: string | null;
  responsibility: Responsibility;
  responsibilityBasis: ResponsibilityBasis;
  /** Strongest member verification. */
  verification: VerificationLevel | null;
  /** Employee weight: 1 / 0.5 (shared) / 0. */
  weight: number;
  /** Unlinked records sharing employee + category + day (NOT merged). */
  possibleOverlap: boolean;
}

// ─────────────────────────────────────────────────────────────
//  Scenario analysis (§6)
// ─────────────────────────────────────────────────────────────

export type ModifierId = 'R1' | 'R2' | 'R3' | 'R4';

export interface ScenarioResult {
  category: RiskCategory;
  dimension: RiskDimension;
  /** Weighted count of independent verified incidents (§5.7 weights). */
  weightedCount: number;
  incidentCount: number;
  /** Keys of the incidents the scenario counts — the trace joins on them. */
  incidentKeys: string[];
  /** Distinct sources behind the scenario's incidents (viewer projection §9). */
  sources: RiskSource[];
  severity: Severity;
  /** Likelihood before modifiers. */
  baseLikelihood: Likelihood;
  appliedModifiers: Array<{
    id: ModifierId;
    effect: 1 | -1;
    /** Business-facing reason — NO record ids (approved §1.4). */
    detail: string;
    /** Internal traceability — the CAPA records behind the modifier. */
    capaIds?: string[];
  }>;
  likelihood: Likelihood;
  classification: RiskClassification;
  index: number;
  cell: number;
}

export interface DimensionResult {
  dimension: RiskDimension;
  scenarios: ScenarioResult[];
  /** Worst scenario classification in the dimension (null = none active). */
  classification: RiskClassification | null;
  index: number | null;
  /** Distinct sources across the dimension's scenarios. */
  sources: RiskSource[];
}

// ─────────────────────────────────────────────────────────────
//  Corrective-action effectiveness (§6.9)
// ─────────────────────────────────────────────────────────────

export type CorrectiveEffectiveness =
  | 'NOT_VERIFIED'
  | 'EFFECTIVE'
  | 'NOT_EFFECTIVE'
  | 'FAILED'
  | 'OVERDUE'
  | 'NONE';

// ─────────────────────────────────────────────────────────────
//  Assessment status and confidence (§7)
// ─────────────────────────────────────────────────────────────

export type AssessmentStatus =
  | 'ASSESSED'
  | 'NO_IDENTIFIED_RISK'
  | 'PENDING_VERIFICATION'
  | 'INSUFFICIENT_DATA';

export type ConfidenceLevel = 'HIGH' | 'MEDIUM' | 'LOW';

export interface Confidence {
  level: ConfidenceLevel;
  /** Deterministic reason codes (never free text alone). */
  reasons: ConfidenceReason[];
}

export type ConfidenceReason =
  | 'SOURCE_UNAVAILABLE'
  | 'NO_SYSTEMATIC_COVERAGE'
  | 'UNRESOLVED_OUTWEIGH_RESOLVED'
  | 'PARTIAL_SYSTEMATIC_COVERAGE'
  | 'UNMONITORED_DEPARTMENT'
  | 'FULL_SYSTEMATIC_COVERAGE';

/** KPI supporting signal outcome (§5.9). */
export type KpiSignal =
  | 'SUSTAINED_DECLINE'
  | 'UNSUPPORTED_SIGNAL'
  | 'INSUFFICIENT_DATA'
  | 'NONE';

// ─────────────────────────────────────────────────────────────
//  Pending / excluded evidence items (projection, §9)
// ─────────────────────────────────────────────────────────────

/** Pending evidence summary — presentation fields stay in the route. */
export interface PendingItem {
  key: string;
  source: RiskSource;
  recordId: string;
  category: RiskCategory;
  reason: EvidenceReason;
  isoDay: string | null;
}

export interface ExcludedItem {
  key: string;
  source: RiskSource;
  recordId: string;
  reason: EvidenceReason;
}

// ─────────────────────────────────────────────────────────────
//  Assessment result
// ─────────────────────────────────────────────────────────────

export type AssessmentMode = 'CURRENT' | 'RETROSPECTIVE';

export interface AssessmentFrame {
  /** Ascending YYYY-MM keys of the frame (length = FRAME_MONTHS). */
  months: string[];
  from: string;
  to: string;
}

/** One assessment of one employee for one frame (§8 fields included). */
export interface EmployeeRiskAssessment {
  methodologyVersion: string;
  configFingerprint: string;
  assessmentMode: AssessmentMode;
  frame: AssessmentFrame;
  computedAt: string;
  /** Always null: no persisted snapshot exists in this version (§8). */
  snapshot: null;
  employeeId: string;
  status: AssessmentStatus;
  classification: RiskClassification | null;
  /** Matrix position 0–100 — مؤشر الخطر, never a probability. */
  index: number | null;
  /** Set when the breadth rule raised the band (§6.8). */
  breadthRaised: boolean;
  confidence: Confidence;
  dimensions: DimensionResult[];
  pendingVerification: { count: number; items: PendingItem[] };
  excludedCount: number;
  /**
   * Verified employee-attributable incidents counted in the frame
   * (weight > 0). An aggregate count only — never record identity.
   */
  incidentCount: number;
  /** Undetermined-attribution incidents (visible, never scored). */
  undeterminedCount: number;
  kpiSignal: KpiSignal;
  correctiveEffectiveness: CorrectiveEffectiveness;
  recommendations: string[];
  /** Which sources were readable for this frame (§7.2 coverage inputs). */
  sourcesStatus: Partial<Record<RiskSource, 'available' | 'unavailable' | 'no_data'>>;
  /**
   * Systematic-coverage facts (§7.2) — viewer-INDEPENDENT facts about
   * whether the expected sources produced data for this frame. They
   * distinguish "no identified risk" from "insufficient data" in the
   * dimension display (§1.1) and never carry restricted-source detail.
   */
  coverage: { attendance: boolean; kpi: boolean };
}

/** The full evidence set the engine consumed (for trace/audit responses). */
export interface AssessmentEvidence {
  items: NormalizedEvidence[];
  incidents: Incident[];
}

// ─────────────────────────────────────────────────────────────
//  Structural source-record shapes (type-only imports above)
// ─────────────────────────────────────────────────────────────

export type FollowUpRecord = FollowUp;
export type ObservationRecord = QualityObservation;
export type QualityDeductionRecord = QualityDeduction;
export type HrDeductionRecord = HrDeduction;
export type ComplaintRecord = CustomerComplaint;
export type CapaRecord = CAPACase;
export type AttendanceResultRecord = StoredAttendanceResult;

/**
 * Monthly KPI score input for the KPI signal (§5.9). The ENGINE stays
 * pure — the data layer assembles scores from the FROZEN month
 * snapshots only (closed months); the open month carries no score.
 */
export interface MonthlyKpiScore {
  monthKey: string;
  /** null = no scored result for that month (never coerced to 0). */
  score: number | null;
}

// ─────────────────────────────────────────────────────────────
//  Trend (§6.10)
// ─────────────────────────────────────────────────────────────

export type TrendDirection = 'improving' | 'deteriorating' | 'stable' | 'undetermined';

/** Why two frames cannot be compared (§6.10) — reported, never guessed. */
export type TrendNotComparableReason =
  | 'NOT_ASSESSED'
  | 'LOW_CONFIDENCE'
  | 'METHODOLOGY_MISMATCH';

export interface TrendComparison {
  direction: TrendDirection;
  comparable: boolean;
  /** null when comparable; otherwise the first rule that blocked it. */
  reason: TrendNotComparableReason | null;
  /** null when either side is not comparable (never fabricated). */
  from: { classification: RiskClassification | null; index: number | null; status: AssessmentStatus } | null;
  to: { classification: RiskClassification | null; index: number | null; status: AssessmentStatus } | null;
}
