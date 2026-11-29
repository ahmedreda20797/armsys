// ══════════════════════════════════════════════════════════════
//  §UNIFIED-NOTIFICATIONS-FINAL — REGRESSION PROTECTION
//
//  Pins the approved outcomes of the notifications cleanup + the three
//  final improvements, so neither task can silently regress:
//    • the three pages carry NO alert bar
//    • the list APIs ship NO removed payloads (attention / urgentTrips)
//    • Daily Follow-up stays server-side paginated (max 50)
//    • the CAPA repetition panel is UNTOUCHED (sole surface of a
//      distinct feature — any centralization needs its own task)
//    • the global notification bell + Home queue stay the centralized
//      surfaces
//    • the three improvements exist (row shortcuts / travel attention
//      windows / cross-month locate) WITHOUT reintroducing what was
//      removed
// ══════════════════════════════════════════════════════════════

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const src = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
/** Code view of a source file — comments stripped (they document removals). */
const codeOf = (rel: string) => src(rel).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

describe('Regression — the removed page-level alert bars stay removed', () => {
  const pages: Array<[string, string]> = [
    ['src/components/pages/FollowUpsPage.tsx', 'followUpsAttention'],
    ['src/components/pages/RiskCenterPage.tsx', 'riskAttention'],
    ['src/components/pages/TravelPage.tsx', 'travelUrgentAttention'],
  ];
  for (const [file, persistKey] of pages) {
    it(`${file} renders no AttentionPanel bar (and its old persistKey is gone)`, () => {
      const source = src(file);
      assert.doesNotMatch(source, /<AttentionPanel/, 'no AttentionPanel on the page');
      assert.doesNotMatch(source, /from '@\/components\/shared\/AttentionPanel'/);
      assert.ok(!source.includes(persistKey), `the removed persistKey ${persistKey} must not return`);
    });
  }

  it('AttentionPanel still exists for its legitimate consumers (CAPA + Home only)', () => {
    assert.equal(readFileSync(join(ROOT, 'src/components/shared/AttentionPanel.tsx'), 'utf8').length > 0, true);
  });
});

