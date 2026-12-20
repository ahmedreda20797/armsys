'use client';

// ══════════════════════════════════════════════════════════════
//  SidebarRail — §NAV-FLOAT layer A: the compact main navigation rail.
//
//  ONE icon per navigation section. Sections come from the
//  permission-filtered registry through resolveRailSections (never a
//  second navigation definition) — and while the layout editor is
//  open the orchestrator hands this rail the EDITOR DRAFT's sections,
//  so the rail itself is the live preview of the customization.
//  CLICK-based disclosure: a rail button opens / switches the flyout
//  (SidebarPanel); clicking the open section's button folds it back.
//  Hover is never required — tooltips only label the icons while the
//  flyout is closed, and every button carries the same text as its
//  accessible name.
//
//  §NAV-CONTEXT — CONTEXTUAL CHILD ICONS. While the flyout is closed,
//  the ACTIVE section's own pages (the SAME resolved set the flyout
//  and editor show — user customization, permission-filtered) render
//  as smaller icons in a connected dropdown group directly beneath
//  the section icon, so switching pages inside a section never
//  requires opening the flyout. The group hides while THAT section's
//  flyout is open (no duplicate list) and restores on close; changing
//  sections cross-fades one group out while the next expands. Each
//  child keeps its own tooltip and aria-current.
//
//  §NAV-FLOAT MOTION — the icon answers immediately (glyph scale via
//  variants), and TWO shared elements GLIDE instead of blinking —
//    • the selection pill (layoutId) follows the open section, on the
//      same spring as the flyout that glides beside it;
//    • the active marker (layoutId) follows the section holding the
//      current page.
//  The child group expands/collapses on the shared PANEL_EASE curve;
//  reduced-motion users get instant show/hide.
//
//  State cues (shape + color — never color alone):
//    ACTIVE section (holds the current page) — accent marker on the
//      viewport edge + accent icon color + aria-current, and its
//      child group is showing.
//    OPEN section (its flyout is showing) — brand-tinted pill (the
//      flyout reads as an extension of its icon) + aria-expanded +
//      aria-controls.
//  Badges — a small dot when any child page carries activity (amber =
//    action needed, brand = unseen). Never a group counter
//    (§SIDEBAR-BADGES); the per-page counts live on the flyout rows.
//
//  Keyboard — Tab reaches every button (children included); ↑/↓ rove
//  through the whole rail; the arrow pointing toward the open flyout
//  moves focus into it.
// ══════════════════════════════════════════════════════════════

import React, { useCallback } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Star } from 'lucide-react';
import { SidebarLogo } from '@/components/layout/SidebarLogo';
import {
  resolveRailSectionIcon,
  WORKSPACE_SECTION_ID,
  type RailSection,
} from '@/lib/personalization/rail-groups';
import { localizedPageLabel } from '@/config/permissions';
import { useLanguage } from '@/lib/i18n/language-context';
import { cn } from '@/lib/utils';
import {
  ICON_VARIANTS,
  MICRO_SPRING,
  NAV_PANEL_ID,
  NAV_SURFACE_CLASS,
  PANEL_EASE,
  PANEL_SPRING,
  RAIL_BUTTON_CLASS,
  RailSectionGlyph,
  RailTooltip,
  focusSiblingItem,
} from './SidebarNavParts';

export interface SectionActivity {
  unseen: number;
  pending: number;
}

interface SidebarRailProps {
  sections: RailSection[];
  /** The current page — highlights its child icon in the contextual group. */
  currentPage: string;
  /** Section holding the current page (null when the page sits outside every section). */
  activeSectionId: string | null;
  /** Section whose flyout is open — null while it is closed. */
  openSectionId: string | null;
  activityOf: (section: RailSection) => SectionActivity;
  /** The user has pinned / favorite pages → the workspace rail button exists. */
  hasWorkspace: boolean;
  /** True while the layout editor owns the surface → rail navigation is inert. */
  inert: boolean;
  onToggleSection: (sectionId: string, viaKeyboard: boolean) => void;
  onOpenWorkspace: (viaKeyboard: boolean) => void;
  onNavigateHome: () => void;
  /** Direct child navigation — the same permission-gated boundary as every surface. */
  onNavigatePage: (pageId: string) => void;
  /** Move focus into the open flyout (the arrow key pointing from the rail toward it). */
  onFocusPanel: () => void;
  /** Rail footer content — the sidebar's own settings menu. */
  footer: React.ReactNode;
}

