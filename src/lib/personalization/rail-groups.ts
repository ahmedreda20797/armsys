// src/lib/personalization/rail-groups.ts
// ══════════════════════════════════════════════════════════════
//  rail-groups — §NAV-FLOAT presentation resolver (PURE)
//
//  The floating navigation rail renders ONE icon per SECTION. This
//  module answers "which sections, in what order, holding which
//  pages" WITHOUT introducing a second navigation definition:
//
//    USER MODE — the user's own sidebar layout (SidebarLayout groups,
//    the §SIDEBAR-WORKSPACE model) is the rail whenever it holds a
//    real personal organization: any custom (non-MAIN) group with
//    visible items, or more than one non-empty group. Labels come
//    from sidebarGroupLabel (MAIN localized, custom = user content).
//
//    CANONICAL FALLBACK — a user still on the system default (ONE
//    main group, no personalization) would render a single-icon rail
//    holding every page. Instead the DEFAULT presentation derives
//    sections from the CANONICAL REGISTRY (APP_PAGES.groupId +
//    SIDEBAR_GROUPS labels — the same canonical mapping the §21
//    migration used), preserving the user's saved item order INSIDE
//    each section. This is presentation-only: nothing is persisted,
//    authorization is unchanged (the input is already permission-
//    filtered), and the moment the user personalizes their layout
//    (edit mode → Done) their own groups take over.
//
//  Synthetic fallback section ids are namespaced 'rail:<groupId>' so
//  they can never collide with stored layout group ids.
//
//  Authorization is NEVER an input here: every function only
//  rearranges the permission-filtered page set it is handed — a page
//  outside that set can neither appear nor be resurrected (fail
//  closed, the same doctrine as reconcileSidebarLayout).
// ══════════════════════════════════════════════════════════════

import { SIDEBAR_GROUPS, localizedGroupLabel, type PageConfig } from '@/config/permissions';
import { translate, type Locale } from '@/lib/i18n/dictionary';
import {
  MAIN_GROUP_ID,
  SIDEBAR_LAYOUT_VERSION,
  sidebarGroupLabel,
  type SidebarLayout,
  type SidebarLayoutGroup,
} from './sidebar-layout';

const CANONICAL_GROUP_IDS: ReadonlySet<string> = new Set(SIDEBAR_GROUPS.map((g) => g.id));

/** One rail section: a display label + the permission-filtered pages
 *  it holds, in display order. */
export interface RailSection {
  id: string;
  name: string;
  pages: PageConfig[];
}

/** A nested group of pages inside the secondary panel. `label` is
 *  null for a flat (un-nested) section. */
export interface PanelPageGroup {
  label: string | null;
  pages: PageConfig[];
}

export const RAIL_FALLBACK_PREFIX = 'rail:';

/**
 * Rail id of the pinned & favorites workspace — the user's own quick
 * access entries (§4/§5). Not a registry group; namespaced so it can
 * never collide with a stored layout group id.
 */
export const WORKSPACE_SECTION_ID = '__workspace__';

/** A user group with more than this many pages across several
 *  registry sections renders nested in the panel. */
const PANEL_NEST_MIN_PAGES = 6;

export function isCanonicalRailSection(sectionId: string): boolean {
  return sectionId.startsWith(RAIL_FALLBACK_PREFIX);
}

/** A STORED layout group whose id matches a canonical registry group
 *  (the §21 migration shape, or a materialized fallback layout). */
export function isCanonicalNavGroupId(groupId: string): boolean {
  return CANONICAL_GROUP_IDS.has(groupId);
}

// ─── §NAV-UNIFIED — ONE label authority for EVERY navigation view ──

/**
 * The display label of a navigation section — THE function every view
 * (rail, panel, drawer, editor) renders group names through, so no
 * surface can ever show a different name for the same section:
 *
 *   • MAIN (the system fallback group) — localized UI label.
 *   • CANONICAL registry sections (daily_ops, quality_ctrl, …) — the
 *     localized registry label, so they stay bilingual even when a
 *     stored group froze a name in one locale (the §21 migration) or a
 *     fallback was materialized with an empty name. A name that is
 *     NEITHER registry label is genuine user content (a rename) and
 *     wins verbatim.
 *   • CUSTOM user groups — the stored name verbatim (§32, never
 *     localized).
 */
export function railSectionLabel(
  group: Pick<SidebarLayoutGroup, 'id' | 'name'>,
  locale: Locale,
): string {
  if (group.id === MAIN_GROUP_ID) return sidebarGroupLabel(group, locale);
  if (isCanonicalNavGroupId(group.id)) {
    if (group.name) {
      const registryNames = new Set([
        localizedGroupLabel(group.id, 'ar'),
        localizedGroupLabel(group.id, 'en'),
      ]);
      if (!registryNames.has(group.name)) return group.name; // user rename
    }
    return localizedGroupLabel(group.id, locale);
  }
  return sidebarGroupLabel(group, locale);
}

// ─── §NAV-UNIFIED — the editor opens on the SAME model the rail shows ──

