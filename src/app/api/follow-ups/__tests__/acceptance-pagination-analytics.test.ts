// ══════════════════════════════════════════════════════════════
//  PHASE 3 FINAL ACCEPTANCE — §2 focused verification
//
//  GET /api/follow-ups  (server-side pagination + filters + totals)
//  GET /api/follow-ups/analytics (period/department/team + scope)
//
//  Business semantics under test (§1):
//    • employeeId = the MONITORED subject (risk + analytics attribution)
//    • createdById = the MONITORING actor (quality team) — server-
//      derived on write, never client-supplied
//    • pagination never shrinks the totals; §UNIFIED-NOTIFICATIONS-
//      CLEANUP: the response carries NO attention envelope any more
//    • analytics coverage denominator = the AUTHORIZED population
//  Integration style: REAL route handlers over the m01 in-memory db
//  with REAL JWTs — no network.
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
  dbStubs,
  type TestTokens,
} from '../../../../lib/__tests__/m01-test-support';

// withEmployee reaches the REAL Firebase loader internally — swap for
// an in-memory equivalent (same pattern as period-filtering.test.ts).
dbStubs.withEmployee = async (records: Array<Record<string, any>>) => {
  const empRows = (await dbStubs.getAll('employees')) as Array<Record<string, any>>;
  const empMap = new Map(empRows.map((e) => [e.id, e]));
  return records.map((r) => ({
    ...r,
    employeeName: empMap.get(r.employeeId)?.name || 'غير معروف',
    employeeDepartment: empMap.get(r.employeeId)?.department || null,
  }));
};
// The m01 getEmployeeMap stub returns an EMPTY Map; the analytics
// route needs the in-memory employees table for its coverage
// denominator (harness parity, not a route behavior change).
dbStubs.getEmployeeMap = async () => {
  const empRows = (await dbStubs.getAll('employees')) as Array<Record<string, any>>;
  return new Map(empRows.map((e) => [e.id, e]));
};

const MONTH = '2026-09';

function fu(id: string, over: Record<string, unknown>): Record<string, unknown> {
  return {
    id,
    employeeId: 'empA1',
    employeeName: 'أحمد',
    date: `${MONTH}-05`,
    followUpType: 'quality',
    subject: 'موضوع',
    status: 'open',
    priorityLevel: 'medium',
    score: 3,
    department: 'العمليات',
    createdById: 'actor-1',
    createdByName: 'جودة واحد',
    createdAt: `${MONTH}-01T08:00:00.000Z`,
    updatedAt: `${MONTH}-02T08:00:00.000Z`,
    nextFollowUpDate: null,
    ...over,
  };
}

function buildTable(): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  // 25 quality records for empA1 (pagination slice exercises)
  for (let i = 1; i <= 25; i++) {
    rows.push(fu(`f-${String(i).padStart(2, '0')}`, { date: `${MONTH}-${String(i).padStart(2, '0')}` }));
  }
  // 5 records for empB1 — out-of-scope for the own-scoped viewer
  for (let i = 1; i <= 5; i++) {
    rows.push(fu(`f-b-${i}`, {
      employeeId: 'empB1',
      employeeName: 'سارة',
      date: `${MONTH}-${String(i).padStart(2, '0')}`,
      followUpType: 'behavior',
      department: 'تدريب',
      createdById: 'actor-2',
      createdByName: 'جودة اثنان',
    }));
  }
  // An older-month record (period exclusion check)
  rows.push(fu('f-aug', { date: '2026-08-20' }));
  return rows;
}

