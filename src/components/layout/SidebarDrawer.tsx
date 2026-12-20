'use client';

// ══════════════════════════════════════════════════════════════
//  SidebarDrawer — §NAV-FLOAT mobile navigation (< md).
//
//  The two-level model (section → pages) folds into ONE touch
//  drawer: every section is a labelled accordion row; the section
//  holding the current page opens by default. Sections, labels and
//  destinations are the SAME resolved set the desktop rail uses.
//
//  Modality comes from the shared useOverlayModal contract (owned by
//  Sidebar): scroll lock, focus trap, Escape, focus restore. A clear
//  close button sits in the header; the store closes the drawer on
//  every successful navigation.
//
//  §DIR-AWARE — anchored to the inline-start edge (right in RTL, left
//  in LTR) and slides in FROM that edge.
// ══════════════════════════════════════════════════════════════

import React, { useCallback, useState, type RefObject } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, Pin as PinIcon, Star, X } from 'lucide-react';
import { SidebarLogo } from '@/components/layout/SidebarLogo';
import type { FavoriteEntry, NavigationDescriptor, PinEntry } from '@/lib/personalization';
import { resolveRailSectionIcon, type RailSection } from '@/lib/personalization/rail-groups';
import { useLanguage } from '@/lib/i18n/language-context';
import { cn } from '@/lib/utils';
import {
  NAV_SURFACE_SOLID_CLASS,
  NavPageRow,
  RailSectionGlyph,
} from './SidebarNavParts';
import { NavEntryList } from './SidebarPanel';

export const NAV_DRAWER_ID = 'app-navigation-drawer';

/** Touch rows are taller than the desktop panel rows. */
const TOUCH_ROW_CLASS = 'h-11';

interface DrawerSectionsProps {
  sections: RailSection[];
  activeSectionId: string | null;
  currentPage: string;
  unseenFor: (pageId: string) => number;
  pendingFor: (pageId: string) => number;
  onNavigate: (pageId: string) => void;
}