/**
 * Materialize the RESOLVED rail sections into an editable layout
 * draft. This is the bridge that keeps the Edit Sidebar structurally
 * IDENTICAL to the navigation: the draft is derived from the exact
 * sections the rail/panel/drawer render — never from the raw stored
 * groups alone.
 *
 *   • CANONICAL FALLBACK sections (synthetic 'rail:<id>' ids) become
 *     REAL canonical groups (bare registry id, EMPTY name) — saving
 *     the draft materializes the default presentation into the stored
 *     layout, after which user mode and the fallback agree forever.
 *     Empty names keep their labels localized in both locales.
 *   • USER MODE sections reuse the raw stored group (name, §22
 *     collapsed flag) with items rebuilt from the resolved,
 *     permission-filtered, display-ordered pages — nothing the user
 *     stored is renamed or dropped here.
 *   • EMPTY stored groups are inherently absent: sections only exist
 *     when they hold a visible page, so the editor can never show a
 *     section the navigation does not.
 *
 * Pure — nothing is persisted; the draft commits only through the
 * editor's Done (and the caller may strip empties again before the
 * write, since dragging items out can empty a group mid-session).
 */
export function materializeRailSections(
  layout: SidebarLayout | null | undefined,
  sections: readonly RailSection[],
): SidebarLayout {
  const rawById = new Map(
    (layout?.groups ?? []).map((g) => [g.id, g] as const),
  );
  return {
    version: SIDEBAR_LAYOUT_VERSION,
    groups: sections.map((section) => {
      const bareId = isCanonicalRailSection(section.id)
        ? section.id.slice(RAIL_FALLBACK_PREFIX.length)
        : section.id;
      const raw = rawById.get(bareId);
      return {
        id: bareId,
        name: raw ? raw.name : '',
        items: section.pages.map((p) => ({ id: p.id })),
        ...(raw?.collapsed === true ? { collapsed: true } : {}),
      };
    }),
  };
}

/** Drop groups that hold no items (the navigation never renders an
 *  empty section — the saved layout must match). Pure. */
export function stripEmptyGroups(layout: SidebarLayout): SidebarLayout {
  const groups = layout.groups.filter((g) => g.items.length > 0);
  if (groups.length === layout.groups.length) return layout;
  return { version: layout.version, groups };
}

// ─── §NAV-UNIFIED — the editor's draft invariant ───

/**
 * Keep an EDITOR DRAFT in "section form": the form the navigation
 * resolves 1:1. The only shape that resolves differently from how a
 * raw draft reads is the no-personal-structure layout (nothing but
 * MAIN with items): the navigation presents it as the canonical
 * sections — so the editor must hold exactly those, too, instead of
 * a monolithic "Main" the user can never actually navigate.
 *
 * Applied after every draft mutation, this closes the last gap between
 * the editor and the rail: deleting the final custom section, or
 * pressing Reset, lands on the canonical sections in BOTH views.
 *
 *   • user-mode drafts (any non-empty non-MAIN group) pass through
 *     untouched — empty shells included (valid drop targets);
 *   • a fallback-shape draft is re-materialized from its resolved
 *     sections, and any EMPTY custom shell the user created mid-edit
 *     is kept as a trailing drop target (never silently dropped).
 * Pure.
 */
export function toSectionForm(
  draft: SidebarLayout,
  visiblePages: readonly PageConfig[],
  locale: Locale,
): SidebarLayout {
  const sections = resolveRailSections(draft, visiblePages, locale);
  if (sections.length === 0) return draft;
  const isFallbackShape = sections.every((s) => isCanonicalRailSection(s.id));
  if (!isFallbackShape) return draft;

  const base = materializeRailSections(draft, sections);
  const shells = draft.groups.filter((g) => g.id !== MAIN_GROUP_ID && g.items.length === 0);
  if (shells.length === 0) return base;
  return { version: SIDEBAR_LAYOUT_VERSION, groups: [...base.groups, ...shells] };
}

/**
 * Resolve the rail's sections for the CURRENT user.
 *
 * @param layout        the effective sidebar layout (null while the
 *                      session is not ready → empty rail).
 * @param visiblePages  the permission-filtered page universe
 *                      (usePermissions().visiblePages — the SAME set
 *                      every navigation surface consumes).
 * @param locale        active locale (labels only).
 */
