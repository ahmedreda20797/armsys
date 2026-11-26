// ══════════════════════════════════════════════════════════════
//  Risk Intelligence — Arabic label maps (Phase 3)
//
//  Presentation-only: canonical factor keys / follow-up types →
//  Arabic display labels. No logic, no data access. Used by the
//  trace endpoint so record summaries arrive presentation-ready
//  without leaking raw enum keys into management dialogs.
// ══════════════════════════════════════════════════════════════

/** Factor keys → Arabic labels (parity with the Risk Center page). */
export const RISK_FACTOR_AR: Record<string, string> = {
  delay: 'تأخيرات',
  absence: 'غيابات',
  quality: 'مشاكل جودة',
  hr: 'خصومات موارد بشرية',
  openFollowUp: 'متابعات مفتوحة',
  highPriorityFollowUp: 'متابعات عالية الأولوية',
  criticalFollowUp: 'متابعات حرجة',
  complaint: 'شكاوى عملاء',
  repeatedIssue: 'مشاكل متكررة',
  openCapa: 'كابا مفتوحة',
  overdueCapa: 'كابا متأخرة',
  criticalCapa: 'كابا حرجة',
  reopenedCapa: 'كابا معاد فتحها',
};

/** Follow-up types → Arabic labels (canonical seed vocabulary — the
 *  STATIC fallback; dynamically configured categories resolve through
 *  the master-data map passed by the caller, §DYNAMIC-LABELS). */
const FOLLOW_UP_TYPE_AR: Record<string, string> = {
  quality: 'مشكلة جودة',
  behavior: 'مشكلة سلوك',
  attendance: 'مشكلة حضور',
  productivity: 'مشكلة أداء',
  training: 'تدريب',
  coaching: 'توجيه',
  complaint: 'شكوى عميل',
  positive: 'ملاحظة إيجابية',
  improvement: 'فرصة تحسين',
  other: 'أخرى',
};

export const RISK_FACTOR_LABELS = {
  factor: (key: string): string => RISK_FACTOR_AR[key] ?? key,
  /**
   * Resolution chain (§DYNAMIC-LABELS): the CONFIGURED master-data
   * label first (dynamic/renamed categories), then the canonical seed
   * vocabulary, then the stored value verbatim (legacy free text);
   * empty → 'أخرى'. No key is ever silently renamed or merged.
   */
  followUpType: (
    type: string | null | undefined,
    dynamicLabels?: Readonly<Record<string, string>>,
  ): string => {
    if (!type || type.trim() === '') return 'أخرى';
    return dynamicLabels?.[type] ?? FOLLOW_UP_TYPE_AR[type] ?? type;
  },
};
