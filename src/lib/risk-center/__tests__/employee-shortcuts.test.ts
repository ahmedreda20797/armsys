// ══════════════════════════════════════════════════════════════
//  §UNIFIED-NOTIFICATIONS-FINAL · Improvement 1
//  Risk Center — Employee 360 / Performance Hub row shortcuts
//
//  Covers:
//    • correct employee id + correct destination per shortcut
//    • permission-aware visibility (a destination the viewer cannot
//      open is never exposed)
//    • the action can never fire the row's details click
//    • the page wires the shortcuts as ROW actions (no alert bar back)
//
//  Integration style: the pure module runs for real (node); the page
//  and the shared menu are pinned by static source contracts — the
//  repository has no DOM test renderer, so click isolation is proven
//  on the exact code paths that implement it and stated as such.
// ══════════════════════════════════════════════════════════════

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP_PAGES } from '@/config/permissions';
import {
  ALL_ALLOWED,
  NONE_ALLOWED,
  RISK_SHORTCUT_PAGES,
  buildRiskEmployeeShortcuts,
  hasVisibleRiskShortcut,
  runRiskEmployeeShortcut,
  type RiskShortcutNavigator,
} from '../employee-shortcuts';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..');
const src = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

/** Recording navigator — every call is captured verbatim. */
function spyNavigator(): RiskShortcutNavigator & { calls: Array<{ fn: string; args: unknown[] }> } {
  const calls: Array<{ fn: string; args: unknown[] }> = [];
  return {
    calls,
    openEmployee360: (...args) => { calls.push({ fn: 'openEmployee360', args }); },
    navigateTo: (...args) => { calls.push({ fn: 'navigateTo', args }); },
  };
}

describe('Improvement 1 — shortcut list + permission-aware visibility', () => {
  it('a fully permitted viewer gets BOTH shortcuts, in stable order', () => {
    const actions = buildRiskEmployeeShortcuts(ALL_ALLOWED);
    assert.deepEqual(actions.map((a) => a.key), ['employee360', 'performanceHub']);
    assert.ok(actions.every((a) => a.hidden === false), 'nothing hidden for a permitted viewer');
    assert.ok(actions.every((a) => a.label.length > 0), 'every action is labelled');
    assert.equal(hasVisibleRiskShortcut(ALL_ALLOWED), true);
  });

  it('a destination the viewer cannot open is NOT exposed (hidden per destination)', () => {
    const only360 = buildRiskEmployeeShortcuts({ employee360: true, performanceHub: false });
    assert.deepEqual(only360.map((a) => [a.key, a.hidden]), [['employee360', false], ['performanceHub', true]]);

    const onlyHub = buildRiskEmployeeShortcuts({ employee360: false, performanceHub: true });
    assert.deepEqual(onlyHub.map((a) => [a.key, a.hidden]), [['employee360', true], ['performanceHub', false]]);
  });

  it('no permission at all → every shortcut hidden and nothing to show', () => {
    const actions = buildRiskEmployeeShortcuts(NONE_ALLOWED);
    assert.ok(actions.every((a) => a.hidden), 'all hidden');
    assert.equal(hasVisibleRiskShortcut(NONE_ALLOWED), false, 'the row renders no ⋮ control');
  });

  it('every shortcut destination is a REAL app page with a permission key (the gate can resolve)', () => {
    for (const pageId of Object.values(RISK_SHORTCUT_PAGES)) {
      const page = APP_PAGES.find((p) => p.id === pageId);
      assert.ok(page, `${pageId} must be a registered page`);
      assert.equal(typeof page!.permissionKey, 'string');
      assert.ok((page!.permissionKey as string).length > 0, `${pageId} must carry a permission key`);
    }
  });
});

describe('Improvement 1 — correct employee id + correct navigation destination', () => {
  it('Employee 360 → openEmployee360(<this row’s employeeId>) — nothing else', () => {
    const nav = spyNavigator();
    const ok = runRiskEmployeeShortcut('employee360', 'emp-0042', nav);
    assert.equal(ok, true);
    assert.deepEqual(nav.calls, [{ fn: 'openEmployee360', args: ['emp-0042'] }]);
  });

  it('Performance Hub → navigateTo("employeePerformanceHub", undefined, { employeeId }) — the established route params', () => {
    const nav = spyNavigator();
    const ok = runRiskEmployeeShortcut('performanceHub', 'emp-0042', nav);
    assert.equal(ok, true);
    assert.deepEqual(nav.calls, [{
      fn: 'navigateTo',
      args: ['employeePerformanceHub', undefined, { employeeId: 'emp-0042' }],
    }]);
  });

  it('each employee id is passed EXACTLY as the row carries it (no trimming, no coercion)', () => {
    const nav = spyNavigator();
    runRiskEmployeeShortcut('performanceHub', 'Emp_77-x', nav);
    assert.equal((nav.calls[0].args[2] as { employeeId: string }).employeeId, 'Emp_77-x');
    runRiskEmployeeShortcut('employee360', 'Emp_77-x', nav);
    assert.equal(nav.calls[1].args[0], 'Emp_77-x');
  });

  it('the hub navigation carries NO highlight id (it is a page, not a record)', () => {
    const nav = spyNavigator();
    runRiskEmployeeShortcut('performanceHub', 'emp-1', nav);
    assert.equal(nav.calls[0].args[1], undefined);
  });

  it('a row WITHOUT an employee id can never open a file (fails closed)', () => {
    for (const missing of ['', null, undefined]) {
      const nav = spyNavigator();
      for (const key of ['employee360', 'performanceHub'] as const) {
        assert.equal(runRiskEmployeeShortcut(key, missing, nav), false, `${key} with ${String(missing)} must refuse`);
      }
      assert.deepEqual(nav.calls, [], 'navigated nowhere');
    }
  });

  it('an unknown shortcut key is a no-op', () => {
    const nav = spyNavigator();
    assert.equal(runRiskEmployeeShortcut('somewhereElse' as never, 'emp-1', nav), false);
    assert.deepEqual(nav.calls, []);
  });

  it('one shortcut never triggers the other', () => {
    const nav = spyNavigator();
    runRiskEmployeeShortcut('employee360', 'emp-9', nav);
    assert.equal(nav.calls.length, 1, 'exactly one navigation per action');
    runRiskEmployeeShortcut('performanceHub', 'emp-9', nav);
    assert.equal(nav.calls.length, 2);
    assert.deepEqual(nav.calls.map((c) => c.fn), ['openEmployee360', 'navigateTo']);
  });
});

