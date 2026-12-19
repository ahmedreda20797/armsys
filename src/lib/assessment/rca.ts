// ══════════════════════════════════════════════════════════════
//  Phase 3B — Structured Root Cause Analysis (§8).
//
//  Deterministic builders. Suggested causes are ALWAYS labeled and
//  require human validation before they drive improvement plans —
//  correlation alone never becomes causation (correlationNote).
// ══════════════════════════════════════════════════════════════

import { ROOT_CAUSE_CATEGORIES } from '@/lib/capa-constants';
import { findingTopic } from './scoring';
import type { AssessmentFinding, RCAMethod } from './types';

export const RCA_METHODS: RCAMethod[] = ['five_whys', 'fishbone', 'pareto', 'fmea', 'recurrence', 'dependency'];

export const FISHBONE_CATEGORIES = [
  { key: 'man', label: 'الأفراد' },
  { key: 'machine', label: 'الأدوات والأنظمة' },
  { key: 'method', label: 'الأساليب والإجراءات' },
  { key: 'material', label: 'المدخلات والموارد' },
  { key: 'measurement', label: 'القياس والمتابعة' },
  { key: 'environment', label: 'بيئة العمل' },
] as const;

export interface FiveWhysStep { why: string; answer: string }

export function buildFiveWhysPayload(steps: FiveWhysStep[]): {
  steps: FiveWhysStep[]; rootCause: string | null; valid: boolean; error?: string;
} {
  if (steps.length < 1 || steps.length > 5) {
    return { steps, rootCause: null, valid: false, error: 'سلسلة الأسباب تحتاج من 1 إلى 5 مستويات.' };
  }
  const incomplete = steps.some((s) => !s.why?.trim() || !s.answer?.trim());
  if (incomplete) return { steps, rootCause: null, valid: false, error: 'كل مستوى يحتاج سؤال لماذا وجواباً.' };
  const last = steps[steps.length - 1];
  return { steps, rootCause: last.answer, valid: true };
}

export function buildFishbonePayload(
  causes: Array<{ category: string; description: string }>,
): { categories: Array<{ key: string; label: string; causes: string[] }>; valid: boolean; error?: string } {
  const validKeys = new Set(FISHBONE_CATEGORIES.map((c) => c.key));
  for (const c of causes) {
    if (!validKeys.has(c.category as never)) {
      return { categories: [], valid: false, error: `تصنيف غير معروف: ${c.category}` };
    }
  }
  const categories = FISHBONE_CATEGORIES.map((cat) => ({
    key: cat.key,
    label: cat.label,
    causes: causes.filter((c) => c.category === cat.key).map((c) => c.description),
  }));
  const total = causes.length;
  if (total === 0) return { categories, valid: false, error: 'أضف سبباً واحداً على الأقل.' };
  return { categories, valid: true };
}

export interface ParetoEntry { label: string; count: number; share: number; cumulativeShare: number }

