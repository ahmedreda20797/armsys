// ══════════════════════════════════════════════════════════════
//  RISK METHODOLOGY risk-v2 — THE parameter set (single source)
//
//  Every number, threshold and mapping below is documented in
//  docs/RISK-METHODOLOGY.md §12 with its rationale. Nothing in this
//  file may carry a value that the methodology doc does not explain.
//
//  Any change here changes CONFIG_FINGERPRINT, so historical results
//  computed under different parameters remain distinguishable (§8).
// ══════════════════════════════════════════════════════════════

import type {
  ConfidenceReason,
  Likelihood,
  Responsibility,
  RiskCategory,
  RiskClassification,
  RiskDimension,
  Severity,
} from './types';

// ─────────────────────────────────────────────────────────────
//  Version
// ─────────────────────────────────────────────────────────────

/** The legacy weighted-point engine is `risk-v1` (lib/metrics/riskMetrics). */
export const RISK_METHODOLOGY_VERSION = 'risk-v2' as const;

// ─────────────────────────────────────────────────────────────
//  Reference frame (§6.1)
// ─────────────────────────────────────────────────────────────

/** Frame length in calendar months. One frame length = one likelihood scale. */
export const FRAME_MONTHS = 3;

// ─────────────────────────────────────────────────────────────
//  Likelihood scale (§6.3) — one frequency, one level
// ─────────────────────────────────────────────────────────────

/**
 * n = weighted count of independent verified incidents of the category
 * inside the frame. Bands partition [1, ∞) without gaps or overlaps:
 *   n < LIKELIHOOD_L2 → L1 · n < LIKELIHOOD_L3 → L2 · n < LIKELIHOOD_L4 → L3 · else L4
 */
export const LIKELIHOOD_L2 = 2;
export const LIKELIHOOD_L3 = 3;
export const LIKELIHOOD_L4 = 5;

export function likelihoodForCount(n: number): Likelihood {
  if (n < LIKELIHOOD_L2) return 1;
  if (n < LIKELIHOOD_L3) return 2;
  if (n < LIKELIHOOD_L4) return 3;
  return 4;
}

// ─────────────────────────────────────────────────────────────
//  Matrix, index and classification ranges (§6.6–§6.7)
// ─────────────────────────────────────────────────────────────

/** Consequence doubles per severity class — reproduces the matrix table exactly. */
export const SEVERITY_WEIGHTS: Record<Severity, number> = { 1: 1, 2: 2, 3: 4, 4: 8 };

/**
 * MATRIX[severity - 1][likelihood - 1] — validated cell by cell against
 * the methodology doc §6.6.
 */
export const MATRIX: RiskClassification[][] = [
  //            L1        L2        L3        L4
  /* S1 */ ['low', 'low', 'low', 'medium'],
  /* S2 */ ['low', 'medium', 'medium', 'high'],
  /* S3 */ ['medium', 'high', 'high', 'critical'],
  /* S4 */ ['high', 'critical', 'critical', 'critical'],
];

/**
 * Exact cell → index lookup (cell = severity weight × likelihood).
 * Ten achievable values — index = cell × 100 / 32. NO runtime division,
 * so rounding can never move a classification (§6.7).
 */
export const EXACT_INDEX: Record<number, number> = {
  1: 3,
  2: 6,
  3: 9,
  4: 13,
  6: 19,
  8: 25,
  12: 38,
  16: 50,
  24: 75,
  32: 100,
};

/** Non-overlapping classification ranges over the index (§6.7). */
export const CLASSIFICATION_RANGES: ReadonlyArray<{
  min: number;
  max: number;
  classification: RiskClassification;
}> = [
  { min: 0, max: 10, classification: 'low' },
  { min: 11, max: 24, classification: 'medium' },
  { min: 25, max: 49, classification: 'high' },
  { min: 50, max: 100, classification: 'critical' },
];

/** Lowest achievable index inside each band — the breadth-rule snap targets. */
export const RAISE_SNAP: Record<Exclude<RiskClassification, 'low'>, number> = {
  medium: 13,
  high: 25,
  critical: 50,
};

