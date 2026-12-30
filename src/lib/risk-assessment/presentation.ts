// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT — Source-record PRESENTATION resolver
//
//  The ONE place source records become business-facing labels. Raw
//  database ids, prefixed evidence keys (obs:, cmp:, fu:) and internal
//  category keys NEVER reach a business user through this module's
//  resolvers (approved §1.4) — while identifiers stay intact
//  internally for relationships, traceability, authorization,
//  deduplication and audit.
//
//  Resolution order per category key:
//    obs:<categoryId>  → observationCategories master data
//                        (name / nameEn — §DYNAMIC-LABELS; renamed
//                        categories keep rendering historical records)
//    cmp:<complaintType> → complaintTypes master data, then the
//                        system vocabulary seed
//    fu:<followUpType> → followUpTypes master data, then the system
//                        vocabulary seed
//    canonical key     → the system vocabulary, then a readable
//                        prettified fallback (never the raw key)
//
//  PURE — no db, no React. The caller supplies master-data label maps
//  it already loaded (server route or client query); without them the
//  system vocabulary + prettified fallbacks still apply, so a missing
//  master-data read degrades to readable text, never to raw keys.
// ══════════════════════════════════════════════════════════════

import type { Locale } from '@/lib/i18n/dictionary';
import type { RiskSource } from './types';

/** [Arabic, English] pair — Arabic is the source label (§I18N-BOUNDARY). */
type LabelPair = [string, string];

// ─────────────────────────────────────────────────────────────
//  Source types
// ─────────────────────────────────────────────────────────────

export const SOURCE_LABELS: Record<RiskSource, LabelPair> = {
  followUp: ['متابعة يومية', 'Daily follow-up'],
  observation: ['ملاحظة جودة', 'Quality observation'],
  qualityDeduction: ['خصم جودة', 'Quality deduction'],
  hrDeduction: ['خصم موارد بشرية', 'HR deduction'],
  attendance: ['نتيجة حضور', 'Attendance result'],
  complaint: ['شكوى عميل', 'Customer complaint'],
  capa: ['إجراء تصحيحي', 'CAPA'],
};

export function sourceLabel(source: RiskSource, locale: Locale | undefined): string {
  const pair = SOURCE_LABELS[source];
  return locale === 'en' ? pair[1] : pair[0];
}

/** The SPA page id each source record lives on (lib/store navigateTo). */
export const SOURCE_PAGE_ID: Record<RiskSource, string> = {
  followUp: 'followUps',
  observation: 'observations',
  qualityDeduction: 'quality',
  hrDeduction: 'hrDeductions',
  attendance: 'attendance',
  complaint: 'complaints',
  capa: 'capa',
};

/** Page + record for "View Source Record" — the page revalidates authorization. */
export function sourceRecordPageId(source: RiskSource): string {
  return SOURCE_PAGE_ID[source];
}

// ─────────────────────────────────────────────────────────────
//  System vocabularies (the canonical risk category keys)
// ─────────────────────────────────────────────────────────────

const CATEGORY_LABELS: Record<string, LabelPair> = {
  quality_issue: ['مشكلة جودة', 'Quality issue'],
  compliance: ['مخالفة التزام', 'Compliance'],
  safety: ['سلامة', 'Safety'],
  attendance_issue: ['مشكلة حضور', 'Attendance issue'],
  lateness: ['تأخير', 'Lateness'],
  unauthorized_absence: ['غياب بلا إذن', 'Unauthorized absence'],
  behavior_issue: ['مشكلة سلوك', 'Conduct issue'],
  policy_violation: ['مخالفة سياسة', 'Policy violation'],
  hr_deduction: ['خصم موارد بشرية', 'HR deduction'],
  operational_error: ['خطأ تشغيلي', 'Operational error'],
  sales_error: ['خطأ مبيعات', 'Sales error'],
  customer_complaint: ['شكوى عميل', 'Customer complaint'],
  process_failure: ['فشل عملية', 'Process failure'],
  system_failure: ['فشل نظام', 'System failure'],
  training_gap: ['فجوة تدريب', 'Training gap'],
  other: ['أخرى', 'Other'],
};

/** CAPA issue-category vocabulary — canonical Arabic labels (capa-constants seeds). */
const CAPA_ISSUE_LABELS: Record<string, LabelPair> = {
  quality_issue: ['مشكلة جودة', 'Quality issue'],
  attendance_issue: ['مشكلة حضور', 'Attendance issue'],
  behavior_issue: ['مشكلة سلوك', 'Conduct issue'],
  training_issue: ['مشكلة تدريب', 'Training issue'],
  customer_complaint: ['شكوى عميل', 'Customer complaint'],
  process_failure: ['فشل عملية', 'Process failure'],
  system_error: ['خطأ نظام', 'System error'],
  sales_error: ['خطأ مبيعات', 'Sales error'],
  operations_error: ['خطأ تشغيلي', 'Operations error'],
  other: ['أخرى', 'Other'],
};

