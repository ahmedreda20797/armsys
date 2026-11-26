// ══════════════════════════════════════════════════════════════
//  PHASE 3 FINAL ACCEPTANCE — §4 employee-history verification
//
//  GET /api/employee-history — full-history performance intelligence.
//
//  Under test:
//    • authorization: employee360:view + fail-closed 404 out-of-scope
//      (identical body for missing — anti-enumeration)
//    • window = earliest ATTRIBUTED RECORD month → current — the
//      ACCOUNT CREATION DATE never extends or starts the window
//    • empty months are DISCLOSED (emptyMonths), never dropped or
//      zero-filled; missing KPI months are disclosed (partial buckets)
//    • granularities aggregate months (month/quarter/half/annual/full)
//    • KPI values are verbatim frozen-snapshot entries (frozen-first);
//      an open historical month's KPI is unavailable — never recomputed
//    • HR-deduction gate: without the section grant, hrDeductions stay 0
//    • trend facts derive from bucket averages where BOTH sides exist
// ══════════════════════════════════════════════════════════════

import '../../../../lib/__tests__/m01-test-support';
import { describe, it, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  registerFixtures,
  registerUser,
  resetTestData,
  setTable,
  bearerHeaders,
  mintToken,
  type TestTokens,
} from '../../../../lib/__tests__/m01-test-support';

// Month keys relative to NOW (same local-calendar semantics as the route).
function monthKeyOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
const NOW = new Date();
const CUR = monthKeyOf(NOW);
const PREV = monthKeyOf(new Date(NOW.getFullYear(), NOW.getMonth() - 1, 1));
const GAP = monthKeyOf(new Date(NOW.getFullYear(), NOW.getMonth() - 2, 1));
const GAP2 = monthKeyOf(new Date(NOW.getFullYear(), NOW.getMonth() - 3, 1));

