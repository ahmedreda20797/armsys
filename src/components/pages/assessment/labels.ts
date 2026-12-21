// ══════════════════════════════════════════════════════════════
//  Arabic-first user-facing labels for Corporate Assessment (§12)
//
//  Ordinary managers never see internal status codes like
//  INSUFFICIENT_DATA / PENDING_VERIFICATION / NOT_MEASURABLE /
//  EFFECTIVENESS_EVALUATED — every code maps to clear, concise Arabic.
// ══════════════════════════════════════════════════════════════

import type { AssessmentDimension, AssessmentLevel, EffectivenessVerdict, ImprovementActionStatus } from '@/lib/assessment/types';

export const MATURITY_AR: Record<string, string> = {
  Initial: 'أولي',
  Developing: 'قيد التطوير',
  Defined: 'محدد وموثق',
  Managed: 'مطبق وتتم إدارته',
  Optimized: 'محسن باستمرار',
  INSUFFICIENT_DATA: 'بيانات غير كافية',
};

/** The five maturity bands (0–4) with their numeric anchors (§6). */
export const MATURITY_BAND_LABELS_AR = [
  'أولي (0)',
  'قيد التطوير (1)',
  'محدد وموثق (2)',
  'مطبق وتتم إدارته (3)',
  'محسن باستمرار (4)',
] as const;

export const DATA_STATE_AR: Record<string, string> = {
  EVALUATED: 'مُقيَّم',
  INSUFFICIENT_DATA: 'المعلومات المتاحة غير كافية لإصدار تقييم موثوق',
  PENDING_VERIFICATION: 'في انتظار مراجعة الأدلة',
  NOT_MEASURABLE: 'لا تتوفر بيانات مناسبة لقياس هذا المعيار',
  NOT_APPLICABLE: 'غير منطبق على هذا النطاق',
};

export const DATA_STATE_SHORT_AR: Record<string, string> = {
  EVALUATED: 'مُقيَّم',
  INSUFFICIENT_DATA: 'بيانات غير كافية',
  PENDING_VERIFICATION: 'بانتظار مراجعة الأدلة',
  NOT_MEASURABLE: 'غير قابل للقياس بالبيانات الحالية',
  NOT_APPLICABLE: 'غير منطبق',
};

export const COMPLETENESS_AR: Record<string, string> = {
  COMPLETE: 'مكتمل البيانات',
  PARTIAL: 'تقييم جزئي',
  INSUFFICIENT_DATA: 'المعلومات المتاحة غير كافية لإصدار تقييم موثوق',
  PENDING_CLARIFICATION: 'بانتظار استكمال التوضيحات',
};

export const RUN_STATUS_AR: Record<string, string> = {
  draft: 'قيد الإعداد',
  in_review: 'قيد المراجعة والاعتماد',
  approved: 'معتمد',
};

export const CONFIDENCE_BAND_AR: Record<string, string> = {
  HIGH: 'موثوقية عالية',
  MEDIUM: 'موثوقية متوسطة',
  LOW: 'موثوقية منخفضة',
};

export const IMPACT_AR: Record<string, string> = {
  CRITICAL: 'أثر حرج',
  HIGH: 'أثر مرتفع',
  MEDIUM: 'أثر متوسط',
  LOW: 'أثر محدود',
};

export const QUESTION_STATUS_AR: Record<string, string> = {
  PENDING: 'بانتظار الإجابة',
  ANSWERED: 'تمت الإجابة',
  CONFIRMED: 'مؤكد إدارياً',
  SKIPPED: 'مؤجل',
  VOIDED: 'لم يعد مطلوباً',
};

export const ACTION_STATUS_AR: Record<ImprovementActionStatus | string, string> = {
  CREATED: 'مقترح جديد',
  ASSIGNED: 'معتمد ومُسند',
  STARTED: 'قيد التنفيذ',
  COMPLETED: 'مكتمل التنفيذ (بانتظار الدليل)',
  EVIDENCE_SUBMITTED: 'تم إرفاق الدليل (بانتظار التحقق)',
  EVIDENCE_VERIFIED: 'دليل مُتحقق منه (بانتظار قياس الأثر)',
  EFFECTIVENESS_EVALUATED: 'تم تقييم الفاعلية',
  IMPROVEMENT_CONFIRMED: 'تحسن مؤكد',
  REJECTED: 'مرفوض',
  DEFERRED: 'مؤجل',
  CANCELLED: 'ملغى',
};

export const EFFECTIVENESS_AR: Record<EffectivenessVerdict | string, string> = {
  pending: 'لم يُقَيَّم بعد',
  confirmed: 'فاعل — تحسن مؤكد',
  partially_effective: 'فاعل جزئياً',
  questionable: 'مشكوك فيه — يلزم إعادة تقييم',
  not_effective: 'غير فاعل',
};