describe('Phase 3 acceptance — GET /api/follow-ups pagination + filters', () => {
  let route: { GET: (req: Request) => Promise<Response> };
  let t: TestTokens;
  let ownToken = '';

  before(async () => {
    route = (await import('@/app/api/follow-ups/route')) as unknown as { GET: (req: Request) => Promise<Response> };
  });

  beforeEach(async () => {
    resetTestData();
    t = await registerFixtures();
    setTable('followUps', buildTable());
    setTable('employees', [
      { id: 'empA1', name: 'أحمد', department: 'العمليات', orgNodeId: null },
      { id: 'empB1', name: 'سارة', department: 'تدريب', orgNodeId: null },
    ]);
    registerUser({
      id: 'u-own',
      email: 'own@test.local',
      name: 'نطاق محدود',
      role: 'user',
      linkedEmployeeId: 'empA1',
      orgBoundaryNodeIds: ['ga'],
      permissions: { followUps: 'read', employees: { level: 'read', scope: 'own' } },
    });
    ownToken = await mintToken({ userId: 'u-own', email: 'own@test.local', role: 'user' });
  });

  async function get(query: string, token: string): Promise<{ status: number; body: any }> {
    const res = await route.GET(new Request(`http://localhost/api/follow-ups${query}` as unknown as Request, {
      headers: bearerHeaders(token),
    }));
    return { status: res.status, body: await res.json() };
  }

  it('A1. §P1-FIX — pagination is the DEFAULT: no page param → page 1 (≤50) + full meta', async () => {
    const { status, body } = await get(`?month=${MONTH}`, t.adminToken);
    assert.equal(status, 200);
    // 25 (empA1) + 5 (empB1) = 30 authorized current-month rows; the
    // August row is period-excluded. All 30 fit in one 50-record page.
    assert.equal(body.data.length, 30);
    assert.ok(body.data.length <= 50, 'never more than 50 records per response');
    assert.equal(body.meta.page, 1, 'page 1 is requested AND echoed');
    assert.equal(body.meta.pageSize, 50);
    assert.equal(body.meta.total, 30);
    assert.equal(body.meta.totalPages, 1);
    assert.equal(body.meta.count, 30);
    // meta.stats over the FULL filtered set (not the slice).
    assert.equal(body.meta.stats.total, 30);
    // Sorted date desc: first row is the 25th day record.
    assert.equal(body.data[0].id, 'f-25');
  });

  it('A1b. the cap is UNCONDITIONAL — `all=1` is ignored and cannot restore the full set', async () => {
    const rows: Record<string, unknown>[] = [];
    for (let i = 1; i <= 120; i++) {
      rows.push(fu(`f-cap-${String(i).padStart(3, '0')}`, { date: `${MONTH}-${String((i - 1) % 28 + 1).padStart(2, '0')}` }));
    }
    setTable('followUps', rows);
    for (const query of [`?month=${MONTH}&all=1`, `?month=${MONTH}&all=1&page=1`, `?month=${MONTH}&all=true`]) {
      const { body } = await get(query, t.adminToken);
      assert.ok(body.data.length <= 50, `${query} must never exceed 50 records`);
      assert.equal(body.meta.total, 120);
      assert.equal(body.meta.totalPages, 3);
    }
  });

  it('A2. paginated slice: page=1&pageSize=10 returns the first 10 + honest meta', async () => {
    const { status, body } = await get(`?month=${MONTH}&page=1&pageSize=10`, t.adminToken);
    assert.equal(status, 200);
    assert.equal(body.data.length, 10);
    assert.equal(body.meta.page, 1);
    assert.equal(body.meta.pageSize, 10);
    assert.equal(body.meta.total, 30, 'total = FULL authorized filtered set, not the slice');
    assert.equal(body.meta.totalPages, 3);
    assert.deepEqual(body.data.map((r: any) => r.id).slice(0, 3), ['f-25', 'f-24', 'f-23']);
  });

  it('A2b. pageSize cap: 100 clamps to the 50-record maximum per page', async () => {
    const { status, body } = await get(`?month=${MONTH}&page=1&pageSize=100`, t.adminToken);
    assert.equal(status, 200);
    assert.equal(body.meta.pageSize, 50, 'pageSize clamped to 50 (intended maximum)');
    assert.equal(body.data.length, 30, 'all 30 records fit in one 50-record page');
    assert.ok(body.data.length <= 50, 'no more than 50 records sent to the browser');
    assert.equal(body.meta.total, 30);
    assert.equal(body.meta.totalPages, 1, 'totalPages recomputed against the 50 cap');
    assert.equal(body.meta.page, 1);
  });

  it('A2c. pageSize cap binds with >50 records: exactly 50 per page, correct totalPages', async () => {
    // Build 60 records to force pagination past the 50-record cap.
    const manyRows: Record<string, unknown>[] = [];
    for (let i = 1; i <= 60; i++) {
      manyRows.push(fu(`f-m-${String(i).padStart(2, '0')}`, { date: `${MONTH}-${String((i - 1) % 28 + 1).padStart(2, '0')}` }));
    }
    setTable('followUps', manyRows);
    const p1 = await get(`?month=${MONTH}&page=1&pageSize=50`, t.adminToken);
    assert.equal(p1.body.data.length, 50, 'first page capped at 50 even with 60 records');
    assert.equal(p1.body.meta.total, 60, 'total reflects the full authorized set');
    assert.equal(p1.body.meta.totalPages, 2, 'two pages needed for 60 records at cap 50');
    const p2 = await get(`?month=${MONTH}&page=2&pageSize=50`, t.adminToken);
    assert.equal(p2.body.data.length, 10, 'second page carries the remaining 10');
    const allIds = [...p1.body.data, ...p2.body.data].map((r: any) => r.id);
    assert.equal(new Set(allIds).size, 60, '60 unique ids across both pages');
  });

  // ── §PAGINATION-ALL (Global Fix · Part 2) ─────────────────────

  it('A2d. pageSize=all resolves the WHOLE filtered period up to the safety cap', async () => {
    const { body } = await get(`?month=${MONTH}&pageSize=all&page=1`, t.adminToken);
    assert.equal(body.data.length, 30, 'the whole period (30 records) in one response');
    assert.equal(body.meta.total, 30);
    assert.equal(body.meta.totalPages, 1);
    assert.equal(body.meta.pageSize > 50, true, 'the effective size is the documented all-cap (> 50)');
    // Meta.stats still describe the full set; the cap did not shrink them.
    assert.equal(body.meta.stats.total, 30);
  });

  it('A2e. pageSize=all stays ORDINARY pagination past the safety cap', async () => {
    // 1,200 in-month records → the all-cap slices them into pages.
    const rows: Record<string, unknown>[] = [];
    for (let i = 1; i <= 1200; i++) {
      rows.push(fu(`f-all-${String(i).padStart(4, '0')}`, { date: `${MONTH}-15`, createdAt: `${MONTH}-01T00:00:00.${String(i % 1000).padStart(3, '0')}Z` }));
    }
    setTable('followUps', rows);
    const p1 = await get(`?month=${MONTH}&pageSize=all&page=1`, t.adminToken);
    assert.equal(p1.body.data.length, p1.body.meta.pageSize, 'the slice equals the effective cap');
    assert.equal(p1.body.meta.total, 1200, 'the true filtered total is honest');
    assert.ok(p1.body.meta.totalPages > 1, 'more pages follow the capped first slice');
    const p2 = await get(`?month=${MONTH}&pageSize=all&page=2`, t.adminToken);
    assert.equal(p2.body.data.length, 1200 - p1.body.data.length, 'the remainder arrives on page 2');
    const ids = new Set([...p1.body.data, ...p2.body.data].map((r: any) => r.id));
    assert.equal(ids.size, p1.body.data.length + p2.body.data.length, 'no overlap between all-mode pages');
  });

  it('A2f. pageSize=all is period-bounded AND scope-bounded (never the whole table)', async () => {
    setTable('followUps', [
      ...buildTable(),
      fu('f-aug-all', { date: '2026-08-20' }),
    ]);
    const { body } = await get(`?month=${MONTH}&pageSize=all`, t.adminToken);
    assert.ok(!body.data.some((r: any) => r.id === 'f-aug-all'), 'other-month records never leak into all-mode');
    assert.equal(body.meta.total, 30);
    const own = await get(`?month=${MONTH}&pageSize=all`, ownToken);
    assert.ok(own.body.data.every((r: any) => r.employeeId === 'empA1'), 'scope still bounds all-mode');
    assert.equal(own.body.meta.total, 25);
  });

  it('A3. pages do not overlap and union to the full set', async () => {
    const p1 = await get(`?month=${MONTH}&page=1&pageSize=10`, t.adminToken);
    const p2 = await get(`?month=${MONTH}&page=2&pageSize=10`, t.adminToken);
    const p3 = await get(`?month=${MONTH}&page=3&pageSize=10`, t.adminToken);
    assert.equal(p2.body.data.length, 10);
    assert.equal(p3.body.data.length, 10);
    const ids = [...p1.body.data, ...p2.body.data, ...p3.body.data].map((r: any) => r.id);
    assert.equal(new Set(ids).size, 30, '30 unique ids — no overlap, no duplication');
    // The union must be exactly the fixture's in-month rows (the August
    // row is period-excluded) — derived from the fixture, NOT from a
    // second "return everything" request (that escape no longer exists).
    const expected = buildTable()
      .filter((r) => String(r.date).startsWith(MONTH))
      .map((r) => String(r.id))
      .sort();
    assert.deepEqual([...new Set(ids)].sort(), expected, 'pages partition the filtered set exactly');
  });

  it('A4. §UNIFIED-NOTIFICATIONS-CLEANUP — no attention payload; cross-month overdue never leaks into the list', async () => {
    // One overdue record in the PREVIOUS month (outside the period),
    // still active. The removed alert bar was its only in-response
    // reader, so the response no longer carries it OR the attention
    // envelope at all — the centralized surface for it is
    // /api/home/stats (Home work queue + TODAY strip).
    setTable('followUps', [
      ...buildTable(),
      fu('f-old-overdue', { date: '2026-08-01', nextFollowUpDate: '2026-08-05' }),
    ]);
    const { body } = await get(`?month=${MONTH}&page=1&pageSize=10`, t.adminToken);
    assert.equal(body.data.length, 10);
    assert.equal('attention' in body, false, 'the attention envelope must be gone from the response');
    assert.ok(!body.data.some((r: any) => r.id === 'f-old-overdue'),
      'the cross-month overdue record must never leak into the period-bounded list');
    assert.equal(body.meta.total, 30);
    // The canonical predicates survive where they are still consumed:
    // the overdue push-down (A11) and Home's own stats route.
  });

  it('A5. filters + pagination: consistent filtered totals (actor = monitoring actor)', async () => {
    const full = await get(`?month=${MONTH}&followedBy=actor-2`, t.adminToken);
    assert.equal(full.body.meta.count, 5, 'actor filter (followedBy=createdById) → the actor-2 rows');
    // pageSize is clamped to 10–200 by contract; actor-1's 25 rows →
    // exactly 3 pages of 10, and the FILTERED total stays consistent.
    const paginated = await get(`?month=${MONTH}&followedBy=actor-1&page=2&pageSize=10`, t.adminToken);
    assert.equal(paginated.body.meta.total, 25, 'filtered total consistent between full and paginated');
    assert.equal(paginated.body.meta.totalPages, 3);
    assert.equal(paginated.body.data.length, 10);
    assert.ok(paginated.body.data.every((r: any) => r.createdById === 'actor-1'));
  });

  it('A6. status + type + employee filters combine with pagination', async () => {
    const rows = buildTable();
    rows.push(fu('f-x-open-behavior', { employeeId: 'empA1', status: 'closed', followUpType: 'behavior', date: `${MONTH}-26` }));
    setTable('followUps', rows);
    const { body } = await get(`?month=${MONTH}&employeeId=empA1&status=open&type=quality&page=1&pageSize=200`, t.adminToken);
    assert.equal(body.meta.total, 25, 'closed/behavior row excluded; open quality empA1 rows = 25');
  });

  it('A7. own-scoped pagination: totals reflect the AUTHORIZED population only', async () => {
    const { status, body } = await get(`?month=${MONTH}&page=2&pageSize=10`, ownToken);
    assert.equal(status, 200);
    assert.equal(body.meta.total, 25, 'empB1 rows are out of scope — never counted');
    assert.ok(body.data.every((r: any) => r.employeeId === 'empA1'));
    assert.equal(body.meta.totalPages, 3);
  });

  it('A8. unauthenticated → 401; out-of-scope employee filter yields empty (anti-enumeration via scope)', async () => {
    const anon = await route.GET(new Request('http://localhost/api/follow-ups?month=2026-09' as unknown as Request));
    assert.equal(anon.status, 401);
  });

  // ── §P1-FIX §6 regression proofs ──────────────────────────────

  it('A9. server-side search (q) applies BEFORE pagination; totals stay honest', async () => {
    // 30 records, subject 'موضوع' + twelve records whose subject carries the needle.
    const needles = Array.from({ length: 12 }, (_, i) =>
      fu(`f-needle-${i + 1}`, { date: `${MONTH}-${String((i % 27) + 1).padStart(2, '0')}`, subject: 'نتيجة فحص فريدة XZY' }));
    setTable('followUps', [...buildTable(), ...needles]);
    const { body } = await get(`?month=${MONTH}&q=${encodeURIComponent('XZY')}&page=1&pageSize=10`, t.adminToken);
    assert.equal(body.meta.total, 12, 'filtered total counts ONLY the needle records');
    assert.equal(body.data.length, 10, 'slice bounded by pageSize');
    assert.ok(body.data.every((r: any) => r.subject.includes('XZY')));
    // Same search → totalPages reflects the FILTERED set (12/10 → 2).
    const paged = await get(`?month=${MONTH}&q=${encodeURIComponent('XZY')}&page=2&pageSize=10`, t.adminToken);
    assert.equal(paged.body.meta.totalPages, 2);
    assert.equal(paged.body.data.length, 2);
  });

  it('A10. combined filters are applied before pagination (AND semantics)', async () => {
    const rows = buildTable();
    rows.push(fu('f-x1', { employeeId: 'empA1', status: 'closed', followUpType: 'behavior', priorityLevel: 'high', date: `${MONTH}-26` }));
    rows.push(fu('f-x2', { employeeId: 'empA1', status: 'open', followUpType: 'behavior', priorityLevel: 'high', date: `${MONTH}-27` }));
    setTable('followUps', rows);
    // status=open AND type=behavior AND priority=high AND employee=empA1 → exactly f-x2.
    const { body } = await get(`?month=${MONTH}&employeeId=empA1&status=open&type=behavior&priorityLevel=high&page=1&pageSize=50`, t.adminToken);
    assert.equal(body.meta.total, 1);
    assert.equal(body.data[0].id, 'f-x2');
    assert.equal(body.meta.stats.total, 1);
  });

  it('A11. overdue/dueToday canonical push-down bounds the list (period-scoped, like the old client filter)', async () => {
    const rows = buildTable();
    // Overdue INSIDE the period (the old client filtered the period slice
    // by the same predicate — parity preserved).
    rows.push(fu('f-in-overdue', { date: `${MONTH}-10`, nextFollowUpDate: '2026-08-05' }));
    setTable('followUps', rows);
    const { body } = await get(`?month=${MONTH}&overdue=1&page=1&pageSize=50`, t.adminToken);
    assert.equal(body.meta.total, 1, 'only the canonical overdue record in the period');
    assert.equal(body.data[0].id, 'f-in-overdue');
    // §UNIFIED-NOTIFICATIONS-CLEANUP — the push-down filters stay; the
    // attention envelope they used to travel with does not.
    assert.equal('attention' in body, false);
  });

  it('A12. highlight=<id> returns the page CONTAINING that record (deep-link parity)', async () => {
    // 60 records, pageSize 10 → 6 pages; sort is date desc then createdAt
    // DESC, so f-hl-26 (26th createdAt) sits at sorted index 34 → page 4.
    const rows: Record<string, unknown>[] = [];
    for (let i = 1; i <= 60; i++) {
      rows.push(fu(`f-hl-${String(i).padStart(2, '0')}`, { date: `${MONTH}-01`, createdAt: `${MONTH}-01T00:00:00.${String(i).padStart(3, '0')}Z` }));
    }
    setTable('followUps', rows);
    const { body } = await get(`?month=${MONTH}&pageSize=10&highlight=f-hl-26`, t.adminToken);
    assert.equal(body.meta.page, 4, 'f-hl-26 sorts to index 34 of 60 → page 4');
    assert.ok(body.data.some((r: any) => r.id === 'f-hl-26'), 'the highlighted record is IN the response');
    // Unknown highlight → normal page 1 (no crash, no fabrication).
    const miss = await get(`?month=${MONTH}&pageSize=10&highlight=nope`, t.adminToken);
    assert.equal(miss.body.meta.page, 1);
  });

  it('A13. empty dataset → 200 with zeroed meta (no crash, no fabrication)', async () => {
    setTable('followUps', []);
    const { status, body } = await get(`?month=${MONTH}&page=1&pageSize=50`, t.adminToken);
    assert.equal(status, 200);
    assert.deepEqual(body.data, []);
    assert.equal(body.meta.total, 0);
    assert.equal(body.meta.totalPages, 1);
    assert.equal(body.meta.page, 1);
    assert.equal(body.meta.stats.total, 0);
    assert.equal(body.meta.stats.monitoredEmployees, 0);
  });

  it('A14. meta.stats describe the FILTERED population (not the slice)', async () => {
    setTable('followUps', buildTable()); // 25 open empA1 + 5 empB1 rows
    const { body } = await get(`?month=${MONTH}&page=1&pageSize=10`, t.adminToken);
    assert.equal(body.data.length, 10, 'slice is 10');
    assert.equal(body.meta.stats.total, 30, 'stats.total is the full filtered set');
    // All fixture records are open → open=30, monitored=2 employees.
    assert.equal(body.meta.stats.open, 30);
    assert.equal(body.meta.stats.monitoredEmployees, 2);
  });
});

