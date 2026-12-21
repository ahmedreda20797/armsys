// ══════════════════════════════════════════════════════════════
//  Phase 3D — Responsibility & Causality Intelligence (§6).
//
//  A negative result is NEVER automatically attributed to the
//  employee. Classification is DETERMINISTIC and advisory:
//    • attribution answers (structured clarification questions) are
//      the primary evidence — each attribution family maps to a
//      classification through a documented, testable table;
//    • collected facts contribute only HYPOTHESES (e.g. a documented
//      procedure gap points at the process, not the person);
//    • every output cites its basis (question ids / source keys) and
//      is labeled requiresValidation — a human confirms before any
//      HR-relevant use. Conflicting answers yield UNDETERMINED, never
//      a forced choice.
// ══════════════════════════════════════════════════════════════

import type {
  ClarificationQuestion, EvidenceManifest, ResponsibilityAssessment, ResponsibilityClassification,
} from './types';

/** Attribution gap kinds whose answers carry responsibility weight. */
export const ATTRIBUTION_GAP_KINDS: ReadonlySet<string> = new Set([
  'kpi_unexplained_decline',
  'external_dependency_attribution',
  'complaints_unresolved',
]);

/**
 * Answer → classification mapping for attribution questions (§6).
 * 'كلاهما' and unknown reasons never guess — they stay UNDETERMINED.
 */
export const ATTRIBUTION_ANSWER_MAP: Record<string, ResponsibilityClassification> = {
  'الموظف': 'EMPLOYEE_RELATED',
  'اعتمادية خارجية': 'EXTERNAL_FACTOR',
  'عوامل خارجية موثقة': 'EXTERNAL_FACTOR',
  'فجوة قدرات أو تدريب': 'EMPLOYEE_RELATED',
  'توزيع أحمال غير متوازن': 'DIRECT_MANAGER_RELATED',
  'كلاهما': 'UNDETERMINED',
  'سبب آخر موثق': 'UNDETERMINED',
  'غير محدد': 'UNDETERMINED',
  'تمت معالجة الأسباب الجذرية': 'PROCESS_RELATED',
  'قيد المعالجة': 'UNDETERMINED',
  'لم تُعالج بعد': 'PROCESS_RELATED',
};

const RESPONSIBILITY_AR: Record<ResponsibilityClassification, string> = {
  EMPLOYEE_RELATED: 'مرتبط بالموظف',
  DIRECT_MANAGER_RELATED: 'مرتبط بالمدير المباشر',
  DEPARTMENT_RELATED: 'مرتبط بالقسم',
  PROCESS_RELATED: 'مرتبط بالعملية/الإجراء',
  ORGANIZATION_RELATED: 'مرتبط بالمنظمة',
  EXTERNAL_FACTOR: 'عامل خارجي',
  UNDETERMINED: 'غير محدد — يحتاج تحقيقاً',
};

export function responsibilityLabelAr(c: ResponsibilityClassification): string {
  return RESPONSIBILITY_AR[c];
}

/**
 * Classify responsibility from the assessment's ANSWERED attribution
 * questions — the most recent attribution answer wins; conflicting
 * families collapse to UNDETERMINED with both cited. Pure.
 */
export function classifyResponsibilityFromAnswers(
  questions: ClarificationQuestion[],
): ResponsibilityAssessment | null {
  const answered = questions
    .filter((q) => (q.status === 'ANSWERED' || q.status === 'CONFIRMED') && ATTRIBUTION_GAP_KINDS.has(q.gapKind))
    .sort((a, b) => String(b.answeredAt ?? '').localeCompare(String(a.answeredAt ?? '')));
  if (answered.length === 0) return null;

  const latest = answered[0]!;
  const mapped = ATTRIBUTION_ANSWER_MAP[String(latest.answer)];
  if (!mapped) return null;

  const classifications = new Set(answered
    .map((q) => ATTRIBUTION_ANSWER_MAP[String(q.answer)])
    .filter((c): c is ResponsibilityClassification => !!c));
  const conflicted = classifications.size > 1
    && !(classifications.size === 2 && classifications.has('UNDETERMINED'));

  const classification: ResponsibilityClassification = conflicted ? 'UNDETERMINED' : mapped;
  const basisRefs = answered.map((q) => q.id);
  const rationale = conflicted
    ? `إجابات الإسناد متعارضة (${[...classifications].map(responsibilityLabelAr).join(' / ')}) — التصنيف يبقى غير محدد حتى يكتمل التحقيق، ولا يُسند النتيجة لأي طرف تلقائياً.`
    : `حسب إجابة التوضيح الموثقة (${latest.answerLabel ?? String(latest.answer)}): التصنيف الاسترشادي للمسؤولية «${responsibilityLabelAr(classification)}» — تحليلي واسترشادي ويتطلب تأكيداً بشرياً قبل أي استخدام إداري.`;
  return {
    classification,
    rationale,
    basisRefs,
    source: 'clarification_engine',
    requiresValidation: true,
  };
}

/**
 * Hypotheses from COLLECTED FACTS only (never from answers):
 *   • a missing procedure behind repeated observations → PROCESS;
 *   • repeated follow-up types with open items → PROCESS;
 *   • a documented KPI decline with no attribution answer yet stays
 *     UNDETERMINED — facts alone never blame anyone.
 * Returns null when the facts carry no responsible signal.
 */
export function classifyResponsibilityHypothesis(manifest: EvidenceManifest): ResponsibilityAssessment | null {
  const obs = manifest.sources.find((s) => s.key === 'quality_observations');
  const repeated = (obs?.facts?.repeatedCategories as Array<{ name: string; count: number }>) ?? [];
  if (repeated.length > 0 && repeated[0]!.count >= 2) {
    return {
      classification: 'PROCESS_RELATED',
      rationale: `فرضية استرشادية من الأدلة المجمعة: تكرار ملاحظات الجودة في التصنيف نفسه («${repeated[0]!.name}» × ${String(repeated[0]!.count)}) يشير إلى سبب في العملية/الإجراء أكثر منه إلى الفرد — فرضية تُتحقق ولا تُعتمد تلقائياً.`,
      basisRefs: (obs?.facts?.recordIds as string[]) ?? [],
      source: 'clarification_engine',
      requiresValidation: true,
    };
  }
  const fu = manifest.sources.find((s) => s.key === 'followups');
  const repeatedTypes = (fu?.facts?.repeatedTypes as Array<{ type: string; count: number }>) ?? [];
  if (repeatedTypes.length > 0 && repeatedTypes[0]!.count >= 2) {
    return {
      classification: 'PROCESS_RELATED',
      rationale: `فرضية استرشادية من الأدلة المجمعة: تكرار سجلات المتابعة من النوع نفسه («${repeatedTypes[0]!.type}» × ${String(repeatedTypes[0]!.count)}) يشير إلى معالجة غير جذرية في العملية — فرضية تُتحقق ولا تُعتمد تلقائياً.`,
      basisRefs: (fu?.facts?.recordIds as string[]) ?? [],
      source: 'clarification_engine',
      requiresValidation: true,
    };
  }
  return null;
}
