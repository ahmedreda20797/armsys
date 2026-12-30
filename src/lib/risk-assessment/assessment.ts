// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Assessment assembly (§6–§9)
//
//  Pipeline per docs/RISK-METHODOLOGY.md:
//    normalize → cluster → attribute → analyse → evaluate → recommend
//
//  Purity: no db, no clock dependency beyond the injected `now`.
//  Every result carries methodologyVersion + configFingerprint +
//  assessmentMode + frame so a CURRENT assessment can never be
//  presented as an immutable snapshot (§8 — none exists).
//
//  Status (§7.1) — four distinct outcomes; missing data is never 0:
//    ASSESSED · NO_IDENTIFIED_RISK · PENDING_VERIFICATION ·
//    INSUFFICIENT_DATA
//
//  Confidence (§7.2) — the explicit rule table; it never changes a
//  classification or an index.
// ══════════════════════════════════════════════════════════════

import { isOverdueCAPA } from '@/lib/metrics/capaMetrics';
import { attributeIncidents, isUndeterminedIncident } from './attribution';
import type { RiskAssessmentSummary } from './contract';
import { evaluateKpiSignal } from './evidence/kpi';
import { isoDayOf } from './evidence/util';
import { frameFor, precedingFrames, windowMonthsOf } from './frame';
import { buildIncidents } from './incidents';
import { applyBreadthRule, rankOfClassification } from './matrix';
import { CONFIG_FINGERPRINT, RISK_METHODOLOGY_VERSION } from './methodology.v2';
import { normalizeEvidenceAsOf } from './normalize';
import { buildRecommendations } from './recommendations';
import { capaDimensions, buildScenarios, capaActionReferenceDay } from './scenarios';
import type {
  AssessmentFrame,
  AssessmentMode,
  AssessmentStatus,
  AttendanceResultRecord,
  CapaRecord,
  ComplaintRecord,
  Confidence,
  ConfidenceReason,
  CorrectiveEffectiveness,
  DimensionResult,
  EmployeeRiskAssessment,
  FollowUpRecord,
  HrDeductionRecord,
  Incident,
  KpiSignal,
  MonthlyKpiScore,
  NormalizedEvidence,
  ObservationRecord,
  QualityDeductionRecord,
  RiskDimension,
  RiskSource,
  ScenarioResult,
  TrendComparison,
  TrendNotComparableReason,
} from './types';

// ─────────────────────────────────────────────────────────────
//  Input
// ─────────────────────────────────────────────────────────────

export interface AssessEmployeeInput {
  employeeId: string;
  /** Records for this employee (+ their linked CAPAs) inside the window. */
  records: {
    followUps: ReadonlyArray<FollowUpRecord>;
    observations: ReadonlyArray<ObservationRecord>;
    qualityDeductions: ReadonlyArray<QualityDeductionRecord>;
    hrDeductions: ReadonlyArray<HrDeductionRecord>;
    complaints: ReadonlyArray<ComplaintRecord>;
    capaCases: ReadonlyArray<CapaRecord>;
    attendanceResults: ReadonlyArray<AttendanceResultRecord>;
  };
  /** The frame's END month YYYY-MM (current or selected). */
  endMonth: string;
  assessmentMode: AssessmentMode;
  now: Date;
  /** Monthly KPI scores (frozen snapshots + live value — §5.9). */
  kpiScores: ReadonlyArray<MonthlyKpiScore>;
  /** ≥1 internal follow-up recorded in the employee's department during the frame. */
  departmentMonitored: boolean;
  /** Read outcome per source ('unavailable' = read failure → confidence LOW). */
  sourcesStatus?: Partial<Record<RiskSource, 'available' | 'unavailable' | 'no_data'>>;
}

export interface AssessEmployeeResult {
  assessment: EmployeeRiskAssessment;
  /** The full evidence set consumed — trace/audit projection input. */
  evidence: { items: NormalizedEvidence[]; incidents: Incident[] };
  scenarios: ScenarioResult[];
}

