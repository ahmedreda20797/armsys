'use client';

// ══════════════════════════════════════════════════════════════
//  useOverlayModal — the shared modality contract for CUSTOM overlays
//  (Global Fix task · Part 1)
//
//  Radix-based dialogs (ui/dialog, ui/sheet, ui/alert-dialog, vaul)
//  already bring the full modal machinery: focus trap, scroll lock
//  (react-remove-scroll), Escape, outside-click, focus restore. The
//  app's CUSTOM overlays (Employee 360 panel, the workflow-designer
//  drawers/modals, the settings mobile drawer, the visual-builder
//  dialogs, the command palette) each hand-rolled a backdrop but
//  NONE of the modality machinery — so the background stayed
//  scrollable and Tab-reachable while they were open.
//
//  This hook gives those overlays the SAME contract in one call —
//  improving the existing implementations, not adding a second
//  dialog system (Radix components keep their own machinery; they
//  never need this hook):
//
//    • SCROLL LOCK — body scroll is disabled while active and
//      restored (to its previous value) on deactivate; nested
//      activations count references so the innermost close never
//      unlocks under an outer overlay.
//    • ESCAPE — `onEscape` fires once per Escape press while active.
//    • FOCUS — the container is focused on activation (it must carry
//      tabIndex={-1} and role="dialog" aria-modal="true"), focus is
//      TRAPPED inside it while active (Tab / Shift+Tab cycle through
//      its focusable elements), and the previously focused element is
//      restored on deactivation.
//
//  Pure-DOM and idempotent: active→inactive→active re-runs cleanly.
// ══════════════════════════════════════════════════════════════

import { useEffect, useRef, type RefObject } from 'react';

/** Module-level lock counter — nested overlays unlock only at zero. */
let scrollLockCount = 0;
let savedBodyOverflow: string | null = null;

function lockBodyScroll(): void {
  if (typeof document === 'undefined') return;
  scrollLockCount += 1;
  if (scrollLockCount === 1) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
}

function unlockBodyScroll(): void {
  if (typeof document === 'undefined') return;
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  if (scrollLockCount === 0 && savedBodyOverflow !== null) {
    document.body.style.overflow = savedBodyOverflow;
    savedBodyOverflow = null;
  }
}

const FOCUSABLE_SELECTOR = [
  'a[href]', 'button:not([disabled])', 'input:not([disabled])',
  'select:not([disabled])', 'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/** The focusable elements inside a container, in DOM order (pure-ish, DOM-bound). */
function focusablesIn(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
    .filter((el) => el.offsetParent !== null || el === document.activeElement);
}

export interface UseOverlayModalOptions {
  /** Whether the overlay is currently open. */
  active: boolean;
  /** The overlay container (must carry tabIndex={-1} role="dialog" aria-modal="true"). */
  containerRef: RefObject<HTMLElement | null>;
  /** Called on Escape while active. */
  onEscape?: () => void;
  /**
   * An element to focus INSTEAD of the container on activation
   * (e.g. the panel's close button). Default: the container itself.
   */
  initialFocusRef?: RefObject<HTMLElement | null>;
}

export function useOverlayModal({ active, containerRef, onEscape, initialFocusRef }: UseOverlayModalOptions): void {
  // The element focused BEFORE activation — restored on deactivation.
  const previousFocusRef = useRef<HTMLElement | null>(null);

  // ── Scroll lock + focus-in + focus restore ──
  useEffect(() => {
    if (!active) return;
    lockBodyScroll();
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const target = initialFocusRef?.current ?? containerRef.current;
    // Deferred a frame: the overlay's content mounts with it.
    const raf = requestAnimationFrame(() => {
      target?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(raf);
      unlockBodyScroll();
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && document.contains(prev)) {
        prev.focus({ preventScroll: true });
      }
    };
  }, [active, containerRef, initialFocusRef]);

  // ── Escape + Tab trap ──
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onEscape?.();
        return;
      }
      if (e.key !== 'Tab') return;
      const container = containerRef.current;
      if (!container || !container.contains(document.activeElement)) return;
      const focusables = focusablesIn(container);
      if (focusables.length === 0) {
        e.preventDefault();
        container.focus();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const activeEl = document.activeElement as HTMLElement;
      if (e.shiftKey) {
        if (activeEl === first || !container.contains(activeEl)) {
          e.preventDefault();
          last.focus();
        }
      } else if (activeEl === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown, true); // capture — runs before page handlers
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [active, containerRef, onEscape]);
}
