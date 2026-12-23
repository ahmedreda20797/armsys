// src/app/page.tsx
// ══════════════════════════════════════════════════════════════
//  QNALYS — ROOT ROUTE (Server Component)
//
//  The entire client application lives in AppRoot (components/shell)
//  — relocated verbatim, behavior byte-identical. This file exists so
//  the route can answer MESSAGING-PLATFORM CRAWLERS:
//
//  §SHARE-PREVIEW — share links carry the record POINTER as a query
//  parameter (`/?share=entity/id` — fragments are never delivered to
//  crawlers). generateMetadata validates that value against the
//  EXISTING sharing entity registry and renders Open Graph/Twitter
//  metadata naming the entity's canonical page + the platform.
//  NO record is read, NO record data is exposed (§PRIVACY — labels
//  only), and — for every ordinary visit or any invalid payload —
//  the route emits NO metadata, so the root layout's existing brand
//  title/description apply exactly as before. The client receiver
//  (AppRoot → ShareLinkReceiver) consumes the same parameter at boot
//  and routes the authenticated user to the record exactly as before
//  — login-and-return and the per-viewer authorization chain are
//  untouched.
//
//  The route already rendered dynamically (the root layout awaits
//  headers() for the CSP nonce) — reading searchParams adds no new
//  rendering mode and performs no database access.
// ══════════════════════════════════════════════════════════════

import type { Metadata } from 'next';
import { headers } from 'next/headers';
import AppRoot from '@/components/shell/AppRoot';
import { buildSharePreviewMetadata, resolveRequestOrigin } from '@/lib/sharing/share-preview';

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const params = await searchParams;
  const rawValue = params.share;
  const raw = Array.isArray(rawValue) ? rawValue[0] : rawValue;

  // Canonical public origin from the request headers (proxy-aware).
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host');
  const proto = h.get('x-forwarded-proto')
    ?? (host && /^(localhost|127\.0\.0\.1)(:|\b)/.test(host) ? 'http' : null);
  const origin = resolveRequestOrigin(host, proto);

  const preview = buildSharePreviewMetadata(raw, origin);
  // Ordinary visit / junk payload → nothing overrides the brand metadata.
  if (!preview) return {};
  return { ...preview, metadataBase: new URL(origin as string) };
}

export default function Page() {
  return <AppRoot />;
}
