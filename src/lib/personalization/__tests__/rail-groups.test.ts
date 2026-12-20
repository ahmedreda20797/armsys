// ══════════════════════════════════════════════════════════════
//  §NAV-FLOAT — the floating rail's section resolver contract.
//
//  These tests pin BEHAVIOR, not implementation: the rail never
//  invents navigation — it only PRESENTS the permission-filtered
//  registry set as sections. A page outside the visible set can never
//  appear (fail closed), every visible page appears exactly once, a
//  personalized layout takes over, and nesting / icons are
//  deterministic. The engine is pure — inputs are never mutated.
// ══════════════════════════════════════════════════════════════

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { APP_PAGES, SIDEBAR_GROUPS } from '@/config/permissions';
import {
  addSidebarGroup,
  createDefaultLayout,
  moveSidebarItem,
  SIDEBAR_LAYOUT_VERSION,
  type SidebarLayout,
} from '@/lib/personalization/sidebar-layout';
import {
  RAIL_FALLBACK_PREFIX,
  isCanonicalRailSection,
  materializeRailSections,
  railSectionLabel,
  resolvePanelPageGroups,
  resolveRailSectionIcon,
  resolveRailSections,
  stripEmptyGroups,
  toSectionForm,
} from '@/lib/personalization/rail-groups';

const BY_ID = new Map(APP_PAGES.map((p) => [p.id, p] as const));
const pages = (ids: readonly string[]) => ids.map((id) => BY_ID.get(id)!);
const flatIds = (sections: { pages: { id: string }[] }[]) =>
  sections.flatMap((s) => s.pages.map((p) => p.id));

/** A personalized layout holding one custom group with the given items. */
function layoutWithGroup(groupName: string, itemIds: readonly string[], visible: readonly string[]): SidebarLayout {
  const base = createDefaultLayout(visible);
  const withGroup = addSidebarGroup(base, groupName, () => 'gid_custom');
  assert.ok(withGroup, 'the custom group must be created');
  return itemIds.reduce(
    (layout, id, index) => moveSidebarItem(layout, id, 'gid_custom', index),
    withGroup,
  );
}

describe('resolveRailSections — no session / no layout', () => {
  it('renders no sections while the session is not ready', () => {
    assert.deepEqual(resolveRailSections(null, pages(['home', 'employees']), 'ar'), []);
    assert.deepEqual(resolveRailSections(undefined, pages(['home', 'employees']), 'ar'), []);
  });

  it('renders no sections for a user with no visible pages', () => {
    const layout = createDefaultLayout([]);
    assert.deepEqual(resolveRailSections(layout, [], 'ar'), []);
  });
});

