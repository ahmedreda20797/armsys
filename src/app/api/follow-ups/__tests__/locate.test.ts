// ══════════════════════════════════════════════════════════════
//  §UNIFIED-NOTIFICATIONS-FINAL · Improvement 3
//  Cross-month Daily Follow-up deep links
//
//  Covers (route — REAL handler over the m01 in-memory db, real JWTs):
//    • current-month / previous-month / previous-year records resolve
//    • invalid and missing dates resolve to month:null
//    • out-of-scope and unknown records are indistinguishable
//      `found:false` with NO fields (anti-enumeration)
//    • 401 / 403 gates
//  Covers (planner — pure):
//    • month adoption (different month) and no-adoption (same month)
//    • ONLY the filters that actually block the record are cleared
//      (status/type/priority/department/q via the server's own field
//      comparisons; overdue/dueToday via the CANONICAL predicates)
//    • a custom date range is cleared ONLY when it blocks the record
//      (a range overrides the month in the list request)
//    • compatible filters are preserved
//    • unresolvable answers never produce a plan
//  Covers (static contracts):
//    • the page wires ONE locate attempt per intent (no loops)
//    • Home's queue rows pass the record's month
//    • the 50-record pagination contract and the removed payloads stay
//      untouched (regression protection)
// ══════════════════════════════════════════════════════════════

