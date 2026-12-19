// ══════════════════════════════════════════════════════════════
//  Phase 3B — Advisory layer (§12).
//
//  NO paid services, NO external AI calls here. The advisory layer is
//  a DETERMINISTIC explanation engine over verified assessment data:
//  every output cites the finding/criterion/answer ids it rests on,
//  is labeled advisory, and requires human validation. It NEVER:
//    invents data, computes authoritative scores, overrides compliance
//    status, approves evidence, or confirms effectiveness.
//
//  Integration point: outputs may be relayed through the existing AI
//  gateway (src/lib/ai — governance + audit) as CONTEXT, never as the
//  source of authoritative calculations.
// ══════════════════════════════════════════════════════════════

import { DIMENSION_LABELS } from './types';
import type {
  AdvisoryKind, AssessmentCriterionResult, AssessmentFinding,
  ClarificationQuestion, CorporateAssessment, DimensionResult, ImprovementAction,
} from './types';


export interface AdvisoryDraft {
  kind: AdvisoryKind;
  basedOn: string[];
  text: string;
  source: 'clarification_engine' | 'ai_advisory';
  requiresValidation: boolean;
}

/** Deterministic data summary over VERIFIED inputs only. */
export function summarizeAssessment(
  assessment: CorporateAssessment,
  results: AssessmentCriterionResult[],
  findings: AssessmentFinding[],
): AdvisoryDraft {
  const basedOn = [
    assessment.id,
    ...results.filter((r) => r.dataState === 'EVALUATED').map((r) => r.criterionId),
    ...findings.filter((f) => f.verification === 'confirmed').map((f) => f.id),
  ];
  const parts: string[] = [];
  for (const d of assessment.dimensionResults) {
    if (d.band !== null) {
      parts.push(`${DIMENSION_LABELS[d.dimension]}: ${d.maturity} (${d.band}/4، تغطية ${Math.round(d.coverage * 100)}%).`);
    } else {
      parts.push(`${DIMENSION_LABELS[d.dimension]}: بيانات غير كافية (${d.insufficientCriteria.length} معياراً معلقاً) — لا تُعتبر صفراً ولا درجة كاملة.`);
    }
  }
  const confirmed = findings.filter((f) => f.verification === 'confirmed');
  const provisional = findings.filter((f) => f.verification === 'provisional');
  if (provisional.length > 0) {
    parts.push(`${provisional.length} نتيجة استرشادية تنتظر تأكيد البيانات — لا تُبنى عليها خطط نهائية قبل التأكيد.`);
  }
  return {
    kind: 'data_summary',
    basedOn,
    text: `ملخص التقييم «${assessment.title}» (${assessment.completeness}، ثقة ${assessment.confidence?.band ?? 'غير محسوبة'}): ${parts.join(' ')}`,
    source: 'clarification_engine',
    requiresValidation: false,
  };
}

/** Suggest root causes from finding patterns — ALWAYS requires validation. */
export function suggestCausesAdvisory(findings: AssessmentFinding[]): AdvisoryDraft | null {
  const recurring = findings.filter((f) => f.recurrenceOf);
  if (recurring.length === 0) return null;
  return {
    kind: 'suggested_root_causes',
    basedOn: recurring.map((f) => f.id),
    text: `نمط تكرار مكتشف في ${recurring.length} نتيجة — التكرار بعد إجراء مؤكد الفاعلية يشير إلى سبب نظامي (إجراء/تواصل/متابعة). هذه فرضيات استرشادية تتطلب تحقق المحلل قبل اعتمادها كأسباب جذرية.`,
    source: 'clarification_engine',
    requiresValidation: true,
  };
}

