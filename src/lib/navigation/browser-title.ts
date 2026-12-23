// src/lib/navigation/browser-title.ts
// ══════════════════════════════════════════════════════════════
//  QNALYS — DYNAMIC BROWSER TAB TITLES (pure computation)
//
//  The tab title mirrors the ACTIVE application page:
//      «{page name} | QNALYS»
//
//  The page name comes from the ONE canonical registry — APP_PAGES
//  (config/permissions) through localizedPageLabel — the same labels
//  the sidebar/permission system display. No second name mapping, no
//  invented titles; the English locale uses the registry's titleEn
//  (Arabic falls back when an EN field is absent — the helper's
//  documented behavior).
//
//  The controller component (BrowserTitleController) subscribes to
//  the EXISTING Zustand store + LanguageProvider — the navigation
//  architecture itself is untouched (no second router).
// ══════════════════════════════════════════════════════════════

import { localizedPageLabel, type LabelLocale } from '@/config/permissions';

/** The pre-auth / loading / fallback brand title (the existing static metadata title). */
export const BROWSER_TITLE_DEFAULT = 'Qnalys — منصة الذكاء التشغيلي';

/** The brand suffix every authenticated page title carries. */
export const BROWSER_TITLE_BRAND = 'QNALYS';

/**
 * The title for one active page: «{page name} | QNALYS».
 *
 * Page-name resolution mirrors the global Header exactly:
 *   1. the page's REGISTERED identity title (PageIdentity / usePageIdentity)
 *      wins when it is a real custom title (e.g. Home's «مركز القيادة»);
 *   2. an identity that merely restates the registry's Arabic label
 *      (the common `<PageIdentity pageId=…>` case) resolves to the
 *      LOCALIZED registry label — so English users get «Connect», never
 *      the Arabic restatement;
 *   3. no identity → the canonical registry label.
 * Unknown page ids (should never happen — PageRouter only renders
 * known ids) degrade to the bare brand title, never a wrong name.
 */
export function pageTitleFor(pageId: string, locale: LabelLocale, identityTitle?: string | null): string {
  const registryLabel = localizedPageLabel(pageId, locale);
  const registryAr = localizedPageLabel(pageId, 'ar');
  const override = typeof identityTitle === 'string' ? identityTitle.trim() : '';
  const label = override && override !== registryAr ? override : registryLabel;
  if (!label || label === pageId) return BROWSER_TITLE_BRAND;
  return `${label} | ${BROWSER_TITLE_BRAND}`;
}
