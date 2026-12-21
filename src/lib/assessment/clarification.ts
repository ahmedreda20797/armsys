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
  AssessmentDimension, ClarificationQuestion, EvidenceManifest, FrameworkCriterion, GapImpact, GapKind,
} from './types';

export const MAX_ACTIVE_QUESTIONS = 5;
/** §5 — waves continue while material gaps remain; the TOTAL guard is a
 *  practical anti-runaway safeguard (40 questions per assessment), not
 *  an artificial cap on useful questions. */
export const MAX_TOTAL_QUESTIONS = 40;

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
  /** Arabic summary of the triggering evidence (shown under the reason). */
  evidenceSummary?: string;
  /** source record ids the gap rests on (traceability, capped). */
  evidenceBasis?: string[];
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
  kpi_unexplained_decline: 'نتائج المؤشرات تراجعت خلال الفترة — ما العامل المسؤول عن التراجع؟',
  kpi_missing_months: 'هل توجد أسباب موثقة لعدم احتساب قيم المؤشرات خلال بعض أشهر الفترة؟',
  complaints_unresolved: 'شكاوى العملاء ما زالت مفتوحة خلال الفترة — ما وضع معالجة أسبابها الجذرية؟',
  attendance_pattern: 'هل توجد مبررات موثقة (إجازات/ظروف معتمدة) لنمط الحضور خلال الفترة؟',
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

// ── Evidence-driven gap detection (§5.A — from the collected manifest) ──

/** Minimal criterion slice the evidence gaps attach to. */
export interface EvidenceGapCriterion {
  id: string;
  dimension: AssessmentDimension;
}

function firstCriterionOf(
  criteria: EvidenceGapCriterion[],
  dimension: AssessmentDimension,
): EvidenceGapCriterion | null {
  return criteria.find((c) => c.dimension === dimension) ?? null;
}

/**
 * §5.A — material gaps derived from the COLLECTED EVIDENCE (the §4
 * manifest facts), not from empty fields. Every gap cites its evidence
 * (summary + record ids) and targets the criterion its answer can
 * change. Questions the records already answer never fire here.
 */