describe('resolveRailSections — canonical fallback (default layout)', () => {
  it('derives one section per registry group, in registry order, with localized labels', () => {
    const visible = ['home', 'employees', 'quality', 'settings'];
    const sections = resolveRailSections(createDefaultLayout(visible), pages(visible), 'ar');

    assert.deepEqual(sections.map((s) => s.id), [
      `${RAIL_FALLBACK_PREFIX}daily_ops`,
      `${RAIL_FALLBACK_PREFIX}employee_mgmt`,
      `${RAIL_FALLBACK_PREFIX}quality_ctrl`,
      `${RAIL_FALLBACK_PREFIX}settings`,
    ]);
    assert.deepEqual(sections.map((s) => s.name), ['العمليات اليومية', 'إدارة الموظفين', 'الجودة والرقابة', 'الإدارة والإعدادات']);
    assert.ok(sections.every((s) => isCanonicalRailSection(s.id)));

    const english = resolveRailSections(createDefaultLayout(visible), pages(visible), 'en');
    assert.deepEqual(english.map((s) => s.name), ['Daily Operations', 'Employee Management', 'Quality & Control', 'Administration & Settings']);
  });

  it('shows every visible page exactly once and never a page outside the visible set', () => {
    // The admin-like universe: every non-overlay registry page.
    const visible = APP_PAGES.filter((p) => !p.overlayOnly).map((p) => p.id);
    const sections = resolveRailSections(createDefaultLayout(visible), pages(visible), 'ar');

    const rendered = flatIds(sections);
    assert.equal(rendered.length, visible.length);
    assert.deepEqual(new Set(rendered), new Set(visible));
    // Overlay-only identities (never sidebar destinations) are absent.
    assert.ok(!rendered.includes('profile'));
    assert.ok(!rendered.includes('connect'));
    assert.ok(!rendered.includes('notifications'));
  });

  it('fails closed: a layout that references pages the user cannot see never renders them', () => {
    // The stored layout still lists admin-only destinations…
    const allIds = APP_PAGES.map((p) => p.id);
    // …but the permission-filtered universe only holds three pages.
    const visible = ['home', 'employees', 'settings'];
    const sections = resolveRailSections(createDefaultLayout(allIds), pages(visible), 'ar');

    assert.deepEqual(flatIds(sections).sort(), [...visible].sort());
    assert.ok(!flatIds(sections).includes('controlPanel'));
    assert.ok(!flatIds(sections).includes('organization'));
    // Sections left without any visible page are not rendered at all.
    assert.ok(!sections.some((s) => s.id === `${RAIL_FALLBACK_PREFIX}hr`));
  });

  it('preserves the user order inside a section', () => {
    const visible = ['capa', 'home', 'quality'];
    const sections = resolveRailSections(createDefaultLayout(visible), pages(visible), 'ar');
    const quality = sections.find((s) => s.id === `${RAIL_FALLBACK_PREFIX}quality_ctrl`);
    assert.deepEqual(quality?.pages.map((p) => p.id), ['capa', 'quality']);
  });

  it('covers the whole registry: every canonical group has a curated rail icon', () => {
    for (const group of SIDEBAR_GROUPS) {
      assert.ok(resolveRailSectionIcon(`${RAIL_FALLBACK_PREFIX}${group.id}`, []), group.id);
    }
  });
});

describe('resolveRailSections — user mode (personalized layout)', () => {
  const VISIBLE = ['home', 'employees', 'kpiDashboard', 'kpiReports', 'settings'];

  it('the user groups ARE the rail — order, ids and user content names preserved', () => {
    const layout = layoutWithGroup('My KPIs', ['kpiDashboard', 'kpiReports'], VISIBLE);
    const sections = resolveRailSections(layout, pages(VISIBLE), 'en');

    assert.deepEqual(sections.map((s) => s.id), ['main', 'gid_custom']);
    assert.equal(sections[0]!.name, 'Main'); // the system group is localized
    assert.equal(sections[1]!.name, 'My KPIs'); // a custom name is user content
    assert.deepEqual(sections[1]!.pages.map((p) => p.id), ['kpiDashboard', 'kpiReports']);
    assert.deepEqual(new Set(flatIds(sections)), new Set(VISIBLE));
  });

  it('an empty custom group is dropped and the canonical sections remain', () => {
    const layout = layoutWithGroup('Empty', [], VISIBLE);
    const sections = resolveRailSections(layout, pages(VISIBLE), 'en');
    assert.ok(!sections.some((s) => s.id === 'gid_custom'));
    assert.ok(sections.every((s) => isCanonicalRailSection(s.id)));
  });

  it('fails closed inside user groups: an unauthorized reference never renders', () => {
    const forged: SidebarLayout = {
      version: SIDEBAR_LAYOUT_VERSION,
      groups: [
        { id: 'main', name: '', items: [{ id: 'home' }] },
        { id: 'g_secret', name: 'Secret', items: [{ id: 'controlPanel' }, { id: 'employees' }] },
      ],
    };
    const sections = resolveRailSections(forged, pages(['home', 'employees']), 'en');

    assert.deepEqual(sections.map((s) => s.id), ['main', 'g_secret']);
    assert.deepEqual(sections[1]!.pages.map((p) => p.id), ['employees']);
    assert.ok(!flatIds(sections).includes('controlPanel'));
  });

  it('legacy canonical groups (migrated layouts) keep their curated icons', () => {
    const layout: SidebarLayout = {
      version: SIDEBAR_LAYOUT_VERSION,
      groups: [
        { id: 'daily_ops', name: 'العمليات اليومية', items: [{ id: 'home' }] },
        { id: 'main', name: '', items: [{ id: 'settings' }] },
      ],
    };
    const sections = resolveRailSections(layout, pages(['home', 'settings']), 'en');
    assert.deepEqual(sections.map((s) => s.id), ['daily_ops', 'main']);
    assert.equal(resolveRailSectionIcon(sections[0]!.id, sections[0]!.pages), 'LayoutDashboard');
  });
});