// ─────────────────────────────────────────────────────────────
//  Confidence (§7.2) — the explicit rule table
// ─────────────────────────────────────────────────────────────

function computeConfidence(args: {
  sourcesStatus: Partial<Record<RiskSource, 'available' | 'unavailable' | 'no_data'>>;
  attendanceCovered: boolean;
  kpiCovered: boolean;
  pendingCount: number;
  resolvedCount: number;
  departmentMonitored: boolean;
}): Confidence {
  const reasons: ConfidenceReason[] = [];

  if (Object.values(args.sourcesStatus).includes('unavailable')) {
    return { level: 'LOW', reasons: ['SOURCE_UNAVAILABLE'] };
  }
  if (!args.attendanceCovered && !args.kpiCovered) {
    return { level: 'LOW', reasons: ['NO_SYSTEMATIC_COVERAGE'] };
  }
  if (args.pendingCount > args.resolvedCount) {
    return { level: 'LOW', reasons: ['UNRESOLVED_OUTWEIGH_RESOLVED'] };
  }
  if (args.attendanceCovered && args.kpiCovered && args.pendingCount === 0 && args.departmentMonitored) {
    return { level: 'HIGH', reasons: ['FULL_SYSTEMATIC_COVERAGE'] };
  }

  if (!args.attendanceCovered || !args.kpiCovered) reasons.push('PARTIAL_SYSTEMATIC_COVERAGE');
  if (!args.departmentMonitored) reasons.push('UNMONITORED_DEPARTMENT');
  if (reasons.length === 0) reasons.push('PARTIAL_SYSTEMATIC_COVERAGE');
  return { level: 'MEDIUM', reasons };
}

// ─────────────────────────────────────────────────────────────
//  Corrective-action effectiveness (§6.9)
// ─────────────────────────────────────────────────────────────

/** True when a verified incident of one of the CAPA's dimensions falls on/after `day`. */
function incidentOnOrAfter(
  dimensions: ReadonlySet<RiskDimension>,
  day: string | null,
  incidents: ReadonlyArray<Incident>,
): boolean {
  if (!day) return false;
  return incidents.some(
    (i) => i.weight > 0 && i.isoDay !== null && i.isoDay >= day && dimensions.has(i.dimension),
  );
}

function computeCorrectiveEffectiveness(
  capaCases: ReadonlyArray<CapaRecord>,
  windowIncidents: ReadonlyArray<Incident>,
  allIncidents: ReadonlyArray<Incident>,
  now: Date,
): CorrectiveEffectiveness {
  if (capaCases.length === 0) return 'NONE';

  // Strongest finding first. Completion alone is never effectiveness.
  if (capaCases.some((c) => c.status === 'reopened')) return 'FAILED';

  const recurrenceAfterAction = capaCases.some((capa) => {
    if (capa.correctiveStatus !== 'completed' && capa.status !== 'closed') return false;
    return incidentOnOrAfter(capaDimensions(capa, allIncidents), capaActionReferenceDay(capa), windowIncidents);
  });
  if (recurrenceAfterAction) return 'FAILED';

  if (capaCases.some((c) => c.verificationResult === 'not_effective' || c.verificationResult === 'partially_effective')) {
    return 'NOT_EFFECTIVE';
  }
  const effective = capaCases.find((c) => c.verificationResult === 'effective' && !!c.verificationDate);
  if (effective) {
    const later = incidentOnOrAfter(capaDimensions(effective, allIncidents), isoDayOf(effective.verificationDate), windowIncidents);
    return later ? 'NOT_EFFECTIVE' : 'EFFECTIVE';
  }
  if (capaCases.some((c) => isOverdueCAPA(c, now))) return 'OVERDUE';
  if (capaCases.some((c) => c.correctiveStatus === 'completed' && !c.verificationResult)) {
    return 'NOT_VERIFIED';
  }
  return 'NONE';
}

// ─────────────────────────────────────────────────────────────
//  Dimensions (§6.8)
// ─────────────────────────────────────────────────────────────

