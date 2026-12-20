'use client';

// ══════════════════════════════════════════════════════════════
//  SidebarPanel — §NAV-FLOAT layer B: the secondary navigation
//  flyout.
//
//  It is NOT a second sidebar column. It is a surface that belongs to
//  ONE rail icon: it GROWS OUT of that icon (transform origin on the
//  icon), is sized to its content (no empty column for short
//  sections; long lists clamp to the viewport and scroll), and a caret
//  always points back at the icon it belongs to.
//
//  §NAV-FLOAT MOTION — one coordinated system on motion values (no
//  per-frame React renders):
//    • OPEN   — the shell springs out of the icon (near-critical
//      spring, no bounce); rows then emerge from the rail side with a
//      tiny stagger.
//    • SWITCH — the shell GLIDES to the new icon (the same spring as
//      the rail's gliding selection pill) and its height eases to the
//      new content, while the list crossfades in place (popLayout:
//      the outgoing list leaves the flow, so nothing jumps). Title
//      and glyph glide with it. The shell is never recreated.
//    • CLOSE  — the shell retracts into its icon.
//  MotionConfig reducedMotion="user" + useReducedMotion strip the
//  movement for reduced-motion users (opacity fades remain).
//
//  GEOMETRY — measured sizes live in plain motion values and the
//  clamp math runs SYNCHRONOUSLY in relayout(): derived useTransform
//  values only recompute on the next frame's pre-render, which would
//  make the first paint land at a stale position.
//
//  §NAV-SINGLE-SOURCE — nothing here decides WHAT exists or WHO may
//  see it: the view is handed in already resolved from the registry
//  and the permission-filtered page set.
// ══════════════════════════════════════════════════════════════