/** Deterministic Pareto over finding TOPICS (no opinions). */
export function buildParetoPayload(findings: AssessmentFinding[]): { entries: ParetoEntry[]; vitalFew: string[] } {
  const counts = new Map<string, number>();
  for (const f of findings) {
    const label = `${findingTopic(f.title, f.description)} · ${f.dimension}`;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const total = findings.length;
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  let cum = 0;
  const entries: ParetoEntry[] = sorted.map(([label, count]) => {
    const share = total > 0 ? count / total : 0;
    cum += share;
    return { label, count, share: Math.round(share * 1000) / 1000, cumulativeShare: Math.round(cum * 1000) / 1000 };
  });
  const vitalFew = entries.filter((e) => e.cumulativeShare <= 0.8).map((e) => e.label);
  return { entries, vitalFew };
}

export interface FmeaItem {
  failure: string;
  severity: number;   // 1..10
  occurrence: number; // 1..10
  detection: number;  // 1..10
  rpn: number;        // s × o × d — deterministic
}

export function buildFmeaPayload(items: Array<Omit<FmeaItem, 'rpn'>>): { items: FmeaItem[]; valid: boolean; error?: string } {
  if (items.length === 0) return { items: [], valid: false, error: 'أضف وضع فشل واحداً على الأقل.' };
  const parsed: FmeaItem[] = [];
  for (const it of items) {
    const s = Number(it.severity); const o = Number(it.occurrence); const d = Number(it.detection);
    for (const [name, n] of [['الخطورة', s], ['التكرار', o], ['الاكتشاف', d]] as const) {
      if (!Number.isInteger(n) || n < 1 || n > 10) {
        return { items: [], valid: false, error: `${name} يجب أن تكون رقماً صحيحاً من 1 إلى 10.` };
      }
    }
    parsed.push({ failure: String(it.failure ?? '').trim(), severity: s, occurrence: o, detection: d, rpn: s * o * d });
  }
  return { items: parsed.sort((a, b) => b.rpn - a.rpn), valid: true };
}

/**
 * Suggested root-cause categories from CAPA's canonical taxonomy —
 * heuristic, labeled `requiresValidation`, never auto-confirmed.
 */
export function suggestRootCauseCategories(finding: AssessmentFinding): Array<{ category: string; description: string; source: 'clarification_engine' }> {
  const text = `${finding.title} ${finding.description}`;
  const out: Array<{ category: string; description: string; source: 'clarification_engine' }> = [];
  const push = (category: string, description: string) =>
    out.push({ category, description, source: 'clarification_engine' });
  if (/توثيق|سجل|وثيق/.test(text)) push('missing_procedure', 'غياب إجراء موثق — يلزم تأكيد بشري.');
  if (/تدريب|كفاء/.test(text)) push('lack_of_training', 'نقص تدريب محتمل — يلزم تأكيد بشري.');
  if (/تأخير|تأخر/.test(text)) push('workload', 'ضغط عمل أو اعتمادية خارجية محتملة — يلزم تأكيد بشري.');
  if (/تسليم|handover|مناوبة/.test(text)) push('communication_failure', 'فشل تواصل عند التسليم — يلزم تأكيد بشري.');
  if (/نظام|برنامج/.test(text)) push('system_limitation', 'قيد نظامي محتمل — يلزم تأكيد بشري.');
  if (out.length === 0) push('other', 'لا يوجد نمط كافٍ لاقتراح سبب محدد — التحليل البشري مطلوب.');
  // Ensure category values align with CAPA's canonical list where possible.
  const validValues = new Set(ROOT_CAUSE_CATEGORIES.map((c) => c.value));
  return out.filter((c) => validValues.has(c.category as never) || c.category === 'missing_procedure');
}

export const CORRELATION_NOTE =
  'الاقتراحات مستمدة من أنماط نصية في النتائج — الارتباط ليس سببية؛ التأكيد البشري شرط لتحويلها إلى أسباب جذرية معتمدة.';

// ── Guided methodology (§9.2/§9.3) ─────────────────────────────

/**
 * Deterministic methodology recommendation from the finding's nature —
 * ordinary users are never required to know the technical names.
 */
export function recommendRcaMethod(
  finding: AssessmentFinding,
  context: { similarFindingsCount?: number; confirmedActionFailed?: boolean } = {},
): { method: RCAMethod; reason: string } {
  const text = `${finding.title} ${finding.description}`;
  if (context.confirmedActionFailed || finding.recurrenceOf) {
    return { method: 'recurrence', reason: 'المشكلة عادت بعد إجراء تصحيحي — الأنسب تحليل التكرار وفحص فاعلية الإجراء السابق.' };
  }
  if (finding.severity === 'critical' && /انقطاع|توقف|فشل|خسارة|أزمة/.test(text)) {
    return { method: 'fmea', reason: 'فشل تشغيلي عالي الأثر — الأنسب تحليل أنماط الفشل وتأثيراته (FMEA) لترتيب الخطورة والتكرار والاكتشاف.' };
  }
  if (/اعتمادية|جهة خارجية|أقسام أخرى|بين الأقسام|تسليم/.test(text)) {
    return { method: 'dependency', reason: 'هناك إشارة لاعتمادية بين أطراف أو أقسام — الأنسب تحليل اعتماديات العملية قبل إسناد الأسباب للأفراد.' };
  }
  if ((context.similarFindingsCount ?? 0) >= 3) {
    return { method: 'pareto', reason: 'توجد فئات مشكلات متكررة متعددة — الأنسب تحليل باريتو لتركيز الجهد على القلة الحاكمة.' };
  }
  if (finding.dimension === 'process_quality' && /إجراء|توثيق|سير|مسار/.test(text)) {
    return { method: 'fishbone', reason: 'احتمال مساهمة عوامل متعددة (أفراد/أساليب/أنظمة/بيئة) — الأنسب عظمة السمكة (إيشيكاوا).' };
  }
  return { method: 'five_whys', reason: 'خطأ فردي أو مشكلة محددة قابلة للتتبع — الأنسب سلسلة الأسباب (5 لماذا) للوصول إلى الجذر.' };
}

/** Guided 5-Whys prompts (§9.3) — structured investigation, not a free form. */
export const FIVE_WHYS_PROMPTS: string[] = [
  'ما الذي حدث؟ (وصف المشكلة الفعلي)',
  'لماذا حدث ذلك؟',
  'لماذا وُجد هذا الشرط؟',
  'ما الذي سمح باستمرار هذا الشرط؟',
  'أي ضابط أو عملية أساسية أفسح المجال لذلك؟',
];