function aggregateDimensions(scenarios: ReadonlyArray<ScenarioResult>): DimensionResult[] {
  const byDimension = new Map<RiskDimension, ScenarioResult[]>();
  for (const scenario of scenarios) {
    const bucket = byDimension.get(scenario.dimension);
    if (bucket) bucket.push(scenario);
    else byDimension.set(scenario.dimension, [scenario]);
  }
  const out: DimensionResult[] = [];
  for (const [dimension, list] of byDimension) {
    let worst: ScenarioResult = list[0];
    for (const s of list) {
      if (rankOfClassification(s.classification) > rankOfClassification(worst.classification)
        || (s.classification === worst.classification && s.index > worst.index)) {
        worst = s;
      }
    }
    out.push({
      dimension,
      scenarios: list,
      classification: worst.classification,
      index: worst.index,
      sources: [...new Set(list.flatMap((s) => s.sources))].sort(),
    });
  }
  out.sort((a, b) => rankOfClassification(b.classification) - rankOfClassification(a.classification));
  return out;
}

// ─────────────────────────────────────────────────────────────
//  The assessment
// ─────────────────────────────────────────────────────────────

/**
 * Assess ONE person from PRE-BUILT evidence. The scope assessor
 * (data/assess-scope) normalizes and clusters ONCE for the whole
 * population and hands each person their incident subset, so the
 * list, trace and organizational views can never disagree. Items and
 * incidents may be shared objects — this function never mutates them.
 */
export interface AssessFromEvidenceInput
  extends Omit<AssessEmployeeInput, 'records'> {
  /** This person's normalized items (their own records). */
  items: ReadonlyArray<NormalizedEvidence>;
  /** Global incidents involving this person (members may include shared analysis CAPAs). */
  incidents: ReadonlyArray<Incident>;
  /** CAPA records acting on this person — the R1/R3 modifier context. */
  capaCases: ReadonlyArray<CapaRecord>;
  /** Stored attendance results for this person (coverage §7.2). */
  attendanceResults: ReadonlyArray<AttendanceResultRecord>;
}

