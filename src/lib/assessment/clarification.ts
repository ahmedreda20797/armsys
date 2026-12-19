// ══════════════════════════════════════════════════════════════
//  Phase 3B — Adaptive Data Completeness & Intelligent
//  Clarification Engine (§6 — mandatory core).
//
//  DETERMINISTIC and rule-based — questions are generated from real
//  information gaps, never from empty fields. Rules:
//    • Ask only when the answer could materially change a conclusion,
//      improve the assessment, or affect the improvement plan.
//    • Deduplicate by gapKey (kind + criterion + assessment) — the
//      same question is never asked twice.
//    • Surfaced in impact order, limited batches — sequential flow.
//    • Follow-up questions are generated from previous answers;
//      answers can make queued questions unnecessary (VOIDED, with
//      the full trail preserved — nothing is deleted).
//    • Unanswered questions never block a partial assessment and are
//      never read as zero / as compliance.
// ══════════════════════════════════════════════════════════════

import type {
  AssessmentDimension, ClarificationQuestion, FrameworkCriterion, GapImpact, GapKind,
} from './types';

export const MAX_ACTIVE_QUESTIONS = 5;

const IMPACT_RANK: Record<GapImpact, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };

/** Probe results per criterion — supplied by the route from verified data. */
export interface CriterionDataProbe {
  criterionId: string;
  dimension: AssessmentDimension;
  /** performance: is there an approved, documented target for the period?
   *  null/undefined = unknown (ask) · true/false = answered (never re-ask) */
  hasApprovedTarget?: boolean | null;
  /** employee level: formally approved job description exists? (same semantics) */
  hasJobDescription?: boolean | null;
  /** process quality: documented procedure for recurring errors exists?
   *  null = unknown · a known yes/no is a recorded fact, not a question */
  hasProcedure?: boolean | null;
  /** recurring errors were observed for this criterion (procedure question trigger) */
  recurringErrorsObserved?: boolean;
  /** delays observed that may be external, not personal */
  externalDependencySuspected?: boolean;
  /** a completed action lacks implementation evidence */
  correctiveEvidenceMissing?: boolean;
  /** Phase 3A rows in PENDING_VERIFICATION for the linked standard */
  pendingComplianceRowCount?: number;
  /** a manager_confirmation for this criterion was already CONFIRMED */
  managerConfirmed?: boolean;
  assessmentLevel?: string;
}

export interface GapSpec {
  gapKey: string;
  gapKind: GapKind;
  impact: GapImpact;
  criterionId: string | null;
  dimension: AssessmentDimension | null;
  generationReason: string;
  question: string;
  answerType: ClarificationQuestion['answerType'];
  options?: string[];
  validation?: ClarificationQuestion['validation'];
}

const DEFAULT_QUESTIONS: Record<GapKind, string> = {
  missing_approved_target: 'هل توجد مستهدفات أداء معتمدة وموثقة لهذه الفترة؟',
  missing_job_description: 'هل الوصف الوظيفي للموظف معتمد رسمياً وموثق؟',
  missing_procedure: 'هل يوجد إجراء موثق ومحدد للتعامل مع تكرار هذا الخطأ؟',
  external_dependency_attribution: 'هل التأخير الملاحظ سببه الموظف أم اعتمادية على عملية/جهة خارجية؟',
  missing_corrective_evidence: 'هل يوجد دليل موثق على تنفيذ الإجراء التصحيحي فعلياً؟',
  compliance_evidence_gap: 'هل يمكن إرفاق الدليل الناقص لدعم المتطلب المعلق من مكتبة المعايير؟',
  manager_confirmation: 'هل تؤكد الإدارة توثيق المتابعة والتصحيح للفترة المقيَّمة؟',
  missing_scope_definition: 'هل هناك خطة معتمدة لسد هذه الفجوة التوثيقية؟',
  custom: 'هل يمكن توضيح هذه النقطة؟',
};

/** Impact = "could this materially change a conclusion?" — the probe
 *  decides whether to even emit the gap. */
