// src/lib/sharing/share-links.ts
// ══════════════════════════════════════════════════════════════
//  QNALYS Sharing — LINK ARCHITECTURE
//
//  A share link is `{app-url}#share={entity}/{id}` — a URL FRAGMENT:
//    • never transmitted to the server (no sensitive data in any
//      request line, referrer or log),
//    • contains ONLY the pointer (entity type + record id) — no
//      token, no permission, no authorization, no user identity,
//      no title (§LINKS: "no permanent authorization embedded in
//      the link").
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

/**
 * Build the stable internal link for a record. Uses the CURRENT page
 * URL (origin + pathname — the app is a single-route SPA, so the
 * pathname is the app root) as the base. The fragment carries the
 * pointer only.
 */
export function buildShareLink(ref: SharedRecordRef): string {
  let base = '/';
  if (typeof window !== 'undefined' && window.location) {
    const { origin, pathname } = window.location;
    base = origin ? `${origin}${pathname}` : pathname;
  }
  return `${base}#share=${encodeURIComponent(ref.entity)}/${encodeURIComponent(ref.id)}`;
}

/** The exact fragment prefix this module owns (other hashes pass through untouched). */
export const SHARE_FRAGMENT_PREFIX = '#share=';

/**
 * Parse a location hash into a share reference. Returns null for any
 * foreign fragment, malformed payload, unknown entity type or invalid
 * id — a junk link is simply "no share link" (fail closed, never
 * guessed).
 */
export function parseShareHash(hash: string | null | undefined): SharedRecordRef | null {
  if (!hash || typeof hash !== 'string' || !hash.startsWith(SHARE_FRAGMENT_PREFIX)) return null;
  const payload = hash.slice(SHARE_FRAGMENT_PREFIX.length);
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
 * Strip the share fragment from the address bar WITHOUT touching the
 * history entry's state object (the Qnalys history controller owns
 * that state; passing it through keeps it intact). Safe to call when
 * no fragment exists.
 */
export function stripShareFragmentFromUrl(): void {
  if (typeof window === 'undefined' || !window.history) return;
  const { pathname, search } = window.location;
  window.history.replaceState(window.history.state, '', `${pathname}${search}`);
}