export function assessEmployeeFromEvidence(input: AssessFromEvidenceInput): AssessEmployeeResult {
  const frame = frameFor(input.endMonth);
  if (!frame) throw new Error(`risk-v2: invalid endMonth ${input.endMonth}`);
  const windowMonths = windowMonthsOf(frame);
  const frameSet = new Set(frame.months);
  const items = [...input.items];
  const incidents = [...input.incidents];

  // ── Previous-frame dimension counts (R2) ──
  const previousFrameDimensionCounts: Array<ReadonlyMap<RiskDimension, number>> =
    precedingFrames(frame).map((months) => {
      const monthSet = new Set(months);
      const counts = new Map<RiskDimension, number>();
      for (const incident of incidents) {
        if (incident.weight <= 0 || !incident.monthKey || !monthSet.has(incident.monthKey)) continue;
        counts.set(incident.dimension, (counts.get(incident.dimension) ?? 0) + 1);
      }
      return counts;
    });

  // ── KPI supporting signal (§5.9) ──
  let kpiSignal: KpiSignal = evaluateKpiSignal(input.kpiScores, frame.to);

  // ── Scenarios (frame incidents that score) ──
  const scenarios = buildScenarios(incidents, {
    frameMonths: frame.months,
    windowMonths,
    previousFrameDimensionCounts,
    capaCases: input.capaCases,
    kpiSignal,
  });

  // R4 without a verified Quality/Operational incident = unsupported signal (§5.9).
  const scoringDimensions = new Set(scenarios.map((s) => s.dimension));
  if (kpiSignal === 'SUSTAINED_DECLINE'
    && !['quality', 'operational'].some((d) => scoringDimensions.has(d as RiskDimension))) {
    kpiSignal = 'UNSUPPORTED_SIGNAL';
  }

  const dimensions = aggregateDimensions(scenarios);

  // ── Overall classification + breadth rule (§6.8) ──
  let classification = scenarios.length > 0
    ? dimensions[0].classification
    : null;
  let breadthRaised = false;
  let index: number | null = null;
  if (classification) {
    const breadth = applyBreadthRule(dimensions, classification);
    classification = breadth.classification;
    breadthRaised = breadth.raised;
    if (breadthRaised && breadth.index !== null) {
      index = breadth.index;
    } else {
      const candidates = scenarios.filter((s) => s.classification === classification);
      index = Math.max(...candidates.map((s) => s.index));
    }
  }

  // ── Pending / resolved / undetermined ──
  const pendingItems = items.filter((i) => i.state === 'PENDING');
  // "Resolved records" are records with a settled outcome. A normal
  // presence day and a day with no record are not records anyone
  // created — excluding them keeps this rule independent of whether
  // the data layer slimmed presence days away.
  const NOT_A_RECORD: ReadonlySet<string> = new Set(['NON_EVENT', 'NO_RECORD']);
  const resolvedCount = items.filter(
    (i) => i.state === 'ELIGIBLE'
      || i.state === 'ORGANIZATIONAL'
      || (i.state === 'EXCLUDED' && !(i.stateReason && NOT_A_RECORD.has(i.stateReason))),
  ).length;
  const undeterminedCount = incidents.filter(isUndeterminedIncident).length;

  // ── Coverage (§7.2) ──
  const attendanceCovered = input.attendanceResults.some(
    (r) => typeof r.month === 'string' && frameSet.has(r.month),
  );
  const kpiCovered = input.kpiScores.some(
    (s) => s.score !== null && frameSet.has(s.monthKey),
  );
  const sourcesStatus = input.sourcesStatus ?? {};

  // ── Status (§7.1) — ordered, distinct outcomes ──
  let status: AssessmentStatus;
  if (scenarios.length > 0) {
    status = 'ASSESSED';
  } else if (pendingItems.length > 0) {
    status = 'PENDING_VERIFICATION';
  } else if (attendanceCovered || kpiCovered) {
    status = 'NO_IDENTIFIED_RISK';
  } else {
    status = 'INSUFFICIENT_DATA';
  }

  const confidence = computeConfidence({
    sourcesStatus,
    attendanceCovered,
    kpiCovered,
    pendingCount: pendingItems.length,
    resolvedCount,
    departmentMonitored: input.departmentMonitored,
  });

  const windowSet = new Set(windowMonths);
  const correctiveEffectiveness = computeCorrectiveEffectiveness(
    input.capaCases,
    incidents.filter((i) => i.weight > 0 && i.monthKey !== null && windowSet.has(i.monthKey)),
    incidents,
    input.now,
  );

  const assessment: EmployeeRiskAssessment = {
    methodologyVersion: RISK_METHODOLOGY_VERSION,
    configFingerprint: CONFIG_FINGERPRINT,
    assessmentMode: input.assessmentMode,
    frame: { months: [...frame.months], from: frame.from, to: frame.to },
    computedAt: input.now.toISOString(),
    snapshot: null,
    employeeId: input.employeeId,
    status,
    classification,
    index,
    breadthRaised,
    confidence,
    dimensions,
    pendingVerification: {
      count: pendingItems.length,
      items: pendingItems
        .slice()
        .sort((a, b) => (a.isoDay ?? '') < (b.isoDay ?? '') ? -1 : 1)
        .map((i) => ({
          key: i.key,
          source: i.source,
          recordId: i.recordId,
          category: i.category,
          reason: i.stateReason ?? 'UNCORROBORATED',
          isoDay: i.isoDay,
        })),
    },
    excludedCount: items.filter((i) => i.state === 'EXCLUDED').length,
    incidentCount: incidents.filter(
      (i) => i.weight > 0 && i.monthKey !== null && frameSet.has(i.monthKey),
    ).length,
    undeterminedCount,
    kpiSignal,
    correctiveEffectiveness,
    recommendations: buildRecommendations({
      status,
      dimensions,
      pendingCount: pendingItems.length,
      confidence,
      correctiveEffectiveness,
      kpiSignal,
      undeterminedCount,
    }),
    sourcesStatus,
    coverage: { attendance: attendanceCovered, kpi: kpiCovered },
  };

  return { assessment, evidence: { items, incidents }, scenarios };
}