export function detectGaps(
  probes: CriterionDataProbe[],
  level: string,
): GapSpec[] {
  const gaps: GapSpec[] = [];
  for (const p of probes) {
    // Performance criteria without a KNOWN approved target — the score
    // would otherwise be an unsupported opinion. A documented "no" is
    // a recorded fact and is never re-asked.
    if (p.dimension === 'performance' && p.hasApprovedTarget == null) {
      gaps.push({
        gapKey: `missing_approved_target:${p.criterionId}`,
        gapKind: 'missing_approved_target',
        impact: level === 'employee' ? 'CRITICAL' : 'HIGH',
        criterionId: p.criterionId,
        dimension: p.dimension,
        generationReason: 'لا يوجد مستهدف أداء معتمد وموثق — أي تقييم للأداء بدونه يكون رأياً غير مدعوم.',
        question: DEFAULT_QUESTIONS.missing_approved_target,
        answerType: 'yes_no',
      });
    }
    // Employee assessments: responsibilities must be documented before
    // individual findings become fair.
    if (p.hasJobDescription === null || (level === 'employee' && p.hasJobDescription === undefined && p.dimension === 'performance')) {
      gaps.push({
        gapKey: `missing_job_description:${p.criterionId}`,
        gapKind: 'missing_job_description',
        impact: 'HIGH',
        criterionId: p.criterionId,
        dimension: p.dimension,
        generationReason: 'المسؤوليات غير موثقة — تمييز ضعف الأداء الشخصي عن ضعف النظام يتطلب هذا التأكيد.',
        question: DEFAULT_QUESTIONS.missing_job_description,
        answerType: 'yes_no',
      });
    }
    // Recurring errors with an UNKNOWN procedure — systemic, not personal.
    // A known absence (answered "no") is a finding, not a question.
    if (p.hasProcedure === null && p.recurringErrorsObserved === true) {
      gaps.push({
        gapKey: `missing_procedure:${p.criterionId}`,
        gapKind: 'missing_procedure',
        impact: 'HIGH',
        criterionId: p.criterionId,
        dimension: p.dimension,
        generationReason: 'أخطاء متكررة بدون إجراء موثق تشير إلى سبب نظامي — التأكيد يحول الملاحظة إلى نتيجة مؤكدة.',
        question: DEFAULT_QUESTIONS.missing_procedure,
        answerType: 'yes_no',
      });
    }
    // Attribution: employee vs external dependency — correlation is not causation.
    if (p.externalDependencySuspected === true) {
      gaps.push({
        gapKey: `external_dependency_attribution:${p.criterionId}`,
        gapKind: 'external_dependency_attribution',
        impact: 'MEDIUM',
        criterionId: p.criterionId,
        dimension: p.dimension,
        generationReason: 'التأخيرات قد تكون خارجية — الإسناد الخاطئ ينتج خطة تحسين خاطئة.',
        question: DEFAULT_QUESTIONS.external_dependency_attribution,
        answerType: 'single_choice',
        options: ['الموظف', 'اعتمادية خارجية', 'كلاهما'],
      });
    }
    // A completed action without implementation evidence is not proven effective.
    if (p.correctiveEvidenceMissing === true) {
      gaps.push({
        gapKey: `missing_corrective_evidence:${p.criterionId}`,
        gapKind: 'missing_corrective_evidence',
        impact: 'HIGH',
        criterionId: p.criterionId,
        dimension: p.dimension,
        generationReason: 'الإجراء مكتمل على الورق بلا دليل تنفيذ — الفاعلية تظل غير مثبتة.',
        question: DEFAULT_QUESTIONS.missing_corrective_evidence,
        answerType: 'evidence',
        validation: { required: true },
      });
    }
    // Phase 3A rows pending verification — missing evidence is never compliance.
    if ((p.pendingComplianceRowCount ?? 0) > 0) {
      gaps.push({
        gapKey: `compliance_evidence_gap:${p.criterionId}`,
        gapKind: 'compliance_evidence_gap',
        impact: 'CRITICAL',
        criterionId: p.criterionId,
        dimension: 'compliance',
        generationReason: `${p.pendingComplianceRowCount} متطلب امتثال بحالة PENDING_VERIFICATION — غياب الدليل لا يعني الامتثال.`,
        question: DEFAULT_QUESTIONS.compliance_evidence_gap,
        answerType: 'evidence',
        validation: { required: true },
      });
    }
    // Management maturity requires a documented-monitoring confirmation —
    // asked once; a CONFIRMED answer satisfies it for good.
    if (p.dimension === 'management_maturity' && p.managerConfirmed !== true) {
      gaps.push({
        gapKey: `manager_confirmation:${p.criterionId}`,
        gapKind: 'manager_confirmation',
        impact: 'MEDIUM',
        criterionId: p.criterionId,
        dimension: p.dimension,
        generationReason: 'النضج الإداري يُقيَّم بممارسات موثقة — تأكيد الإدارة يرفع موثوقية البعد.',
        question: DEFAULT_QUESTIONS.manager_confirmation,
        answerType: 'manager_confirmation',
      });
    }
  }
  return gaps;
}