describe('resolveRailSectionIcon', () => {
  it('returns the curated icon for a canonical section', () => {
    assert.equal(resolveRailSectionIcon(`${RAIL_FALLBACK_PREFIX}quality_ctrl`, []), 'Award');
  });

  it('gives a user group the icon of the registry section most of its pages belong to', () => {
    const mixed = pages(['kpiDashboard', 'kpiReports', 'employees']);
    assert.equal(resolveRailSectionIcon('gid_custom', mixed), 'Award');
  });

  it('falls back to a neutral glyph when a group has no pages', () => {
    assert.equal(resolveRailSectionIcon('gid_custom', []), 'Folder');
  });
});

describe('resolvePanelPageGroups — nested navigation where necessary', () => {
  it('renders a canonical section flat, however long', () => {
    const ids = APP_PAGES.filter((p) => p.groupId === 'quality_ctrl' && !p.overlayOnly).map((p) => p.id);
    const section = { id: `${RAIL_FALLBACK_PREFIX}quality_ctrl`, name: 'Quality', pages: pages(ids) };
    assert.ok(ids.length > 6);
    assert.deepEqual(resolvePanelPageGroups(section, 'en'), [{ label: null, pages: section.pages }]);
  });

  it('renders a short user group flat', () => {
    const section = { id: 'gid_custom', name: 'Mine', pages: pages(['home', 'employees', 'settings']) };
    assert.deepEqual(resolvePanelPageGroups(section, 'en'), [{ label: null, pages: section.pages }]);
  });

  it('renders a long single-section user group flat', () => {
    const section = { id: 'gid_custom', name: 'Quality', pages: pages(['quality', 'capa', 'riskCenter', 'complaints', 'observations', 'kpiDashboard', 'kpiReports']) };
    assert.deepEqual(resolvePanelPageGroups(section, 'en'), [{ label: null, pages: section.pages }]);
  });

  it('nests a long mixed user group by registry section, in order of first appearance', () => {
    const section = {
      id: 'gid_custom',
      name: 'Mine',
      pages: pages(['employees', 'home', 'attendance', 'settings', 'followUps', 'biometric', 'controlPanel']),
    };
    const groups = resolvePanelPageGroups(section, 'en');

    assert.deepEqual(groups.map((g) => g.label), ['Employee Management', 'Daily Operations', 'Administration & Settings']);
    assert.deepEqual(groups[0]!.pages.map((p) => p.id), ['employees', 'attendance', 'biometric']);
    assert.deepEqual(groups[1]!.pages.map((p) => p.id), ['home', 'followUps']);
    assert.deepEqual(groups[2]!.pages.map((p) => p.id), ['settings', 'controlPanel']);

    const arabic = resolvePanelPageGroups(section, 'ar');
    assert.deepEqual(arabic.map((g) => g.label), ['إدارة الموظفين', 'العمليات اليومية', 'الإدارة والإعدادات']);
  });
});

// ══════════════════════════════════════════════════════════════
//  §NAV-UNIFIED — ONE canonical navigation model for EVERY surface.
//
//  The rail, panel, drawer and EDITOR must all present the same
//  sections: the editor opens on the RESOLVED sections materialized
//  into a draft (never the raw stored groups), and the saved result
//  re-resolves to the same presentation. These tests pin that
//  round-trip, the label authority, and empty-group parity.
// ══════════════════════════════════════════════════════════════