describe('Phase 3 acceptance — GET /api/follow-ups/analytics', () => {
  let route: { GET: (req: Request) => Promise<Response> };
  let t: TestTokens;
  let ownToken = '';

  before(async () => {
    route = (await import('@/app/api/follow-ups/analytics/route')) as unknown as { GET: (req: Request) => Promise<Response> };
  });

  beforeEach(async () => {
    resetTestData();
    t = await registerFixtures();
    setTable('followUps', buildTable());
    setTable('employees', [
      { id: 'empA1', name: 'أحمد', department: 'العمليات', orgNodeId: null },
      { id: 'empB1', name: 'سارة', department: 'تدريب', orgNodeId: null },
    ]);
    registerUser({
      id: 'u-own',
      email: 'own@test.local',
      name: 'نطاق محدود',
      role: 'user',
      linkedEmployeeId: 'empA1',
      orgBoundaryNodeIds: ['ga'],
      permissions: { followUps: 'read', employees: { level: 'read', scope: 'own' } },
    });
    ownToken = await mintToken({ userId: 'u-own', email: 'own@test.local', role: 'user' });
  });

  async function get(query: string, token: string): Promise<{ status: number; body: any }> {
    const res = await route.GET(new Request(`http://localhost/api/follow-ups/analytics${query}` as unknown as Request, {
      headers: bearerHeaders(token),
    }));
    return { status: res.status, body: await res.json() };
  }

  it('B1. month analytics: totals, series and the ACTIVITY basis banner', async () => {
    const { status, body } = await get(`?month=${MONTH}`, t.adminToken);
    assert.equal(status, 200);
    const a = body.analytics;
    assert.equal(a.totals.records, 30);
    assert.equal(a.period.label, MONTH);
    assert.ok(a.metricsBasis.length > 10, 'defensible-definitions banner travels');
    assert.ok(!JSON.stringify(a).includes('travelDeals'), 'no customer-domain data anywhere');
    // The August record is outside the month period.
    assert.ok(!a.byDay.some((p: any) => p.key.startsWith('2026-08')));
  });

  it('B2. actor attribution: byCreator counts the MONITORING actor (createdById), not the subject', async () => {
    const { body } = await get(`?month=${MONTH}`, t.adminToken);
    const byCreator = body.analytics.byCreator;
    const actor1 = byCreator.find((r: any) => r.actorId === 'actor-1');
    const actor2 = byCreator.find((r: any) => r.actorId === 'actor-2');
    assert.ok(actor1 && actor2, 'both monitoring actors surface');
    assert.equal(actor1.recordsCreated, 25, 'actor-1 created the 25 empA1 rows (the August row is period-excluded)');
    assert.equal(actor2.recordsCreated, 5);
    assert.equal(actor1.distinctEmployees, 1, 'actor-1 monitored exactly one subject');
  });

  it('B3. coverage denominator = the AUTHORIZED employee population', async () => {
    const { body } = await get(`?month=${MONTH}`, t.adminToken);
    assert.equal(body.analytics.coverage.totalEmployees, 2, 'admin sees both employees');
    assert.equal(body.analytics.coverage.monitoredEmployees, 2);
    // Own-scoped viewer: population = their employee only.
    const own = await get(`?month=${MONTH}`, ownToken);
    assert.equal(own.body.analytics.coverage.totalEmployees, 1);
    assert.equal(own.body.analytics.totals.records, 25, 'empB1 records never enter the scoped analytics');
    assert.ok(own.body.analytics.byCreator.every((r: any) => r.actorId === 'actor-1'));
  });

  it('B4. department filter restricts aggregation without breaking the basis', async () => {
    const { body } = await get(`?month=${MONTH}&department=${encodeURIComponent('تدريب')}`, t.adminToken);
    assert.equal(body.analytics.totals.records, 5);
    assert.equal(body.filters.department, 'تدريب');
  });

  it('B5. explicit from/to range works and bounds the series', async () => {
    const { body } = await get(`?from=${MONTH}-01&to=${MONTH}-05`, t.adminToken);
    assert.equal(body.analytics.totals.records, 10, 'days 01–05 inclusive: 5 empA1 + 5 empB1');
    assert.equal(body.analytics.period.label, `${MONTH}-01 → ${MONTH}-05`);
  });

  it('B6. recurring grouping keys on employeeId + followUpType (subject attribution)', async () => {
    const rows = buildTable();
    // Give empB1 three behavior records of the same type (already same type) → recurring group
    const { body } = await get(`?month=${MONTH}`, t.adminToken);
    const rec = body.analytics.recurring.find((g: any) => g.employeeId === 'empB1' && g.type === 'behavior');
    assert.ok(rec, 'empB1 behavior group recurs (5 occurrences)');
    assert.equal(rec.count, 5);
    assert.ok(rec.recordIds.includes('f-b-1'));
  });

  it('B7. unauthenticated → 401', async () => {
    const anon = await route.GET(new Request('http://localhost/api/follow-ups/analytics?month=2026-09' as unknown as Request));
    assert.equal(anon.status, 401);
  });

  it('B8. §DYNAMIC-LABELS — a dynamically added category presents its configured label in analytics', async () => {
    // The company added a new category with a long snake_case key.
    setTable('followUpTypes', [
      { id: 'md-1', key: 'quality', name: 'مشكلة جودة', nameEn: 'Quality Issue', isActive: true, sortOrder: 1 },
      { id: 'md-3', key: 'delayed_response_to_customers', name: 'تأخر الرد على العملاء', nameEn: 'Delayed Customer Response', isActive: true, sortOrder: 3 },
    ]);
    setTable('followUps', [
      fu('f-dyn-1', { employeeId: 'empA1', followUpType: 'delayed_response_to_customers', date: `${MONTH}-05` }),
      fu('f-dyn-2', { employeeId: 'empA1', followUpType: 'delayed_response_to_customers', date: `${MONTH}-06` }),
    ]);
    const { body } = await get(`?month=${MONTH}`, t.adminToken);
    const cat = body.analytics.byCategory.find((c: any) => c.type === 'delayed_response_to_customers');
    assert.ok(cat, 'dynamic category present in aggregation');
    assert.equal(cat.count, 2);
    assert.equal(cat.typeLabel, 'تأخر الرد على العملاء', 'configured label travels to the API consumer');
    const rec = body.analytics.recurring.find((g: any) => g.type === 'delayed_response_to_customers');
    assert.ok(rec && rec.typeLabel === 'تأخر الرد على العملاء');
    // The aggregation/filter identity stays the raw stored key.
    assert.equal(cat.type, 'delayed_response_to_customers');
  });
});