export const FINDING_KIND_AR: Record<string, string> = {
  strength: 'نقطة قوة',
  weakness: 'نقطة ضعف',
  risk: 'مخاطرة',
  improvement_opportunity: 'فرصة تحسين',
  compliance_gap: 'فجوة امتثال',
};

export const FINDING_VERIFICATION_AR: Record<string, string> = {
  confirmed: 'نتيجة مؤكدة',
  provisional: 'نتيجة استرشادية',
  unverified: 'غير متحققة',
};

export const SEVERITY_AR: Record<string, string> = {
  critical: 'حرج',
  high: 'مرتفع',
  medium: 'متوسط',
  low: 'منخفض',
};

export const LEVEL_LABELS_AR: Record<AssessmentLevel, string> = {
  employee: 'موظف',
  team: 'فريق',
  department: 'قسم',
  process: 'عملية',
  workflow: 'سير عمل بين الأقسام',
  organization: 'المنظمة ككل',
};

export const DIM_LABELS_AR: Record<AssessmentDimension, string> = {
  performance: 'الأداء',
  compliance: 'الامتثال',
  risk: 'المخاطر',
  process_quality: 'جودة العمليات',
  management_maturity: 'النضج الإداري',
  improvement_effectiveness: 'فاعلية التحسين',
};

export const EMPLOYMENT_STATUS_AR: Record<string, string> = {
  active: 'على رأس العمل',
  inactive: 'غير نشط',
  archived: 'مؤرشف',
};

export const DATA_ITEM_STATUS_AR: Record<string, string> = {
  available: 'متوفرة',
  partial: 'متوفرة جزئياً',
  missing: 'غير متوفرة',
  not_applicable: 'غير منطبقة',
};

/** §4 — transparent evidence-source statuses (manifest). */
export const EVIDENCE_STATUS_AR: Record<string, string> = {
  LOADED_WITH_DATA: 'متوفرة ببيانات داخل الفترة',
  LOADED_NO_DATA: 'مقروءة — لا توجد سجلات',
  NOT_AVAILABLE: 'غير متاحة في النظام أصلاً',
  INSUFFICIENT_DATA: 'بيانات جزئية غير كافية',
  ACCESS_DENIED: 'محجوبة — غير مصرح لك بهذا المصدر',
  COLLECTION_FAILED: 'فشل جمعها — لن تُعامل كصفر',
  NOT_APPLICABLE: 'غير منطبقة على هذا الموضوع',
};

/** §3 — the explicit assessment-period kinds. */
export const PERIOD_KIND_AR: Record<string, string> = {
  month: 'الشهر الحالي',
  previous_month: 'الشهر السابق',
  last_3_months: 'آخر 3 أشهر',
  last_6_months: 'آخر 6 أشهر',
  last_12_months: 'آخر 12 شهراً',
  custom_range: 'نطاق مخصص',
  full_history: 'السجل الكامل',
};

export const PRELIMINARY_NOTE_AR = 'استنتاجات أولية من البيانات المجمعة — ليست نتائج مؤكدة وتحتاج تحققاً بشرياً';

/** §6 — advisory responsibility classifications (plain Arabic). */
export const RESPONSIBILITY_AR: Record<string, string> = {
  EMPLOYEE_RELATED: 'مرتبط بالموظف',
  DIRECT_MANAGER_RELATED: 'مرتبط بالمدير المباشر',
  DEPARTMENT_RELATED: 'مرتبط بالقسم',
  PROCESS_RELATED: 'مرتبط بالعملية/الإجراء',
  ORGANIZATION_RELATED: 'مرتبط بالمنظمة',
  EXTERNAL_FACTOR: 'عامل خارجي',
  UNDETERMINED: 'غير محدد — يحتاج تحقيقاً',
};

/** Plain-Arabic investigation options (§9.2) — ordinary managers see the
 *  business question first; technical names stay secondary/admin-only. */
export const RCA_PLAIN_AR: Record<string, { label: string; hint: string }> = {
  five_whys: { label: 'تتبع تسلسل الأسباب', hint: 'مناسب للأخطاء المتكررة أو المشكلات المحددة للوصول للسبب الجذري' },
  fishbone: { label: 'استكشاف العوامل المتعددة', hint: 'مناسب عندما تشترك عدة عوامل (أفراد، أساليب، أنظمة، بيئة)' },
  pareto: { label: 'تحديد الأولويات الأعلى أثراً', hint: 'مناسب عند تعدد المشكلات للتركيز على القلة الأكثر تكراراً' },
  fmea: { label: 'تقييم خطورة وأثر الفشل', hint: 'مناسب للأعطال التشغيلية عالية الأثر لترتيب الأولويات' },
  recurrence: { label: 'فحص عودة المشكلة بعد العلاج', hint: 'مناسب عندما تعود المشكلة رغم تنفيذ إجراء تصحيحي سابق' },
  dependency: { label: 'تحليل الاعتمادية بين الأقسام', hint: 'مناسب للتأخيرات الناتجة عن تسليم أو اعتماد بين جهات متعددة' },
};
