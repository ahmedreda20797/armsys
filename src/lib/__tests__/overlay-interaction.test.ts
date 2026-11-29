// ══════════════════════════════════════════════════════════════
//  Global Fix · Part 1 — OVERLAY INTERACTION ISOLATION (static contracts)
//
//  The repository has no DOM test renderer, so these pin the exact
//  code paths that implement the fix; the behavioral pass is the
//  delivery report's documented manual step.
//
//  Root cause (audited): the page wrapper carried a RESIDUAL
//  `filter: blur(0px)` after its framer-motion entrance — a non-none
//  filter creates a stacking context AND a containing block for
//  fixed-position descendants, trapping every non-portaled page
//  overlay inside the page column while the sticky header (z-30) and
//  sidebar stayed clickable above it.
// ══════════════════════════════════════════════════════════════

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const src = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

describe('Part 1 — root cause: the page wrapper no longer traps fixed overlays', () => {
  const layout = src('src/components/layout/AppLayout.tsx');

  it('the animate variant clears the filter at rest (transitionEnd: filter none)', () => {
    assert.match(
      layout,
      /animate: \{ opacity: 1, y: 0, filter: 'blur\(0px\)', transitionEnd: \{ filter: 'none' \} \}/,
      'the entrance still plays, but no residual filter survives it',
    );
  });

  it('initial/exit keep the blur (the visual effect is preserved)', () => {
    assert.match(layout, /initial: \{ opacity: 0, y: 16, filter: 'blur\(4px\)' \}/);
    assert.match(layout, /exit: \{ opacity: 0, y: -12, filter: 'blur\(2px\)' \}/);
  });

  it('the fix is documented where a future editor would revert it', () => {
    assert.match(layout, /§OVERLAY-FIX/);
    assert.match(layout, /stacking context/);
  });
});

describe('Part 1 — the shared modality contract (useOverlayModal)', () => {
  const hook = src('src/hooks/use-overlay-modal.ts');

  it('exists and locks body scroll with nested-activation counting', () => {
    assert.match(hook, /let scrollLockCount = 0;/);
    assert.match(hook, /document\.body\.style\.overflow = 'hidden';/);
    assert.match(hook, /scrollLockCount = Math\.max\(0, scrollLockCount - 1\);/);
    assert.match(hook, /document\.body\.style\.overflow = savedBodyOverflow;/,
      'the PREVIOUS value is restored, never a hardcoded ""');
  });

  it('traps focus inside the container (Tab / Shift+Tab wrap)', () => {
    assert.match(hook, /e\.key !== 'Tab'/);
    assert.match(hook, /e\.shiftKey/);
    assert.match(hook, /last\.focus\(\);/);
    assert.match(hook, /first\.focus\(\);/);
  });

  it('keeps Escape local to the open overlay', () => {
    assert.match(hook, /if \(e\.key === 'Escape'\)/);
    assert.match(hook, /e\.stopPropagation\(\);/);
    assert.match(hook, /onEscape\?\.\(\);/);
  });

  it('restores focus to the pre-activation element on close', () => {
    assert.match(hook, /previousFocusRef\.current = document\.activeElement/);
    assert.match(hook, /prev\.focus\(\{ preventScroll: true \}\);/);
  });

  it('adds listeners in CAPTURE phase (runs before page-level handlers)', () => {
    assert.match(hook, /addEventListener\('keydown', onKeyDown, true\)/);
    assert.match(hook, /removeEventListener\('keydown', onKeyDown, true\)/);
  });
});

describe('Part 1 — Employee 360 is a real modal surface', () => {
  const layout = src('src/components/layout/AppLayout.tsx');

  it('the panel carries dialog semantics + the shared hook', () => {
    assert.match(layout, /useOverlayModal\(\{\s*active: employee360Open && !!employee360Id,\s*containerRef: employee360PanelRef,\s*onEscape: closeEmployee360,\s*\}\);/);
    assert.match(layout, /ref=\{employee360PanelRef\}/);
    assert.match(layout, /role="dialog"/);
    assert.match(layout, /aria-modal="true"/);
    assert.match(layout, /tabIndex=\{-1\}/);
  });

  it('the legacy window-level Escape listener is superseded (no double-close path)', () => {
    assert.doesNotMatch(layout, /window\.addEventListener\('keydown', handleKeyDown\);/);
  });

  it('the backdrop still closes on click (explicitly intended behavior)', () => {
    assert.match(layout, /className="fixed inset-0 z-\[55\] bg-black\/60 backdrop-blur-\[2px\]"\s*onClick=\{closeEmployee360\}/);
  });
});

describe('Part 1 — custom overlays adopt the shared contract', () => {
  const adopted: Array<[string, string]> = [
    ['src/components/visual-builder/panels/SearchEverywhere.tsx', 'SearchEverywhere'],
    ['src/components/visual-builder/panels/NodeTemplateLibrary.tsx', 'NodeTemplateLibrary'],
    ['src/components/visual-builder/panels/SaveNodeTemplateDialog.tsx', 'SaveNodeTemplateDialog'],
    ['src/components/visual-builder/panels/VariablePicker.tsx', 'VariablePicker'],
    ['src/components/pages/workflow-designer/WorkflowDesignerPage.tsx', 'WorkflowDesignerPage'],
    ['src/components/pages/settings/SettingsSectionNav.tsx', 'SettingsSectionNav (mobile drawer)'],
  ];
  for (const [file, name] of adopted) {
    it(`${name} uses useOverlayModal with a real dialog container`, () => {
      const source = src(file);
      assert.match(source, /import \{ useOverlayModal \} from '@\/hooks\/use-overlay-modal';/, name);
      assert.match(source, /useOverlayModal\(\{[^}]*containerRef:/, name);
      assert.match(source, /ref=\{\w+Ref\}/, name);
      assert.match(source, /role="dialog"/, name);
      assert.match(source, /aria-modal="true"/, name);
    });
  }

  it('Radix dialogs are untouched — they already bring the machinery', () => {
    const dialog = src('src/components/ui/dialog.tsx');
    assert.match(dialog, /fixed inset-0 z-50 bg-black\/50/, 'the Radix overlay contract stays as-is');
    assert.doesNotMatch(dialog, /useOverlayModal/, 'no double machinery on Radix primitives');
  });
});

describe('Part 1 — non-modal surfaces stay non-modal BY DESIGN (documented)', () => {
  it('SmartActionMenu: transient fan, outside-pointerdown dismiss (not a modal)', () => {
    const menu = src('src/components/shared/SmartActionMenu.tsx');
    assert.match(menu, /position: 'fixed'/);
    assert.match(menu, /onPointerDown/);
    assert.doesNotMatch(menu, /useOverlayModal/, 'a hover fan must never lock the page');
  });

  it('InlineFormPanel: in-flow card by documented design (never an overlay)', () => {
    const panel = src('src/components/shared/InlineFormPanel.tsx');
    // The header documents the in-flow intent (an inline create card,
    // not a modal) AND why it has no outside-click dismissal.
    assert.match(panel, /inline form host card/);
    assert.match(panel, /clicking OUTSIDE does not close inline form/);
    assert.doesNotMatch(panel, /fixed inset-0/, 'it never overlays the page');
    assert.doesNotMatch(panel, /useOverlayModal/, 'in-flow content must never lock the page');
  });
});