describe('railSectionLabel — the one label authority', () => {
  it('localizes MAIN and canonical sections dynamically', () => {
    assert.equal(railSectionLabel({ id: 'main', name: '' }, 'ar'), 'الرئيسية');
    assert.equal(railSectionLabel({ id: 'main', name: '' }, 'en'), 'Main');
    assert.equal(railSectionLabel({ id: 'daily_ops', name: '' }, 'ar'), 'العمليات اليومية');
    assert.equal(railSectionLabel({ id: 'daily_ops', name: '' }, 'en'), 'Daily Operations');
    assert.equal(railSectionLabel({ id: 'quality_ctrl', name: '' }, 'en'), 'Quality & Control');
  });

  it('a §21-migration-frozen name still resolves bilingually for canonical ids', () => {
    // The migration stored the Arabic registry label as the group name;
    // viewing in English must not freeze Arabic in the UI.
    assert.equal(railSectionLabel({ id: 'daily_ops', name: 'العمليات اليومية' }, 'en'), 'Daily Operations');
    assert.equal(railSectionLabel({ id: 'daily_ops', name: 'Daily Operations' }, 'ar'), 'العمليات اليومية');
  });

  it('a genuine user rename wins verbatim in both locales', () => {
    assert.equal(railSectionLabel({ id: 'daily_ops', name: 'My Ops' }, 'ar'), 'My Ops');
    assert.equal(railSectionLabel({ id: 'daily_ops', name: 'My Ops' }, 'en'), 'My Ops');
  });

  it('custom groups keep their user content name; a blank name never renders raw', () => {
    assert.equal(railSectionLabel({ id: 'gid_x', name: 'Inputs' }, 'en'), 'Inputs');
    assert.equal(railSectionLabel({ id: 'gid_x', name: 'المدخلات' }, 'en'), 'المدخلات');
    assert.equal(railSectionLabel({ id: 'gid_x', name: '' }, 'en'), 'gid_x'); // defensive: name || id
  });
});

describe('materializeRailSections — the editor opens on the navigation model', () => {
  it('materializes the canonical fallback into real canonical groups (dynamic labels preserved)', () => {
    const visible = ['home', 'employees', 'quality', 'settings'];
    const fallback = resolveRailSections(createDefaultLayout(visible), pages(visible), 'ar');
    const draft = materializeRailSections(createDefaultLayout(visible), fallback);

    assert.equal(draft.version, SIDEBAR_LAYOUT_VERSION);
    assert.deepEqual(draft.groups.map((g) => g.id), ['daily_ops', 'employee_mgmt', 'quality_ctrl', 'settings']);
    assert.ok(draft.groups.every((g) => g.name === ''));
    assert.deepEqual(draft.groups[0]!.items.map((i) => i.id), ['home']);
  });

  it('ROUND TRIP: fallback → materialize → re-resolve = same sections, same order, same labels', () => {
    const visible = ['home', 'employees', 'quality', 'settings'];
    const layout = createDefaultLayout(visible);
    const before = resolveRailSections(layout, pages(visible), 'en');
    const after = resolveRailSections(materializeRailSections(layout, before), pages(visible), 'en');

    assert.deepEqual(after.map((s) => s.name), before.map((s) => s.name));
    assert.deepEqual(after.map((s) => flatIds([s])), before.map((s) => flatIds([s])));
    // After saving, the ids are the bare canonical ids (no synthetic prefix).
    assert.ok(after.every((s) => !isCanonicalRailSection(s.id)));
  });

  it('ROUND TRIP: user mode preserves names, §22 collapsed flags and page order', () => {
    const visible = ['home', 'employees', 'kpiDashboard', 'settings'];
    const base = createDefaultLayout(visible);
    const withGroup = addSidebarGroup(base, 'Mine', () => 'gid_mine');
    assert.ok(withGroup);
    const layout = moveSidebarItem(moveSidebarItem(withGroup, 'kpiDashboard', 'gid_mine', 0), 'home', 'gid_mine', 1);
    // The engine marks moved-from groups… assert preconditions first.
    const before = resolveRailSections(layout, pages(visible), 'en');
    assert.equal(before[0]!.id, 'main');
    assert.equal(before[1]!.name, 'Mine');

    const draft = materializeRailSections(layout, before);
    assert.deepEqual(draft.groups.map((g) => g.name), ['', 'Mine']); // raw names preserved
    assert.deepEqual(flatIds([before[1]!]), ['kpiDashboard', 'home']); // display order preserved
    const after = resolveRailSections(draft, pages(visible), 'en');
    assert.deepEqual(after.map((s) => s.name), before.map((s) => s.name));
    assert.deepEqual(flatIds(after), flatIds(before));
  });

  it('empty stored groups can never reach the editor (parity with the rail)', () => {
    // The reported defect: the editor showed "Outputs" while the rail
    // did not. An empty section is not a section — the resolved model
    // drops it BEFORE the editor sees it.
    const visible = ['home', 'employees'];
    const base = createDefaultLayout(visible);
    const withOutputs = addSidebarGroup(base, 'Outputs', () => 'gid_outputs');
    assert.ok(withOutputs);
    const sections = resolveRailSections(withOutputs, pages(visible), 'en');
    assert.ok(!sections.some((s) => s.name === 'Outputs'));
    const draft = materializeRailSections(withOutputs, sections);
    assert.ok(!draft.groups.some((g) => g.id === 'gid_outputs'));
  });
});