// Accordion state lives in this subtree on purpose: it remounts every
// time the drawer opens, so the active section is always the open one.
function DrawerSections({
  sections,
  activeSectionId,
  currentPage,
  unseenFor,
  pendingFor,
  onNavigate,
}: DrawerSectionsProps) {
  const { t } = useLanguage();
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(
    () => new Set(activeSectionId ? [activeSectionId] : []),
  );

  const toggle = useCallback((id: string) => {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  return (
    <nav aria-label={t('sidebar.groupsNav')} className="px-2 py-2">
      {sections.map((section, index) => {
        const isActive = activeSectionId === section.id;
        const open = openIds.has(section.id);
        let unseen = 0;
        let pending = 0;
        for (const page of section.pages) {
          unseen += unseenFor(page.id);
          pending += pendingFor(page.id);
        }
        return (
          <div key={section.id} className={index > 0 ? 'mt-1' : undefined}>
            <button
              type="button"
              onClick={() => toggle(section.id)}
              aria-expanded={open}
              aria-current={isActive || undefined}
              className={cn(
                'relative flex h-11 w-full items-center gap-3 rounded-lg px-3 outline-none transition-colors hover:bg-slate-800/60 focus-visible:ring-2 focus-visible:ring-brand-500/60',
                open && 'bg-slate-800/40',
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'absolute start-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-brand-400 transition-opacity duration-150',
                  isActive ? 'opacity-100' : 'opacity-0',
                )}
              />
              <span
                aria-hidden="true"
                className={cn('grid size-5 shrink-0 place-items-center', isActive ? 'text-brand-300' : 'text-slate-400')}
              >
                <RailSectionGlyph
                  icon={resolveRailSectionIcon(section.id, section.pages)}
                  className="size-5"
                />
              </span>
              <span
                className={cn(
                  'min-w-0 flex-1 truncate text-start text-sm font-semibold',
                  isActive ? 'text-white' : 'text-slate-200',
                )}
              >
                {section.name}
              </span>
              {/* Activity dot (indicator, never a group counter). */}
              {(pending > 0 || unseen > 0) && (
                <span
                  aria-hidden="true"
                  className={cn('size-2 shrink-0 rounded-full', pending > 0 ? 'bg-amber-400' : 'bg-brand-400')}
                />
              )}
              <ChevronDown
                aria-hidden="true"
                className={cn('size-4 shrink-0 text-slate-500 transition-transform duration-200', open && 'rotate-180')}
              />
            </button>
            <AnimatePresence initial={false}>
              {open && (
                <motion.div
                  key="items"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2, ease: [0.4, 0, 0.2, 1] }}
                  className="overflow-hidden"
                >
                  <ul className="space-y-0.5 pb-1 pt-0.5">
                    {section.pages.map((page) => (
                      <li key={page.id}>
                        <NavPageRow
                          page={page}
                          active={page.id === currentPage}
                          unseen={unseenFor(page.id)}
                          pending={pendingFor(page.id)}
                          onClick={() => onNavigate(page.id)}
                          className={TOUCH_ROW_CLASS}
                        />
                      </li>
                    ))}
                  </ul>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        );
      })}
    </nav>
  );
}

interface SidebarDrawerProps {
  drawerRef: RefObject<HTMLElement | null>;
  sections: RailSection[];
  activeSectionId: string | null;
  currentPage: string;
  unseenFor: (pageId: string) => number;
  pendingFor: (pageId: string) => number;
  /** The layout editor, or null — replaces navigation while editing. */
  editor: React.ReactNode;
  pins: PinEntry[];
  favorites: FavoriteEntry[];
  onNavigate: (pageId: string) => void;
  onNavigateEntry: (entry: NavigationDescriptor) => void;
  onRemoveEntry: (entry: NavigationDescriptor, kind: 'pin' | 'favorite') => void;
  onClose: () => void;
  /** Drawer footer content — the sidebar's own settings menu. */
  footer: React.ReactNode;
}

export function SidebarDrawer({
  drawerRef,
  sections,
  activeSectionId,
  currentPage,
  unseenFor,
  pendingFor,
  editor,
  pins,
  favorites,
  onNavigate,
  onNavigateEntry,
  onRemoveEntry,
  onClose,
  footer,
}: SidebarDrawerProps) {
  const { t, dir } = useLanguage();
  const slideAway = dir === 'rtl' ? '110%' : '-110%';
  const hasWorkspace = pins.length > 0 || favorites.length > 0;

  return (
    <motion.aside
      ref={drawerRef}
      id={NAV_DRAWER_ID}
      role="dialog"
      aria-modal="true"
      aria-label={t('sidebar.mainNav')}
      tabIndex={-1}
      initial={{ x: slideAway }}
      animate={{ x: 0 }}
      exit={{ x: slideAway }}
      transition={{ type: 'spring', stiffness: 320, damping: 32 }}
      className="fixed inset-y-2 start-2 z-50 w-[min(19rem,calc(100vw-1rem))] rounded-2xl outline-none print:hidden"
    >
      <div className={cn('flex h-full w-full flex-col overflow-hidden rounded-2xl', NAV_SURFACE_SOLID_CLASS)}>
        {/* ── Header — wordmark + a clear close button ── */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-slate-800/70 ps-4 pe-2">
          <SidebarLogo variant="expanded" />
          <button
            type="button"
            onClick={onClose}
            aria-label={t('sidebar.close')}
            title={t('sidebar.close')}
            className="grid size-9 shrink-0 place-items-center rounded-lg text-slate-400 outline-none transition-colors hover:bg-slate-800 hover:text-white focus-visible:ring-2 focus-visible:ring-brand-500/60"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </header>

        <div className="arm-scroll min-h-0 flex-1 overflow-y-auto">
          {editor ?? (
            <>
              <DrawerSections
                sections={sections}
                activeSectionId={activeSectionId}
                currentPage={currentPage}
                unseenFor={unseenFor}
                pendingFor={pendingFor}
                onNavigate={onNavigate}
              />
              {hasWorkspace && (
                <div className="mx-2 mt-1 border-t border-slate-800/70 pb-2">
                  <NavEntryList
                    kind="pin"
                    title={t('sidebar.pinnedPages')}
                    icon={<PinIcon className="size-3 text-cyan-400" aria-hidden="true" />}
                    entries={pins}
                    onNavigate={onNavigateEntry}
                    onRemove={onRemoveEntry}
                    rowClassName={TOUCH_ROW_CLASS}
                    className="pt-1"
                  />
                  <NavEntryList
                    kind="favorite"
                    title={t('sidebar.favoritePages')}
                    icon={<Star className="size-3 text-amber-400" aria-hidden="true" />}
                    entries={favorites}
                    onNavigate={onNavigateEntry}
                    onRemove={onRemoveEntry}
                    rowClassName={TOUCH_ROW_CLASS}
                  />
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex shrink-0 items-center border-t border-slate-800/70 p-2">{footer}</div>
      </div>
    </motion.aside>
  );
}
