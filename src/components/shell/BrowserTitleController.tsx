// src/components/shell/BrowserTitleController.tsx
// ══════════════════════════════════════════════════════════════
//  QNALYS — BROWSER TITLE CONTROLLER
//
//  Renders nothing. Subscribes to the EXISTING navigation state
//  (Zustand store) + the EXISTING language context + the EXISTING
//  auth context, and keeps document.title in sync:
//
//    • authenticated  → «{page name} | QNALYS» — the page name
//      resolved EXACTLY like the global Header (registered identity
//      title for the current page, else the canonical registry
//      label), so the tab always matches what the user sees.
//    • loading / unauthenticated / logout → the brand default title
//      (no stale page name survives an identity change)
//    • locale switch → the label re-resolves immediately
//    • a shared record opening → the receiver navigates to the
//      entity's owning page; the title follows currentPage.
//    • detail overlays (Employee 360 / Department Health) title as
//      the surface they are (meaningful navigation destinations).
//
//  §NO-STALE-TITLES — a head observer re-asserts the intended title
//  if anything else (e.g. a late-streamed server <title>) rewrites
//  it, so the tab can never drift from the active page.
//
//  The title source is the canonical APP_PAGES registry (via
//  pageTitleFor) — no second name mapping. Mounted next to the
//  history controller, on BOTH sides of the login transition.
// ══════════════════════════════════════════════════════════════

'use client';

import { useEffect, useRef } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useAppStore } from '@/lib/store';
import { useLanguage } from '@/lib/i18n/language-context';
import { BROWSER_TITLE_DEFAULT, pageTitleFor } from '@/lib/navigation/browser-title';
// §REPORT-IDENTITY (Part 7.3) — while a print preview is open, the tab
// (and therefore the browser's print/PDF document title and suggested
// filename) becomes the report identity. Composing it HERE — inside
// the one controller that owns document.title — is what keeps the
// §NO-STALE-TITLES observer from fighting the print overlay.
import { usePrintReportStore, printDocumentTitleOf } from '@/components/print/print-report-store';

export function BrowserTitleController() {
  const { user, loading } = useAuth();
  const currentPage = useAppStore((s) => s.currentPage);
  const pageIdentity = useAppStore((s) => s.pageIdentity);
  // Meaningful overlays are navigation destinations (§19 of the
  // history doctrine) — they own the tab title while open.
  const employee360Open = useAppStore((s) => s.employee360Open);
  const departmentHealthOpen = useAppStore((s) => s.departmentHealthName !== null);
  // The open print preview owns the title (report — subject — period).
  const printReport = usePrintReportStore((s) => s.report);
  const { locale } = useLanguage();

  // The Header rule: only the registration of the CURRENT page counts.
  const identityTitle = pageIdentity && pageIdentity.pageId === currentPage
    ? pageIdentity.value?.title
    : null;

  let title = BROWSER_TITLE_DEFAULT;
  if (!loading && user) {
    if (printReport) title = printDocumentTitleOf(printReport);
    else if (employee360Open) title = pageTitleFor('employee360', locale);
    else if (departmentHealthOpen) title = pageTitleFor('operationsCenter', locale);
    else title = pageTitleFor(currentPage, locale, identityTitle);
  }

  // Intended-title mirror for the head observer (written in the same
  // effect that applies the title — never during render).
  const intendedTitleRef = useRef(title);

  useEffect(() => {
    intendedTitleRef.current = title;
    document.title = title;
  }, [title]);

  // §NO-STALE-TITLES — re-assert whenever anything else rewrites the
  // document's <title> (e.g. metadata streamed after hydration).
  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(() => {
      if (document.title !== intendedTitleRef.current) {
        document.title = intendedTitleRef.current;
      }
    });
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, []);

  return null;
}