export function classificationOfIndex(index: number): RiskClassification {
  for (const range of CLASSIFICATION_RANGES) {
    if (index >= range.min && index <= range.max) return range.classification;
  }
  // Unreachable for engine-produced indexes; fail loud rather than guess.
  throw new Error(`risk-v2: index ${index} outside classification ranges`);
}

// ─────────────────────────────────────────────────────────────
//  Breadth rule and shared responsibility (§6.8, §5.7)
// ─────────────────────────────────────────────────────────────

/** Scenarios at Medium+ in ≥ this many distinct dimensions raise one band. */
export const BREADTH_MIN_DIMENSIONS = 2;

/** Equal split when responsibility is documented as shared and the split is not. */
export const SHARED_WEIGHT = 0.5;

// ─────────────────────────────────────────────────────────────
//  Modifier windows (§6.4)
// ─────────────────────────────────────────────────────────────

/** R2: verified incidents of the dimension in EACH of the two preceding frames. */
export const CHRONIC_FRAMES = 2;

/** R4: consecutive strictly-declining monthly KPI scores (§5.9). */
export const KPI_DECLINING_STEPS = 3;

// ─────────────────────────────────────────────────────────────
//  Follow-up vocabulary (§5.3, §5.8)
// ─────────────────────────────────────────────────────────────

/** Development / praise records — never incidents. Keyed by the stable type. */
export const NON_INCIDENT_FOLLOW_UP_TYPES: ReadonlyArray<string> = [
  'positive',
  'training',
  'coaching',
  'improvement',
];

/**
 * Follow-up type → canonical category. The mapping aligns follow-up
 * incidents with the CAPA issue-category vocabulary so dedupe and
 * dimension grouping stay consistent. Unknown dynamic keys fall back
 * to `fu:<key>` (dimension operational — a documented default).
 */
export const FOLLOW_UP_CATEGORY: Record<string, RiskCategory> = {
  quality: 'quality_issue',
  attendance: 'attendance_issue',
  productivity: 'operational_error',
  behavior: 'behavior_issue',
  complaint: 'customer_complaint',
  other: 'other',
};

// ─────────────────────────────────────────────────────────────
//  Category → dimension (§5.8)
// ─────────────────────────────────────────────────────────────

/**
 * Canonical categories first; dynamic prefixes (obs:, cmp:, fu:) resolve
 * by prefix. Unmapped keys default to 'operational' (documented default,
 * config-mappable) — a category is never dropped silently.
 */
const CATEGORY_DIMENSION: Record<string, RiskDimension> = {
  quality_issue: 'quality',
  compliance: 'quality',
  safety: 'quality',
  attendance_issue: 'attendance',
  lateness: 'attendance',
  unauthorized_absence: 'attendance',
  behavior_issue: 'conduct',
  policy_violation: 'conduct',
  hr_deduction: 'conduct',
  operational_error: 'operational',
  customer_complaint: 'customer',
  process_failure: 'process',
  system_failure: 'process',
  training_gap: 'process',
  other: 'operational',
};

/** Dimension for dynamic prefixes (observation categories → quality,
 *  complaint types → customer, unmapped follow-up types → operational). */
const DYNAMIC_PREFIX_DIMENSION: ReadonlyArray<{ prefix: string; dimension: RiskDimension }> = [
  { prefix: 'obs:', dimension: 'quality' },
  { prefix: 'cmp:', dimension: 'customer' },
];

export function dimensionOfCategory(category: RiskCategory): RiskDimension {
  const exact = CATEGORY_DIMENSION[category];
  if (exact) return exact;
  for (const entry of DYNAMIC_PREFIX_DIMENSION) {
    if (category.startsWith(entry.prefix)) return entry.dimension;
  }
  return 'operational';
}

// ─────────────────────────────────────────────────────────────
//  Source severity mappings (§6.2) — the record's own scale governs
// ─────────────────────────────────────────────────────────────