describe('stripEmptyGroups — the saved layout matches what the editor showed', () => {
  it('removes only groups that lost every item during the session', () => {
    const layout: SidebarLayout = {
      version: SIDEBAR_LAYOUT_VERSION,
      groups: [
        { id: 'main', name: '', items: [{ id: 'home' }] },
        { id: 'gid_drained', name: 'Drained', items: [] },
        { id: 'gid_full', name: 'Full', items: [{ id: 'employees' }] },
      ],
    };
    const stripped = stripEmptyGroups(layout);
    assert.deepEqual(stripped.groups.map((g) => g.id), ['main', 'gid_full']);
    assert.equal(stripped.groups[1]!.items[0]!.id, 'employees');
  });

  it('returns the SAME reference when there is nothing to strip (pure)', () => {
    const layout: SidebarLayout = {
      version: SIDEBAR_LAYOUT_VERSION,
      groups: [{ id: 'main', name: '', items: [{ id: 'home' }] }],
    };
    assert.equal(stripEmptyGroups(layout), layout);
  });
});

describe('toSectionForm — the editor draft invariant', () => {
  it('user-mode drafts pass through untouched', () => {
    const visible = ['home', 'employees', 'kpiDashboard', 'settings'];
    const base = createDefaultLayout(visible);
    const withGroup = addSidebarGroup(base, 'Mine', () => 'gid_mine');
    assert.ok(withGroup);
    const layout = moveSidebarItem(withGroup, 'kpiDashboard', 'gid_mine', 0);
    const draft = toSectionForm(layout, pages(visible), 'en');
    assert.equal(draft, layout); // same reference — nothing to normalize
  });

  it('a fallback-shape draft (post-Reset) becomes the canonical sections the rail shows', () => {
    // The editor's own Reset produces a single MAIN group; left alone,
    // the editor would show "Main" while the navigation presents
    // canonical sections. The invariant closes that gap.
    const visible = ['home', 'employees', 'quality', 'settings'];
    const resetDraft = createDefaultLayout(visible);
    const draft = toSectionForm(resetDraft, pages(visible), 'en');

    const asSections = resolveRailSections(draft, pages(visible), 'en');
    assert.deepEqual(asSections.map((s) => s.id), ['daily_ops', 'employee_mgmt', 'quality_ctrl', 'settings']);
    assert.deepEqual(flatIds(asSections).sort(), [...visible].sort());
    // Labels stay dynamic (empty names on canonical groups).
    const english = resolveRailSections(draft, pages(visible), 'en');
    assert.deepEqual(english.map((s) => s.name), ['Daily Operations', 'Employee Management', 'Quality & Control', 'Administration & Settings']);
  });

  it('keeps an empty custom shell as a trailing drop target in fallback shape', () => {
    const visible = ['home', 'employees'];
    const resetDraft = createDefaultLayout(visible);
    const withShell = addSidebarGroup(resetDraft, 'Staging', () => 'gid_staging');
    assert.ok(withShell);
    const draft = toSectionForm(withShell, pages(visible), 'en');
    assert.ok(draft.groups.some((g) => g.id === 'gid_staging'));
    // …and it is still last (after the materialized sections).
    assert.equal(draft.groups[draft.groups.length - 1]!.id, 'gid_staging');
  });

  it('is idempotent: a section-form draft normalizes to itself', () => {
    const visible = ['home', 'employees', 'quality', 'settings'];
    const resetDraft = createDefaultLayout(visible);
    const once = toSectionForm(resetDraft, pages(visible), 'en');
    const twice = toSectionForm(once, pages(visible), 'en');
    assert.deepEqual(twice.groups.map((g) => g.id), once.groups.map((g) => g.id));
    assert.deepEqual(twice.groups.map((g) => g.items.map((i) => i.id)), once.groups.map((g) => g.items.map((i) => i.id)));
  });
});