describe('Improvement 1 — clicking an action never fires the row click', () => {
  const menu = src('src/components/shared/SmartActionMenu.tsx');

  it('SmartActionMenu isolates clicks by DEFAULT (stopPropagation defaults to true)', () => {
    assert.match(menu, /stopPropagation = true,/, 'the default must stay "isolate"');
  });

  it('the menu ROOT swallows the click before it can reach the row', () => {
    assert.match(menu, /onClick=\{\(e\) => \{ if \(stopPropagation\) e\.stopPropagation\(\); \}\}/);
  });

  it('the ⋮ trigger stops propagation (opening the menu is not a row click)', () => {
    const trigger = menu.slice(menu.indexOf('aria-haspopup="menu"'));
    assert.match(trigger.slice(0, 900), /onClick=\{\(e\) => \{\s*e\.stopPropagation\(\);/, 'trigger click must stop first');
  });

  it('every menu ITEM stops propagation BEFORE running its action', () => {
    assert.match(
      menu,
      /onClick=\{\(e\) => \{\s*e\.stopPropagation\(\);\s*if \(item\.disabled\) return;\s*closeMenu\(\);\s*item\.onSelect\(\);/,
      'stopPropagation must precede onSelect',
    );
  });

  it('a menu whose actions are ALL hidden renders nothing', () => {
    assert.match(menu, /const items = actions\.filter\(\(a\) => !a\.hidden\);\s*if \(items\.length === 0\) return null;/);
  });

  it('the item is a real <button> (keyboard-activatable, no row handler needed)', () => {
    assert.match(menu, /<motion\.button[\s\S]{0,200}type="button"[\s\S]{0,120}role="menuitem"/);
  });
});

describe('Improvement 1 — Risk Center page wiring (static contracts)', () => {
  const page = src('src/components/pages/RiskCenterPage.tsx');

  it('uses the shared shortcut module (single source of truth)', () => {
    assert.match(page, /import \{\s*buildRiskEmployeeShortcuts,?\s*runRiskEmployeeShortcut,?/);
    assert.match(page, /buildRiskEmployeeShortcuts\(shortcutAccess\)/);
  });

  it('the access map is built from the page permissions of BOTH destinations', () => {
    assert.match(page, /employee360: canViewPage\('employee360'\)/);
    assert.match(page, /performanceHub: canViewPage\('employeePerformanceHub'\)/);
  });

  it('the shortcuts are ROW actions: rendered inside the employee row, bound to THAT row’s employeeId', () => {
    const row = page.slice(page.indexOf('{filtered.map((emp) => {'));
    const rowEnd = row.indexOf('</motion.tr>');
    assert.ok(rowEnd > 0, 'employee row found');
    const rowSrc = row.slice(0, rowEnd);
    assert.match(rowSrc, /<SmartActionMenu/, 'the menu lives inside the row');
    assert.match(
      rowSrc,
      /onSelect: \(\) => runRiskEmployeeShortcut\(a\.key, emp\.employeeId, useAppStore\.getState\(\)\)/,
      'the action runs for THIS row’s employee',
    );
    assert.match(rowSrc, /hidden: a\.hidden/, 'permission hiding is delegated to the action list');
    assert.match(rowSrc, /data-record-id=\{emp\.employeeId\}/, 'row identity + deep-link target unchanged');
  });

  it('the row’s own details click is untouched and the menu does NOT disable click isolation', () => {
    assert.match(page, /onClick=\{\(\) => setSelectedEmployee\(emp\)\}/, 'row click still opens the details dialog');
    const row = page.slice(page.indexOf('{filtered.map((emp) => {'), page.indexOf('</motion.tr>'));
    assert.doesNotMatch(row, /stopPropagation=\{false\}/, 'isolation must never be switched off on a clickable row');
  });

  it('the permission-hidden case renders no action at all (no dead control)', () => {
    // SmartActionMenu returns null for an all-hidden list; the page must
    // not render its own fallback control next to it.
    const row = page.slice(page.indexOf('{filtered.map((emp) => {'), page.indexOf('</motion.tr>'));
    assert.equal((row.match(/<SmartActionMenu/g) ?? []).length, 1, 'exactly one menu per row');
    assert.doesNotMatch(row, /disabled=\{!/, 'hidden actions are removed, not rendered disabled');
  });

  it('the existing details (eye) button is preserved beside the menu', () => {
    const row = page.slice(page.indexOf('{filtered.map((emp) => {'), page.indexOf('</motion.tr>'));
    assert.match(row, /<button className="p-1\.5 rounded-md text-slate-500 hover:text-cyan-400 hover:bg-cyan-500\/10 transition-colors">\s*<Eye className="size-3\.5" \/\>/);
  });

  it('does NOT bring the attention bar back', () => {
    assert.doesNotMatch(page, /from '@\/components\/shared\/AttentionPanel'/);
    assert.doesNotMatch(page, /persistKey="riskAttention"/);
    assert.doesNotMatch(page, /<AttentionPanel/);
  });
});
