// src/components/sharing/share-dialog-store.ts
// ══════════════════════════════════════════════════════════════
//  QNALYS Sharing — DIALOG STATE (domain-isolated zustand store)
//
//  A dedicated store (the same doctrine as the Connect floating
//  store) so the shared app store (lib/store) is untouched. The
//  dialog host mounts ONCE at the app root; any module opens it with
//  a record reference — no module owns sharing UI.
//
//  displayName is a DIALOG-ONLY convenience: the label the sharing
//  user is currently looking at, passed from the page that opened the
//  dialog. It never travels to the server and never persists into a
//  message, a link or a card (cards resolve per viewer server-side).
// ══════════════════════════════════════════════════════════════

import { create } from 'zustand';
import type { SharedRecordRef } from '@/lib/sharing/types';

interface ShareDialogState {
  open: boolean;
  ref: SharedRecordRef | null;
  /** Dialog-only display label from the opening page (never persisted). */
  displayName: string | null;
  openShareDialog: (ref: SharedRecordRef, displayName?: string | null) => void;
  closeShareDialog: () => void;
}

export const useShareDialogStore = create<ShareDialogState>((set) => ({
  open: false,
  ref: null,
  displayName: null,
  openShareDialog: (ref, displayName = null) => set({ open: true, ref, displayName }),
  closeShareDialog: () => set({ open: false, ref: null, displayName: null }),
}));

/**
 * Standalone opener — for non-hook call sites (declarative action
 * arrays, menu items). Same single dialog instance.
 */
export function openShareDialog(ref: SharedRecordRef, displayName: string | null = null): void {
  useShareDialogStore.getState().openShareDialog(ref, displayName);
}