describe('Phase 3 acceptance — GET /api/employee-history', () => {
  let route: { GET: (req: Request) => Promise<Response> };
  let t: TestTokens;
  let ownToken = '';

  before(async () => {
    route = (await import('@/app/api/employee-history/route')) as unknown as { GET: (req: Request) => Promise<Response> };
  });

  beforeEach(async () => {
    resetTestData();
    t = await registerFixtures();
    // Employee ACCOUNT created long ago (2024) — but records only
    // exist from GAP2. The window must start at GAP2 (earliest
    // attributed record), NOT at the account creation month.
    setTable('employees', [
      { id: 'empA1', name: 'أحمد', code: 'A1', department: 'العمليات', status: 'active', createdAt: '2024-01-05T00:00:00.000Z', hireDate: '2024-02-01', orgNodeId: null },
      { id: 'empB1', name: 'سارة', code: 'B1', department: 'تدريب', status: 'active', createdAt: '2024-01-05T00:00:00.000Z', orgNodeId: null },
    ]);
    setTable('followUps', [
      { id: 'f-1', employeeId: 'empA1', date: `${GAP2}-10`, followUpType: 'quality', status: 'closed', priorityLevel: 'medium', subject: 'رصد قديم' },
      { id: 'f-2', employeeId: 'empA1', date: `${CUR}-05`, followUpType: 'quality', status: 'open', priorityLevel: 'high', subject: 'رصد حالي' },
      { id: 'f-b', employeeId: 'empB1', date: `${CUR}-06`, followUpType: 'behavior', status: 'open', priorityLevel: 'low', subject: 'سارة' },
    ]);
    // KPI snapshots: PREV carries a frozen score for empA1; CUR's
    // snapshot is OPEN (historical open month → KPI unavailable).
    setTable('monthSnapshots', [
      { id: 'snap-1', monthKey: PREV, status: 'closed', employeeScores: { empA1: { score: 88 } }, kpiResults: { empA1: { weightedTotal: 91.5 } } },
      { id: 'snap-2', monthKey: CUR, status: 'open', employeeScores: { empA1: { score: 80 } } },
    ]);
    setTable('qualityDeductions', [
      { id: 'q-1', employeeId: 'empA1', date: `${PREV}-15`, month: PREV, type: 'delay', status: 'approved', archived: false, deductionDays: 2 },
      { id: 'q-2', employeeId: 'empA1', date: `${GAP}-03`, month: GAP, type: 'absence', status: 'approved', archived: false, deductionDays: 1 },
    ]);
    setTable('hrDeductions', [
      { id: 'h-1', employeeId: 'empA1', deductionDate: `${CUR}-01`, month: CUR, type: 'warning' },
    ]);
    setTable('qualityObservations', []);
    setTable('complaints', []);
    setTable('capaCases', []);
    setTable('attendanceResults', []);
    registerUser({
      id: 'u-own', email: 'own@test.local', name: 'نطاق محدود', role: 'user',
      linkedEmployeeId: 'empA1', orgBoundaryNodeIds: ['ga'],
      permissions: { employee360: 'read', employees: { level: 'read', scope: 'own' } },
    });
    ownToken = await mintToken({ userId: 'u-own', email: 'own@test.local', role: 'user' });
  });

  async function get(query: string, token: string): Promise<{ status: number; body: any }> {
    const res = await route.GET(new Request(`http://localhost/api/employee-history${query}` as unknown as Request, {
      headers: bearerHeaders(token),
    }));
    return { status: res.status, body: await res.json() };
  }

  it('E1. unauthenticated → 401; missing employeeId → 400', async () => {
    const anon = await route.GET(new Request('http://localhost/api/employee-history?employeeId=empA1' as unknown as Request));
    assert.equal(anon.status, 401);
    const { status } = await get('', t.adminToken);
    assert.equal(status, 400);
  });

  it('E2. fail-closed 404: out-of-scope employee indistinguishable from missing', async () => {
    const out = await get('?employeeId=empB1&granularity=month', ownToken);
    assert.equal(out.status, 404);
    const missing = await get('?employeeId=nope&granularity=month', ownToken);
    assert.equal(missing.status, 404);
    assert.deepEqual(out.body, missing.body);
  });

  it('E3. window starts at the earliest ATTRIBUTED RECORD — never the account creation date', async () => {
    const { status, body } = await get(`?employeeId=empA1&granularity=month`, t.adminToken);
    assert.equal(status, 200);
    assert.equal(body.period.fromMonth, GAP2, 'earliest attributed record month (account was created 2024-01)');
    assert.equal(body.period.isFullHistory, true, 'records span < 60 months → full history');
    // The account creation date appears ONLY in the coverage indicator.
    assert.equal(body.coverage.employeeCreatedAt, '2024-01-05T00:00:00.000Z');
    assert.ok(!body.windowMonths?.includes('2024-01'));
    assert.ok(!body.coverage.windowMonths.includes('2024-01'));
  });

  it('E4. empty months + missing-KPI months are disclosed explicitly (never dropped/zero-filled)', async () => {
    const { body } = await get(`?employeeId=empA1&granularity=month`, t.adminToken);
    assert.ok(Array.isArray(body.coverage.emptyMonths), 'emptyMonths array present');
    assert.ok(Array.isArray(body.coverage.monthsWithoutKpi), 'monthsWithoutKpi array present');
    // Every window month carries ≥1 source record here → no empty months.
    assert.deepEqual(body.coverage.emptyMonths, []);
    // The GAP months carry deductions but NO snapshot entry → disclosed
    // as KPI-less (unavailable, never recomputed or zeroed).
    assert.ok(body.coverage.monthsWithoutKpi.includes(GAP));
    assert.ok(body.coverage.monthsWithoutKpi.includes(GAP2));
    assert.ok(!body.coverage.monthsWithoutKpi.includes(PREV), 'PREV has a closed snapshot');
    // The disclosure note travels in dataQuality.
    assert.ok(body.dataQuality.notes.some((n: string) => n.includes('لا تعاد صياغتها')));
  });

  it('E5. monthly buckets: KPI verbatim from the snapshot (frozen-first) with explicit snapshotStatus', async () => {
    const { body } = await get(`?employeeId=empA1&granularity=month`, t.adminToken);
    const prevBucket = body.buckets.find((b: any) => b.key === PREV);
    const curBucket = body.buckets.find((b: any) => b.key === CUR);
    const gapBucket = body.buckets.find((b: any) => b.key === GAP);
    assert.ok(prevBucket && curBucket && gapBucket);
    // PREV closed snapshot → verbatim frozen values.
    assert.equal(prevBucket.kpi.months[0].frozenScore, 88);
    assert.equal(prevBucket.kpi.months[0].frozenWeightedTotal, 91.5);
    assert.equal(prevBucket.kpi.months[0].snapshotStatus, 'closed');
    assert.equal(prevBucket.kpi.averageFrozenScore, 88);
    assert.equal(prevBucket.coverage, 'complete');
    // CUR open snapshot → the STORED entry surfaces verbatim (never
    // recomputed) WITH its open status disclosed.
    assert.equal(curBucket.kpi.months[0].frozenScore, 80);
    assert.equal(curBucket.kpi.months[0].snapshotStatus, 'open');
    // GAP has no snapshot entry → unavailable (null), coverage partial.
    const gapMonth = gapBucket.kpi.months.find((m: any) => m.month === GAP);
    assert.ok(!gapMonth || gapMonth.frozenScore === null, 'no fabricated KPI for a snapshot-less month');
    assert.equal(gapBucket.coverage, 'partial');
  });

  it('E6. quarterly aggregation groups consecutive months deterministically', async () => {
    const { body } = await get(`?employeeId=empA1&granularity=quarter`, t.adminToken);
    assert.ok(body.buckets.length >= 1);
    for (const b of body.buckets) {
      assert.match(b.key, /^\d{4}-Q[1-4]$/);
      assert.ok(b.months.length >= 1 && b.months.length <= 3);
      // Ascending, consecutive months inside each quarter bucket.
      for (let i = 1; i < b.months.length; i++) {
        const [y1, m1] = b.months[i - 1].split('-').map(Number);
        const [y2, m2] = b.months[i].split('-').map(Number);
        assert.equal(y2 * 12 + m2, y1 * 12 + m1 + 1, 'months consecutive');
      }
    }
    // The GAP2 records land in their quarter with monitoring.total ≥ 1.
    const gapQuarter = Math.ceil(Number(GAP2.split('-')[1]) / 3);
    const b = body.buckets.find((x: any) => x.key === `${GAP2.split('-')[0]}-Q${gapQuarter}`);
    assert.ok(b && b.monitoring.total >= 1);
  });

  it('E7. annual + full granularities aggregate the window without losing attribution', async () => {
    const annual = await get(`?employeeId=empA1&granularity=annual`, t.adminToken);
    assert.match(annual.body.buckets[0].key, /^\d{4}$/);
    // The window is GAP2..CUR (4 months) → the current-year annual
    // bucket carries exactly the window months, not a calendar year.
    assert.equal(annual.body.buckets[0].months.length, 4);
    assert.equal(annual.body.buckets[0].monitoring.total, 2);
    const full = await get(`?employeeId=empA1&granularity=full`, t.adminToken);
    assert.equal(full.body.buckets.length, 1);
    assert.equal(full.body.buckets[0].key, 'full');
    // Full = the whole window → monitoring totals equal the record count.
    assert.equal(full.body.buckets[0].monitoring.total, 2);
  });

  it('E8. HR-deduction section gate: explicit restriction excludes the records (server-side)', async () => {
    const granted = await get(`?employeeId=empA1&granularity=month`, t.adminToken);
    const cur = granted.body.buckets.find((b: any) => b.key === CUR);
    assert.equal(cur.hrDeductions.total, 1, 'admin carries the HR section grant');
    // A viewer restricted at the SECTION level never receives them.
    registerUser({
      id: 'u-nohr', email: 'nohr@test.local', name: 'بلا HR', role: 'user',
      linkedEmployeeId: 'empA1', orgBoundaryNodeIds: ['ga'],
      permissions: {
        employee360: { level: 'read', sections: { hrDeductions: 'none' } },
        employees: { level: 'read', scope: 'own' },
      },
    });
    const nohrToken = await mintToken({ userId: 'u-nohr', email: 'nohr@test.local', role: 'user' });
    const own = await get(`?employeeId=empA1&granularity=month`, nohrToken);
    const curOwn = own.body.buckets.find((b: any) => b.key === CUR);
    assert.equal(curOwn.hrDeductions.total, 0, 'restricted section: records never load');
    assert.equal(curOwn.hrDeductions.recordIds.length, 0);
  });

  it('E9. employee attribution: another employee\'s records never enter the dataset', async () => {
    const { body } = await get(`?employeeId=empA1&granularity=full`, t.adminToken);
    assert.equal(body.buckets[0].monitoring.total, 2, 'f-b (empB1) excluded');
    assert.equal(body.employeeId, 'empA1');
    // Timeline events never reference the other employee's record.
    const timelineIds = body.timeline.map((e: any) => e.recordId);
    assert.ok(!timelineIds.includes('f-b'), 'empB1 record absent from the timeline');
    // Every monitoring record id traces to the target employee's set.
    assert.deepEqual(body.buckets[0].monitoring.recordIds.sort(), ['f-1', 'f-2']);
  });

  it('E10. trend derives only where BOTH consecutive months carry KPI values (no fabricated direction)', async () => {
    const { body } = await get(`?employeeId=empA1&granularity=month`, t.adminToken);
    // Only PREV (88, closed) and CUR (80, open) carry values → exactly
    // one delta; the GAP months are excluded, not zeroed.
    assert.deepEqual(body.trend.excludedBuckets, [GAP2, GAP]);
    assert.equal(body.trend.deltas.length, 1);
    assert.equal(body.trend.deltas[0].deltaPoints, -8);
    assert.equal(body.trend.direction, 'DOWN');
  });
});
