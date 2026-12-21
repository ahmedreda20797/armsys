// ══════════════════════════════════════════════════════════════
//  Phase 3B — Dashboards & reporting builders (§11).
//
//  Separated metrics with explicit basis (Phase 3A doctrine):
//  dimensions stay separate, confirmed/provisional/AI-suggested/
//  insufficient-data never merge, and no percentage implies that a
//  high score means a healthy organization.
// ══════════════════════════════════════════════════════════════

import { DIMENSION_LABELS } from './types';
import { maturityFromBand } from './scoring';
import type {
  AssessmentDashboard, AssessmentDimension, AssessmentFinding, ClarificationQuestion,
  CorporateAssessment, ImprovementAction,
} from './types';

export const DASHBOARD_DISCLAIMERS = [
  'الدرجات العالية لا تعني منظمة سليمة — النتائج الحرجة معروضة دائماً بمعزل عن المتوسطات.',
  'إكمال إجراء التحسين لا يعني فاعليته — الفاعلية تُثبت بنتائج مقاسة بعد التحقق من الأدلة.',
  'غياب المعلومات لا يعني عدم وجود مشكلة — المعايير ببيانات غير كافية معروضة صراحة.',
  'لا تعني أي نسبة هنا حصول المنظمة على شهادة أو اعتماد رسمي.',
];

export function buildAssessmentDashboard(args: {
  assessments: CorporateAssessment[];
  findings: AssessmentFinding[];
  questions: ClarificationQuestion[];
  actions: ImprovementAction[];
  scopeLabel: string;
  todayISO: string;
}): AssessmentDashboard {
  const { assessments, findings, questions, actions, scopeLabel, todayISO } = args;

  // Dimension roll-up across the assessment set — each dimension keeps
  // its own result; no combined score is produced (§3 doctrine).
  const dimensionAgg = new Map<string, { bandSum: number; n: number; coverage: number[]; critical: number }>();
  for (const a of assessments) {
    for (const d of a.dimensionResults ?? []) {
      const agg = dimensionAgg.get(d.dimension) ?? { bandSum: 0, n: 0, coverage: [], critical: 0 };
      if (d.band !== null) {
        agg.bandSum += d.band;
        agg.n += 1;
      }
      agg.coverage.push(d.coverage);
      agg.critical += d.criticalFindings;
      dimensionAgg.set(d.dimension, agg);
    }
  }

  const assessmentIds = new Set(assessments.map((a) => a.id));
  const scopedFindings = findings.filter((f) => assessmentIds.has(f.assessmentId));
  const scopedQuestions = questions.filter((q) => assessmentIds.has(q.assessmentId));
  const scopedActions = actions.filter((a) => assessmentIds.has(a.assessmentId));

  const byKind: Record<string, number> = {};
  for (const f of scopedFindings) byKind[f.kind] = (byKind[f.kind] ?? 0) + 1;

  const planFor = (cadence: 'weekly' | 'monthly') => {
    const list = scopedActions.filter((a) => a.planCadence === cadence);
    return {
      total: list.length,
      confirmed: list.filter((a) => a.status === 'IMPROVEMENT_CONFIRMED').length,
      overdue: list.filter((a) => !['IMPROVEMENT_CONFIRMED', 'REJECTED', 'CANCELLED'].includes(a.status) && a.dueDate && String(a.dueDate) < todayISO).length,
      effectivenessConfirmed: list.filter((a) => a.effectiveness.verdict === 'confirmed' && !a.effectiveness.recurrenceDetected).length,
    };
  };

  const confidences = assessments.map((a) => a.confidence?.score ?? null).filter((s): s is number => s !== null);

  return {
    scopeLabel,
    basis: 'أبعاد منفصلة، نتائج مؤكدة ومن الاسترشادية، وأسئلة توضيح معلقة — كل مجموعة بأساس حسابها المعلن.',
    disclaimers: DASHBOARD_DISCLAIMERS,
    dimensions: [...dimensionAgg.entries()].map(([dimension, agg]) => {
      const band = agg.n > 0 ? Math.round((agg.bandSum / agg.n) * 100) / 100 : null;
      return {
        dimension: dimension as AssessmentDimension,
        band,
        maturity: maturityFromBand(band),
        coverage: agg.coverage.length > 0 ? Math.round((agg.coverage.reduce((s, c) => s + c, 0) / agg.coverage.length) * 1000) / 1000 : 0,
        criticalFindings: agg.critical,
      };
    }),
    findings: {
      total: scopedFindings.length,
      confirmed: scopedFindings.filter((f) => f.verification === 'confirmed').length,
      provisional: scopedFindings.filter((f) => f.verification === 'provisional').length,
      critical: scopedFindings.filter((f) => f.severity === 'critical' && f.kind !== 'strength').length,
      byKind,
    },
    plans: { weekly: planFor('weekly'), monthly: planFor('monthly') },
    clarification: {
      pending: scopedQuestions.filter((q) => q.status === 'PENDING').length,
      criticalPending: scopedQuestions.filter((q) => q.impact === 'CRITICAL' && q.status === 'PENDING').length,
      answered: scopedQuestions.filter((q) => q.status === 'ANSWERED' || q.status === 'CONFIRMED').length,
    },
    completeness: {
      complete: assessments.filter((a) => a.completeness === 'COMPLETE').length,
      partial: assessments.filter((a) => a.completeness === 'PARTIAL').length,
      insufficient: assessments.filter((a) => a.completeness === 'INSUFFICIENT_DATA').length,
      pendingClarification: assessments.filter((a) => a.completeness === 'PENDING_CLARIFICATION').length,
    },
    confidence: {
      avgScore: confidences.length > 0 ? Math.round((confidences.reduce((s, c) => s + c, 0) / confidences.length) * 100) / 100 : null,
      low: assessments.filter((a) => a.confidence?.band === 'LOW').length,
      medium: assessments.filter((a) => a.confidence?.band === 'MEDIUM').length,
      high: assessments.filter((a) => a.confidence?.band === 'HIGH').length,
    },
  };
}