/** low/medium/high/critical → 1/2/3/4 (observations, complaints, CAPA impact, follow-up priority). */
export function severityOfScale(value: unknown): Severity | null {
  switch (value) {
    case 'low': return 1;
    case 'medium': return 2;
    case 'high': return 3;
    case 'critical': return 4;
    default: return null;
  }
}

/** Quality deduction types carry no severity field — the type's business class. */
export const DEDUCTION_TYPE_SEVERITY: Record<string, Severity> = {
  quality_issue: 2,
  compliance: 3,
  safety: 4,
};

/** HR deductions carry no severity field — all count as Moderate (documented limitation). */
export const HR_DEDUCTION_SEVERITY: Severity = 2;

/** Attendance lateness tiers and absence (§6.2), from the canonical engine. */
export const ATTENDANCE_TIER_SEVERITY: Record<string, Severity> = {
  late15: 1,
  late30: 2,
  late60: 3,
};

export const SINGLE_FINGERPRINT_SEVERITY: Severity = 1;
export const UNAUTHORIZED_ABSENCE_SEVERITY: Severity = 3;

// ─────────────────────────────────────────────────────────────
//  Attribution (§5.7)
// ─────────────────────────────────────────────────────────────

/**
 * A1 — CAPA root cause category → responsibility. The CAPA cause is
 * analyst-recorded (RCA_RECORDED), never independently approved.
 */
export const ROOT_CAUSE_RESPONSIBILITY: Record<string, Responsibility> = {
  human_error: 'EMPLOYEE_RESPONSIBLE',
  lack_of_training: 'EMPLOYEE_RESPONSIBLE',
  communication_failure: 'SHARED_RESPONSIBILITY',
  poor_process: 'PROCESS_RESPONSIBLE',
  missing_procedure: 'PROCESS_RESPONSIBLE',
  workload: 'MANAGEMENT_RESPONSIBLE',
  management_issue: 'MANAGEMENT_RESPONSIBLE',
  system_limitation: 'SYSTEM_RESPONSIBLE',
};

/** A1 fallback — issueCategory when the root cause category is unknown/empty. */
export const ISSUE_CATEGORY_FALLBACK: Record<string, Responsibility> = {
  process_failure: 'PROCESS_RESPONSIBLE',
  system_error: 'SYSTEM_RESPONSIBLE',
  training_issue: 'MANAGEMENT_RESPONSIBLE',
};

/** CAPA issueCategory → canonical category (organizational-only categories included). */
export const CAPA_ISSUE_CATEGORY: Record<string, RiskCategory> = {
  quality_issue: 'quality_issue',
  attendance_issue: 'attendance_issue',
  behavior_issue: 'behavior_issue',
  customer_complaint: 'customer_complaint',
  sales_error: 'operational_error',
  operations_error: 'operational_error',
  process_failure: 'process_failure',
  system_error: 'system_failure',
  training_issue: 'training_gap',
  other: 'other',
};

/**
 * A3 — approved personal deductions count as formal attribution. The
 * organization approved a payroll/KPI consequence, so it has already
 * attributed the incident; the basis label makes this explicit and a
 * later CAPA analysis overrides it (A2). Switchable by management.
 */
export const COUNT_FORMALLY_ATTRIBUTED_DEDUCTIONS = true;

/** Dimensions eligible for the KPI modifier R4 (§5.9). */
export const KPI_SIGNAL_DIMENSIONS: ReadonlyArray<RiskDimension> = ['quality', 'operational'];

// ─────────────────────────────────────────────────────────────
//  Migration markers (§5.6 rule 3)
// ─────────────────────────────────────────────────────────────

/** qualityObservations migration marker prefix (clientRequestId). */
export const MIGRATION_MARKER_PREFIX = 'legacy_quality_migration:';

/** Legacy marker: createdByName sentinel on migrated observations. */
export const MIGRATION_CREATED_BY = '__system_migration__';

// ─────────────────────────────────────────────────────────────
//  Config fingerprint (§8)
// ─────────────────────────────────────────────────────────────