// ── Answer → follow-up gaps (adaptive flow, §6.3) ──────────────

/** Deterministic follow-ups: an answer can CREATE new targeted gaps. */
export function followUpGaps(answered: ClarificationQuestion): GapSpec[] {
  const out: GapSpec[] = [];
  if (answered.gapKind === 'missing_job_description' && answered.answer === 'no') {
    out.push({
      gapKey: `missing_scope_definition:${answered.id}`,
      gapKind: 'missing_scope_definition',
      impact: 'MEDIUM',
      criterionId: answered.criterionId,
      dimension: answered.dimension,
      generationReason: 'اتباعاً لإجابتك (لا يوجد وصف وظيفي معتمد) — نحتاج معرفة إن كانت المعالجة مجدولة.',
      question: 'هل هناك خطة معتمدة لتوثيق واعتماد المسؤوليات؟',
      answerType: 'single_choice',
      options: ['نعم — مجدولة', 'لا — غير مجدولة'],
    });
  }
  if (answered.gapKind === 'missing_procedure' && answered.answer === 'no') {
    out.push({
      gapKey: `missing_scope_definition:${answered.id}`,
      gapKind: 'missing_scope_definition',
      impact: 'HIGH',
      criterionId: answered.criterionId,
      dimension: answered.dimension,
      generationReason: 'اتباعاً لإجابتك (لا يوجد إجراء موثق) — الأخطاء المتكررة ستبقى سبباً نظامياً حتى تُوثق المعالجة.',
      question: 'هل هناك خطة معتمدة لتوثيق الإجراء وتعميمه؟',
      answerType: 'single_choice',
      options: ['نعم — مجدولة', 'لا — غير مجدولة'],
    });
  }
  return out;
}

/** An answer can make queued questions unnecessary — VOIDED with trail. */
export function voidedGapKindsOnAnswer(answered: ClarificationQuestion): GapKind[] {
  if (answered.gapKind === 'missing_job_description' && answered.answer === 'yes') {
    return ['missing_scope_definition'];
  }
  if (answered.gapKind === 'missing_procedure' && answered.answer === 'yes') {
    return ['missing_scope_definition'];
  }
  return [];
}

// ── Wave generation — dedup + impact-ordered limited batch ─────

export function selectQuestionsForWave(
  gaps: GapSpec[],
  existing: ClarificationQuestion[],
): GapSpec[] {
  const askedKeys = new Set(existing.map((q) => q.gapKey));
  const openCount = existing.filter((q) => q.status === 'PENDING').length;
  const fresh = gaps
    .filter((g) => !askedKeys.has(g.gapKey))
    .sort((a, b) => IMPACT_RANK[a.impact] - IMPACT_RANK[b.impact]);
  const budget = Math.max(0, MAX_ACTIVE_QUESTIONS - openCount);
  return fresh.slice(0, budget);
}

