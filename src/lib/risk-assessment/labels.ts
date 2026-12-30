// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Arabic presentation labels
//
//  Presentation only: stable keys → business labels. No logic, no
//  data access. Raw keys never reach a business user (§12 of the
//  spec; same doctrine as lib/risk-intelligence/labels.ts and
//  quality-deductions/domain.ts).
// ══════════════════════════════════════════════════════════════

import type {
  AssessmentStatus,
  ConfidenceLevel,
  CorrectiveEffectiveness,
  EvidenceReason,
  KpiSignal,
  Responsibility,
  RiskClassification,
  RiskDimension,
  RiskSource,
  TrendDirection,
} from './types';
import { CONFIDENCE_REASONS } from './methodology.v2';

export const CLASSIFICATION_AR: Record<RiskClassification, string> = {
  low: 'منخفض',
  medium: 'متوسط',
  high: 'مرتفع',
  critical: 'حرج',
};

export const DIMENSION_AR: Record<RiskDimension, string> = {
  quality: 'الجودة',
  operational: 'التشغيل',
  attendance: 'الحضور والالتزام',
  conduct: 'السلوك',
  customer: 'العملاء',
  process: 'العملية والتنظيم',
};

export const SOURCE_AR: Record<RiskSource, string> = {
  followUp: 'متابعة يومية',
  observation: 'ملاحظة جودة',
  qualityDeduction: 'خصم جودة',
  hrDeduction: 'خصم موارد بشرية',
  attendance: 'نتيجة حضور',
  complaint: 'شكوى عميل',
  capa: 'كابا',
};

export const STATUS_AR: Record<AssessmentStatus, string> = {
  ASSESSED: 'تم التقييم',
  NO_IDENTIFIED_RISK: 'لا توجد مخاطر محددة',
  PENDING_VERIFICATION: 'بانتظار التحقق',
  INSUFFICIENT_DATA: 'بيانات غير كافية',
};

export const STATUS_HINT_AR: Record<AssessmentStatus, string> = {
  ASSESSED: 'التقييم مبني على حوادث موثقة ضمن الفترة',
  NO_IDENTIFIED_RISK: 'توجد تغطية منهجية ولا حوادث موثقة في الفترة — وليست «صفر خطر»',
  PENDING_VERIFICATION: 'توجد سجلات غير محسومة تحتاج تحققًا أو إسنادًا قبل التقييم',
  INSUFFICIENT_DATA: 'لا توجد تغطية منهجية كافية لإصدار تقييم',
};

export const CONFIDENCE_LEVEL_AR: Record<ConfidenceLevel, string> = {
  HIGH: 'مرتفعة',
  MEDIUM: 'متوسطة',
  LOW: 'منخفضة',
};

export const CONFIDENCE_REASON_AR = CONFIDENCE_REASONS;

export const RESPONSIBILITY_AR: Record<Responsibility, string> = {
  EMPLOYEE_RESPONSIBLE: 'مسؤولية الموظف',
  SHARED_RESPONSIBILITY: 'مسؤولية مشتركة',
  DEPARTMENT_RESPONSIBLE: 'مسؤولية القسم',
  PROCESS_RESPONSIBLE: 'مسؤولية العملية',
  MANAGEMENT_RESPONSIBLE: 'مسؤولية الإدارة',
  SYSTEM_RESPONSIBLE: 'مسؤولية النظام',
  EXTERNAL_FACTOR: 'عامل خارجي',
  UNDETERMINED: 'مسؤولية غير محددة',
};

export const CORRECTIVE_AR: Record<CorrectiveEffectiveness, string> = {
  NOT_VERIFIED: 'إجراء مكتمل دون تحقق من الفعالية',
  EFFECTIVE: 'إجراء فعّال (تم التحقق)',
  NOT_EFFECTIVE: 'إجراء غير فعّال',
  FAILED: 'فشل الإجراء التصحيحي (تكرار/إعادة فتح)',
  OVERDUE: 'إجراء متأخر عن الموعد',
  NONE: 'لا توجد إجراءات مرتبطة',
};