export function SidebarRail({
  sections,
  currentPage,
  activeSectionId,
  openSectionId,
  activityOf,
  hasWorkspace,
  inert,
  onToggleSection,
  onOpenWorkspace,
  onNavigateHome,
  onNavigatePage,
  onFocusPanel,
  footer,
}: SidebarRailProps) {
  const { locale, t, dir } = useLanguage();
  const reduceMotion = useReducedMotion() ?? false;

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      focusSiblingItem(e.currentTarget, '[data-rail-item]', e.key === 'ArrowDown');
      return;
    }
    // The flyout sits on the rail's inline-END side: LEFT of the rail
    // in RTL, RIGHT of it in LTR.
    const towardPanel = dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
    if (e.key === towardPanel && openSectionId !== null) {
      e.preventDefault();
      onFocusPanel();
    }
  }, [dir, openSectionId, onFocusPanel]);

  const homeLabel = `Qnalys — ${localizedPageLabel('home', locale)}`;
  const workspaceOpen = openSectionId === WORKSPACE_SECTION_ID;
  const workspaceLabel = t('sidebar.workspace');

  /** The glyph box — variant-propagated scale feedback (never on the
   *  button itself: it may host a layoutId element). */
  const glyph = (icon: string) => (
    <motion.span variants={ICON_VARIANTS} transition={MICRO_SPRING} className="relative grid size-5 place-items-center">
      <RailSectionGlyph icon={icon} className="size-5" />
    </motion.span>
  );

  /** The selection pill — ONE shared element (layoutId) that glides
   *  between rail buttons. PANEL_SPRING = the flyout's glide spring, so
   *  the pill and the surface beside it arrive together. */
  const openPill = (
    <motion.span
      layoutId="nav-rail-open-pill"
      transition={PANEL_SPRING}
      className="absolute inset-0 rounded-[10px] bg-brand-500/15 transition-colors group-hover:bg-brand-500/20"
    />
  );

  return (
    <div
      onKeyDown={handleKeyDown}
      className={cn('flex h-full w-full flex-col overflow-hidden rounded-2xl', NAV_SURFACE_CLASS)}
    >
      {/* ── Brand — the Q mark is the home affordance; a short centered
          divider (not a full-width rule) keeps it visually part of the
          icon column rather than a separate toolbar. ── */}
      <div className="flex h-14 shrink-0 items-center justify-center">
        <RailTooltip label={homeLabel}>
          <motion.button
            type="button"
            data-rail-item
            data-rail-key="home"
            onClick={onNavigateHome}
            aria-label={homeLabel}
            initial="rest"
            animate="rest"
            whileHover="hover"
            whileTap="tap"
            className={cn(RAIL_BUTTON_CLASS, 'text-slate-300 hover:bg-slate-800/60 hover:text-white')}
          >
            <motion.span variants={ICON_VARIANTS} transition={MICRO_SPRING} className="relative">
              <SidebarLogo variant="collapsed" />
            </motion.span>
          </motion.button>
        </RailTooltip>
      </div>
      <div aria-hidden="true" className="mx-auto h-px w-8 shrink-0 bg-slate-700/40" />

      {/* ── Sections — one icon each; the ACTIVE section carries its
          contextual child-icon group beneath it (§NAV-CONTEXT). ── */}
      <nav
        aria-label={t('sidebar.groupsNav')}
        data-rail-nav
        inert={inert}
        className="nav-rail-scroll flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto overflow-x-hidden px-2.5 py-2"
      >
        {sections.length === 0 && (
          <p className="py-1 text-center text-[10px] text-slate-500" aria-live="polite">
            {t('loading.text')}
          </p>
        )}
        {sections.map((section) => {
          const isActive = activeSectionId === section.id;
          const isOpen = openSectionId === section.id;
          const { unseen, pending } = activityOf(section);
          // §APPROVAL-NOTIFY — action-needed wins over unseen (same
          // precedence as the page rows).
          const hint = pending > 0
            ? `${pending} ${t('sidebar.awaitingApproval')}`
            : unseen > 0 ? `${unseen} ${t('sidebar.newItems')}` : null;
          const label = hint ? `${section.name} — ${hint}` : section.name;
          // §NAV-CONTEXT — the contextual group shows for the ACTIVE
          // section while its own flyout is closed. Empty sections
          // (never resolved, but defensive) stay icon-only.
          const showChildren = isActive && !isOpen && section.pages.length > 0;
          return (
            <div key={section.id} className="flex w-full flex-col items-center">
              <RailTooltip label={isOpen ? null : label}>
                <motion.button
                  type="button"
                  data-rail-item
                  data-rail-key={section.id}
                  onClick={(e) => onToggleSection(section.id, e.detail === 0)}
                  aria-label={label}
                  aria-expanded={isOpen}
                  aria-controls={isOpen ? NAV_PANEL_ID : undefined}
                  aria-current={isActive || undefined}
                  initial="rest"
                  animate="rest"
                  whileHover="hover"
                  whileTap="tap"
                  className={cn(
                    RAIL_BUTTON_CLASS,
                    'group',
                    isActive ? 'text-brand-300' : isOpen ? 'text-white' : 'text-slate-400 hover:text-white',
                    isOpen
                      ? isActive
                        ? 'bg-brand-500/15 hover:bg-brand-500/20'
                        : 'bg-brand-500/10 hover:bg-brand-500/15'
                      : isActive
                        ? 'hover:bg-brand-500/10'
                        : 'hover:bg-slate-800/60',
                  )}
                >
                  {/* Selection pill — ONE shared element that GLIDES to the
                      open section, on the flyout's own glide spring. */}
                  {isOpen && openPill}
                  {/* Active-section marker — glides to the section that
                      holds the current page. */}
                  {isActive && (
                    <motion.span
                      layoutId="nav-rail-active-marker"
                      transition={MICRO_SPRING}
                      className="absolute start-0 top-[calc(50%-10px)] h-5 w-[3px] rounded-full bg-brand-400"
                    />
                  )}
                  {glyph(resolveRailSectionIcon(section.id, section.pages))}
                  {/* Activity dot (indicator, never a group counter). */}
                  {hint && (
                    <span
                      aria-hidden="true"
                      className={cn(
                        'absolute end-1 top-1 size-2 rounded-full',
                        pending > 0 ? 'bg-amber-400' : 'bg-brand-400',
                      )}
                    />
                  )}
                </motion.button>
              </RailTooltip>

              {/* ── §NAV-CONTEXT — the active section's pages, smaller and
                  tighter, on a darker inset surface connected to the
                  parent icon. Hidden while THAT section's flyout is open
                  (no duplicate list) and restored on close; section
                  switches cross-fade one group out while the next
                  expands (no initial={false}: a newly-activated group
                  must PLAY its entrance, not pop in mid-collapse of the
                  previous one). Height animation only — the icons below
                  shift smoothly, nothing reflows outside the rail. ── */}
              <AnimatePresence>
                {showChildren && (
                  <motion.div
                    key="section-children"
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={reduceMotion ? { duration: 0 } : { duration: 0.22, ease: PANEL_EASE }}
                    className="w-full overflow-hidden"
                  >
                    <div
                      role="group"
                      aria-label={section.name}
                      className="mt-0.5 flex w-10 flex-col items-center gap-0.5 rounded-xl border border-slate-800/60 bg-slate-950/60 p-1"
                    >
                      {section.pages.map((page) => {
                        const childActive = page.id === currentPage;
                        const childLabel = localizedPageLabel(page.id, locale);
                        return (
                          <RailTooltip key={page.id} label={childLabel}>
                            <button
                              type="button"
                              data-rail-item
                              onClick={() => onNavigatePage(page.id)}
                              aria-label={childLabel}
                              aria-current={childActive || undefined}
                              className={cn(
                                'relative flex size-8 shrink-0 items-center justify-center rounded-lg outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-brand-500/60',
                                childActive
                                  ? 'bg-brand-500/15 text-brand-300'
                                  : 'text-slate-400 hover:bg-slate-800/70 hover:text-white',
                              )}
                            >
                              <RailSectionGlyph icon={page.icon} className="size-4" />
                              {/* Subtle active indicator — a shorter,
                                  lighter echo of the section marker. */}
                              {childActive && (
                                <span
                                  aria-hidden="true"
                                  className="absolute start-0 top-1/2 h-3 w-[2px] -translate-y-1/2 rounded-full bg-brand-300"
                                />
                              )}
                            </button>
                          </RailTooltip>
                        );
                      })}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </nav>

      {/* ── Workspace (pinned + favorites) — exists only once the user has entries ── */}
      {hasWorkspace && (
        <div className="shrink-0 px-2.5 pb-1">
          <div aria-hidden="true" className="mx-auto mb-2 h-px w-6 bg-slate-800/70" />
          <RailTooltip label={workspaceOpen ? null : workspaceLabel}>
            <motion.button
              type="button"
              data-rail-item
              data-rail-key={WORKSPACE_SECTION_ID}
              onClick={(e) => onOpenWorkspace(e.detail === 0)}
              aria-label={workspaceLabel}
              aria-expanded={workspaceOpen}
              aria-controls={workspaceOpen ? NAV_PANEL_ID : undefined}
              initial="rest"
              animate="rest"
              whileHover="hover"
              whileTap="tap"
              className={cn(
                RAIL_BUTTON_CLASS,
                'group',
                workspaceOpen
                  ? 'text-brand-200'
                  : 'text-slate-400 hover:bg-slate-800/60 hover:text-white',
              )}
            >
              {workspaceOpen && openPill}
              {/* The workspace glyph is the star itself — not a registry
                  icon, so it bypasses the SIDEBAR_ICON_MAP lookup. */}
              <motion.span
                variants={ICON_VARIANTS}
                transition={MICRO_SPRING}
                className="relative grid size-5 place-items-center"
              >
                <Star className="size-5" aria-hidden="true" />
              </motion.span>
            </motion.button>
          </RailTooltip>
        </div>
      )}

      {/* ── Footer — the sidebar's own settings. LTR-only clearance:
          the Connect launcher is pinned to the physical bottom-left
          corner (fixed, z-45), which is this rail's side in English. ── */}
      <div className="shrink-0 border-t border-slate-800/70 px-2.5 py-2 ltr:pb-16">
        {footer}
      </div>
    </div>
  );
}
