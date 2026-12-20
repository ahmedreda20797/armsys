'use client';

// ══════════════════════════════════════════════════════════════
//  SidebarNavParts — §NAV-FLOAT shared presentation atoms of the
//  floating navigation: the portal tooltip, the floating-surface
//  look, the section glyph, the page row and linear arrow-key focus.
//
//  THEME — every class here is one of the utilities the app's light
//  theme remaps (globals.css §LIGHT SURFACES / TEXT / BORDERS /
//  SHADOWS), so the rail, panel and drawer stay correct in dark AND
//  light without per-component overrides.
//
//  §DIR-AWARE — nothing here uses a physical left/right for layout;
//  the tooltip anchors to the side the rail actually sits on.
// ══════════════════════════════════════════════════════════════

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { Folder } from 'lucide-react';
import { SidebarActivityBadge } from '@/components/shared/SidebarActivityBadge';
import { SIDEBAR_ICON_MAP } from '@/components/layout/sidebar-icons';
import { localizedPageLabel, type PageConfig } from '@/config/permissions';
import { useLanguage } from '@/lib/i18n/language-context';
import { cn } from '@/lib/utils';

/** DOM id of the desktop secondary panel — rail buttons reference it
 *  through aria-controls while their section is open. */
export const NAV_PANEL_ID = 'app-nav-secondary-panel';

// ═══ §NAV-FLOAT MOTION SYSTEM — the ONE coordinated vocabulary ═══
// Every navigation surface draws from these tokens. All springs are
// near-critically damped (ζ ≈ 0.93 — natural, precise, no bounce):
//   PANEL_SPRING  — the flyout shell growing out of its icon, gliding
//                   between icons, AND the rail's gliding selection
//                   pill: one spring, so they move in lockstep.
//   EXIT_SPRING   — slightly quicker retraction back into the icon.
//   MICRO_SPRING  — icon press/hover feedback and the active marker.
// MotionConfig reducedMotion="user" (the orchestrator) strips
// transform/layout movement for reduced-motion users.
export const PANEL_EASE = [0.4, 0, 0.2, 1] as const;
export const PANEL_SPRING = { type: 'spring' as const, stiffness: 460, damping: 38, mass: 0.9 };
export const PANEL_ENTER_SPRING = PANEL_SPRING;
export const PANEL_EXIT_SPRING = { type: 'spring' as const, stiffness: 560, damping: 42, mass: 0.9 };
export const MICRO_SPRING = { type: 'spring' as const, stiffness: 520, damping: 38 };

/** Icon micro-feedback, applied to the GLYPH only (never to a button
 *  that hosts a layoutId element — a transformed parent distorts
 *  shared-layout measurement). */
export const ICON_VARIANTS = {
  rest: { scale: 1 },
  hover: { scale: 1.08 },
  tap: { scale: 0.92 },
} as const;

/** Glass surface of the floating rail / panel (translucent + blur). */
export const NAV_SURFACE_CLASS =
  'border border-slate-800/70 bg-slate-900/80 shadow-xl shadow-black/30 backdrop-blur-xl';

/** Opaque variant (mobile drawer, layout editor) — no backdrop-filter,
 *  so it never becomes the containing block of a fixed descendant. */
export const NAV_SURFACE_SOLID_CLASS =
  'border border-slate-800/70 bg-slate-900 shadow-xl shadow-black/30';

/** Rail icon button — 40px target inside the 60px rail. */
export const RAIL_BUTTON_CLASS =
  'relative flex size-10 shrink-0 items-center justify-center rounded-[10px] outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-brand-500/60';

/** Navigation row (panel + drawer) — icon · label · activity badge.
 *  `group/row` lets the icon respond to the row's hover state. */
export const NAV_ROW_CLASS =
  'group/row relative flex h-10 w-full items-center gap-3 rounded-lg ps-3 pe-2.5 text-sm outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-brand-500/60';

const TOOLTIP_OPEN_DELAY_MS = 120;