/** Suggest clarification focus from pending critical questions. */
export function suggestQuestionsAdvisory(
  questions: ClarificationQuestion[],
  dims: DimensionResult[],
): AdvisoryDraft | null {
  const criticalPending = questions.filter((q) => q.impact === 'CRITICAL' && q.status === 'PENDING');
  const insufficientDims = dims.filter((d) => d.maturity === 'INSUFFICIENT_DATA');
  if (criticalPending.length === 0 && insufficientDims.length === 0) return null;
  const bits: string[] = [];
  if (criticalPending.length > 0) bits.push(`${criticalPending.length} سؤال حرج معلق يمنع الوثوق بالنتائج المتأثرة`);
  if (insufficientDims.length > 0) {
    bits.push(`الأبعاد التالية ببيانات غير كافية: ${insufficientDims.map((d) => DIMENSION_LABELS[d.dimension]).join('، ')}`);
  }
  return {
    kind: 'suggested_questions',
    basedOn: [...criticalPending.map((q) => q.id)],
    text: `الأولوية الآن: ${bits.join(' — ')}. الإجابة على هذه الأسئلة ترفع التغطية وتحول النتائج الاسترشادية إلى مؤكدة.`,
    source: 'clarification_engine',
    requiresValidation: false,
  };
}

/** Draft plan hints from open actions — advisory, managers decide. */
export function draftPlanAdvisory(
  actions: ImprovementAction[],
  assessmentId: string,
): AdvisoryDraft | null {
  const open = actions.filter((a) => a.assessmentId === assessmentId && !['IMPROVEMENT_CONFIRMED', 'REJECTED', 'CANCELLED'].includes(a.status));
  if (open.length === 0) return null;
  const overdue = open.filter((a) => a.dueDate && a.dueDate < new Date().toISOString().slice(0, 10));
  const unverified = open.filter((a) => ['COMPLETED', 'EVIDENCE_SUBMITTED'].includes(a.status));
  const bits: string[] = [`${open.length} إجراء تحسين مفتوح`];
  if (overdue.length > 0) bits.push(`${overdue.length} متأخر عن الاستحقاق`);
  if (unverified.length > 0) bits.push(`${unverified.length} مكتمل بلا تحقق أدلة — الاكتمال ليس فاعلية`);
  return {
    kind: 'plan_draft',
    basedOn: open.map((a) => a.id),
    text: `${bits.join('، ')}. مقترح: متابعة المتأخرات أسبوعياً، وتسريع التحقق من أدلة المكتمل قبل تقييم الفاعلية.`,
    source: 'clarification_engine',
    requiresValidation: true,
  };
}

/** Explain dimension movement between two versions of the same scope —
 *  cites both assessments; never compares incompatible framework versions. */
export function explainDifference(
  prev: CorporateAssessment,
  next: CorporateAssessment,
): AdvisoryDraft | null {
  if (prev.frameworkId !== next.frameworkId || prev.frameworkVersion !== next.frameworkVersion) {
    return {
      kind: 'trend_note',
      basedOn: [prev.id, next.id],
      text: 'لا مقارنة: إطاρα التقييمين بنسختي معايير مختلفتين — المقارنة التاريخية تتم بين نسخ متوافقة فقط.',
      source: 'clarification_engine',
      requiresValidation: false,
    };
  }
  const moved: Array<{ dimension: DimensionResult['dimension']; prev: number; next: number }> = [];
  for (const d of next.dimensionResults) {
    const p = prev.dimensionResults.find((x) => x.dimension === d.dimension);
    if (p?.band != null && d.band != null && Math.abs(d.band - p.band) >= 0.5) {
      moved.push({ dimension: d.dimension, prev: p.band, next: d.band });
    }
  }
  if (moved.length === 0) return null;
  const text = moved.map((m) =>
    `${DIMENSION_LABELS[m.dimension]}: ${m.prev} → ${m.next} (${m.next > m.prev ? 'تحسن' : 'تراجع'})`,
  ).join('؛ ');
  return {
    kind: 'pattern_explanation',
    basedOn: [prev.id, next.id],
    text: `تغيرات دالة بين التقييمين (نفس نسخة الإطار): ${text}. اقرأها مع نتائج المعايير وأسئلة التوضيح قبل استخلاص السبب.`,
    source: 'clarification_engine',
    requiresValidation: false,
  };
}