/** CAPA root-cause vocabulary — canonical Arabic labels (capa-constants seeds). */
const CAPA_ROOT_CAUSE_LABELS: Record<string, LabelPair> = {
  lack_of_training: ['نقص تدريب', 'Lack of training'],
  human_error: ['خطأ بشري', 'Human error'],
  poor_process: ['عملية ضعيفة', 'Poor process'],
  missing_procedure: ['إجراء مفقود', 'Missing procedure'],
  communication_failure: ['فشل تواصل', 'Communication failure'],
  system_limitation: ['قيود النظام', 'System limitation'],
  workload: ['ضغط عمل', 'Workload'],
  management_issue: ['مشكلة إدارية', 'Management issue'],
  other: ['أخرى', 'Other'],
};

/** Complaint type system vocabulary (master data may override). */
const COMPLAINT_TYPE_LABELS: Record<string, LabelPair> = {
  service_quality: ['جودة الخدمة', 'Service quality'],
  pricing_error: ['خطأ تسعير', 'Pricing error'],
  communication: ['تواصل', 'Communication'],
  delay: ['تأخير', 'Delay'],
  product_issue: ['مشكلة منتج', 'Product issue'],
  other: ['أخرى', 'Other'],
};

/** Follow-up type system vocabulary (master data may override). */
const FOLLOW_UP_TYPE_LABELS: Record<string, LabelPair> = {
  quality: ['جودة', 'Quality'],
  attendance: ['حضور', 'Attendance'],
  productivity: ['إنتاجية', 'Productivity'],
  behavior: ['سلوك', 'Conduct'],
  complaint: ['شكوى', 'Complaint'],
  positive: ['إيجابي', 'Positive'],
  training: ['تدريب', 'Training'],
  coaching: ['إرشاد', 'Coaching'],
  improvement: ['تحسين', 'Improvement'],
  other: ['أخرى', 'Other'],
};

/** Quality-deduction type vocabulary (the stored `type` values). */
const DEDUCTION_TYPE_LABELS: Record<string, LabelPair> = {
  quality_issue: ['مشكلة جودة', 'Quality issue'],
  compliance: ['مخالفة التزام', 'Compliance'],
  safety: ['سلامة', 'Safety'],
  other: ['أخرى', 'Other'],
};

// ─────────────────────────────────────────────────────────────
//  Resolution
// ─────────────────────────────────────────────────────────────

/** Master-data label maps a caller may supply (already loaded). */
export interface PresentationLabels {
  /** Observation categories master data (id → {name, nameEn}). */
  observationCategories?: ReadonlyArray<{ id: string; name?: string; nameEn?: string }>;
  /** getSimpleListLabels('followUpTypes') — Arabic label per type key. */
  followUpTypeLabels?: Readonly<Record<string, string>>;
  /** getSimpleListLabels('complaintTypes') — Arabic label per type key. */
  complaintTypeLabels?: Readonly<Record<string, string>>;
}

/** 'obs:abc' → 'abc' — prefixed dynamic keys used by the engine. */
function stripPrefix(category: string, prefix: string): string | null {
  return category.startsWith(`${prefix}:`) ? category.slice(prefix.length + 1) : null;
}

/** The localized unclassified label (same convention as the observations reports). */
function uncategorized(locale: Locale | undefined): string {
  return locale === 'en' ? 'Uncategorized' : 'غير مصنّف';
}

/** A readable fallback for an UNKNOWN key — never the raw key itself. */
export function prettifyKey(key: string, locale: Locale | undefined): string {
  const words = key.split(/[_\s]+/).filter(Boolean);
  if (words.length === 0) return uncategorized(locale);
  if (locale === 'en') {
    return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
  }
  // Arabic: the key vocabulary is Latin; the words render as-is with
  // spaces (readable, clearly a label, never a database id).
  return words.join(' ');
}

const pairOf = (map: Record<string, LabelPair>, key: string, locale: Locale | undefined): string | null => {
  const pair = map[key];
  if (!pair) return null;
  return locale === 'en' ? pair[1] : pair[0];
};

/** Follow-up type label — master data (Arabic) wins, system vocabulary fallback. */
export function followUpTypeLabel(type: string | null | undefined, locale: Locale | undefined, labels?: PresentationLabels): string {
  if (!type) return locale === 'en' ? '—' : '—';
  const master = labels?.followUpTypeLabels?.[type];
  if (master) return master;
  return pairOf(FOLLOW_UP_TYPE_LABELS, type, locale) ?? prettifyKey(type, locale);
}

/** Complaint type label — master data wins, system vocabulary fallback. */
export function complaintTypeLabel(type: string | null | undefined, locale: Locale | undefined, labels?: PresentationLabels): string {
  if (!type) return '—';
  const master = labels?.complaintTypeLabels?.[type];
  if (master) return master;
  return pairOf(COMPLAINT_TYPE_LABELS, type, locale) ?? prettifyKey(type, locale);
}

/** CAPA issue category label (system vocabulary — no master data exists). */
export function capaIssueCategoryLabel(category: string | null | undefined, locale: Locale | undefined): string {
  if (!category) return '—';
  return pairOf(CAPA_ISSUE_LABELS, category, locale) ?? prettifyKey(category, locale);
}