/** Full-pipeline entry: records → evidence → incidents → assessment. */
export function assessEmployeeRisk(input: AssessEmployeeInput): AssessEmployeeResult {
  const items = normalizeEvidenceAsOf(input.records, input.now);
  const { incidents } = buildIncidents(items);
  attributeIncidents(incidents);
  return assessEmployeeFromEvidence({
    ...input,
    items,
    incidents,
    capaCases: input.records.capaCases,
    attendanceResults: input.records.attendanceResults,
  });
}

// ─────────────────────────────────────────────────────────────
//  Consumer summary (§9 — canonical, viewer-independent)
// ─────────────────────────────────────────────────────────────

/**
 * The canonical summary of an assessment — only the fields that are
 * identical for every viewer of the same employee. It carries no
 * evidence detail, so a consumer may hold it without a projection.
 */
export function summarizeAssessment(assessment: EmployeeRiskAssessment): RiskAssessmentSummary {
  return {
    methodologyVersion: assessment.methodologyVersion,
    configFingerprint: assessment.configFingerprint,
    assessmentMode: assessment.assessmentMode,
    frame: assessment.frame,
    status: assessment.status,
    classification: assessment.classification,
    index: assessment.index,
    breadthRaised: assessment.breadthRaised,
    confidence: assessment.confidence,
    incidentCount: assessment.incidentCount,
  };
}

// ─────────────────────────────────────────────────────────────
//  Trend (§6.10)
// ─────────────────────────────────────────────────────────────

const TREND_COMPARABLE_STATUSES: ReadonlySet<AssessmentStatus> = new Set(['ASSESSED', 'NO_IDENTIFIED_RISK']);

/**
 * Compare two frame assessments.
 *
 * Comparable only when BOTH frames were assessed on a sufficient
 * evidence base — status ASSESSED / NO_IDENTIFIED_RISK and confidence
 * not LOW (no systematic coverage, an unreadable source or unresolved
 * records outnumbering resolved ones all make a frame's conclusion
 * liable to change, so a direction between two of them would be
 * fabricated) — and when both were computed under the same methodology
 * version and parameters (§8).
 *
 * Direction: a classification change first (Improving / Deteriorating);
 * within the same classification the index — an ordered matrix
 * position — rising or falling gives the direction; equal is Stable.
 * "No identified risk" ranks below every assessed classification.
 */
export function compareAssessments(
  current: EmployeeRiskAssessment,
  previous: EmployeeRiskAssessment,
): TrendComparison {
  let blocked: TrendNotComparableReason | null = null;
  if (current.methodologyVersion !== previous.methodologyVersion
    || current.configFingerprint !== previous.configFingerprint) {
    blocked = 'METHODOLOGY_MISMATCH';
  } else if (!TREND_COMPARABLE_STATUSES.has(current.status) || !TREND_COMPARABLE_STATUSES.has(previous.status)) {
    blocked = 'NOT_ASSESSED';
  } else if (current.confidence.level === 'LOW' || previous.confidence.level === 'LOW') {
    blocked = 'LOW_CONFIDENCE';
  }

  const snapshotOf = (a: EmployeeRiskAssessment) => ({
    classification: a.classification,
    index: a.index,
    status: a.status,
  });
  if (blocked) {
    return { direction: 'undetermined', comparable: false, reason: blocked, from: null, to: null };
  }

  const currentRank = rankOfClassification(current.classification);
  const previousRank = rankOfClassification(previous.classification);
  let direction: TrendComparison['direction'];
  if (currentRank !== previousRank) {
    direction = currentRank < previousRank ? 'improving' : 'deteriorating';
  } else if (current.index !== null && previous.index !== null && current.index !== previous.index) {
    direction = current.index < previous.index ? 'improving' : 'deteriorating';
  } else {
    direction = 'stable';
  }
  return {
    direction,
    comparable: true,
    reason: null,
    from: snapshotOf(previous),
    to: snapshotOf(current),
  };
}
