'use client';

// ══════════════════════════════════════════════════════════════
//  Sidebar — §NAV-FLOAT: floating navigation in two layers
//
//  LAYER A · RAIL (≥ md) — a compact floating icon rail on the
//    layout's inline-start edge (right in RTL, left in LTR): brand,
//    ONE icon per navigation section, the pinned/favorites workspace
//    and the sidebar's own settings. It is a real flex column (72px
//    including its 6px gutter), so the page content ALWAYS respects
//    it and nothing ever renders underneath it.
//
//  LAYER B · SECONDARY PANEL — opens on CLICK adjacent to the rail as
//    an OVERLAY (no content reflow): the section's title + its
//    destinations. Clicking another section switches the panel,
//    clicking the open section folds it; outside click, Escape and
//    the close button fold it too. It stays open while the user
//    browses between the section's pages. Below lg (tablet) the panel
//    is narrower and folds after each navigation.
//
//  MOBILE (< md) — the drawer (SidebarDrawer), opened by the Header
//    menu button.
//
//  §SIDEBAR-WORKSPACE — navigation structure still comes from the
//  USER'S LAYOUT (useSidebarLayout) over the canonical, permission-
//  filtered registry; resolveRailSections only decides how that
//  structure is PRESENTED as sections (see lib/personalization/
//  rail-groups.ts). The registry stays the single source of labels /
//  icons / routes / permissions. Authorization is untouched: an item
//  the user cannot see is never handed to any layer, and every
//  destination still navigates through AppLayout's permission-gated
//  boundary.
//
//  LAYERING — header z-30 < rail-with-panel z-40 < drawer z-50. The
//  rail column stays at z-20 while its panel is closed, so page
//  overlays keep covering it exactly as before.
//
//  §4/§5 Favorites ⭐ / Pins 📌 and §2 edit mode (SidebarEditNav)
//  live inside the panel / drawer. §SIDEBAR-BADGES unseen / activity
//  badges stay per-user, permission-filtered server-side, and never
//  render as group counters.
// ══════════════════════════════════════════════════════════════

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'framer-motion';
import { MoreVertical, Pin as PinIcon, RotateCcw, SlidersHorizontal, Star } from 'lucide-react';
import { toast } from 'sonner';
import { useUnseenCounts, unseenCountOf, pendingCountOf } from '@/hooks/use-unseen';
import { useIsMobile, useIsDesktop } from '@/hooks/use-mobile';
import { useOverlayModal } from '@/hooks/use-overlay-modal';
import { APP_PAGES, type PageConfig } from '@/config/permissions';
import { useLanguage } from '@/lib/i18n/language-context';
import { useAppStore } from '@/lib/store';
import { SidebarEditNav } from '@/components/layout/SidebarEditNav';
import { useUserPreferences } from '@/hooks/use-user-preferences';
import { useSidebarLayout } from '@/hooks/use-sidebar-layout';
import {
  reconcileNavigationEntries,
  type FavoriteEntry,
  type NavigationDescriptor,
  type PinEntry,
} from '@/lib/personalization';
import { createDefaultLayout, type SidebarLayout } from '@/lib/personalization/sidebar-layout';
import {
  materializeRailSections,
  resolvePanelPageGroups,
  resolveRailSections,
  stripEmptyGroups,
  WORKSPACE_SECTION_ID,
  type RailSection,
} from '@/lib/personalization/rail-groups';
import {
  useFavoriteToggleAction,
  usePinToggleAction,
  useMarkState,
} from '@/components/shared/NavigationMarks';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { cn } from '@/lib/utils';
import {
  NAV_PANEL_ID,
  NAV_SURFACE_SOLID_CLASS,
} from './SidebarNavParts';
import { SidebarRail, type SectionActivity } from './SidebarRail';
import { SidebarPanel, type SidebarPanelView } from './SidebarPanel';
import { SidebarDrawer } from './SidebarDrawer';

interface SidebarProps {
  currentPage: string;
  onNavigate: (page: string) => void;
  isOpen: boolean;
  onToggle: () => void;
}

/** Page id → config (current-page ⭐/📌 descriptors in the ⋮ menu). */
const APP_PAGES_BY_ID = new Map(APP_PAGES.map((p) => [p.id, p] as const));