/** The parameter set that defines a methodology revision. */
export const CONFIG_PARAMETERS = {
  version: RISK_METHODOLOGY_VERSION,
  frameMonths: FRAME_MONTHS,
  likelihood: { l2: LIKELIHOOD_L2, l3: LIKELIHOOD_L3, l4: LIKELIHOOD_L4 },
  severityWeights: SEVERITY_WEIGHTS,
  matrix: MATRIX,
  exactIndex: EXACT_INDEX,
  classificationRanges: CLASSIFICATION_RANGES,
  raiseSnap: RAISE_SNAP,
  breadthMinDimensions: BREADTH_MIN_DIMENSIONS,
  sharedWeight: SHARED_WEIGHT,
  chronicFrames: CHRONIC_FRAMES,
  kpiDecliningSteps: KPI_DECLINING_STEPS,
  nonIncidentFollowUpTypes: NON_INCIDENT_FOLLOW_UP_TYPES,
  followUpCategory: FOLLOW_UP_CATEGORY,
  categoryDimension: CATEGORY_DIMENSION,
  dynamicPrefixDimension: DYNAMIC_PREFIX_DIMENSION,
  deductionTypeSeverity: DEDUCTION_TYPE_SEVERITY,
  hrDeductionSeverity: HR_DEDUCTION_SEVERITY,
  attendanceTierSeverity: ATTENDANCE_TIER_SEVERITY,
  rootCauseResponsibility: ROOT_CAUSE_RESPONSIBILITY,
  issueCategoryFallback: ISSUE_CATEGORY_FALLBACK,
  capaIssueCategory: CAPA_ISSUE_CATEGORY,
  countFormallyAttributedDeductions: COUNT_FORMALLY_ATTRIBUTED_DEDUCTIONS,
  kpiSignalDimensions: KPI_SIGNAL_DIMENSIONS,
} as const;

/** FNV-1a 32-bit over the stable JSON of the parameter set. */
function fnv1a(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** Deterministic fingerprint — key order in CONFIG_PARAMETERS is fixed. */
export const CONFIG_FINGERPRINT = fnv1a(JSON.stringify(CONFIG_PARAMETERS));

// ─────────────────────────────────────────────────────────────
//  Consumer authority (compat plan §11)
// ─────────────────────────────────────────────────────────────

/**
 * WHICH engine's classification the consuming modules' own RULES read
 * (HR status escalation, Performance Hub, AOCC, Executive Insights…)
 * while risk-v2 is being validated against the legacy engine.
 *
 *   'risk-v1' — today's behaviour, byte for byte: rules read the
 *               legacy level; the v2 result is still computed and
 *               carried in each consumer's output (`riskAssessment`)
 *               so the two can be compared, but it decides nothing.
 *   'risk-v2' — rules read the canonical classification, and only
 *               when the assessment's status is ASSESSED (a
 *               non-assessed status never escalates).
 *
 * Deliberately NOT part of CONFIG_PARAMETERS: it never changes how a
 * result is computed, only which computed result a rule reads, so it
 * must not alter CONFIG_FINGERPRINT. Flip it once, after validation.
 */
export const RISK_CONSUMER_AUTHORITY: 'risk-v1' | 'risk-v2' = 'risk-v1';

// ─────────────────────────────────────────────────────────────
//  Confidence rule table (§7.2)
// ─────────────────────────────────────────────────────────────

export const CONFIDENCE_REASONS: Record<ConfidenceReason, string> = {
  SOURCE_UNAVAILABLE: 'مصدر بيانات غير متاح — التقييم مبني على تغطية جزئية',
  NO_SYSTEMATIC_COVERAGE: 'لا توجد تغطية منهجية (نتيجة حضور أو نتيجة KPI) لهذه الفترة',
  UNRESOLVED_OUTWEIGH_RESOLVED: 'عدد السجلات غير المحسومة يتجاوز المحسومة — النتيجة قابلة للتغيير',
  PARTIAL_SYSTEMATIC_COVERAGE: 'تغطية منهجية جزئية',
  UNMONITORED_DEPARTMENT: 'لا توجد متابعات مسجلة على قسم الموظف خلال الفترة',
  FULL_SYSTEMATIC_COVERAGE: 'تغطية منهجية كاملة',
};