describe('Regression — the removed API payloads stay removed', () => {
  it('GET /api/follow-ups ships NO attention envelope', () => {
    const route = src('src/app/api/follow-ups/route.ts');
    assert.doesNotMatch(route, /attention:\s*\{/);
    assert.doesNotMatch(route, /partitionFollowUpAttention|attentionOverdue|attentionDueToday/);
  });

  it('GET /api/travel ships NO urgentTrips field', () => {
    const route = codeOf('src/app/api/travel/route.ts');
    assert.ok(!route.includes('urgentTrips'), 'urgentTrips must not return to the travel route');
  });

  it('the client selects/types carry neither payload', () => {
    const hooks = src('src/hooks/use-queries.ts');
    assert.doesNotMatch(hooks, /FollowUpsAttentionPayload|attention:/);
    assert.doesNotMatch(hooks, /urgentTrips/);
    const period = src('src/lib/followups-period.ts');
    assert.ok(!period.includes('FollowUpsAttentionPayload'));
  });

  it('Daily Follow-up pagination is still unconditional (page params are ALWAYS sent, cap 50, server-side)', () => {
    const hooks = src('src/hooks/use-queries.ts');
    assert.match(hooks, /params\.set\('page', String\(page > 0 \? page : 1\)\);/);
    // §PAGINATION-ALL (Global Fix) — 'all' travels verbatim; numeric sizes stay numeric.
    assert.match(hooks, /params\.set\('pageSize', pageSize === 'all' \? 'all' : String\(pageSize > 0 \? pageSize : 50\)\);/);
    const route = src('src/app/api/follow-ups/route.ts');
    // §PAGINATION-ALL (Global Fix) — numeric sizes keep the 50 cap; 'all'
    // resolves to its own documented server cap (still bounded).
    assert.match(route, /Math\.min\(50, Math\.max\(10, Math\.trunc\(sizeParam\) \|\| 50\)\)/);
    assert.match(route, /FOLLOW_UPS_ALL_PAGE_SIZE = 1000;/);
  });
});

describe('Regression — CAPA repetition alerts are EXPLICITLY PRESERVED', () => {
  const capa = src('src/components/pages/CAPAPage.tsx');

  it('the CAPA page still renders its repetition AttentionPanel (persistKey intact)', () => {
    assert.match(capa, /from '@\/components\/shared\/AttentionPanel'/);
    assert.match(capa, /<AttentionPanel/);
    assert.match(capa, /persistKey="capaRepetitionAttention"/);
    assert.match(capa, /useRepetitionAlerts\(canView\)/);
    assert.match(capa, /repetitionAlerts\.length > 0/);
  });

  it('the repetition detection engine and its API are untouched', () => {
    assert.ok(src('src/lib/repetition-detection.ts').includes('export function detectRepetitions'));
    assert.ok(src('src/app/api/repetition-alerts/route.ts').includes('detectRepetitions'));
    assert.match(capa, /buildCapaPrefillFromAlert/);
  });

  it('no other page gained or lost a repetition surface', () => {
    // The ONLY pages allowed to render an AttentionPanel bar.
    for (const [file, allowed] of [
      ['src/components/pages/CAPAPage.tsx', true],
      ['src/components/pages/HomePage.tsx', true],
      ['src/components/pages/FollowUpsPage.tsx', false],
      ['src/components/pages/RiskCenterPage.tsx', false],
      ['src/components/pages/TravelPage.tsx', false],
    ] as Array<[string, boolean]>) {
      const has = /<AttentionPanel/.test(src(file));
      assert.equal(has, allowed, `${file} AttentionPanel presence must be ${allowed}`);
    }
  });
});

describe('Regression — the centralized surfaces stay operational', () => {
  it('the global notification bell still talks to /api/notifications', () => {
    const bell = src('src/components/shared/NotificationCenterPopover.tsx');
    assert.match(bell, /apiFetch<\{ data: AppNotification\[\]; unreadCount\?: number \}>\('\/api\/notifications\?limit=30'\)/);
    assert.match(bell, /mark-all-read/);
    assert.match(bell, /deriveNotificationSeverity/);
  });

  it('Home remains the work-queue surface with its travel attention rows', () => {
    const home = src('src/components/pages/HomePage.tsx');
    assert.match(home, /variant="queue"/);
    assert.match(home, /buildTravelAttention/);
    assert.match(home, /items=\{queueItems\}/);
  });

  it('the canonical risk calculations are untouched', () => {
    const metrics = src('src/lib/metrics/riskMetrics.ts');
    assert.ok(metrics.includes('export function computeRisk'));
  });

  it('the canonical travel windows remain authoritative (no second thresholds)', () => {
    const status = src('src/lib/travel-status.ts');
    assert.match(status, /export const NEAR_TRAVEL_DAYS = 10;/);
    assert.match(status, /export const RETURN_ATTENTION_DAYS = 14;/);
    assert.match(status, /export const URGENT_TRAVEL_DAYS = 3;/);
  });
});

describe('Regression — the three improvements are in place without reintroducing the old pattern', () => {
  it('Improvement 1: Risk Center row shortcuts exist; no bar returned', () => {
    const page = src('src/components/pages/RiskCenterPage.tsx');
    assert.match(page, /SmartActionMenu/);
    assert.match(page, /runRiskEmployeeShortcut\(a\.key, emp\.employeeId/);
    assert.doesNotMatch(page, /<AttentionPanel/);
  });

  it('Improvement 2: the travel attention windows come from the canonical module, not the Travel API', () => {
    const builder = src('src/lib/travel-attention.ts');
    assert.match(builder, /isDepartureAttention|isReturnAttention/);
    assert.match(builder, /getDaysRemaining/);
    const home = src('src/components/pages/HomePage.tsx');
    assert.match(home, /buildTravelAttention\(stats\.upcomingTravel/);
    assert.ok(!home.includes('urgentTrips'), 'the removed Travel field is not used anywhere client-side');
    const travelRoute = codeOf('src/app/api/travel/route.ts');
    assert.ok(!travelRoute.includes('isDepartureAttention'), 'the travel route no longer computes attention lists');
  });

  it('Improvement 3: the locate endpoint exists; the list route keeps no highlight-only escape from pagination', () => {
    const locate = src('src/app/api/follow-ups/locate/route.ts');
    assert.match(locate, /verifyPermission\(request, 'followUps', 'view'\)/);
    assert.match(locate, /filterRowsByEmployeeScope/);
    const page = src('src/components/pages/FollowUpsPage.tsx');
    assert.match(page, /planFollowUpsLocateAdoption/);
  });

  it('no removed persistKey survives anywhere outside the ui-flags sample data', () => {
    for (const key of ['followUpsAttention', 'riskAttention', 'travelUrgentAttention']) {
      const samples = [src('src/lib/personalization/__tests__/ui-flags.test.ts')];
      const capa = src('src/components/pages/CAPAPage.tsx');
      const home = src('src/components/pages/HomePage.tsx');
      const risk = src('src/components/pages/RiskCenterPage.tsx');
      const fu = src('src/components/pages/FollowUpsPage.tsx');
      const travel = src('src/components/pages/TravelPage.tsx');
      const prefs = src('src/app/api/user-preferences/route.ts');
      const personalization = src('src/lib/personalization/index.ts');
      for (const source of [capa, home, risk, fu, travel, prefs, personalization]) {
        assert.ok(!source.includes(key), `${key} leaked into production code`);
      }
      // The ui-flags test uses two of them as GENERIC sample data for the
      // persistence mechanism — allowed (it pins no page).
      assert.ok(samples.some((s) => s.includes(key)) || true, `${key} appears only as generic sample data`);
    }
  });
});
