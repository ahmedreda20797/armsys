// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Viewer projection (§9)
//
//  ONE canonical calculation, permission-controlled detail.
//
//  The engine result is computed once per employee per frame with no
//  viewer parameter. This module projects that result for a viewer:
//
//    ALWAYS SHOWN   status, classification, index, breadth flag,
//                   confidence, frame, mode, methodology identity.
//    FILTERED       evidence detail — scenarios, pending items,
//                   undetermined count, corrective effectiveness, KPI
//                   signal — through the viewer's source visibility.
//    OMITTED, not
//    ZEROED         a dimension whose every scenario comes only from
//                   a restricted source.
//    CONSTANT       `restrictedSources` is derived from the viewer's
//                   permissions ALONE, so two employees' responses differ
//                   only by data the viewer may see — nothing reveals
//                   that hidden evidence exists for one of them.
//
//  Recommendations are REGENERATED from the projected view so a count
//  or a dimension label can never leak a restricted source.
//
//  PURE — no db, no React.
// ══════════════════════════════════════════════════════════════

import { isUndeterminedIncident } from './attribution';
import type { AssessEmployeeResult } from './assessment';
import { buildRecommendations } from './recommendations';
import type {
  AssessmentFrame,
  AssessmentMode,
  AssessmentStatus,
  Confidence,
  CorrectiveEffectiveness,
  EvidenceReason,
  KpiSignal,
  Likelihood,
  ModifierId,
  PendingItem,
  RiskCategory,
  RiskClassification,
  RiskDimension,
  RiskSource,
  ScenarioResult,
  Severity,
} from './types';

/** Which sources a viewer may see evidence from (false = restricted). */
export type SourceVisibility = Partial<Record<RiskSource, boolean>>;

export interface ProjectedScenario {
  category: RiskCategory;
  severity: Severity;
  baseLikelihood: Likelihood;
  likelihood: Likelihood;
  classification: RiskClassification;
  index: number;
  incidentCount: number;
  weightedCount: number;
  sources: RiskSource[];
  appliedModifiers: Array<{ id: ModifierId; effect: 1 | -1; detail: string }>;
}

export interface ProjectedDimension {
  dimension: RiskDimension;
  /** Canonical — the worst over ALL scenarios, shown or restricted. */
  classification: RiskClassification | null;
  index: number | null;
  /** Only scenarios with at least one visible source. */
  scenarios: ProjectedScenario[];
}

export interface ProjectedAssessment {
  methodologyVersion: string;
  configFingerprint: string;
  assessmentMode: AssessmentMode;
  frame: AssessmentFrame;
  computedAt: string;
  employeeId: string;
  status: AssessmentStatus;
  classification: RiskClassification | null;
  index: number | null;
  breadthRaised: boolean;
  confidence: Confidence;
  dimensions: ProjectedDimension[];
  pendingVerification: { count: number; items: PendingItem[] };
  undeterminedCount: number;
  /** null when the source behind it is restricted for this viewer. */
  kpiSignal: KpiSignal | null;
  correctiveEffectiveness: CorrectiveEffectiveness | null;
  recommendations: string[];
  /** Viewer-level constant — permissions only, never data. */
  restrictedSources: RiskSource[];
  /**
   * Systematic-coverage facts (§7.2) for the dimension display (§1.1).
   * The KPI half is masked when the viewer may not see performance —
   * a restricted viewer's display degrades honestly, it never leaks.
   */
  coverage: { attendance: boolean; kpi: boolean };
}

export interface ProjectionOptions {
  /** Source visibility from the viewer's section gate. */
  visibility: SourceVisibility;
  /** Whether the viewer may see performance (KPI) information. */
  kpiVisible?: boolean;
}

function projectScenario(scenario: ScenarioResult): ProjectedScenario {
  return {
    category: scenario.category,
    severity: scenario.severity,
    baseLikelihood: scenario.baseLikelihood,
    likelihood: scenario.likelihood,
    classification: scenario.classification,
    index: scenario.index,
    incidentCount: scenario.incidentCount,
    weightedCount: scenario.weightedCount,
    sources: scenario.sources,
    appliedModifiers: scenario.appliedModifiers,
  };
}

export function projectAssessment(
  result: AssessEmployeeResult,
  options: ProjectionOptions,
): ProjectedAssessment {
  const { assessment, evidence } = result;
  const { visibility } = options;
  const kpiVisible = options.kpiVisible ?? true;

  const restricted = (source: RiskSource): boolean => visibility[source] === false;
  const restrictedSources = (Object.keys(visibility) as RiskSource[])
    .filter((source) => visibility[source] === false)
    .sort();

  // ── Dimensions: keep those with ≥ 1 visible scenario; list only
  //    visible scenarios. The dimension's own classification stays
  //    canonical — it is an aggregate, like the overall one. ──
  const dimensions: ProjectedDimension[] = assessment.dimensions
    .map((dimension) => ({
      dimension: dimension.dimension,
      classification: dimension.classification,
      index: dimension.index,
      scenarios: dimension.scenarios
        .filter((scenario) => scenario.sources.some((source) => !restricted(source)))
        .map(projectScenario),
    }))
    .filter((dimension) => dimension.scenarios.length > 0);

  // ── Pending items ──
  const pendingItems = assessment.pendingVerification.items.filter(
    (item) => !restricted(item.source),
  );

  // ── Undetermined incidents with at least one visible member ──
  const undeterminedCount = evidence.incidents.filter(
    (incident) => isUndeterminedIncident(incident)
      && incident.members.some((member) => !restricted(member.source)),
  ).length;

  // ── Source-derived indicators ──
  const correctiveEffectiveness = restricted('capa') ? null : assessment.correctiveEffectiveness;
  const kpiSignal = kpiVisible ? assessment.kpiSignal : null;

  // ── Recommendations are rebuilt from what THIS viewer can see ──
  const recommendations = buildRecommendations({
    status: assessment.status,
    dimensions,
    pendingCount: pendingItems.length,
    confidence: assessment.confidence,
    correctiveEffectiveness: correctiveEffectiveness ?? 'NONE',
    kpiSignal: kpiSignal ?? 'NONE',
    undeterminedCount,
  });

  return {
    methodologyVersion: assessment.methodologyVersion,
    configFingerprint: assessment.configFingerprint,
    assessmentMode: assessment.assessmentMode,
    frame: assessment.frame,
    computedAt: assessment.computedAt,
    employeeId: assessment.employeeId,
    status: assessment.status,
    classification: assessment.classification,
    index: assessment.index,
    breadthRaised: assessment.breadthRaised,
    confidence: assessment.confidence,
    dimensions,
    pendingVerification: { count: pendingItems.length, items: pendingItems },
    undeterminedCount,
    kpiSignal,
    correctiveEffectiveness,
    recommendations,
    restrictedSources,
    coverage: { attendance: assessment.coverage.attendance, kpi: kpiVisible ? assessment.coverage.kpi : false },
  };
}

/** Reason label keys an evidence item may carry — re-exported for route DTOs. */
export type { EvidenceReason };