// ── Employee assessment report (§11) — sensitive-data aware ────

export function buildEmployeeReport(args: {
  assessment: CorporateAssessment;
  results: Array<{ criterionTitle: string; dimension: string; band: number | null; dataState: string; justification: string }>;
  findings: AssessmentFinding[];
  questions: ClarificationQuestion[];
  actions: ImprovementAction[];
  /** Phase 3D additions (§10) — all optional, additive keys. */
  period?: unknown;
  coverage?: unknown;
  historicalAttribution?: unknown;
  responsibility?: unknown;
  comparison?: unknown;
  preliminaryFindings?: unknown;
}): Record<string, unknown> {
  const { assessment, results, findings, questions, actions } = args;
  return {
    assessmentId: assessment.id,
    scope: assessment.scope,
    period: assessment.periodLabel,
    // §10 — explicit period details (window, kind, comparison basis).
    periodDetails: args.period ?? null,
    completeness: assessment.completeness,
    confidence: assessment.confidence,
    // §4 — data collection coverage + historical attribution honesty.
    dataCoverage: args.coverage ?? null,
    historicalAttribution: args.historicalAttribution ?? null,
    performance: results.filter((r) => r.dimension === 'performance'),
    competencies: results.filter((r) => r.dimension === 'management_maturity'),
    qualityIndicators: results.filter((r) => r.dimension === 'process_quality'),
    riskIndicators: results.filter((r) => r.dimension === 'risk'),
    strengths: findings.filter((f) => f.kind === 'strength'),
    developmentOpportunities: findings.filter((f) => f.kind === 'improvement_opportunity' || f.kind === 'weakness'),
    // §6 — responsibility attribution (advisory, requires validation).
    responsibilityAttribution: args.responsibility ?? null,
    // §8 step 5 — preliminary observations (never validated conclusions).
    preliminaryFindings: args.preliminaryFindings ?? null,
    clarificationQuestions: questions.map((q) => ({
      id: q.id, question: q.question, status: q.status, impact: q.impact, why: q.generationReason,
      evidence: q.evidenceSummary ?? null,
    })),
    assessmentLimitations: assessment.limitations,
    developmentActions: actions.map((a) => ({
      id: a.id, title: a.title, status: a.status, dueDate: a.dueDate, effectiveness: a.effectiveness.verdict,
    })),
    // §10 — comparison with the previous compatible assessment only.
    comparison: args.comparison ?? null,
    disclaimers: DASHBOARD_DISCLAIMERS.slice(0, 3),
  };
}

// ── Process assessment report (§11) ────────────────────────────

export function buildProcessReport(args: {
  assessment: CorporateAssessment;
  results: Array<{ criterionTitle: string; dimension: string; band: number | null; dataState: string; justification: string }>;
  findings: AssessmentFinding[];
  questions: ClarificationQuestion[];
  actions: ImprovementAction[];
  ownerName: string | null;
  /** Phase 3D additions (§10) — all optional, additive keys. */
  period?: unknown;
  coverage?: unknown;
  historicalAttribution?: unknown;
  responsibility?: unknown;
  comparison?: unknown;
  preliminaryFindings?: unknown;
}): Record<string, unknown> {
  const { assessment, results, findings, questions, actions, ownerName } = args;
  return {
    assessmentId: assessment.id,
    processObjectives: assessment.scope.label,
    processOwner: ownerName,
    period: assessment.periodLabel,
    periodDetails: args.period ?? null,
    completeness: assessment.completeness,
    confidence: assessment.confidence,
    dataCoverage: args.coverage ?? null,
    historicalAttribution: args.historicalAttribution ?? null,
    processPerformance: results.filter((r) => r.dimension === 'performance'),
    failurePoints: findings.filter((f) => f.kind === 'weakness' || f.kind === 'risk'),
    risks: findings.filter((f) => f.kind === 'risk'),
    complianceRequirements: results.filter((r) => r.dimension === 'compliance'),
    responsibilityAttribution: args.responsibility ?? null,
    preliminaryFindings: args.preliminaryFindings ?? null,
    clarificationQuestions: questions.map((q) => ({
      id: q.id, question: q.question, status: q.status, impact: q.impact, why: q.generationReason,
      evidence: q.evidenceSummary ?? null,
    })),
    improvementRoadmap: actions
      .slice()
      .sort((a, b) => String(a.dueDate ?? '9999').localeCompare(String(b.dueDate ?? '9999')))
      .map((a) => ({
        id: a.id, title: a.title, cadence: a.planCadence, dueDate: a.dueDate,
        status: a.status, effectiveness: a.effectiveness.verdict,
      })),
    assessmentLimitations: assessment.limitations,
    comparison: args.comparison ?? null,
    disclaimers: DASHBOARD_DISCLAIMERS,
  };
}