export function resolveRailSections(
  layout: SidebarLayout | null | undefined,
  visiblePages: readonly PageConfig[],
  locale: Locale,
): RailSection[] {
  if (!layout) return [];

  const byId = new Map(visiblePages.map((p) => [p.id, p] as const));
  // Same belt-and-braces lookup the previous sidebar used: a ref the
  // layout still carries but the user can no longer see never renders.
  const nonEmpty = layout.groups
    .map((g) => ({
      id: g.id,
      name: g.name,
      pages: g.items
        .map((it) => byId.get(it.id))
        .filter((p): p is PageConfig => Boolean(p)),
    }))
    .filter((g) => g.pages.length > 0);

  // ── USER MODE — a real personal organization exists. ──
  const hasCustomGroup = nonEmpty.some((g) => g.id !== MAIN_GROUP_ID);
  if (hasCustomGroup || nonEmpty.length > 1) {
    return nonEmpty.map((g) => ({
      id: g.id,
      // §NAV-UNIFIED — the ONE label authority (canonical ids localize
      // dynamically; custom names stay verbatim user content).
      name: railSectionLabel(g, locale),
      pages: g.pages,
    }));
  }

  // ── CANONICAL FALLBACK — the system default single MAIN group. ──
  // Registry sections in canonical order; inside each section the
  // user's saved item order (their only personal arrangement) wins.
  const orderOf = new Map(
    (nonEmpty[0]?.pages ?? []).map((p, idx) => [p.id, idx] as const),
  );
  const covered = new Set<string>();
  const sections: RailSection[] = [];
  for (const canonical of SIDEBAR_GROUPS) {
    const pages = visiblePages
      .filter((p) => p.groupId === canonical.id)
      .sort(
        (a, b) =>
          (orderOf.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
          (orderOf.get(b.id) ?? Number.MAX_SAFE_INTEGER),
      );
    if (pages.length === 0) continue;
    pages.forEach((p) => covered.add(p.id));
    sections.push({
      id: `${RAIL_FALLBACK_PREFIX}${canonical.id}`,
      name: localizedGroupLabel(canonical.id, locale),
      pages,
    });
  }
  // Defensive tail: visible pages outside every canonical group (a
  // registry group id renamed without SIDEBAR_GROUPS) are never lost.
  const rest = visiblePages.filter((p) => !covered.has(p.id));
  if (rest.length > 0) {
    sections.push({
      id: `${RAIL_FALLBACK_PREFIX}${MAIN_GROUP_ID}`,
      name: translate('sidebar.mainGroup', locale),
      pages: rest,
    });
  }
  return sections;
}

/** Curated rail icon per CANONICAL registry section (lucide icon
 *  NAMES — resolved through the single SIDEBAR_ICON_MAP registry). */
export const RAIL_SECTION_ICON_MAP: Record<string, string> = {
  daily_ops: 'LayoutDashboard',
  employee_mgmt: 'Users',
  quality_ctrl: 'Award',
  hr: 'Banknote',
  travel_ops: 'Plane',
  reports: 'BarChart3',
  settings: 'Settings',
};

/**
 * Rail icon resolution — ONE icon per section. Canonical sections
 * carry their curated icon. A USER group takes the curated icon of
 * the registry section most of its pages belong to (a group built
 * from quality pages reads as quality), else its first page's icon
 * (§ICON-PARITY), else a neutral glyph.
 * Returns a lucide icon NAME (the caller resolves it through
 * SIDEBAR_ICON_MAP — the single name → component registry).
 */
export function resolveRailSectionIcon(
  sectionId: string,
  pages: readonly PageConfig[],
): string {
  const bare = isCanonicalRailSection(sectionId)
    ? sectionId.slice(RAIL_FALLBACK_PREFIX.length)
    : sectionId;
  const curated = RAIL_SECTION_ICON_MAP[bare];
  if (curated) return curated;

  const tally = new Map<string, number>();
  for (const page of pages) tally.set(page.groupId, (tally.get(page.groupId) ?? 0) + 1);
  let dominant: string | null = null;
  let dominantCount = 0;
  for (const [groupId, count] of tally) {
    if (count > dominantCount) {
      dominant = groupId;
      dominantCount = count;
    }
  }
  if (dominant !== null && dominantCount * 2 >= pages.length) {
    const dominantIcon = RAIL_SECTION_ICON_MAP[dominant];
    if (dominantIcon) return dominantIcon;
  }
  return pages[0]?.icon ?? 'Folder';
}

/**
 * Nested navigation "where necessary": the secondary panel renders a
 * canonical section flat. A USER group that grew long and mixes pages
 * from several registry sections is nested by those sections (in
 * order of first appearance) with their registry labels — orientation
 * inside the user's own collection, never a second definition.
 */
export function resolvePanelPageGroups(
  section: RailSection,
  locale: Locale,
): PanelPageGroup[] {
  const flat: PanelPageGroup[] = [{ label: null, pages: section.pages }];
  if (isCanonicalRailSection(section.id) || section.pages.length <= PANEL_NEST_MIN_PAGES) {
    return flat;
  }
  const distinct = new Set(section.pages.map((p) => p.groupId));
  if (distinct.size < 2) return flat;

  const order: string[] = [];
  const buckets = new Map<string, PageConfig[]>();
  for (const page of section.pages) {
    let bucket = buckets.get(page.groupId);
    if (!bucket) {
      bucket = [];
      buckets.set(page.groupId, bucket);
      order.push(page.groupId);
    }
    bucket.push(page);
  }
  return order.map((groupId) => ({
    label: localizedGroupLabel(groupId, locale),
    pages: buckets.get(groupId) ?? [],
  }));
}