// ── Answer validation (§6.4 — per-type rules) ──────────────────

export function validateAnswer(
  q: ClarificationQuestion,
  answer: unknown,
): { ok: boolean; label: string; error?: string } {
  const v = q.validation ?? {};
  switch (q.answerType) {
    case 'yes_no':
      if (answer !== 'yes' && answer !== 'no') return { ok: false, label: '', error: 'الإجابة يجب أن تكون نعم أو لا.' };
      return { ok: true, label: answer === 'yes' ? 'نعم' : 'لا' };
    case 'single_choice':
      if (typeof answer !== 'string' || !(q.options ?? []).includes(answer)) {
        return { ok: false, label: '', error: 'الإجابة يجب أن تكون أحد الخيارات المتاحة.' };
      }
      return { ok: true, label: answer };
    case 'multi_choice': {
      if (!Array.isArray(answer) || answer.length === 0) return { ok: false, label: '', error: 'اختر خياراً واحداً على الأقل.' };
      if (!answer.every((a) => typeof a === 'string' && (q.options ?? []).includes(a as string))) {
        return { ok: false, label: '', error: 'إحدى الاختيارات غير متاحة.' };
      }
      return { ok: true, label: answer.join('، ') };
    }
    case 'numeric': {
      const n = Number(answer);
      if (!Number.isFinite(n)) return { ok: false, label: '', error: 'أدخل رقماً صالحاً.' };
      if (v.min !== undefined && n < v.min) return { ok: false, label: '', error: `القيمة يجب أن تكون ≥ ${v.min}.` };
      if (v.max !== undefined && n > v.max) return { ok: false, label: '', error: `القيمة يجب أن تكون ≤ ${v.max}.` };
      return { ok: true, label: String(n) };
    }
    case 'percentage': {
      const n = Number(answer);
      if (!Number.isFinite(n) || n < 0 || n > 100) return { ok: false, label: '', error: 'النسبة يجب أن تكون بين 0 و100.' };
      return { ok: true, label: `${n}%` };
    }
    case 'date': {
      if (typeof answer !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(answer)) {
        return { ok: false, label: '', error: 'أدخل تاريخاً صالحاً (YYYY-MM-DD).' };
      }
      return { ok: true, label: answer };
    }
    case 'short_text': {
      const s = String(answer ?? '').trim();
      if (s.length === 0) return { ok: false, label: '', error: 'الإجابة مطلوبة.' };
      if (s.length > (v.maxLength ?? 200)) return { ok: false, label: '', error: `الحد الأقصى ${v.maxLength ?? 200} حرفاً.` };
      return { ok: true, label: s };
    }
    case 'detailed_text': {
      const s = String(answer ?? '').trim();
      if (s.length < (v.minLength ?? 10)) return { ok: false, label: '', error: `الشرح المفصل يحتاج ${v.minLength ?? 10} أحرف على الأقل.` };
      return { ok: true, label: s };
    }
    case 'evidence': {
      const ref = String((answer as { documentRef?: string })?.documentRef ?? '').trim();
      if (!ref) return { ok: false, label: '', error: 'إرفاق دليل (مرجع مستند) إلزامي لهذا السؤال.' };
      return { ok: true, label: `دليل: ${ref}` };
    }
    case 'manager_confirmation': {
      if (answer !== 'confirmed') return { ok: false, label: '', error: 'التأكيد الإداري يجب أن يكون صريحاً.' };
      return { ok: true, label: 'مؤكد إدارياً' };
    }
    default:
      return { ok: false, label: '', error: 'نوع إجابة غير معروف.' };
  }
}

/** Does this answer unblock its criterion for deterministic scoring? */
export function answerUnlocksCriterion(q: ClarificationQuestion): boolean {
  if (q.status !== 'ANSWERED' && q.status !== 'CONFIRMED') return false;
  if (q.answerType === 'manager_confirmation') return q.verification === 'CONFIRMED';
  return true;
}
