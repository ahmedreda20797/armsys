// ══════════════════════════════════════════════════════════════
//  Global Fix task — REGRESSION PROTECTION (static contracts)
//
//  Pins the task-level invariants across all three parts:
//    Part 1 — overlays isolate the background; the shared contract is
//             the one modality mechanism for custom overlays.
//    Part 2 — the unified pagination system is shared (not per-page
//             copies), server-driven, and never loads unlimited data.
//    Part 3 — the follow-up reports are analytical; the four removed
//             fields never print; resolution time follows the
//             canonical closedAt − createdAt gates; risk comes ONLY
//             from the canonical Risk Engine with scope disclosure.
// ══════════════════════════════════════════════════════════════

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const src = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
const codeOf = (rel: string) => src(rel).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

describe('Regression — Part 1: overlay isolation architecture', () => {
  it('ONE shared modality hook; Radix dialogs untouched; no second system', () => {
    const hook = src('src/hooks/use-overlay-modal.ts');
    assert.match(hook, /export function useOverlayModal/);
    // Consumers use the shared hook — no page re-implements scroll locks.
    for (const file of [
      'src/components/layout/AppLayout.tsx',
      'src/components/visual-builder/panels/SearchEverywhere.tsx',
      'src/components/visual-builder/panels/NodeTemplateLibrary.tsx',
      'src/components/visual-builder/panels/SaveNodeTemplateDialog.tsx',
      'src/components/visual-builder/panels/VariablePicker.tsx',
      'src/components/pages/workflow-designer/WorkflowDesignerPage.tsx',
      'src/components/pages/settings/SettingsSectionNav.tsx',
    ]) {
      assert.match(src(file), /useOverlayModal\(/, file);
    }
    // No page rolls its own body overflow lock outside the hook + Radix.
    const capapage = src('src/components/pages/CAPAPage.tsx');
    assert.doesNotMatch(capapage, /body\.style\.overflow/);
    const followUps = src('src/components/pages/FollowUpsPage.tsx');
    assert.doesNotMatch(followUps, /body\.style\.overflow/);
  });

  it('the page-wrapper trap fix survives (transitionEnd filter reset)', () => {
    assert.match(src('src/components/layout/AppLayout.tsx'), /transitionEnd: \{ filter: 'none' \}/);
  });
});

describe('Regression — Part 2: unified pagination architecture', () => {
  it('the shared bar exists ONCE and both migrated pages consume it', () => {
    assert.ok(src('src/components/shared/DataPaginationBar.tsx').includes('export const DataPaginationBar'));
    assert.match(src('src/components/pages/FollowUpsPage.tsx'), /<DataPaginationBar/);
    assert.match(src('src/components/pages/CAPAPage.tsx'), /<DataPaginationBar/);
    // The old per-page footers are gone.
    assert.doesNotMatch(src('src/components/pages/FollowUpsPage.tsx'), /function PaginationFooter/);
  });

  it('pagination state lives in the shared hook (UI/state separation)', () => {
    const hook = src('src/hooks/use-pagination-state.ts');
    assert.match(hook, /export function usePaginationState/);
    assert.match(hook, /setPageRaw\(1\)/, 'a size change always resets the page');
    // No fetch logic inside the hook.
    assert.doesNotMatch(hook, /apiFetch|useQuery|fetch\(/);
  });

  it("'all' is a SERVER-RESOLVED safety cap on every adopting route (never unlimited)", () => {
    const fu = codeOf('src/app/api/follow-ups/route.ts');
    assert.match(fu, /FOLLOW_UPS_ALL_PAGE_SIZE = 1000;/);
    assert.match(fu, /searchParams\.get\('pageSize'\) === 'all'/);
    const capa = codeOf('src/app/api/capa-cases/route.ts');
    assert.match(capa, /allMode \? 1000/);
    assert.match(capa, /Math\.min\(100, Math\.max\(10,/);
  });

  it('the follow-ups 50-record cap and unconditional pagination survive', () => {
    const route = codeOf('src/app/api/follow-ups/route.ts');
    assert.match(route, /Math\.min\(50, Math\.max\(10, Math\.trunc\(sizeParam\) \|\| 50\)\)/);
    const hooks = codeOf('src/hooks/use-queries.ts');
    assert.match(hooks, /params\.set\('page', String\(page > 0 \? page : 1\)\);/);
  });

  it('CAPA server-side filters + stats replace the client filtered memo', () => {
    const page = codeOf('src/components/pages/CAPAPage.tsx');
    assert.match(page, /useCapaList\(canView, \{/);
    assert.doesNotMatch(page, /const filtered = useMemo/, 'client filtering is gone');
    assert.match(page, /capaStats/, 'stats come from the route meta');
    const route = codeOf('src/app/api/capa-cases/route.ts');
    assert.match(route, /const stats = \{/);
  });
});

describe('Regression — Part 3: analytical reports with honest data', () => {
  it('the four operational fields are REMOVED from the report definitions', () => {
    const registry = src('src/lib/reports/registry.ts');
    const followUpsBlock = registry.slice(registry.indexOf("reportId: 'follow-ups'"), registry.indexOf("reportId: 'follow-ups-employee'"));
    for (const key of ['nextFollowUpDate', 'overdueDays', "key: 'status'", "key: 'responsible'"]) {
      assert.ok(!followUpsBlock.includes(key), `${key} must not be a follow-ups report column`);
    }
    const employeeBlock = registry.slice(registry.indexOf("reportId: 'follow-ups-employee'"), registry.indexOf('KPI_REPORT_COLUMNS'));
    for (const key of ['overdueCount', 'completionRate', 'statusDistribution']) {
      assert.ok(!employeeBlock.includes(`key: '${key}'`), `${key} must not be an aggregated-report column`);
    }
  });

  it('resolution time is ONLY closedAt − createdAt via the canonical gates', () => {
    const metrics = src('src/lib/metrics/followUpMetrics.ts');
    assert.match(metrics, /export function followUpResolutionMs/);
    assert.match(metrics, /closedMs < createdMs\) return null;/, 'corrupt ordering is never a duration');
    assert.match(metrics, /isResolutionStatus\(rec\.status\)\) return null;/, 'open/cancelled never resolve');
    const runner = src('src/lib/reports/runners/follow-ups.ts');
    assert.match(runner, /followUpResolutionMs\(rec\)/);
    // No other duration source exists in the runner.
    assert.doesNotMatch(runner, /updatedAt.*-.*createdAt|resolution.*=.*Date\.now/);
  });

  it('risk comes ONLY from the canonical engine, with scope disclosure', () => {
    const runner = src('src/lib/reports/runners/follow-ups.ts');
    assert.match(runner, /import \{\s*computeRisk,?\s*levelForScore,?/);
    assert.match(runner, /computeRisk\(\{/);
    assert.match(runner, /scopeNote: 'درجة المخاطر هنا = مخاطر المتابعات المحسوبة بالمحرك القانوني/);
    // The runner carries no second scoring formula (no point tables).
    assert.doesNotMatch(runner, /const WEIGHTS|score \+=|\* 5 \+|\* 3 \+/);
  });

  it('dynamic labels resolve through the master-data vocabulary (never hardcoded-only)', () => {
    const runner = src('src/lib/reports/runners/follow-ups.ts');
    assert.match(runner, /getSimpleListLabels\('followUpTypes'\)/);
    assert.match(runner, /followUpTypeLabelFromLabels/);
    // The static map remains only as the documented fallback.
    assert.match(runner, /STATIC historical fallback/);
  });

  it('the analytical reports render through the DEDICATED workspace (Reports UX redesign)', () => {
    const workspace = src('src/components/shared/reports/FollowUpsReportWorkspace.tsx');
    assert.match(workspace, /FollowUpsReportWorkspace/);
    assert.match(workspace, /buildPrintModelForMode/);
    const sections = src('src/components/shared/reports/FollowUpsAnalyticsSections.tsx');
    assert.match(sections, /FollowUpsAnalyticsSections/);
    const page = src('src/components/pages/FollowUpsPage.tsx');
    assert.match(page, /<FollowUpsReportWorkspace onClose=/);
    assert.doesNotMatch(page, /<ReportView/);
  });

  it('the run envelope passes analytics through to the client', () => {
    assert.match(src('src/lib/reports/response.ts'), /runnerResult\.analytics/);
    assert.match(src('src/lib/reports/types.ts'), /analytics\?: Record<string, unknown>;/);
  });
});