export function detectEvidenceGaps(
  manifest: EvidenceManifest,
  criteria: EvidenceGapCriterion[],
): GapSpec[] {
  const gaps: GapSpec[] = [];
  const source = (key: string) => manifest.sources.find((s) => s.key === key) ?? null;
  const periodLabel = manifest.period.kind === 'full_history'
    ? 'السجل الكامل'
    : manifest.period.months.length === 1
      ? manifest.period.months[0]!
      : `${manifest.period.fromMonth} → ${manifest.period.toMonth}`;

  // 1. Unexplained KPI decline → attribution (responsibility §6 hook).
  const kpi = source('kpi');
  if (kpi?.facts) {
    const decline = kpi.facts.decline as number | null;
    if (typeof decline === 'number' && decline <= -5) {
      const criterion = firstCriterionOf(criteria, 'performance');
      gaps.push({
        gapKey: `kpi_unexplained_decline:${criterion?.id ?? 'subject'}:${periodLabel}`,
        gapKind: 'kpi_unexplained_decline',
        impact: 'HIGH',
        criterionId: criterion?.id ?? null,
        dimension: 'performance',
        generationReason: `نتائج المؤشرات تراجعت خلال فترة التقييم — إسناد المسؤولية بدون تحديد العامل (أحمال/قدرات/خارجي) ينتج خطة تحسين خاطئة.`,
        evidenceSummary: kpi.summary,
        evidenceBasis: (kpi.facts.recordIds as string[]) ?? [],
        question: DEFAULT_QUESTIONS.kpi_unexplained_decline,
        answerType: 'single_choice',
        options: ['توزيع أحمال غير متوازن', 'فجوة قدرات أو تدريب', 'عوامل خارجية موثقة', 'سبب آخر موثق', 'غير محدد'],
      });
    }
    // 2. Missing KPI months inside a bounded window — disclosed absence.
    const missing = (kpi.facts.monthsMissing as string[]) ?? [];
    if (missing.length > 0 && manifest.period.months.length > 1) {
      const criterion = firstCriterionOf(criteria, 'performance');
      gaps.push({
        gapKey: `kpi_missing_months:${criterion?.id ?? 'subject'}:${periodLabel}`,
        gapKind: 'kpi_missing_months',
        impact: 'MEDIUM',
        criterionId: criterion?.id ?? null,
        dimension: 'performance',
        generationReason: `${String(missing.length)} شهراً داخل الفترة بلا قيم مؤشرات مخزنة — الغياب يُفصح عنه ولا يُعتبر صفراً، ويحتاج سبباً موثقاً.`,
        evidenceSummary: kpi.summary,
        evidenceBasis: (kpi.facts.recordIds as string[]) ?? [],
        question: DEFAULT_QUESTIONS.kpi_missing_months,
        answerType: 'yes_no',
      });
    }
  }

  // 3. Repeated quality-observation category → procedure gap (systemic).
  const obs = source('quality_observations');
  if (obs?.facts) {
    const repeated = (obs.facts.repeatedCategories as Array<{ name: string; count: number }>) ?? [];
    if (repeated.length > 0 && repeated[0]!.count >= 2) {
      const criterion = firstCriterionOf(criteria, 'process_quality');
      gaps.push({
        gapKey: `missing_procedure:${criterion?.id ?? 'subject'}`,
        gapKind: 'missing_procedure',
        impact: 'HIGH',
        criterionId: criterion?.id ?? null,
        dimension: 'process_quality',
        generationReason: `ملاحظات الجودة تتكرر في التصنيف نفسه («${repeated[0]!.name}» × ${String(repeated[0]!.count)}) — التكرار يشير إلى سبب نظامي؛ توثيق الإجراء يحول الملاحظة إلى نتيجة مؤكدة.`,
        evidenceSummary: obs.summary,
        evidenceBasis: (obs.facts.recordIds as string[]) ?? [],
        question: DEFAULT_QUESTIONS.missing_procedure,
        answerType: 'yes_no',
      });
    }
  }

  // 4. Closed CAPA without documented effectiveness.
  const capa = source('capa');
  if (capa?.facts) {
    const missingEff = capa.facts.effectivenessMissing as number;
    if (typeof missingEff === 'number' && missingEff >= 1) {
      const criterion = firstCriterionOf(criteria, 'improvement_effectiveness');
      gaps.push({
        gapKey: `missing_corrective_evidence:${criterion?.id ?? 'subject'}:${periodLabel}`,
        gapKind: 'missing_corrective_evidence',
        impact: 'HIGH',
        criterionId: criterion?.id ?? null,
        dimension: 'improvement_effectiveness',
        generationReason: `${String(missingEff)} حالة CAPA مقفلة بلا نتيجة فاعلية موثقة — الإقفال وحده لا يثبت أن المشكلة لم تعد.`,
        evidenceSummary: capa.summary,
        evidenceBasis: (capa.facts.recordIds as string[]) ?? [],
        question: DEFAULT_QUESTIONS.missing_corrective_evidence,
        answerType: 'evidence',
        validation: { required: true },
      });
    }
  }

  // 5. Open customer complaints inside the period.
  const complaints = source('complaints');
  if (complaints?.facts) {
    const open = complaints.facts.open as number;
    if (typeof open === 'number' && open >= 1) {
      const criterion = firstCriterionOf(criteria, 'performance');
      gaps.push({
        gapKey: `complaints_unresolved:${criterion?.id ?? 'subject'}:${periodLabel}`,
        gapKind: 'complaints_unresolved',
        impact: 'MEDIUM',
        criterionId: criterion?.id ?? null,
        dimension: 'performance',
        generationReason: `${String(open)} شكوى عميل ما زالت مفتوحة خلال الفترة — وضع معالجة الأسباب يحدد أثر النتيجة على تقييم الأداء.`,
        evidenceSummary: complaints.summary,
        evidenceBasis: (complaints.facts.recordIds as string[]) ?? [],
        question: DEFAULT_QUESTIONS.complaints_unresolved,
        answerType: 'single_choice',
        options: ['تمت معالجة الأسباب الجذرية', 'قيد المعالجة', 'لم تُعالج بعد'],
      });
    }
  }

  // 6. Attendance pattern needing documented justification.
  const att = source('attendance_results');
  if (att?.facts) {
    const late = att.facts.totalLateDays as number;
    const absent = att.facts.totalAbsentDays as number;
    if (typeof late === 'number' && typeof absent === 'number' && late + absent >= 3) {
      const criterion = firstCriterionOf(criteria, 'performance');
      gaps.push({
        gapKey: `attendance_pattern:${criterion?.id ?? 'subject'}:${periodLabel}`,
        gapKind: 'attendance_pattern',
        impact: 'MEDIUM',
        criterionId: criterion?.id ?? null,
        dimension: 'performance',
        generationReason: `نمط الحضور داخل الفترة (تأخير ${String(late)} يوم، غياب ${String(absent)} يوم) يستدعي التحقق من المبررات الموثقة قبل أي إسناد للنتيجة.`,
        evidenceSummary: att.summary,
        evidenceBasis: (att.facts.recordIds as string[]) ?? [],
        question: DEFAULT_QUESTIONS.attendance_pattern,
        answerType: 'yes_no',
      });
    }
  }

  return gaps;
}

// ── Answer → follow-up gaps (adaptive flow, §6.3 / §5.E) ───────