/** Portaled floating layers (menus, dialogs, toasts). A pointer press
 *  inside one of them is NOT an outside click for the panel — the
 *  layer is handling an intentional interaction. */
const PORTAL_LAYER_SELECTOR = [
  '[data-radix-popper-content-wrapper]',
  '[data-radix-portal]',
  '[role="dialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[data-sonner-toaster]',
].join(',');

// ═══ §NAV-FLOAT MOTION SYSTEM — the tokens live in SidebarNavParts
// (one vocabulary for rail, panel and drawer): near-critically damped
// springs for the panel shell expanding from / retracting toward the
// rail, short eased curves for content. MotionConfig reducedMotion
// below strips transform/layout movement for reduced-motion users.

export function Sidebar({ currentPage, onNavigate, isOpen, onToggle }: SidebarProps) {
  // ── §SIDEBAR-WORKSPACE — the user's layout + the permission-filtered registry universe ──
  const { layout, visiblePages, saveLayout, saving: layoutSaving } = useSidebarLayout();
  const isMobile = useIsMobile();
  // Tablet (md–lg): narrower panel that folds after each navigation.
  const isCompact = !useIsDesktop();
  const { data: preferences } = useUserPreferences();
  const { locale, t, dir } = useLanguage();

  // ── Panel state (session only — never persisted) ──
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  // The rail column is raised above the header exactly while a layer
  // beside it exists (open, animating out, or the layout editor).
  const [raised, setRaised] = useState(false);

  // ── Sections: the ONE resolved navigation structure every layer renders ──
  const sections = useMemo(
    () => resolveRailSections(layout, visiblePages, locale),
    [layout, visiblePages, locale],
  );

  // §NAV-UNIFIED live preview — while the editor is open, the RAIL
  // presents the editor's draft (resolved through the very same
  // function), so what the user sees beside the editor is exactly what
  // Save will produce. Rows are dropped one frame after the draft
  // changes — imperceptible, and it keeps the editor's state ownership.
  const [previewDraft, setPreviewDraft] = useState<SidebarLayout | null>(null);
  const railSections = useMemo(
    () => (editing && previewDraft ? resolveRailSections(previewDraft, visiblePages, locale) : sections),
    [editing, previewDraft, sections, visiblePages, locale],
  );
  // Changes whenever the rail's section list / order changes (the
  // flyout re-measures its anchor icon).
  const railSignature = railSections.map((s) => s.id).join('|');
  const activeSectionId = useMemo(
    () => railSections.find((s) => s.pages.some((p) => p.id === currentPage))?.id ?? null,
    [railSections, currentPage],
  );

  // ── §4/§5: favorites + pins, reconciled against CURRENT routes ──
  const visibleIds = useMemo(() => new Set(visiblePages.map((p) => p.id)), [visiblePages]);
  const isRouteVisible = useCallback((route: string) => visibleIds.has(route), [visibleIds]);
  const favorites = useMemo<FavoriteEntry[]>(
    () => reconcileNavigationEntries<FavoriteEntry>(preferences?.favorites, isRouteVisible),
    [preferences, isRouteVisible],
  );
  const pins = useMemo<PinEntry[]>(
    () => reconcileNavigationEntries<PinEntry>(preferences?.pins, isRouteVisible),
    [preferences, isRouteVisible],
  );
  const hasWorkspace = pins.length > 0 || favorites.length > 0;

  // ── §SIDEBAR-BADGES — per-user unseen counters (ONE shared query) ──
  // The active page is never badged (opening it marks it seen via the
  // PageRouter); `pending` carries action-needed counts that only the
  // decision clears.
  const { data: unseen } = useUnseenCounts();
  const unseenFor = useCallback(
    (pageId: string) => (pageId === currentPage ? 0 : unseenCountOf(unseen?.counts, pageId)),
    [unseen, currentPage],
  );
  const pendingFor = useCallback(
    (pageId: string) => pendingCountOf(unseen, pageId),
    [unseen],
  );
  const activityOf = useCallback(
    (section: RailSection): SectionActivity => {
      let unseenTotal = 0;
      let pendingTotal = 0;
      for (const page of section.pages) {
        unseenTotal += unseenFor(page.id);
        pendingTotal += pendingFor(page.id);
      }
      return { unseen: unseenTotal, pending: pendingTotal };
    },
    [unseenFor, pendingFor],
  );

  const sectionOpen = useMemo(
    () => (openId !== null && openId !== WORKSPACE_SECTION_ID
      ? railSections.find((s) => s.id === openId) ?? null
      : null),
    [openId, railSections],
  );
  const workspaceOpen = openId === WORKSPACE_SECTION_ID && hasWorkspace;
  const panelVisible = editing || sectionOpen !== null || workspaceOpen;

  const view = useMemo<SidebarPanelView | null>(() => {
    if (sectionOpen) {
      return { kind: 'section', section: sectionOpen, groups: resolvePanelPageGroups(sectionOpen, locale) };
    }
    if (workspaceOpen) return { kind: 'workspace', pins, favorites };
    return null;
  }, [sectionOpen, workspaceOpen, locale, pins, favorites]);

  // ── §NAV-UNIFIED — the editor opens on the EXACT structure the rail,
  // flyout and drawer resolve: the effective sections materialized into
  // an editable draft (canonical fallback becomes real canonical
  // groups; empty stored groups are inherently absent). One grouping
  // model for every navigation surface — the editor can never show a
  // section the navigation does not. ──
  const editorDraft = useMemo(
    () => materializeRailSections(layout, sections),
    [layout, sections],
  );

  const rootRef = useRef<HTMLElement | null>(null);
  const drawerRef = useRef<HTMLElement | null>(null);
  // Set when the panel was opened FROM THE KEYBOARD (Enter/Space on a
  // rail button) → focus moves to the panel's active row.
  const focusPanelRef = useRef(false);
  // Destinations of the open panel — read by the store subscription below.
  const openPagesRef = useRef<ReadonlySet<string> | null>(null);

  useEffect(() => {
    if (sectionOpen) openPagesRef.current = new Set(sectionOpen.pages.map((p) => p.id));
    else if (workspaceOpen) openPagesRef.current = new Set([...pins, ...favorites].map((e) => e.route));
    else openPagesRef.current = null;
  }, [sectionOpen, workspaceOpen, pins, favorites]);

  // ── Navigation ⇄ panel ──
  // Desktop keeps the panel while the user stays inside its section
  // (browsing between its pages); any other destination — search,
  // history, notifications, another section — folds it. Tablet folds
  // on every navigation. Listens to the store so EVERY navigation
  // path is covered, not only clicks inside the panel.
  useEffect(() => {
    const unsubscribe = useAppStore.subscribe((state, previous) => {
      if (state.currentPage === previous.currentPage) return;
      if (!isCompact && openPagesRef.current?.has(state.currentPage)) return;
      setOpenId(null);
    });
    return unsubscribe;
  }, [isCompact]);

  const focusRailItem = useCallback((railKey: string | null) => {
    const root = rootRef.current;
    if (!root) return;
    const target = (railKey
      ? root.querySelector<HTMLElement>(`[data-rail-key="${CSS.escape(railKey)}"]`)
      : null) ?? root.querySelector<HTMLElement>('[data-rail-key]');
    target?.focus({ preventScroll: true });
  }, []);

  const focusPanelTarget = useCallback(() => {
    const panel = rootRef.current?.querySelector<HTMLElement>(`#${NAV_PANEL_ID}`);
    const target = panel?.querySelector<HTMLElement>('[aria-current="page"]')
      ?? panel?.querySelector<HTMLElement>('[data-nav-item]');
    target?.focus({ preventScroll: true });
  }, []);

  const closePanel = useCallback((restoreFocus: boolean) => {
    const closing = openId;
    setOpenId(null);
    if (restoreFocus) requestAnimationFrame(() => focusRailItem(closing));
  }, [openId, focusRailItem]);

  const handleToggleSection = useCallback((sectionId: string, viaKeyboard: boolean) => {
    focusPanelRef.current = viaKeyboard;
    if (openId !== sectionId) setRaised(true);
    setOpenId(sectionId === openId ? null : sectionId);
  }, [openId]);

  const handleOpenWorkspace = useCallback((viaKeyboard: boolean) => {
    focusPanelRef.current = viaKeyboard;
    if (openId !== WORKSPACE_SECTION_ID) setRaised(true);
    setOpenId(openId === WORKSPACE_SECTION_ID ? null : WORKSPACE_SECTION_ID);
  }, [openId]);

  // Keyboard-opened panel: focus lands on the active row (or the first).
  useEffect(() => {
    if (!panelVisible || !focusPanelRef.current) return;
    focusPanelRef.current = false;
    const raf = requestAnimationFrame(focusPanelTarget);
    return () => cancelAnimationFrame(raf);
  }, [panelVisible, focusPanelTarget]);

  // ── Escape folds the panel (focus returns to its rail button) ──
  useEffect(() => {
    if (!panelVisible || editing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      // A floating layer that already consumed this press keeps it
      // (Radix menus/dialogs call preventDefault first).
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      closePanel(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [panelVisible, editing, closePanel]);

  // ── Outside click folds the panel (focus stays with the pointer) ──
  useEffect(() => {
    if (!panelVisible || editing) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (rootRef.current?.contains(target)) return;
      if (target.closest(PORTAL_LAYER_SELECTOR)) return;
      setOpenId(null);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [panelVisible, editing]);

  // ── Mobile drawer: the shared modal contract (scroll lock, focus
  //    trap, Escape, focus restore) ──
  const drawerActive = isMobile && isOpen;
  useOverlayModal({
    active: drawerActive,
    containerRef: drawerRef,
    onEscape: () => useAppStore.getState().setSidebarOpen(false),
  });

  // ── §2: favorites + pins ──
  const navigateEntry = useCallback((entry: NavigationDescriptor) => {
    useAppStore.getState().navigateTo(
      entry.route,
      entry.targetType === 'record' ? entry.targetId ?? undefined : undefined,
      entry.navigationContext ?? {},
    );
  }, []);
  const removeFavorite = useFavoriteToggleAction();
  const removePin = usePinToggleAction();
  const handleRemoveEntry = useCallback((entry: NavigationDescriptor, kind: 'pin' | 'favorite') => {
    void (kind === 'pin' ? removePin(entry) : removeFavorite(entry));
    // Removing the LAST entry folds the workspace panel — its rail
    // button disappears with it, so focus returns to the rail.
    if (pins.length + favorites.length === 1) requestAnimationFrame(() => focusRailItem(null));
  }, [removeFavorite, removePin, pins.length, favorites.length, focusRailItem]);

  // ── ⋮ menu: ⭐/📌 for the CURRENT page ──
  const pageDescriptor = useMemo<NavigationDescriptor | null>(() => {
    const cfg: PageConfig | undefined = APP_PAGES_BY_ID.get(currentPage);
    return cfg ? { targetType: 'page', route: cfg.id, label: cfg.title } : null;
  }, [currentPage]);
  const pageMarkState = useMarkState(
    pageDescriptor ?? { targetType: 'page', route: '__none__', label: '' },
  );
  const toggleFavorite = useFavoriteToggleAction();
  const togglePin = usePinToggleAction();

  // ── §SIDEBAR-WORKSPACE: dedicated EDIT MODE ──
  // SidebarEditNav owns a LOCAL DRAFT of the layout; nothing persists
  // until Done validates and the server confirms. While it is open the
  // panel cannot be dismissed by outside click or Escape — the only
  // ways out are Done and Cancel.
  const enterEditMode = useCallback(() => {
    if (!layout) return;
    focusPanelRef.current = false;
    setEditing(true);
    setRaised(true);
    setOpenId(null);
  }, [layout]);

  const exitEditMode = useCallback(() => {
    setEditing(false);
    setPreviewDraft(null);
    setOpenId(null);
    setRaised(false);
  }, []);

  const handleEditDone = useCallback(async (draft: SidebarLayout) => {
    try {
      // §NAV-UNIFIED — empty groups never persist: the navigation does
      // not render an empty section, so the saved layout must match
      // what the editor showed (dragging every item out of a group
      // removes it; its items always survive — only the shell goes).
      // normalizeSidebarLayout re-adds the MAIN fallback on read.
      const committed = stripEmptyGroups(draft);
      // Success feedback ONLY after the server confirms the write.
      await saveLayout(committed.groups.length > 0 ? committed : draft);
      toast.success(t('sidebar.layoutSaved'));
      exitEditMode();
    } catch {
      // Stay in edit mode — the draft survives for another attempt.
      toast.error(t('sidebar.layoutSaveFailed'));
    }
  }, [exitEditMode, saveLayout, t]);

  // ── Reset layout — canonical default, confirmed ──
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const handleResetLayout = async () => {
    if (!layout) return;
    try {
      await saveLayout(createDefaultLayout(visiblePages.map((p) => p.id)));
      toast.success(t('sidebar.layoutSaved'));
    } catch {
      toast.error(t('sidebar.layoutSaveFailed'));
    }
  };

  const menuItemClass = 'gap-2 cursor-pointer text-xs text-slate-300 focus:text-white focus:bg-slate-800';

  // ── Sidebar settings ⋮ menu — shared by the rail footer and the drawer footer ──
  const settingsMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t('sidebar.menuSettings')}
          aria-haspopup="menu"
          title={t('sidebar.menuSettings')}
          className="grid size-8 place-items-center rounded-lg text-slate-400 outline-none transition-colors hover:bg-slate-800 hover:text-white focus-visible:ring-2 focus-visible:ring-brand-500/60"
        >
          <MoreVertical className="size-4" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" sideOffset={6} className="bg-slate-900 border-slate-700/60 min-w-52 z-50">
        <DropdownMenuItem onClick={enterEditMode} disabled={editing || !layout} className={menuItemClass}>
          <SlidersHorizontal className="size-3.5" />
          {t('sidebar.editSidebar')}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setResetConfirmOpen(true)} disabled={layoutSaving} className={menuItemClass}>
          <RotateCcw className="size-3.5" />
          {t('sidebar.resetLayout')}
        </DropdownMenuItem>
        {pageDescriptor && (
          <>
            <DropdownMenuSeparator className="bg-slate-700/50" />
            <DropdownMenuLabel className="text-[10px] font-semibold text-slate-500 py-1.5">
              {t('sidebar.currentPageSection')}
            </DropdownMenuLabel>
            <DropdownMenuItem onClick={() => void toggleFavorite(pageDescriptor)} className={menuItemClass}>
              <Star className={cn('size-3.5', pageMarkState.favoriteActive && 'text-amber-400 fill-amber-400')} />
              {pageMarkState.favoriteActive ? t('sidebar.removeFavorite') : t('sidebar.addFavorite')}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => void togglePin(pageDescriptor)} className={menuItemClass}>
              <PinIcon className={cn('size-3.5', pageMarkState.pinActive && 'text-cyan-400 fill-cyan-400')} />
              {pageMarkState.pinActive ? t('sidebar.unpinPage') : t('sidebar.pinPage')}
            </DropdownMenuItem>
          </>
        )}
        {/* §HEADER-V3 — logout lives in the Header profile menu (the
            single profile surface); no duplicated control here. */}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const editor = editing && layout ? (
    <SidebarEditNav
      key="sidebar-edit-nav"
      initialLayout={editorDraft}
      visiblePages={visiblePages}
      saving={layoutSaving}
      onDone={handleEditDone}
      onCancel={exitEditMode}
      onDraftChange={setPreviewDraft}
    />
  ) : null;

  return (
    <MotionConfig reducedMotion="user">
      {/* ═══ Desktop / tablet — LAYER A (rail) + LAYER B (flyout) ═══
          A sticky in-flow column: the content is its flex sibling and
          always respects its width; the flyout overlays the content
          from INSIDE this aside (one ownership model for outside
          clicks, no layout jump). While the layout editor is open the
          rail presents the EDITOR'S DRAFT (§NAV-UNIFIED live preview). */}
      <aside
        ref={rootRef}
        aria-label={t('sidebar.mainNav')}
        className={cn(
          'hidden shrink-0 flex-col p-1.5 md:sticky md:top-0 md:flex md:h-screen md:w-[72px] print:hidden',
          // Raised exactly while a layer sits beside the rail: open,
          // animating out, or the layout editor.
          raised || panelVisible ? 'z-40' : 'z-20',
        )}
      >
        <SidebarRail
          sections={railSections}
          currentPage={currentPage}
          activeSectionId={activeSectionId}
          openSectionId={editing ? null : openId}
          activityOf={activityOf}
          hasWorkspace={hasWorkspace}
          inert={editing}
          onToggleSection={handleToggleSection}
          onOpenWorkspace={handleOpenWorkspace}
          onNavigateHome={() => onNavigate('home')}
          onNavigatePage={onNavigate}
          onFocusPanel={focusPanelTarget}
          footer={<div className="flex justify-center">{settingsMenu}</div>}
        />

        {/* LAYER B — the flyout lane: anchored to the rail's inner face
            (inline-end of the aside: left of the rail in RTL, right of
            it in LTR). ps-1 = a 10px breathing gap from the rail card
            that the flyout's caret points across. The SidebarPanel
            positions itself against its open section's icon inside
            this lane (264px on tablet, 288px from lg). */}
        {/* §OVERLAY-HYGIENE — the lane itself is pointer-events:none: it is
            ALWAYS mounted (the flyout's positioning context, and its exit
            animation must survive), but a rendered box intercepts clicks
            even when fully transparent — without this, a dead 268px strip
            beside the rail swallows every interaction over the page. The
            visible layers (flyout, editor) re-enable pointer events. */}
        <div className="pointer-events-none absolute inset-y-1.5 start-full w-[268px] ps-1 lg:w-[292px]">
          <AnimatePresence onExitComplete={() => setRaised(false)}>
            {view && (
              <SidebarPanel
                key="nav-panel"
                view={view}
                currentPage={currentPage}
                unseenFor={unseenFor}
                pendingFor={pendingFor}
                onNavigate={onNavigate}
                onNavigateEntry={navigateEntry}
                onRemoveEntry={handleRemoveEntry}
                onClose={() => closePanel(true)}
                onBackToRail={() => focusRailItem(openId)}
                railRef={rootRef}
                anchorKey={editing ? '' : openId ?? ''}
                railSignature={railSignature}
              />
            )}
          </AnimatePresence>

          {/* Layout editor — a STATIC sibling layer (no transform, no
              backdrop-filter): the editor's drag ghost is position:fixed
              and must stay anchored to the viewport. It is a workbench,
              not a flyout — full height, no caret, and its own header. */}
          {editing && (
            <div className="pointer-events-auto absolute inset-y-0 start-1 end-0">
              <div className={cn('flex h-full w-full flex-col overflow-hidden rounded-2xl', NAV_SURFACE_SOLID_CLASS)}>
                {editor}
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* ═══ Mobile — the drawer (backdrop + sliding surface) ═══ */}
      {isMobile && (
        <>
          <AnimatePresence>
            {isOpen && (
              <motion.div
                key="nav-backdrop"
                aria-hidden="true"
                onClick={onToggle}
                className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm print:hidden"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
              />
            )}
          </AnimatePresence>
          <AnimatePresence>
            {isOpen && (
              <SidebarDrawer
                key="nav-drawer"
                drawerRef={drawerRef}
                sections={sections}
                activeSectionId={activeSectionId}
                currentPage={currentPage}
                unseenFor={unseenFor}
                pendingFor={pendingFor}
                editor={editor}
                pins={pins}
                favorites={favorites}
                onNavigate={onNavigate}
                onNavigateEntry={navigateEntry}
                onRemoveEntry={handleRemoveEntry}
                onClose={() => useAppStore.getState().setSidebarOpen(false)}
                footer={settingsMenu}
              />
            )}
          </AnimatePresence>
        </>
      )}

      <ConfirmDialog
        open={resetConfirmOpen}
        onOpenChange={setResetConfirmOpen}
        destructive={false}
        title={t('sidebar.resetLayout')}
        description={t('sidebar.resetLayoutDescription')}
        confirmLabel={t('sidebar.resetLayout')}
        onConfirm={() => void handleResetLayout()}
      />
    </MotionConfig>
  );
}
