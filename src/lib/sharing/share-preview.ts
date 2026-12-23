// src/lib/sharing/share-preview.ts
// ══════════════════════════════════════════════════════════════
//  QNALYS Sharing — CRAWLER PREVIEW METADATA (pure, no database)
//
//  Messaging-platform crawlers (WhatsApp, Telegram, Slack…) never
//  receive URL fragments, so fragment-only links could not produce
//  entity-aware previews. New share links therefore carry the SAME
//  pointer as a QUERY PARAMETER (`?share=entity/id`) — the query IS
//  delivered to the server — and the root page's generateMetadata
//  renders Open Graph/Twitter metadata from it.
//
//  §PRIVACY — THE PREVIEW NEVER TOUCHES A RECORD:
//    • metadata derives from the ENTITY REGISTRY ONLY (the canonical
//      page label in APP_PAGES — no record read, no RTDB dependency);
//    • no employee/customer names, descriptions, notes, financial
//      data or internal ids in the TEXT — the entity CATEGORY name is
//      the only shared-record fact (an approved, non-sensitive
//      classification the navigation already publishes);
//    • unknown entity / malformed id → NO metadata at all (the route
//      then falls through to the ordinary brand metadata — a junk
//      link is treated exactly like a normal visit, fail closed);
//    • authorization is untouched: actual record access still flows
//      through the existing authenticated per-viewer chain
//      (authorize → scope → linkedRecordInScope) inside the app.
//
//  §NORMAL-VISITS-UNCHANGED — a request without a valid share payload
//  yields null, so the route emits nothing and the root layout's
//  existing brand title/description apply byte-identically.
//
//  Server-safe pure module: no 'server-only', no db, no React —
//  directly unit-testable.
// ══════════════════════════════════════════════════════════════

import { localizedPageLabel } from '@/config/permissions';
import { isShareEntityType, shareEntityDescriptor } from './share-entities';
import { isValidShareId } from './share-links';
import type { SharedRecordRef } from './types';

/** The approved generic platform description (branding text — never record content). */
export const SHARE_PREVIEW_DESCRIPTION = 'سجل تمت مشاركته من منصة QNALYS لإدارة الجودة والأداء والعمليات.';

/** The platform identity used across preview surfaces. */
export const SHARE_PREVIEW_SITE_NAME = 'QNALYS';

/** The existing approved brand asset (no invented imagery). */
export const SHARE_PREVIEW_IMAGE_PATH = '/apple-touch-icon.png';
const SHARE_PREVIEW_IMAGE_SIZE = 180;

/** Absolute image URL derived from the request origin (the route resolves it). */
export interface SharePreviewMetadata {
  title: string;
  description: string;
  openGraph: {
    title: string;
    description: string;
    siteName: string;
    type: 'website';
    url: string;
    images: Array<{ url: string; width: number; height: number; alt: string }>;
  };
  twitter: {
    card: 'summary';
    title: string;
    description: string;
    images: string[];
  };
}

/**
 * Derive the public origin from request headers (proxy-aware). Returns
 * null unless BOTH parts are well-formed — never guesses.
 */
export function resolveRequestOrigin(
  host: string | null,
  proto: string | null,
): string | null {
  if (!host) return null;
  // Proxies may forward a list ("https,http") — the first hop is the client's scheme.
  const scheme = (proto ?? '').split(',')[0].trim().toLowerCase();
  const hostHeader = host.split(',')[0].trim();
  const validScheme = scheme === 'https' || scheme === 'http' ? scheme : null;
  // DNS host, IPv4, or bracketed IPv6 — optionally with a port. The
  // host must carry at least one alphanumeric character (never bare
  // dots) and must not START with a dot.
  const validHost = /^(?=[A-Za-z0-9])(?=.*[A-Za-z0-9])[A-Za-z0-9.\-]+(:\d{1,5})?$|^\[[0-9A-Fa-f:.]+](:\d{1,5})?$/.test(hostHeader)
    ? hostHeader
    : null;
  if (!validScheme || !validHost) return null;
  return `${validScheme}://${validHost}`;
}

/** Parse the raw `share` query value ("entity/id") against the registry. */
function parseShareQueryValue(raw: string | null | undefined): SharedRecordRef | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 256) return null;
  const sep = raw.indexOf('/');
  if (sep <= 0) return null;
  let entity: string;
  let id: string;
  try {
    entity = decodeURIComponent(raw.slice(0, sep));
    id = decodeURIComponent(raw.slice(sep + 1));
  } catch {
    return null;
  }
  if (!isShareEntityType(entity)) return null;
  if (!isValidShareId(id)) return null;
  return { entity, id };
}

/**
 * Build the crawler metadata for a `?share=` value.
 *
 * @param raw the raw query value (validated here — never trusted)
 * @param origin the absolute public origin (from resolveRequestOrigin).
 *        Required: preview URLs/images must be absolute for crawlers,
 *        so an unresolvable origin yields NO preview (fail closed)
 *        rather than a guessed or relative URL.
 * @returns the metadata, or null when there is no valid share payload
 *          (normal visits keep the ordinary brand metadata).
 */
export function buildSharePreviewMetadata(
  raw: string | null | undefined,
  origin: string | null,
): SharePreviewMetadata | null {
  const parsed = parseShareQueryValue(raw);
  if (!parsed || !origin) return null;

  const base = origin.replace(/\/+$/, '');
  const descriptor = shareEntityDescriptor(parsed.entity);
  // The CANONICAL page label of the entity's owning page — the same
  // name the sidebar shows. Arabic: crawlers have no locale session
  // and Arabic is the platform's primary language (spec examples).
  const pageLabel = localizedPageLabel(descriptor.page, 'ar');
  if (!pageLabel || pageLabel === descriptor.page) return null;

  const title = `${pageLabel} | ${SHARE_PREVIEW_SITE_NAME}`;
  // §CANONICAL-URL — the canonical share destination is the SAME link
  // format users receive. The record id stays in the URL (it is the
  // routing pointer, never rendered as preview text).
  const url = `${base}/?share=${encodeURIComponent(parsed.entity)}/${encodeURIComponent(parsed.id)}`;
  const imageUrl = `${base}${SHARE_PREVIEW_IMAGE_PATH}`;

  return {
    title,
    description: SHARE_PREVIEW_DESCRIPTION,
    openGraph: {
      title,
      description: SHARE_PREVIEW_DESCRIPTION,
      siteName: SHARE_PREVIEW_SITE_NAME,
      type: 'website',
      url,
      images: [{ url: imageUrl, width: SHARE_PREVIEW_IMAGE_SIZE, height: SHARE_PREVIEW_IMAGE_SIZE, alt: 'QNALYS' }],
    },
    twitter: {
      card: 'summary',
      title,
      description: SHARE_PREVIEW_DESCRIPTION,
      images: [imageUrl],
    },
  };
}
