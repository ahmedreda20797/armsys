// src/hooks/use-shared-record-cards.ts
// ══════════════════════════════════════════════════════════════
//  QNALYS Sharing — PER-VIEWER CARD DATA (client data layer)
//
//  ONE batched request per set of visible references (§PERFORMANCE:
//  no N+1 — a whole thread of shared-record messages resolves in a
//  single POST /api/share/resolve). The server returns the CURRENT
//  viewer's cards — restricted/unavailable refs carry NO display
//  fields, so nothing leakable ever reaches the client for
//  unauthorized viewers, and nothing is cached across users
//  (the query cache is user-isolated via QueryCacheIdentityGate).
//
//  Failure denies closed: a failed batch synthesizes NEUTRAL cards
//  for the missing keys (never a fabricated granted card, never an
//  infinite skeleton).
// ══════════════════════════════════════════════════════════════

'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch } from '@/lib/query-provider';
import {
  MAX_SHARE_REFS_PER_REQUEST,
  sharedRecordKey,
  isSharedRecordRef,
  type SharedRecordCardView,
  type SharedRecordRef,
} from '@/lib/sharing/types';

interface ResolveResponse {
  cards: SharedRecordCardView[];
}

export interface SharedCardsResult {
  /** key (entity/id) → card, for refs already resolved. */
  cards: Map<string, SharedRecordCardView>;
  /** Keys still in flight (skeleton rendering). */
  pendingKeys: Set<string>;
}

/**
 * Resolve a bounded list of share references for the current viewer.
 * The list is deduplicated and capped; callers pass the refs currently
 * rendered (e.g. the share pointers of the visible thread window).
 */
export function useSharedRecordCards(refs: SharedRecordRef[]): SharedCardsResult {
  // Content identity of the rendered pointer set — the memo key. The
  // batch only changes when the set of visible share pointers changes.
  const refsKey = refs.map((r) => `${r.entity}:${r.id}`).join('|');

  // Validity guard at the boundary — junk refs never reach the wire.
  const batch = useMemo(() => {
    const seen = new Set<string>();
    const unique: SharedRecordRef[] = [];
    for (const ref of refs) {
      if (!isSharedRecordRef(ref)) continue;
      const key = sharedRecordKey(ref.entity, ref.id);
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push({ entity: ref.entity, id: ref.id });
      if (unique.length >= MAX_SHARE_REFS_PER_REQUEST) break;
    }
    return unique;
  }, [refsKey]);

  const [cards, setCards] = useState<Map<string, SharedRecordCardView>>(new Map());
  // Ref mirror for the effect's missing-key filter (no stale closure).
  const cardsRef = useRef<Map<string, SharedRecordCardView>>(cards);

  useEffect(() => {
    const missing = batch.filter((r) => !cardsRef.current.has(sharedRecordKey(r.entity, r.id)));
    if (missing.length === 0) return;

    let cancelled = false;
    apiFetch<ResolveResponse>('/api/share/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refs: missing, via: 'card' }),
    })
      .then((res) => {
        if (cancelled) return;
        const next = new Map(cardsRef.current);
        for (const card of res.cards) next.set(sharedRecordKey(card.entity, card.id), card);
        cardsRef.current = next;
        setCards(next);
      })
      .catch(() => {
        if (cancelled) return;
        // Fail closed — missing keys resolve to the neutral state.
        const next = new Map(cardsRef.current);
        for (const ref of missing) {
          next.set(sharedRecordKey(ref.entity, ref.id), {
            entity: ref.entity,
            id: ref.id,
            access: 'unavailable',
          });
        }
        cardsRef.current = next;
        setCards(next);
      });
    return () => { cancelled = true; };
  }, [batch]);

  // Derived — no pending state to cascade.
  const pendingKeys = useMemo(() => {
    const pending = new Set<string>();
    for (const ref of batch) {
      const key = sharedRecordKey(ref.entity, ref.id);
      if (!cards.has(key)) pending.add(key);
    }
    return pending;
  }, [batch, cards]);

  return { cards, pendingKeys };
}