export const KPI_SIGNAL_AR: Record<KpiSignal, string> = {
  SUSTAINED_DECLINE: 'تراجع مستمر في نتائج الأداء (≥ 3 أشهر)',
  UNSUPPORTED_SIGNAL: 'تراجع في الأداء دون حادثة موثقة مرافقة — إشارة غير مدعومة',
  INSUFFICIENT_DATA: 'نتائج أداء غير كافية لتحديد اتجاه',
  NONE: 'لا يوجد اتجاه تراجع مستمر',
};

export const TREND_AR: Record<TrendDirection, string> = {
  improving: 'تحسن',
  deteriorating: 'تراجع',
  stable: 'مستقر',
  undetermined: 'غير قابل للمقارنة',
};

export const EVIDENCE_REASON_AR: Record<EvidenceReason, string> = {
  // §4 RECORD-DOCTRINE — precise, understandable pending reasons. A
  // follow-up is a documented INTERNAL record; attachments are
  // supporting evidence, not a condition.
  UNCORROBORATED: 'متابعة داخلية مسجلة — بانتظار التحقق',
  INTERNAL_PENDING_VERIFICATION: 'متابعة داخلية مسجلة — بانتظار التحقق',
  MISSING_EMPLOYEE_ATTRIBUTION: 'لا يوجد موظف محدد على السجل',
  INSUFFICIENT_INCIDENT_DETAILS: 'تفاصيل الحادثة غير كافية',
  CANCELLED: 'متابعة ملغاة',
  NON_INCIDENT_TYPE: 'نوع تطويري/إيجابي — ليست حادثة',
  AWAITING_APPROVAL: 'بانتظار الاعتماد',
  REJECTED: 'مرفوض',
  ARCHIVED: 'مؤرشف — سجل تاريخي',
  MIGRATED_DUPLICATE: 'نسخة مكررة — السجل القانوني هو الملاحظة بعد الترحيل',
  BONUS: 'ملاحظة مكافأة — ليست مخاطرة',
  NOT_A_DEDUCTION: 'ملاحظة إرشادية دون خصم نقاط',
  ATTRIBUTION_UNDETERMINED: 'المسؤولية غير محددة في السجل',
  UNLINKED: 'غير مرتبطة بموظف — تُعرض في المخاطر التنظيمية',
  RCA_PENDING: 'تحليل السبب الجذري غير مكتمل',
  NO_ASSOCIATED_EMPLOYEE: 'سبب بشري دون موظف مرتبط — قائمة غير محددة الإسناد',
  AWAITING_FINALIZATION: 'يوم محسوم بطلب معلق — بانتظار الإقرار النهائي',
  APPROVED: 'إجازة/إذن معتمد — ليست مخالفة',
  WAIVED: 'يوم معفى بالسماح — ليست مخالفة',
  ALLOWANCE: 'ضمن بدل الغياب الشهري',
  NO_RECORD: 'لا يوجد سجل حضور لهذا اليوم',
  NON_EVENT: 'يوم حضور طبيعي',
  SOURCE_UNAVAILABLE: 'المصدر غير متاح',
  SOURCE_UNAUTHORIZED: 'المصدر غير مصرح لك بعرضه',
  FUTURE_DATED: 'تاريخ السجل لاحق لليوم — ليست دليلًا بعد',
};

/** The index label — the number is a matrix position, never a probability. */
export const INDEX_LABEL_AR = 'مؤشر الخطر';

export const INDEX_EXPLANATION_AR =
  'موضع مصفوفة الخطر (الخطورة × الاحتمال) على مقياس 0–100 — ليس احتمال وقوع';

export const labelOf = {
  classification: (c: RiskClassification | null): string => (c ? CLASSIFICATION_AR[c] : '—'),
  dimension: (d: RiskDimension): string => DIMENSION_AR[d],
  status: (s: AssessmentStatus): string => STATUS_AR[s],
  reason: (r: EvidenceReason): string => EVIDENCE_REASON_AR[r] ?? r,
  source: (s: RiskSource): string => SOURCE_AR[s],
  responsibility: (r: Responsibility): string => RESPONSIBILITY_AR[r],
};