import '../../../../lib/__tests__/m01-test-support';
import { describe, it, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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
import {
  planFollowUpsLocateAdoption,
  recordSurvivesFollowUpsFilters,
  type FollowUpsActiveFilters,
  type FollowUpsLocateResponse,
  type FollowUpsActiveRange,
} from '@/lib/followups-locate';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..', '..');
const src = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
const codeOf = (rel: string) => src(rel).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

// withEmployee's internal closure reaches the REAL Firebase loader —
// swap the export for an in-memory equivalent (same pattern as the
// other follow-ups route test files) so the regression GET stays offline.
dbStubs.withEmployee = async (records: Array<Record<string, any>>) => {
  const empRows = (await dbStubs.getAll('employees')) as Array<Record<string, any>>;
  const empMap = new Map(empRows.map((e) => [e.id, e]));
  return records.map((r) => ({
    ...r,
    employeeName: empMap.get(r.employeeId)?.name || 'غير معروف',
    employeeDepartment: empMap.get(r.employeeId)?.department || null,
  }));
};
dbStubs.getEmployeeMap = async () => {
  const empRows = (await dbStubs.getAll('employees')) as Array<Record<string, any>>;
  return new Map(empRows.map((e) => [e.id, e]));
};

const NO_FILTERS: FollowUpsActiveFilters = {
  status: 'all', type: 'all', priority: 'all', department: 'all', q: '', overdue: false, dueToday: false,
};
const NO_RANGE: FollowUpsActiveRange | null = null;

function fu(id: string, over: Record<string, unknown>): Record<string, unknown> {
  return {
    id,
    employeeId: 'empA1',
    employeeName: 'أحمد',
    date: '2026-11-05',
    followUpType: 'quality',
    subject: 'موضوع المتابعة',
    detailedDescription: 'وصف تفصيلي',
    status: 'open',
    priorityLevel: 'medium',
    department: 'العمليات',
    createdAt: '2026-11-01T08:00:00.000Z',
    nextFollowUpDate: null,
    ...over,
  };
}

// ══════════════════════════════════════════════════════════════
//  ROUTE — GET /api/follow-ups/locate
// ══════════════════════════════════════════════════════════════

describe('Improvement 3 — GET /api/follow-ups/locate (period resolution)', () => {
  let route: { GET: (req: Request) => Promise<Response> };
  let t: TestTokens;
  let ownToken = '';

  before(async () => {
    route = (await import('@/app/api/follow-ups/locate/route')) as unknown as { GET: (req: Request) => Promise<Response> };
  });

  beforeEach(async () => {
    resetTestData();
    t = await registerFixtures();
    setTable('followUps', [
      fu('f-current', { date: '2026-11-05' }),
      // Previous month AND previous year — both must resolve exactly.
      fu('f-prev-month', { date: '2026-10-21', status: 'under_follow_up' }),
      fu('f-prev-year', { date: '2025-02-10' }),
      // Out-of-scope record (belongs to empB1).
      fu('f-foreign', { employeeId: 'empB1', employeeName: 'سارة', date: '2026-09-01' }),
      // Broken dates.
      fu('f-bad-date', { date: 'garbage' }),
      fu('f-impossible', { date: '2026-13-45' }),
      fu('f-no-date', { date: null }),
    ]);
    setTable('employees', [
      { id: 'empA1', name: 'أحمد', department: 'العمليات', orgNodeId: null },
      { id: 'empB1', name: 'سارة', department: 'تدريب', orgNodeId: null },
    ]);
    registerUser({
      id: 'u-own', email: 'own@test.local', name: 'نطاق محدود', role: 'user',
      linkedEmployeeId: 'empA1', orgBoundaryNodeIds: ['ga'],
      permissions: { followUps: 'read', employees: { level: 'read', scope: 'own' } },
    });
    ownToken = await mintToken({ userId: 'u-own', email: 'own@test.local', role: 'user' });
  });

  const get = async (id: string, token?: string) => {
    const res = await route.GET(new Request(`http://localhost/api/follow-ups/locate?id=${encodeURIComponent(id)}` as unknown as Request, {
      headers: bearerHeaders(token),
    }));
    return { status: res.status, body: (await res.json()) as FollowUpsLocateResponse };
  };

  it('a CURRENT-month record resolves its month + the filter-relevant fields', async () => {
    const { status, body } = await get('f-current', t.adminToken);
    assert.equal(status, 200);
    assert.equal(body.found, true);
    assert.equal(body.month, '2026-11');
    assert.equal(body.record?.status, 'open');
    assert.equal(body.record?.followUpType, 'quality');
    assert.equal(body.record?.employeeId, 'empA1');
    assert.equal(body.record?.subject, 'موضوع المتابعة');
  });

  it('a PREVIOUS-MONTH record resolves its own month (not the current one)', async () => {
    const { body } = await get('f-prev-month', t.adminToken);
    assert.equal(body.found, true);
    assert.equal(body.month, '2026-10');
    assert.equal(body.record?.status, 'under_follow_up');
  });

  it('a PREVIOUS-YEAR record resolves across the year boundary', async () => {
    const { body } = await get('f-prev-year', t.adminToken);
    assert.equal(body.found, true);
    assert.equal(body.month, '2025-02');
  });

  it('an INVALID date resolves found:true with month:null (the client gives up rather than guess)', async () => {
    for (const id of ['f-bad-date', 'f-impossible', 'f-no-date']) {
      const { body } = await get(id, t.adminToken);
      assert.equal(body.found, true, id);
      assert.equal(body.month, null, `${id}: unusable date must not fabricate a month`);
    }
  });

  it('an OUT-OF-SCOPE record is found:false with NO fields (anti-enumeration, same as unknown)', async () => {
    const foreign = await get('f-foreign', ownToken);
    assert.equal(foreign.status, 200);
    assert.equal(foreign.body.found, false);
    assert.equal(foreign.body.month, undefined);
    assert.equal(foreign.body.record, undefined);
    const unknown = await get('f-does-not-exist', ownToken);
    assert.equal(unknown.body.found, false);
    // The two answers are indistinguishable in shape.
    assert.deepEqual(
      Object.keys(foreign.body).sort(),
      Object.keys(unknown.body).sort(),
    );
  });

  it('an ADMIN sees every record (scope fast path); the scoped viewer sees only theirs', async () => {
    const admin = await get('f-foreign', t.adminToken);
    assert.equal(admin.body.found, true);
    assert.equal(admin.body.month, '2026-09');
    const own = await get('f-current', ownToken);
    assert.equal(own.body.found, true);
    assert.equal(own.body.record?.employeeId, 'empA1');
  });

  it('unauthenticated -> 401; a viewer without followUps view -> 403', async () => {
    const anon = await route.GET(new Request('http://localhost/api/follow-ups/locate?id=f-current' as unknown as Request));
    assert.equal(anon.status, 401);
    registerUser({
      id: 'u-nofu', email: 'nofu@test.local', name: 'بدون صلاحية', role: 'user',
      permissions: { followUps: 'none' },
    });
    const noFuToken = await mintToken({ userId: 'u-nofu', email: 'nofu@test.local', role: 'user' });
    const denied = await get('f-current', noFuToken);
    assert.equal(denied.status, 403);
  });

  it('a missing/blank id answers found:false without crashing', async () => {
    const blank = await get('', t.adminToken);
    assert.equal(blank.status, 200);
    assert.equal(blank.body.found, false);
  });

  it('REGRESSION — the list route still ships NO attention envelope (the cleanup holds)', async () => {
    const list = (await import('@/app/api/follow-ups/route')) as unknown as { GET: (req: Request) => Promise<Response> };
    const res = await list.GET(new Request('http://localhost/api/follow-ups?page=1&pageSize=50' as unknown as Request, {
      headers: bearerHeaders(t.adminToken),
    }));
    const body = await res.json();
    assert.equal('attention' in body, false);
    assert.ok(body.data.length <= 50, 'the 50-record cap still binds');
    assert.ok(body.meta?.totalPages !== undefined, 'pagination meta intact');
  });
});

// ══════════════════════════════════════════════════════════════
//  END-TO-END SEQUENCE — the exact request chain the page performs,
//  against the REAL routes. Each step feeds the next exactly as the
//  component does (list → containing-page locate → period resolve →
//  planner → list → containing-page locate → list).
// ══════════════════════════════════════════════════════════════

describe('Improvement 3 — END-TO-END: a cross-month record becomes visible (real routes)', () => {
  const TARGET_MONTH = '2025-02';
  const now = new Date();
  const CUR = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const list = async (query: string, token: string): Promise<any> => {
    const r = (await import('@/app/api/follow-ups/route')) as unknown as { GET: (req: Request) => Promise<Response> };
    const res = await r.GET(new Request(`http://localhost/api/follow-ups${query}` as unknown as Request, { headers: bearerHeaders(token) }));
    return res.json();
  };
  const locate = async (id: string, token: string): Promise<FollowUpsLocateResponse> => {
    const r = (await import('@/app/api/follow-ups/locate/route')) as unknown as { GET: (req: Request) => Promise<Response> };
    const res = await r.GET(new Request(`http://localhost/api/follow-ups/locate?id=${encodeURIComponent(id)}` as unknown as Request, { headers: bearerHeaders(token) }));
    return res.json();
  };

  let t: TestTokens;

  /** 60 same-date records in the target month: sorted date desc then createdAt desc,
   *  so the record with the Nth createdAt sits at sorted index 60 − N. */
  function seedTargetMonth(targetStatus: string, targetEmployeeId = 'empA1'): void {
    const rows: Record<string, unknown>[] = [];
    for (let i = 1; i <= 60; i++) {
      rows.push(fu(`tgt-${String(i).padStart(2, '0')}`, {
        date: `${TARGET_MONTH}-15`,
        status: i === 26 ? targetStatus : 'open',
        createdAt: `${TARGET_MONTH}-15T00:00:00.${String(i).padStart(3, '0')}Z`,
        ...(i === 26 ? { employeeId: targetEmployeeId, employeeName: targetEmployeeId === 'empB1' ? 'سارة' : 'أحمد' } : {}),
      }));
    }
    rows.push(fu('cur-1', { date: `${CUR}-05` }), fu('cur-2', { date: `${CUR}-06` }));
    setTable('followUps', rows);
  }

  beforeEach(async () => {
    resetTestData();
    t = await registerFixtures();
    setTable('employees', [
      { id: 'empA1', name: 'أحمد', department: 'العمليات', orgNodeId: null },
      { id: 'empB1', name: 'سارة', department: 'تدريب', orgNodeId: null },
    ]);
  });

  it('cross-month + a filter that hides the record: the period is adopted, ONLY that filter cleared, the right page opens', async () => {
    seedTargetMonth('resolved');
    const token = t.adminToken;

    // (1) Arrival: the page opens on the CURRENT month with a restored
    //     status=open filter; its containing-page locate cannot find it.
    const arrival = await list(`?month=${CUR}&page=1&pageSize=10&status=open&highlight=tgt-26`, token);
    assert.equal(arrival.meta.month, CUR, 'still the requested month (the list route is period-bounded)');
    assert.ok(!arrival.data.some((r: any) => r.id === 'tgt-26'), 'not found cross-month');

    // (2) ONE period-resolve request.
    const answer = await locate('tgt-26', token);
    assert.equal(answer.found, true);
    assert.equal(answer.month, TARGET_MONTH);

    // (3) The planner decides the smallest change.
    const plan = planFollowUpsLocateAdoption(answer, CUR, { ...NO_FILTERS, status: 'open' }, null);
    assert.equal(plan.adoptMonth, TARGET_MONTH);
    assert.deepEqual(plan.clear, { status: true, type: false, priority: false, department: false, q: false, overdue: false, dueToday: false });

    // (4) The page re-renders on the adopted month with the blocking filter
    //     cleared (page resets to 1) — the record is deeper in the month.
    const page1 = await list(`?month=${TARGET_MONTH}&page=1&pageSize=10`, token);
    assert.equal(page1.meta.total, 60);
    assert.ok(!page1.data.some((r: any) => r.id === 'tgt-26'), 'not on page 1');

    // (5) The containing-page locate re-runs for the new period.
    const located = await list(`?month=${TARGET_MONTH}&page=1&pageSize=10&highlight=tgt-26`, token);
    assert.equal(located.meta.month, TARGET_MONTH);
    assert.equal(located.meta.page, 4, 'index 34 of 60 → page 4 (10 per page)');
    assert.ok(located.data.some((r: any) => r.id === 'tgt-26'));

    // (6) The normal list query loads that page → the record is IN the DOM.
    const final = await list(`?month=${TARGET_MONTH}&page=${located.meta.page}&pageSize=10`, token);
    assert.ok(final.data.some((r: any) => r.id === 'tgt-26'), 'VISIBLE on the adopted page');
    assert.ok(final.data.length <= 10 && page1.data.length <= 10, 'the pagination contract still binds');
  });

  it('compatible filters are PRESERVED across the month switch', async () => {
    seedTargetMonth('open');
    const token = t.adminToken;
    const answer = await locate('tgt-26', token);
    const plan = planFollowUpsLocateAdoption(answer, CUR, { ...NO_FILTERS, status: 'open', priority: 'medium' }, null);
    assert.equal(plan.adoptMonth, TARGET_MONTH);
    assert.deepEqual(Object.values(plan.clear), [false, false, false, false, false, false, false], 'nothing cleared');
    // With the filters kept, the record is still reachable in the adopted month.
    const located = await list(`?month=${TARGET_MONTH}&page=1&pageSize=10&status=open&priority=medium&highlight=tgt-26`, token);
    assert.ok(located.data.some((r: any) => r.id === 'tgt-26'));
    assert.equal(located.meta.page, 4);
  });

  it('a restored CUSTOM RANGE that excludes the record is cleared; one that holds it is kept', async () => {
    seedTargetMonth('open');
    const token = t.adminToken;
    const answer = await locate('tgt-26', token);
    // A range in the current month → does not hold the record → cleared.
    const excluding = planFollowUpsLocateAdoption(answer, CUR, NO_FILTERS, { start: `${CUR}-01`, end: `${CUR}-28` });
    assert.equal(excluding.adoptMonth, TARGET_MONTH);
    assert.equal(excluding.clearRange, true);
    // After clearing, the month request finds the record.
    const located = await list(`?month=${TARGET_MONTH}&page=1&pageSize=10&highlight=tgt-26`, token);
    assert.ok(located.data.some((r: any) => r.id === 'tgt-26'));
    // A range that DOES hold the record is preserved (and still finds it).
    const holding = planFollowUpsLocateAdoption(answer, TARGET_MONTH, NO_FILTERS, { start: `${TARGET_MONTH}-01`, end: `${TARGET_MONTH}-28` });
    assert.equal(holding.clearRange, false);
    assert.equal(holding.resolvable, false);
    const inRange = await list(`?startDate=${TARGET_MONTH}-01&endDate=${TARGET_MONTH}-28&page=1&pageSize=10&highlight=tgt-26`, token);
    assert.ok(inRange.data.some((r: any) => r.id === 'tgt-26'), 'reachable inside the kept range');
  });

  it('an out-of-scope record never moves the page (no month leak, no fabricated data)', async () => {
    // The target belongs to ANOTHER employee → outside the own-scoped viewer.
    seedTargetMonth('open', 'empB1');
    registerUser({
      id: 'u-own', email: 'own@test.local', name: 'نطاق محدود', role: 'user',
      linkedEmployeeId: 'empA1', orgBoundaryNodeIds: ['ga'],
      permissions: { followUps: 'read', employees: { level: 'read', scope: 'own' } },
    });
    const ownToken = await mintToken({ userId: 'u-own', email: 'own@test.local', role: 'user' });

    const answer = await locate('tgt-26', ownToken);
    assert.equal(answer.found, false, 'indistinguishable from unknown');
    const plan = planFollowUpsLocateAdoption(answer, CUR, NO_FILTERS, null);
    assert.equal(plan.adoptMonth, null);
    assert.equal(plan.clearRange, false);
    assert.equal(plan.resolvable, false, 'nothing to apply — the page stays where it is');

    // The same record for an admin DOES resolve (the gate is scope, not the data).
    assert.equal((await locate('tgt-26', t.adminToken)).found, true);
  });
});

// ══════════════════════════════════════════════════════════════
//  PLANNER — the client's adoption decision (pure)
// ══════════════════════════════════════════════════════════════

describe('Improvement 3 — planner: month adoption', () => {
  const record = { employeeId: 'empA1', status: 'open', subject: 'موضوع', detailedDescription: 'وصف', employeeName: 'أحمد', nextFollowUpDate: null, date: '2026-11-05' };

  it('a different month is adopted', () => {
    const plan = planFollowUpsLocateAdoption(
      { found: true, id: 'x', month: '2025-02', record },
      '2026-11',
      NO_FILTERS,
      NO_RANGE,
    );
    assert.equal(plan.adoptMonth, '2025-02');
    assert.equal(plan.resolvable, true);
    assert.deepEqual(plan.clear, { status: false, type: false, priority: false, department: false, q: false, overdue: false, dueToday: false }, 'compatible filters are preserved');
  });

  it('the SAME month is not re-adopted (no navigation churn)', () => {
    const plan = planFollowUpsLocateAdoption({ found: true, id: 'x', month: '2026-11', record }, '2026-11', NO_FILTERS, NO_RANGE);
    assert.equal(plan.adoptMonth, null);
    assert.equal(plan.resolvable, false, 'nothing to do — the containing-page locate should have found it');
  });

  it('an unusable month is never adopted', () => {
    for (const month of [null, undefined, 'garbage', '2026-13', '2026-1', '26-01']) {
      const plan = planFollowUpsLocateAdoption({ found: true, id: 'x', month: month as string | null, record }, '2026-11', NO_FILTERS, NO_RANGE);
      assert.equal(plan.adoptMonth, null, String(month));
      assert.equal(plan.resolvable, false, String(month));
    }
  });

  it('found:false (unknown / out-of-scope) never produces a plan', () => {
    const plan = planFollowUpsLocateAdoption({ found: false, id: 'x' }, '2026-11', NO_FILTERS, NO_RANGE);
    assert.equal(plan.adoptMonth, null);
    assert.equal(plan.resolvable, false);
    assert.deepEqual(Object.values(plan.clear), [false, false, false, false, false, false, false]);
  });
});

describe('Improvement 3 — planner: ONLY blocking filters are cleared', () => {
  const base = { employeeId: 'empA1', status: 'open', subject: 'تأخر الرد على العميل', detailedDescription: 'وصف', employeeName: 'أحمد', nextFollowUpDate: '2026-01-10', date: '2026-11-05' };

  it('a status mismatch clears the status filter and nothing else', () => {
    const clear = recordSurvivesFollowUpsFilters({ ...base, status: 'resolved' }, { ...NO_FILTERS, status: 'open' });
    assert.deepEqual(clear, { status: true, type: false, priority: false, department: false, q: false, overdue: false, dueToday: false });
  });

  it('a matching status is preserved (active record + status=open)', () => {
    const clear = recordSurvivesFollowUpsFilters({ ...base, status: 'open' }, { ...NO_FILTERS, status: 'open' });
    assert.equal(clear.status, false);
  });

  it('type, priority and department each clear independently', () => {
    const rec = { ...base, status: 'open', followUpType: 'behavior', priorityLevel: 'high', department: 'الحجوزات' };
    assert.equal(recordSurvivesFollowUpsFilters(rec, { ...NO_FILTERS, type: 'quality' }).type, true);
    assert.equal(recordSurvivesFollowUpsFilters(rec, { ...NO_FILTERS, priority: 'high' }).priority, false);
    assert.equal(recordSurvivesFollowUpsFilters(rec, { ...NO_FILTERS, department: 'الحجوزات' }).department, false);
    assert.equal(recordSurvivesFollowUpsFilters(rec, { ...NO_FILTERS, department: 'المبيعات' }).department, true);
  });

  it('search (q): a match in ANY of the server four fields preserves the filter; a miss clears it', () => {
    const filters = { ...NO_FILTERS, q: 'الرد' };
    assert.equal(recordSurvivesFollowUpsFilters(base, filters).q, false, 'subject match');
    assert.equal(recordSurvivesFollowUpsFilters({ ...base, subject: '', detailedDescription: 'الرد تجاهل' }, filters).q, false, 'description match');
    assert.equal(recordSurvivesFollowUpsFilters({ ...base, subject: '', employeeName: 'عبد الرحمن' }, { ...NO_FILTERS, q: 'الرحمن' }).q, false, 'employee-name match');
    assert.equal(recordSurvivesFollowUpsFilters({ ...base, subject: 'أخرى', detailedDescription: 'أخرى', employeeName: 'سارة' }, { ...NO_FILTERS, q: 'الرد' }).q, true, 'no field matches');
  });

  it('overdue chip: kept for a genuinely overdue record, cleared otherwise (CANONICAL predicates)', () => {
    // open + past nextFollowUpDate -> overdue -> the chip does NOT block.
    assert.equal(recordSurvivesFollowUpsFilters(base, { ...NO_FILTERS, overdue: true }).overdue, false);
    // terminal record with a past date is NOT overdue -> the chip blocks.
    const clear = recordSurvivesFollowUpsFilters({ ...base, status: 'resolved' }, { ...NO_FILTERS, overdue: true });
    assert.equal(clear.overdue, true);
    // future due date -> not overdue -> the chip blocks.
    const future = recordSurvivesFollowUpsFilters({ ...base, nextFollowUpDate: '2099-01-01' }, { ...NO_FILTERS, overdue: true });
    assert.equal(future.overdue, true);
  });

  it('due-today chip: kept when the record is actually due today, cleared otherwise', () => {
    const today = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const todayKey = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
    assert.equal(
      recordSurvivesFollowUpsFilters({ ...base, status: 'open', nextFollowUpDate: todayKey }, { ...NO_FILTERS, dueToday: true }).dueToday,
      false, 'due today -> the chip does not block',
    );
    assert.equal(
      recordSurvivesFollowUpsFilters({ ...base, status: 'open', nextFollowUpDate: '2020-01-01' }, { ...NO_FILTERS, dueToday: true }).dueToday,
      true, 'not due today -> the chip blocks',
    );
  });

  it('a combined plan: month adoption + exactly the blocking filters', () => {
    const plan = planFollowUpsLocateAdoption(
      { found: true, id: 'x', month: '2025-02', record: { ...base, status: 'resolved', followUpType: 'behavior' } },
      '2026-11',
      { status: 'open', type: 'quality', priority: 'all', department: 'all', q: '', overdue: false, dueToday: false },
      NO_RANGE,
    );
    assert.equal(plan.adoptMonth, '2025-02');
    assert.equal(plan.clear.status, true);
    assert.equal(plan.clear.type, true);
    assert.equal(plan.clear.q, false);
    assert.equal(plan.clear.priority, false);
    assert.equal(plan.clear.department, false);
    assert.equal(plan.clear.overdue, false);
    assert.equal(plan.clear.dueToday, false);
    assert.equal(plan.resolvable, true);
  });

  it('the plan is idempotent (applying it twice changes nothing the second time)', () => {
    const locate = { found: true, id: 'x', month: '2025-02', record: { ...base, status: 'resolved' } };
    const filters = { ...NO_FILTERS, status: 'open' };
    const first = planFollowUpsLocateAdoption(locate, '2026-11', filters, NO_RANGE);
    const after = planFollowUpsLocateAdoption(locate, first.adoptMonth ?? '2026-11', { ...filters, status: 'all' }, NO_RANGE);
    assert.equal(after.adoptMonth, null, 'month already adopted');
    assert.equal(after.clear.status, false, 'filter already cleared');
    assert.equal(after.resolvable, false, 'second application is a no-op');
  });
});

describe('Improvement 3 — planner: custom date range is cleared only when it blocks the record', () => {
  const base = { employeeId: 'empA1', status: 'open', subject: 'تأخر الرد على العميل', detailedDescription: 'وصف', employeeName: 'أحمد', nextFollowUpDate: '2026-01-10', date: '2026-11-05' };

  it('a custom range that DOES contain the record is PRESERVED (never cleared blindly)', () => {
    const plan = planFollowUpsLocateAdoption(
      { found: true, id: 'x', month: '2026-11', record: { ...base, date: '2026-11-05' } },
      '2026-11',
      NO_FILTERS,
      { start: '2026-11-01', end: '2026-11-10' },
    );
    assert.equal(plan.adoptMonth, null);
    assert.equal(plan.clearRange, false);
    assert.equal(plan.resolvable, false);
  });

  it('a custom range that does NOT hold the record IS cleared (it would override the month)', () => {
    const plan = planFollowUpsLocateAdoption(
      { found: true, id: 'x', month: '2026-11', record: { ...base, date: '2026-11-05' } },
      '2026-11',
      NO_FILTERS,
      { start: '2026-11-01', end: '2026-11-04' },
    );
    assert.equal(plan.adoptMonth, null);
    assert.equal(plan.clearRange, true, 'a range that excludes the record is cleared');
    const plan2 = planFollowUpsLocateAdoption(
      { found: true, id: 'x', month: '2026-11', record: { ...base, date: '2026-11-05' } },
      '2026-11',
      NO_FILTERS,
      { start: '2026-11-11', end: '2026-11-20' },
    );
    assert.equal(plan2.clearRange, true, 'a range after the record is cleared');
  });

  it('a range is cleared when a different month is adopted (the range would override it)', () => {
    const plan = planFollowUpsLocateAdoption(
      { found: true, id: 'x', month: '2025-02', record: { ...base, date: '2025-02-10', status: 'resolved' } },
      '2026-11',
      NO_FILTERS,
      { start: '2026-11-01', end: '2026-11-30' },
    );
    assert.equal(plan.adoptMonth, '2025-02');
    assert.equal(plan.clearRange, true, 'adopting a different month clears the active range');
  });

  it('an active range that DOES hold the record is kept even when no month change', () => {
    const plan = planFollowUpsLocateAdoption(
      { found: true, id: 'x', month: '2026-11', record: { ...base, date: '2026-11-05' } },
      '2026-11',
      NO_FILTERS,
      { start: '2026-11-01', end: '2026-11-10' },
    );
    assert.equal(plan.adoptMonth, null);
    assert.equal(plan.clearRange, false);
    assert.equal(plan.resolvable, false);
  });

  it('an active range WITHOUT a usable month is NOT cleared (preserve the user\'s work)', () => {
    const plan = planFollowUpsLocateAdoption(
      { found: true, id: 'x', month: null, record: { ...base, date: '2026-11-05' } },
      '2026-11',
      NO_FILTERS,
      { start: '2026-11-01', end: '2026-11-10' },
    );
    assert.equal(plan.adoptMonth, null);
    assert.equal(plan.clearRange, false, 'unusable month must not wipe the range');
    assert.equal(plan.resolvable, false);
  });

  it('a missing record date is never "in range" (safe failure)', () => {
    const plan = planFollowUpsLocateAdoption(
      { found: true, id: 'x', month: '2026-11', record: { ...base, date: null } },
      '2026-11',
      NO_FILTERS,
      { start: '2026-11-01', end: '2026-11-10' },
    );
    assert.equal(plan.clearRange, true, 'missing date -> the range is cleared');
  });
});

// ══════════════════════════════════════════════════════════════
//  STATIC CONTRACTS — page wiring + Home month seeds
// ══════════════════════════════════════════════════════════════

describe('Improvement 3 — FollowUpsPage wiring (static contracts)', () => {
  const page = src('src/components/pages/FollowUpsPage.tsx');

  it('the page uses the locate endpoint through the pure planner', () => {
    assert.match(page, /planFollowUpsLocateAdoption,\s*type FollowUpsLocateResponse,?\s*\} from '@\/lib\/followups-locate'/);
    assert.match(page, /queryFn: \(\) => apiFetch<FollowUpsLocateResponse>\(\s*`\/api\/follow-ups\/locate\?id=\$\{encodeURIComponent\(navHighlightId!\)\}`/);
  });

  it('the locate fires ONLY after the containing-page locate settled without the record', () => {
    assert.match(page, /const locateSettledWithoutRecord = Boolean\(/);
    assert.match(page, /!located\.followUps\.some\(\(item\) => item\.id === navHighlightId\),?\s*\);/);
    assert.match(page, /enabled: monthLocateReady,/);
  });

  it('ONE attempt per highlight intent — a STATE guard (never a ref written during render)', () => {
    // A ref write survives a discarded render while its state update is
    // dropped; state is transactional with the render, so the single
    // attempt can never be silently consumed.
    assert.match(page, /const \[locateAttemptedFor, setLocateAttemptedFor\] = useState<string \| null>\(null\);/);
    assert.doesNotMatch(page, /locateAttemptedForRef/, 'no ref-based guard');
    assert.match(page, /&& locateAttemptedFor !== navHighlightId;/);
    assert.match(page, /setLocateAttemptedFor\(navHighlightId\);/);
  });

  it('the guard resets when the intent clears (the same record can be deep-linked again)', () => {
    assert.match(page, /if \(locateAttemptedFor !== null && !navHighlightId\) setLocateAttemptedFor\(null\);/);
  });

  it('the adoption is ONE state update: month + only the cleared filters (+ range)', () => {
    assert.match(page, /setFollowUpsView\(\(s\) => \(\{\s*\.\.\.s,\s*month: plan\.adoptMonth \?\? s\.month,/);
    for (const key of ['statusFilter', 'typeFilter', 'priorityFilter', 'deptFilter', 'overdueOnly', 'dueTodayOnly']) {
      assert.match(page, new RegExp(`${key}: plan\\.clear\\.[a-zA-Z]+ \\? .* : s\\.${key}`), key);
    }
    assert.match(page, /startDate: plan\.clearRange \? '' : s\.startDate,/);
    assert.match(page, /endDate: plan\.clearRange \? '' : s\.endDate,/);
    assert.match(page, /if \(plan\.clear\.q\) setSearch\(''\);/);
  });

  it('an unresolvable answer does nothing (quiet give-up, bounded by the highlight hook)', () => {
    // The adoption is guarded by `if (plan.adoptMonth || plan.clearRange || Object.values(plan.clear).some(Boolean))`
    // which is exactly `plan.resolvable`. An unresolvable answer just falls through.
    assert.match(page, /if \(plan\.adoptMonth \|\| plan\.clearRange \|\| Object\.values\(plan\.clear\)\.some\(Boolean\)\)/, 'adoption only runs when there is something to do');
    assert.match(page, /useRecordHighlight\(\);/);
  });

  it('the pre-existing containing-page adoption is untouched (same-page deep links still work)', () => {
    assert.match(page, /if \(found && typeof locatedPage === 'number' && locatedPage !== page\) setPage\(locatedPage\);/);
  });

  it('no alert bar returns and the list contract is unchanged', () => {
    assert.doesNotMatch(page, /<AttentionPanel/);
    assert.doesNotMatch(page, /from '@\/components\/shared\/AttentionPanel'/);
    assert.doesNotMatch(page, /attentionOverdue|attentionDueToday/);
  });
});

describe('Improvement 3 — Home queue month seeds (static contracts)', () => {
  const home = src('src/components/pages/HomePage.tsx');
  const statsRoute = src('src/app/api/home/stats/route.ts');

  it('overdue rows deep-link WITH the record\'s month', () => {
    assert.match(
      home,
      /onClick: \(\) => navigateTo\('followUps', f\.id, f\.month \? \{ month: f\.month \} : undefined\),/,
    );
  });

  it('due-today rows keep their dueToday chip AND carry the month', () => {
    assert.match(
      home,
      /onClick: \(\) => navigateTo\('followUps', fu\.id, \{ dueToday: '1', \.\.\.\(fu\.month \? \{ month: fu\.month \} : \{\}\) \}\),/,
    );
  });

  it('the server derives the month from the record\'s canonical `date` (validated, never fabricated)', () => {
    assert.match(statsRoute, /function monthKeyOfRecordDate\(date: unknown\): string \| null/);
    assert.match(statsRoute, /\/\^\\d\{4\}-\\d\{2\}\/\.test\(date\)/, 'the day key is pattern-validated');
    assert.match(statsRoute, /date\.slice\(0, 7\) : null/, 'a usable date yields its YYYY-MM prefix');
    assert.equal((statsRoute.match(/monthKeyOfRecordDate\(f\.date\)/g) ?? []).length, 2, 'used for BOTH overdue and due-today items');
  });

  it('the OTHER deep-link sources still rely on the receiver-side locate (no month fabrication client-side)', () => {
    assert.match(home, /navigateTo\('followUps', ev\.entityId\)/, 'timeline events unchanged');
  });
});