// ══════════════════════════════════════════════════════════════
//  RailTooltip — fixed-position label rendered in a PORTAL, so it
//  never affects layout flow or gets clipped by the rail's rounded
//  overflow. Supplementary only: every rail button carries the same
//  text as its accessible name, and no navigation depends on hover.
//  §DIR-AWARE — RTL rail (right edge) opens leftward into the
//  viewport; LTR rail (left edge) opens rightward.
// ══════════════════════════════════════════════════════════════
export function RailTooltip({ label, children }: { label: string | null; children: React.ReactNode }) {
  const { dir } = useLanguage();
  const [hovered, setHovered] = useState(false);
  const [pos, setPos] = useState({ top: 0, inlineStart: 0 });
  const triggerRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const show = useCallback(() => {
    clearTimer();
    const el = triggerRef.current;
    if (!el || !label) return;
    const rect = el.getBoundingClientRect();
    const center = rect.top + rect.height / 2;
    setPos({
      top: Math.min(Math.max(center, 24), window.innerHeight - 24),
      // Distance from the viewport edge the tooltip grows AWAY from:
      // the rail's inner face (toward the content) in both directions.
      inlineStart: dir === 'rtl'
        ? window.innerWidth - rect.left + 10
        : rect.right + 10,
    });
    setHovered(true);
  }, [clearTimer, dir, label]);

  const hide = useCallback(() => {
    clearTimer();
    setHovered(false);
  }, [clearTimer]);

  // Unmount hygiene — no stray timer fires after the rail button is gone.
  useEffect(() => clearTimer, [clearTimer]);

  const handleMouseEnter = useCallback(() => {
    clearTimer();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      show();
    }, TOOLTIP_OPEN_DELAY_MS);
  }, [clearTimer, show]);

  // Keyboard focus only: a pointer click focuses the button too, and
  // would flash a label the pointer user is already looking at.
  const handleFocus = useCallback((e: React.FocusEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).matches?.(':focus-visible')) show();
  }, [show]);

  // A null label (the panel just opened for this section) folds an
  // already-visible tooltip — derived, no effect needed.
  const visible = hovered && label !== null;

  return (
    <div
      ref={triggerRef}
      className="relative"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={hide}
      onFocus={handleFocus}
      onBlur={hide}
    >
      {children}
      {visible && label && createPortal(
        <motion.div
          role="tooltip"
          initial={{ opacity: 0, x: dir === 'rtl' ? 8 : -8 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.14, ease: [0.4, 0, 0.2, 1] }}
          style={{
            position: 'fixed',
            top: pos.top,
            insetInlineStart: pos.inlineStart,
            zIndex: 9999,
            pointerEvents: 'none',
          }}
          className="max-w-[calc(100vw-7rem)] truncate rounded-lg border border-slate-600/50 bg-slate-800/95 px-3 py-1.5 text-xs whitespace-nowrap text-white shadow-xl shadow-black/30 backdrop-blur-xl"
        >
          {label}
          {/* Arrow pointing back at the rail (inline-end side). */}
          <span
            aria-hidden="true"
            className={cn(
              'absolute top-1/2 -mt-1 size-2 rotate-45 bg-slate-800/95',
              dir === 'rtl'
                ? '-right-1 border-r border-t border-slate-600/50'
                : '-left-1 border-l border-b border-slate-600/50',
            )}
          />
        </motion.div>,
        document.body,
      )}
    </div>
  );
}

/** Section glyph resolved through the ONE icon registry. */
export function RailSectionGlyph({ icon, className }: { icon: string; className?: string }) {
  const Icon = SIDEBAR_ICON_MAP[icon] ?? Folder;
  return <Icon className={className} aria-hidden="true" />;
}

/**
 * Move focus to the next/previous item of a linear list (Up/Down
 * roving inside the rail and the panel). No-op when the focused
 * element is not one of the list's items (e.g. an unrelated control).
 */
export function focusSiblingItem(container: HTMLElement, selector: string, forward: boolean): void {
  const items = Array.from(container.querySelectorAll<HTMLElement>(selector));
  const current = items.indexOf(document.activeElement as HTMLElement);
  if (current === -1) return;
  items[(current + (forward ? 1 : items.length - 1)) % items.length]?.focus();
}

interface NavPageRowProps {
  page: PageConfig;
  active: boolean;
  onClick: () => void;
  /** Unseen new-item count for this page (0 = no badge). */
  unseen: number;
  /** Action-needed count (e.g. pending approvals) — wins over unseen. */
  pending: number;
  /** Row overrides (the touch drawer requests taller rows). */
  className?: string;
}

// ══════════════════════════════════════════════════════════════
//  NavPageRow — one destination inside the panel / drawer. The ROOT
//  is the row button itself; callers provide the <li> wrapper (the
//  panel wraps it in a motion.li so rows can stagger, the drawer in
//  a plain li).
//  Active state = accent bar on the rail-facing edge + tinted
//  surface + weight (never color alone) + aria-current="page".
//  §APPROVAL-NOTIFY — the amber action-needed badge wins over the
//  violet unseen counter (more urgent, different tone).
// ══════════════════════════════════════════════════════════════
export function NavPageRow({ page, active, onClick, unseen, pending, className }: NavPageRowProps) {
  const { locale, t } = useLanguage();
  const Icon = SIDEBAR_ICON_MAP[page.icon];
  return (
    <button
      type="button"
      data-nav-item
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={cn(
        NAV_ROW_CLASS,
        active
          ? 'bg-brand-500/15 font-semibold text-white'
          : 'font-medium text-slate-300 hover:bg-slate-800 hover:text-white',
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'absolute start-0.5 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-brand-400 transition-opacity duration-150',
          active ? 'opacity-100' : 'opacity-0',
        )}
      />
      {/* Consistent icon weight — every row icon is the same box and
          size; the tint follows the row state. */}
      <span
        aria-hidden="true"
        className={cn(
          'relative grid size-5 shrink-0 place-items-center',
          active ? 'text-brand-200' : 'text-slate-400 group-hover/row:text-white',
        )}
      >
        {Icon && <Icon className="size-[18px]" />}
      </span>
      <span className="min-w-0 flex-1 truncate text-start">{localizedPageLabel(page.id, locale)}</span>
      {pending > 0 ? (
        <SidebarActivityBadge
          count={pending}
          tone="amber"
          title={`${pending} ${t('sidebar.qualityDeductionPending')}`}
        />
      ) : (
        /* §SIDEBAR-BADGES — new-items counter (per user). */
        <SidebarActivityBadge
          count={unseen}
          tone="violet"
          title={`${unseen} ${t('sidebar.newItemsHint')}`}
        />
      )}
    </button>
  );
}