import React, { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import {
  AnimatePresence,
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
} from 'framer-motion';
import { Pin as PinIcon, Star, X } from 'lucide-react';
import type { FavoriteEntry, NavigationDescriptor, PinEntry } from '@/lib/personalization';
import {
  resolveRailSectionIcon,
  type PanelPageGroup,
  type RailSection,
} from '@/lib/personalization/rail-groups';
import { SIDEBAR_ICON_MAP } from '@/components/layout/sidebar-icons';
import { APP_PAGES, localizedPageLabel } from '@/config/permissions';
import { useLanguage } from '@/lib/i18n/language-context';
import { cn } from '@/lib/utils';
import {
  NAV_PANEL_ID,
  NAV_ROW_CLASS,
  NAV_SURFACE_CLASS,
  NavPageRow,
  PANEL_EASE,
  PANEL_ENTER_SPRING,
  PANEL_EXIT_SPRING,
  PANEL_SPRING,
  RailSectionGlyph,
  focusSiblingItem,
} from './SidebarNavParts';

export type SidebarPanelView =
  | { kind: 'section'; section: RailSection; groups: PanelPageGroup[] }
  | { kind: 'workspace'; pins: PinEntry[]; favorites: FavoriteEntry[] };

type WorkspaceKind = 'pin' | 'favorite';

interface SidebarPanelProps {
  view: SidebarPanelView;
  currentPage: string;
  unseenFor: (pageId: string) => number;
  pendingFor: (pageId: string) => number;
  onNavigate: (pageId: string) => void;
  onNavigateEntry: (entry: NavigationDescriptor) => void;
  onRemoveEntry: (entry: NavigationDescriptor, kind: WorkspaceKind) => void;
  /** Close button — folds the flyout and returns focus to its rail button. */
  onClose: () => void;
  /** The arrow key pointing from the flyout back toward the rail. */
  onBackToRail: () => void;
  /** The rail root — locates the open section's icon (the flyout's anchor). */
  railRef: RefObject<HTMLElement | null>;
  /** Rail key of the open section — its icon is the anchor. */
  anchorKey: string;
  /** Changes whenever the rail's section list or order changes (the
   *  anchor icon may have moved) → re-measure. */
  railSignature: string;
}

const PAGE_BY_ROUTE = new Map(APP_PAGES.map((p) => [p.id, p] as const));

// Flyout geometry (px). header = h-14 + 1px divider; the list adds py-2.
const HEADER_HEIGHT = 57;
const NAV_PADDING = 16;
/** Never a sliver: header + roughly two rows. */
const MIN_HEIGHT = 148;
/** The caret box (rotated square). Its center rides the icon's line. */
const CARET_SIZE = 9;

// ══════════════════════════════════════════════════════════════
//  NavEntryList — pinned 📌 / favorite ⭐ workspace entries.
//  §ICON-PARITY — each entry shows ITS OWN page icon; the section
//  header already carries the star / pin glyph. Entries arrive
//  already reconciled against the currently-visible routes (closed).
// ══════════════════════════════════════════════════════════════
export function NavEntryList({
  kind,
  title,
  icon,
  entries,
  onNavigate,
  onRemove,
  className,
  rowClassName,
}: {
  kind: WorkspaceKind;
  title: string;
  icon: React.ReactNode;
  entries: Array<PinEntry | FavoriteEntry>;
  onNavigate: (entry: NavigationDescriptor) => void;
  onRemove: (entry: NavigationDescriptor, kind: WorkspaceKind) => void;
  className?: string;
  /** Row overrides (the touch drawer requests taller rows). */
  rowClassName?: string;
}) {
  const { locale, t } = useLanguage();
  if (entries.length === 0) return null;
  return (
    <div className={className}>
      <p className="flex items-center gap-1.5 px-3 pb-1 text-[10px] font-bold text-slate-500">
        {icon}
        {title}
      </p>
      <ul className="space-y-0.5">
        {entries.map((entry) => {
          const EntryIcon = SIDEBAR_ICON_MAP[PAGE_BY_ROUTE.get(entry.route)?.icon ?? ''];
          // §I18N-BILINGUAL — the registry-localized label renders for
          // the active locale (the stored label is a page-title snapshot).
          const label = localizedPageLabel(entry.route, locale);
          return (
            <li key={entry.id} className="group/item relative">
              <button
                type="button"
                data-nav-item
                onClick={() => onNavigate(entry)}
                title={label}
                className={cn(NAV_ROW_CLASS, 'text-slate-300 hover:bg-slate-800 hover:text-white', rowClassName)}
              >
                <span
                  aria-hidden="true"
                  className="relative grid size-5 shrink-0 place-items-center text-slate-400 group-hover/row:text-white [&>svg]:size-[18px]"
                >
                  {EntryIcon ? <EntryIcon className="size-[18px]" /> : icon}
                </span>
                <span className="min-w-0 flex-1 truncate text-start">{label}</span>
              </button>
              <button
                type="button"
                onClick={() => onRemove(entry, kind)}
                aria-label={`${t('sidebar.removeEntry')} ${label}`}
                title={t('sidebar.removeEntry')}
                className="absolute end-1 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-500 opacity-0 outline-none transition-opacity hover:bg-red-500/10 hover:text-red-400 focus-visible:opacity-100 group-hover/item:opacity-100 pointer-coarse:opacity-100"
              >
                <X className="size-3" aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function SidebarPanel({
  view,
  currentPage,
  unseenFor,
  pendingFor,
  onNavigate,
  onNavigateEntry,
  onRemoveEntry,
  onClose,
  onBackToRail,
  railRef,
  anchorKey,
  railSignature,
}: SidebarPanelProps) {
  const { t, dir } = useLanguage();
  const reduceMotion = useReducedMotion() ?? false;

  const flyoutRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const navRef = useRef<HTMLElement | null>(null);

  // ── Measured geometry (plain motion values, set synchronously) ──
  const anchorCenter = useMotionValue(0);   // anchor icon center, from the lane's top
  const parentHeight = useMotionValue(0);   // height available to the flyout
  const contentHeight = useMotionValue(0);  // natural height of the list content
  const rtlValue = useMotionValue(dir === 'rtl' ? 1 : 0);
  // Direction can flip (language switch) while the flyout is mounted.
  useEffect(() => {
    rtlValue.set(dir === 'rtl' ? 1 : 0);
  }, [dir, rtlValue]);

  // ── Targets (synchronous) → springs (animated) ──
  const targetTop = useMotionValue(0);
  const targetHeight = useMotionValue(MIN_HEIGHT);
  const topSpring = useSpring(targetTop, PANEL_SPRING);
  const heightSpring = useSpring(targetHeight, PANEL_SPRING);
  const top = reduceMotion ? targetTop : topSpring;
  const height = reduceMotion ? targetHeight : heightSpring;

  // Followers (may lag one pre-render frame — never visible, and they
  // are always consistent by paint time).
  const caretTop = useTransform(
    [anchorCenter, top],
    ([center, shellTop]: number[]) => center - shellTop - CARET_SIZE / 2,
  );
  const transformOrigin = useTransform(
    [anchorCenter, top, rtlValue],
    ([center, shellTop, rtl]: number[]) => `${rtl === 1 ? '100%' : '0%'} ${center - shellTop}px`,
  );

  // ── relayout — the clamp math. Header on the icon's line, never past
  // the viewport; content-sized, never below MIN, never past the bottom.
  // The FIRST layout jumps (appear in place); later ones animate. ──
  const laidOutRef = useRef(false);
  const relayout = useCallback(() => {
    const available = parentHeight.get();
    const nextTop = Math.min(
      Math.max(anchorCenter.get() - HEADER_HEIGHT / 2, 0),
      Math.max(0, available - MIN_HEIGHT),
    );
    const wanted = HEADER_HEIGHT + contentHeight.get() + NAV_PADDING;
    const nextHeight = Math.max(MIN_HEIGHT, Math.min(wanted, available - nextTop));
    // Clamped = the list outgrows its shell → show the thin scrollbar.
    // (Direct class toggle: no React state, no renders during motion.)
    const clamped = wanted > available - nextTop + 0.5;
    navRef.current?.classList.toggle('nav-rail-scroll', !clamped);
    navRef.current?.classList.toggle('arm-scroll', clamped);

    if (laidOutRef.current) {
      targetTop.set(nextTop);
      targetHeight.set(nextHeight);
      return;
    }
    laidOutRef.current = true;
    targetTop.jump(nextTop);
    targetHeight.jump(nextHeight);
    topSpring.jump(nextTop);
    heightSpring.jump(nextHeight);
  }, [anchorCenter, parentHeight, contentHeight, targetTop, targetHeight, topSpring, heightSpring]);

  // ── Content height: the list's natural size drives the shell ──
  // Declared BEFORE the anchor effects: layout effects run in order,
  // so the first content measurement is already in place when the
  // anchor effect performs the one-time "appear in place" jump.
  useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    let first = true;
    const sync = () => {
      contentHeight.set(el.getBoundingClientRect().height);
      // First run: measure only — the anchor effect below lays out.
      if (!first) relayout();
      first = false;
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => observer.disconnect();
  }, [contentHeight, relayout]);

  // ── Where is the open section's icon? ──
  const measureAnchor = useCallback(() => {
    const flyout = flyoutRef.current;
    const lane = flyout?.offsetParent as HTMLElement | null;
    if (!flyout || !lane) return;
    parentHeight.set(lane.clientHeight);
    const anchor = railRef.current?.querySelector<HTMLElement>(
      `[data-rail-key="${CSS.escape(anchorKey)}"]`,
    );
    if (!anchor) return;
    const icon = anchor.getBoundingClientRect();
    const laneBox = lane.getBoundingClientRect();
    anchorCenter.set(icon.top + icon.height / 2 - laneBox.top);
  }, [anchorKey, railRef, anchorCenter, parentHeight]);

  const remeasure = useCallback(() => {
    measureAnchor();
    relayout();
  }, [measureAnchor, relayout]);

  // Mount (appear in place) + every section switch (glide to the new icon).
  useLayoutEffect(remeasure, [remeasure]);

  // A rail re-layout (sections added / reordered) may move the icon.
  useLayoutEffect(remeasure, [railSignature, remeasure]);

  // Viewport resize and rail scrolling move it too.
  useEffect(() => {
    const nav = railRef.current?.querySelector<HTMLElement>('[data-rail-nav]');
    window.addEventListener('resize', remeasure, { passive: true });
    nav?.addEventListener('scroll', remeasure, { passive: true });
    return () => {
      window.removeEventListener('resize', remeasure);
      nav?.removeEventListener('scroll', remeasure);
    };
  }, [remeasure, railRef]);

  const isWorkspace = view.kind === 'workspace';
  const title = isWorkspace ? t('sidebar.workspace') : view.section.name;
  const titleId = `${NAV_PANEL_ID}-title`;
  // Remount key — switching sections crossfades the content in place.
  const viewKey = isWorkspace ? 'workspace' : view.section.id;

  // ── Content motion — rows emerge FROM the rail side (the rail is on
  // the flyout's inline-start edge) with a tiny stagger. ──
  const towardRail = dir === 'rtl' ? 10 : -10;
  const listVariants = {
    hidden: { opacity: 0 },
    show: {
      opacity: 1,
      transition: { duration: 0.14, ease: PANEL_EASE, staggerChildren: 0.016, delayChildren: 0.05 },
    },
  } as const;
  const rowVariants = {
    hidden: { opacity: 0, x: towardRail },
    show: { opacity: 1, x: 0, transition: { duration: 0.2, ease: PANEL_EASE } },
  } as const;

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      focusSiblingItem(e.currentTarget, '[data-nav-item]', e.key === 'ArrowDown');
      return;
    }
    // The rail sits on the flyout's inline-START side: RIGHT of it in
    // RTL, LEFT of it in LTR.
    if (e.key === (dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft')) {
      e.preventDefault();
      onBackToRail();
    }
  }, [dir, onBackToRail]);

  return (
    <motion.div
      ref={flyoutRef}
      initial={{ opacity: 0, x: dir === 'rtl' ? 14 : -14, scaleX: 0.9 }}
      animate={{ opacity: 1, x: 0, scaleX: 1 }}
      exit={{
        opacity: 0,
        x: dir === 'rtl' ? 10 : -10,
        scaleX: 0.9,
        transition: PANEL_EXIT_SPRING,
      }}
      transition={PANEL_ENTER_SPRING}
      style={{ top, height, transformOrigin }}
      className="pointer-events-auto absolute start-0 end-0"
    >
      <div
        id={NAV_PANEL_ID}
        className={cn('flex h-full w-full flex-col overflow-hidden rounded-2xl', NAV_SURFACE_CLASS)}
      >
        {/* ── Section header — glyph · title · close. Glyph and title
            glide between sections on the same motion vocabulary. ── */}
        <header className="flex h-14 shrink-0 items-center gap-2.5 px-3">
          <span
            aria-hidden="true"
            className="relative grid size-8 shrink-0 place-items-center rounded-lg border border-slate-700/50 bg-slate-800/50 text-brand-300"
          >
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={viewKey}
                className="grid size-8 place-items-center"
                initial={{ opacity: 0, scale: 0.82 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.82 }}
                transition={{ duration: 0.16, ease: PANEL_EASE }}
              >
                {isWorkspace ? (
                  <Star className="size-4" />
                ) : (
                  <RailSectionGlyph
                    icon={resolveRailSectionIcon(view.section.id, view.section.pages)}
                    className="size-4"
                  />
                )}
              </motion.span>
            </AnimatePresence>
          </span>
          <h2 id={titleId} className="relative min-w-0 flex-1 truncate text-sm font-semibold text-white">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={viewKey}
                className="inline-block max-w-full"
                initial={{ opacity: 0, y: 5 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -5 }}
                transition={{ duration: 0.14, ease: PANEL_EASE }}
              >
                {title}
              </motion.span>
            </AnimatePresence>
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('sidebar.close')}
            title={t('sidebar.close')}
            className="grid size-8 shrink-0 place-items-center rounded-lg text-slate-400 outline-none transition-colors hover:bg-slate-800 hover:text-white focus-visible:ring-2 focus-visible:ring-brand-500/60"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </header>
        <div aria-hidden="true" className="mx-3 h-px shrink-0 bg-slate-800/70" />

        {/* ── Destinations — nested where necessary. The keyed container
            crossfades per section (popLayout lifts the outgoing list out
            of flow — nothing jumps); `relative` keeps the lifted list
            anchored to this scroll container. ── */}
        <nav
          ref={navRef}
          aria-labelledby={titleId}
          className="nav-rail-scroll relative min-h-0 flex-1 overflow-y-auto px-2.5 py-2 outline-none"
          onKeyDown={handleKeyDown}
        >
          <div ref={contentRef}>
            <AnimatePresence mode="popLayout">
              <motion.div
                key={viewKey}
                variants={listVariants}
                initial="hidden"
                animate="show"
                exit={{ opacity: 0, x: dir === 'rtl' ? 8 : -8, transition: { duration: 0.1, ease: PANEL_EASE } }}
              >
                {isWorkspace ? (
                  <>
                    <NavEntryList
                      kind="pin"
                      title={t('sidebar.pinnedPages')}
                      icon={<PinIcon className="size-3 text-cyan-400" aria-hidden="true" />}
                      entries={view.pins}
                      onNavigate={onNavigateEntry}
                      onRemove={onRemoveEntry}
                      className="pt-1"
                    />
                    <NavEntryList
                      kind="favorite"
                      title={t('sidebar.favoritePages')}
                      icon={<Star className="size-3 text-amber-400" aria-hidden="true" />}
                      entries={view.favorites}
                      onNavigate={onNavigateEntry}
                      onRemove={onRemoveEntry}
                    />
                  </>
                ) : (
                  view.groups.map((group, index) => (
                    <div key={group.label ?? 'pages'} className={index > 0 ? 'mt-1' : undefined}>
                      {group.label && (
                        <motion.p
                          variants={rowVariants}
                          className={cn(
                            'px-3 pb-1 text-[10px] font-bold tracking-wide text-slate-500',
                            index === 0 ? 'pt-0.5' : 'pt-3',
                          )}
                        >
                          {group.label}
                        </motion.p>
                      )}
                      <ul className="space-y-0.5">
                        {group.pages.map((page) => (
                          <motion.li key={page.id} variants={rowVariants}>
                            <NavPageRow
                              page={page}
                              active={page.id === currentPage}
                              unseen={unseenFor(page.id)}
                              pending={pendingFor(page.id)}
                              onClick={() => onNavigate(page.id)}
                            />
                          </motion.li>
                        ))}
                      </ul>
                    </div>
                  ))
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </nav>
      </div>

      {/* Caret — the flyout's tie to its icon. Painted AFTER the surface
          (so it merges into it) and always centered on the anchor, even
          when the shell had to be clamped higher or lower. */}
      <motion.span aria-hidden="true" style={{ top: caretTop }} className="nav-caret pointer-events-none absolute" />
    </motion.div>
  );
}
