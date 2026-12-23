// src/components/sharing/ShareLinkReceiver.tsx
// ══════════════════════════════════════════════════════════════
//  QNALYS Sharing — SHARE-LINK RECEIVER (boot intent)
//
//  The app is a single-route SPA (the store IS the router; the URL
//  never changes), so a shared link lands on the app root as a boot
//  intent: the modern QUERY form `?share={entity}/{id}` (crawler-
//  visible — it powers the Open Graph preview) or the LEGACY
//  fragment `#share={entity}/{id}` (backward compatibility). This
//  receiver is the ONE boot surface that consumes either — the same
//  doctrine as the notification deep links:
//
//    capture the intent ONCE (lazy state — nothing to re-render)
//    → STRIP it from the address bar (the pointer never lingers in
//    the URL or history) → WAIT for authentication (the login overlay
//    shows on the same URL if needed; the receiver resolves once an
//    identity exists) → resolve through /api/share/resolve for the
//    CURRENT viewer (authorization re-run server-side; possession of
//    the link is never authorization) → granted: navigate through the
//    canonical navigateTo boundary → restricted/unavailable: a
//    neutral notice. Nothing about the record is revealed to a
//    viewer without access.
//
//  Renders nothing. Mounted on BOTH sides of the login transition
//  (next to the history controller, which runs its identity boundary
//  first — the navigation here happens after an await, so it can
//  never be wiped by the controller's first-login reset).
// ══════════════════════════════════════════════════════════════

'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { useAppStore } from '@/lib/store';
import { apiFetch } from '@/lib/query-provider';
import { parseShareIntent, stripShareIntentFromUrl } from '@/lib/sharing/share-links';
import { buildShareNavigation } from '@/lib/sharing/share-navigation';
import type { SharedRecordCardView, SharedRecordRef } from '@/lib/sharing/types';

interface ResolveResponse {
  cards: SharedRecordCardView[];
}

export function ShareLinkReceiver() {
  const { user, loading } = useAuth();

  // The boot intent — read once from the URL (null on the server and
  // for every ordinary visit).
  const [pendingRef] = useState<SharedRecordRef | null>(() => (
    typeof window === 'undefined'
      ? null
      : parseShareIntent({ search: window.location.search, hash: window.location.hash })
  ));
  // Flipped only when a resolution COMPLETES — a cancelled run (an
  // effect re-run while in flight) never blocks the next attempt.
  const consumed = useRef(false);

  // Strip the pointer from the address bar (DOM/history only).
  useEffect(() => {
    if (pendingRef) stripShareIntentFromUrl();
  }, [pendingRef]);

  useEffect(() => {
    if (!pendingRef || loading || !user || consumed.current) return;

    let cancelled = false;
    apiFetch<ResolveResponse>('/api/share/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refs: [pendingRef], via: 'link' }),
    })
      .then((res) => {
        if (cancelled) return;
        consumed.current = true;
        const card = res.cards[0];
        if (card && card.access === 'granted') {
          // Canonical navigation — the store notifies the history
          // controller (a real history entry; Back returns home).
          const intent = buildShareNavigation(pendingRef, {
            month: card.month,
            statusValue: card.statusValue,
          });
          useAppStore.getState().navigateTo(intent.page, intent.highlightId ?? undefined, intent.navParams);
        } else if (card && card.access === 'restricted') {
          toast.info('سجل مقيد', {
            description: 'لا تملك صلاحية الوصول إلى السجل المُشار إليه — الرابط مرجع فقط ولا يمنح صلاحية.',
          });
        } else {
          toast.info('سجل غير متوفر', {
            description: 'السجل المُشار إليه غير متوفر أو تم حذفه.',
          });
        }
      })
      .catch(() => {
        if (cancelled) return;
        // Transient failure: the intent stays unconsumed, so the next
        // identity/session change retries it.
        toast.error('تعذر فتح الرابط المُشار إليه');
      });
    return () => { cancelled = true; };
  }, [pendingRef, loading, user]);

  return null;
}
