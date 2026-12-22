// src/lib/sharing/share-navigation.ts
// ══════════════════════════════════════════════════════════════
//  QNALYS Sharing — NAVIGATION CONTRACT
//
//  Where does a shared record OPEN? Through the EXISTING canonical
//  deep-link machinery — never an invented route (the doctrine of
//  lib/search/search-navigation: "pages without any exact contract
//  degrade to exact:false"):
//    • search-backed entities reuse buildSearchNavigation, which
//      itself reuses the evidence machinery (highlight / detailParam /
//      generic) — month-filtered target pages (Quality, Observations,
//      Travel) additionally receive the record's month so the exact
//      record is reachable, not just the page;
//    • assessment entities open the Corporate Assessment page
//      generically (the page consumes no navParams / highlightId
//      today — an exact deep link would be an invented contract).
//
//  The caller still gates on page visibility (usePermissions
//  .canViewPage) before navigating — server authorization remains
//  the source of truth; this is UX.
//
//  Client-safe: pure functions over the client-safe registries.
// ══════════════════════════════════════════════════════════════

import { buildSearchNavigation } from '@/lib/search/search-navigation';
import { isAssessmentShareEntity, shareEntityDescriptor } from './share-entities';
import type { SharedRecordRef } from './types';

export interface ShareNavigationIntent {
  page: string;
  highlightId: string | null;
  navParams: Record<string, string>;
  /** true = exact-record navigation; false = generic page fallback. */
  exact: boolean;
}

/**
 * Display hints the per-viewer card already carries (navigation-layer
 * inputs, never rendered content): month seeding for month-filtered
 * pages and the employees status seeding for archived employees.
 */
export interface ShareNavigationHints {
  month?: string | null;
  statusValue?: string | null;
}

export function buildShareNavigation(
  ref: SharedRecordRef,
  hints?: ShareNavigationHints,
): ShareNavigationIntent {
  if (isAssessmentShareEntity(ref.entity)) {
    return { page: shareEntityDescriptor(ref.entity).page, highlightId: null, navParams: {}, exact: false };
  }
  const intent = buildSearchNavigation({
    domain: ref.entity,
    recordId: ref.id,
    month: hints?.month ?? undefined,
    statusValue: hints?.statusValue ?? undefined,
  });
  return intent;
}