/** CAPA root-cause category label (system vocabulary). */
export function capaRootCauseLabel(category: string | null | undefined, locale: Locale | undefined): string {
  if (!category) return '—';
  return pairOf(CAPA_ROOT_CAUSE_LABELS, category, locale) ?? prettifyKey(category, locale);
}

/** Quality/HR deduction stored `type` label. */
export function deductionTypeLabel(type: string | null | undefined, locale: Locale | undefined): string {
  if (!type) return '—';
  return pairOf(DEDUCTION_TYPE_LABELS, type, locale) ?? pairOf(CATEGORY_LABELS, type, locale) ?? prettifyKey(type, locale);
}

/**
 * The risk CATEGORY label — the display face of the engine's stable
 * category keys (RiskCategory). Dynamic prefixes resolve through the
 * caller's master data; canonical keys through the system vocabulary.
 */
export function categoryLabel(category: string | null | undefined, locale: Locale | undefined, labels?: PresentationLabels): string {
  if (!category) return locale === 'en' ? 'Unclassified' : 'غير مصنّف';

  const obsId = stripPrefix(category, 'obs');
  if (obsId !== null) {
    const hit = labels?.observationCategories?.find((c) => c.id === obsId);
    if (hit) return locale === 'en' ? (hit.nameEn || hit.name || uncategorized(locale)) : (hit.name || uncategorized(locale));
    // No master-data row: a readable multi-word id prettifies; an
    // opaque machine id (cuid-like, no separators) degrades to the
    // localized unclassified label — never the raw id.
    if (/^[a-z0-9-]{12,}$/i.test(obsId) && !obsId.includes('-')) return uncategorized(locale);
    return prettifyKey(obsId, locale);
  }

  const cmpType = stripPrefix(category, 'cmp');
  if (cmpType !== null) return complaintTypeLabel(cmpType, locale, labels);

  const fuType = stripPrefix(category, 'fu');
  if (fuType !== null) return followUpTypeLabel(fuType, locale, labels);

  return pairOf(CATEGORY_LABELS, category, locale) ?? prettifyKey(category, locale);
}

// ─────────────────────────────────────────────────────────────
//  Record titles — human-readable, with safe fallbacks
// ─────────────────────────────────────────────────────────────

/** The strongest human title a raw record row carries (stored fields only). */
export function recordTitleOf(
  source: RiskSource,
  row: Record<string, unknown> | null | undefined,
  locale: Locale | undefined,
  labels?: PresentationLabels,
): string | null {
  if (!row) return null;
  const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
  switch (source) {
    case 'followUp':
      return text(row.subject);
    case 'observation':
      // Observations carry no free-text subject: the category name IS
      // the title (the same face the observations page shows).
      return categoryLabel(typeof row.categoryId === 'string' ? `obs:${row.categoryId}` : null, locale, labels);
    case 'qualityDeduction':
      return text(row.description) ?? deductionTypeLabel(text(row.type), locale);
    case 'hrDeduction':
      return text(row.reason) ?? deductionTypeLabel(text(row.type), locale);
    case 'complaint':
      return text(row.title) ?? complaintTypeLabel(text(row.complaintType), locale, labels);
    case 'capa':
      return text(row.title);
    case 'attendance':
      return null; // attendance titles are the day itself — fallback covers it
    default:
      return null;
  }
}

/**
 * The localized fallback when a record has no usable title —
 * "ملاحظة جودة — 2026-12-14". NEVER the database id (approved §1.4).
 */
export function recordFallbackTitle(source: RiskSource, day: string | null | undefined, locale: Locale | undefined): string {
  const label = sourceLabel(source, locale);
  return day ? `${label} — ${day}` : label;
}

/**
 * The display title of one traced source record: summary title →
 * localized fallback. `day` is the record's business day when the
 * summary carries one.
 */
export function recordDisplayTitle(
  source: RiskSource,
  row: Record<string, unknown> | null | undefined,
  day: string | null | undefined,
  locale: Locale | undefined,
  labels?: PresentationLabels,
): string {
  return recordTitleOf(source, row, locale, labels) ?? recordFallbackTitle(source, day, locale);
}

/**
 * The day a summary row carries (the fallback's date half). Reads the
 * known per-source date fields; never guesses from ids.
 */
export function recordDayOf(source: RiskSource, row: Record<string, unknown> | null | undefined): string | null {
  if (!row) return null;
  const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
  switch (source) {
    case 'followUp':
      return text(row.date);
    case 'observation':
      return text(row.observationDate) ?? text(row.month);
    case 'qualityDeduction':
      return text(row.date);
    case 'hrDeduction':
      return text(row.deductionDate) ?? text(row.month);
    case 'complaint':
      return text(row.createdAt)?.slice(0, 10) ?? null;
    case 'capa':
      return text(row.createdAt)?.slice(0, 10) ?? null;
    case 'attendance':
      return text(row.date);
    default:
      return null;
  }
}