/** Deterministic follow-ups: an answer can CREATE new targeted gaps (§5.E). */
export function followUpGaps(answered: ClarificationQuestion): GapSpec[] {
  const out: GapSpec[] = [];
  const push = (spec: Omit<GapSpec, 'gapKey'> & { index: number }) => {
    const { index, ...rest } = spec;
    out.push({ gapKey: `${answered.id}-fu-${index}`, ...rest });
  };
  if (answered.gapKind === 'missing_job_description' && answered.answer === 'no') {
    push({
      index: 1,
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
    push({
      index: 1,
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
  // §5.E — conditional families off the KPI-decline attribution answer.
  if (answered.gapKind === 'kpi_unexplained_decline' && answered.answer === 'فجوة قدرات أو تدريب') {
    push({
      index: 1,
      gapKind: 'custom',
      impact: 'MEDIUM',
      criterionId: answered.criterionId,
      dimension: answered.dimension,
      generationReason: 'اتباعاً لإجابتك (فجوة قدرات أو تدريب) — نتحقق إن سبق تقديم التدريب قبل إسناد السبب للفرد.',
      question: 'هل سبق تقديم تدريب على المهارات المرتبطة بهذه المؤشرات؟',
      answerType: 'yes_no',
    });
    push({
      index: 2,
      gapKind: 'custom',
      impact: 'MEDIUM',
      criterionId: answered.criterionId,
      dimension: answered.dimension,
      generationReason: 'اتباعاً لإجابتك — توثيق الاحتياج التدريبي يحول النتيجة إلى خطة تطوير قابلة للتنفيذ.',
      question: 'هل يوجد توثيق معتمد للاحتياج التدريبي المطلوب؟',
      answerType: 'yes_no',
    });
    push({
      index: 3,
      gapKind: 'custom',
      impact: 'LOW',
      criterionId: answered.criterionId,
      dimension: answered.dimension,
      generationReason: 'اتباعاً لإجابتك — أثر التدريب السابق يحدد إن كانت المشكلة في التدريب أو في غيره.',
      question: 'هل تحسنت النتائج بعد أي تدريب سابق؟',
      answerType: 'yes_no',
    });
  }
  if (answered.gapKind === 'kpi_unexplained_decline' && answered.answer === 'توزيع أحمال غير متوازن') {
    push({
      index: 1,
      gapKind: 'custom',
      impact: 'MEDIUM',
      criterionId: answered.criterionId,
      dimension: answered.dimension,
      generationReason: 'اتباعاً لإجابتك (توزيع أحمال غير متوازن) — وصف التوزيع الفعلي مطلوب لفهم أثره على النتائج.',
      question: 'كيف كان توزيع الأحمال/العملاء خلال الفترة؟ (وصف موجز)',
      answerType: 'short_text',
      validation: { minLength: 5, maxLength: 300 },
    });
    push({
      index: 2,
      gapKind: 'custom',
      impact: 'MEDIUM',
      criterionId: answered.criterionId,
      dimension: answered.dimension,
      generationReason: 'اتباعاً لإجابتك — إبلاغ الإدارة يحدد مسؤولية المعالجة (إدارية أو تنظيمية).',
      question: 'هل تم إبلاغ المدير المباشر بهذا التوزيع خلال الفترة؟',
      answerType: 'yes_no',
    });
  }
  if (answered.gapKind === 'kpi_unexplained_decline' && answered.answer === 'عوامل خارجية موثقة') {
    push({
      index: 1,
      gapKind: 'custom',
      impact: 'MEDIUM',
      criterionId: answered.criterionId,
      dimension: answered.dimension,
      generationReason: 'اتباعاً لإجابتك (عوامل خارجية) — تحديد العامل وفترته يحمي من نسبة تراجع غير مسؤول عنه.',
      question: 'ما العامل الخارجي المؤثر وما الفترة التي تأثرت منه تحديداً؟',
      answerType: 'short_text',
      validation: { minLength: 5, maxLength: 300 },
    });
    push({
      index: 2,
      gapKind: 'custom',
      impact: 'MEDIUM',
      criterionId: answered.criterionId,
      dimension: answered.dimension,
      generationReason: 'اتباعاً لإجابتك — الدليل الموثق يحول التعليل من رأي إلى حقيقة قابلة للتحقق.',
      question: 'هل يوجد دليل موثق على هذا العامل الخارجي؟',
      answerType: 'evidence',
      validation: { required: true },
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
  const totalAsked = existing.length;
  const fresh = gaps
    .filter((g) => !askedKeys.has(g.gapKey))
    .sort((a, b) => IMPACT_RANK[a.impact] - IMPACT_RANK[b.impact]);
  // Two budgets: per-wave open-question usability cap, and the
  // anti-runaway total cap (§5 — waves continue while material gaps
  // remain; neither cap converts missing info into a negative answer).
  const budget = Math.min(
    Math.max(0, MAX_ACTIVE_QUESTIONS - openCount),
    Math.max(0, MAX_TOTAL_QUESTIONS - totalAsked),
  );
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
