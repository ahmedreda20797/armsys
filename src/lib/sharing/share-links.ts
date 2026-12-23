// src/lib/sharing/share-links.ts
// ══════════════════════════════════════════════════════════════
//  QNALYS Sharing — LINK ARCHITECTURE
//
//  A share link is `{app-url}/?share={entity}/{id}` — a QUERY
//  PARAMETER carrying the pointer (entity type + record id) and
//  NOTHING else: no token, no permission, no authorization, no user
//  identity, no title (§LINKS: "no permanent authorization embedded
//  in the link").
//
//  §PREVIEW — the query IS delivered to the server, so the root
//  page's generateMetadata (lib/sharing/share-preview) can render
//  entity-aware Open Graph metadata for messaging-platform crawlers
//  (which never receive fragments). Legacy `#share=` fragment links
//  REMAIN fully supported for backward compatibility — the receiver
//  parses both; fragments simply don't produce crawler previews.
//
//  Possession of the link is NEVER authorization: the receiver
//  resolves it through /api/share/resolve, which recomputes the
//  CURRENT viewer's authorization from the live permission system.
//
//  The id grammar is the EXISTING Connect entity-id guard
//  (lib/connect/ids isValidEntityId) — one grammar, no second
//  validation vocabulary.
//
//  Client-safe: pure functions.
// ══════════════════════════════════════════════════════════════

import { isValidEntityId } from '@/lib/connect/ids';
import { isShareEntityType } from './share-entities';
import type { SharedRecordRef } from './types';

/** The one entity-id grammar for share references (Connect's guard). */
export function isValidShareId(id: unknown): id is string {
  return isValidEntityId(id);
}

/** The query parameter name carrying the share pointer. */
export const SHARE_QUERY_PARAM = 'share';

/** The legacy fragment prefix (backward compatibility — still parsed). */
export const SHARE_FRAGMENT_PREFIX = '#share=';

/**
 * Build the stable internal link for a record. Uses the CURRENT page
 * URL (origin + pathname — the app is a single-route SPA, so the
 * pathname is the app root) as the base. The QUERY parameter carries
 * the pointer only — crawler-visible for preview metadata.
 */
export function buildShareLink(ref: SharedRecordRef): string {
  let base = '/?';
  if (typeof window !== 'undefined' && window.location) {
    const { origin, pathname } = window.location;
    base = origin ? `${origin}${pathname}?` : `${pathname}?`;
  }
  return `${base}${SHARE_QUERY_PARAM}=${encodeURIComponent(ref.entity)}/${encodeURIComponent(ref.id)}`;
}

/** Shared payload parser: "entity/id" → validated reference (or null). */
function parseSharePayload(payload: string): SharedRecordRef | null {
  const sep = payload.indexOf('/');
  if (sep <= 0) return null;
  let entity: string;
  let id: string;
  try {
    entity = decodeURIComponent(payload.slice(0, sep));
    id = decodeURIComponent(payload.slice(sep + 1));
  } catch {
    return null;
  }
  if (!isShareEntityType(entity)) return null;
  if (!isValidShareId(id)) return null;
  return { entity, id };
}

/**
 * Parse a location.search into a share reference. Returns null for
 * any other/absent parameter, unknown entity type, or invalid id —
 * junk is simply "no share link" (fail closed, never guessed).
 */
export function parseShareSearch(search: string | null | undefined): SharedRecordRef | null {
  if (!search || typeof search !== 'string') return null;
  const params = new URLSearchParams(search);
  const raw = params.get(SHARE_QUERY_PARAM);
  if (!raw) return null;
  return parseSharePayload(raw);
}

/**
 * Parse a location hash into a share reference (LEGACY fragment
 * links — kept working for backward compatibility). Same fail-closed
 * rules as the query parser.
 */
export function parseShareHash(hash: string | null | undefined): SharedRecordRef | null {
  if (!hash || typeof hash !== 'string' || !hash.startsWith(SHARE_FRAGMENT_PREFIX)) return null;
  return parseSharePayload(hash.slice(SHARE_FRAGMENT_PREFIX.length));
}

/**
 * The ONE receiver-side parser: the query parameter wins (the modern
 * link format), the legacy fragment is the fallback.
 */
export function parseShareIntent(location: { search?: string | null; hash?: string | null }): SharedRecordRef | null {
  return parseShareSearch(location.search) ?? parseShareHash(location.hash);
}

/**
 * Strip BOTH share carriers from the address bar — the `share` query
 * parameter (other parameters are preserved) and the legacy fragment —
 * WITHOUT touching the history entry's state object (the Qnalys
 * history controller owns that state; passing it through keeps it
 * intact). Safe to call when nothing is present.
 */
export function stripShareIntentFromUrl(): void {
  if (typeof window === 'undefined' || !window.history || !window.location) return;
  const { pathname, search } = window.location;
  const params = new URLSearchParams(search);
  let cleanedSearch = search;
  if (params.has(SHARE_QUERY_PARAM)) {
    params.delete(SHARE_QUERY_PARAM);
    const qs = params.toString();
    cleanedSearch = qs ? `?${qs}` : '';
  }
  window.history.replaceState(window.history.state, '', `${pathname}${cleanedSearch}`);
}
