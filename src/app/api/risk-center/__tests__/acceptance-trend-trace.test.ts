// ══════════════════════════════════════════════════════════════
//  PHASE 3 FINAL ACCEPTANCE — §3 risk flow verification
//
//  GET /api/risk-center/trend  (historical canonical risk + coverage)
//  GET /api/risk-center/trace (source-record traceability)
//
//  Under test:
//    • authorization: riskCenter:view + fail-closed 404 (same body
//      for missing and out-of-scope — anti-enumeration)
//    • canonical engine ONLY: scores match computeRisk over the same
//      month-attributed counting (no second formula)
//    • traceability: every factor count maps to real record ids that
//      exist in the scoped tables
//    • coverage honesty: a zero-follow-up month is flagged
//      monitoringGap and never presented as an improvement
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
import { computeRisk, levelForScore } from '@/lib/metrics';

function monthKeyOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
const CUR = monthKeyOf(new Date());
const PREV = monthKeyOf(new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1));
const GAP = monthKeyOf(new Date(new Date().getFullYear(), new Date().getMonth() - 2, 1));

function fu(id: string, employeeId: string, date: string, over: Record<string, unknown> = {}) {
  return {
    id, employeeId, date, followUpType: 'quality', subject: 'رصد',
    status: 'open', priorityLevel: 'medium', score: 3,
    department: 'العمليات', createdAt: `${date}T08:00:00.000Z`, nextFollowUpDate: null, ...over,
  };
}

function seed(): void {
  setTable('employees', [
    { id: 'empA1', name: 'أحمد', code: 'A1', department: 'العمليات', orgNodeId: null },
    { id: 'empB1', name: 'سارة', code: 'B1', department: 'تدريب', orgNodeId: null },
  ]);
  setTable('followUps', [
    // CURRENT month: one open + one critical for empA1
    fu('f-cur-open', 'empA1', `${CUR}-05`),
    fu('f-cur-crit', 'empA1', `${CUR}-06`, { priorityLevel: 'critical' }),
    fu('f-cur-b', 'empB1', `${CUR}-07`),
    // PREVIOUS month: fewer/weaker records → lower average
    fu('f-prev-a', 'empA1', `${PREV}-05`),
    // GAP month: NO records at all
  ]);
  setTable('qualityDeductions', [
    { id: 'q-1', employeeId: 'empA1', date: `${CUR}-08`, deductionDays: 1, status: 'approved', archived: false },
  ]);
  setTable('hrDeductions', []);
  setTable('complaints', []);
  setTable('capaCases', []);
  setTable('attendance', []);
}

/** Canonical expectation for empA1's current month (computeRisk parity).
 *  NOTE: two same-type follow-ups inside the 30-day window raise the
 *  canonical repeatedIssue factor — the expectation mirrors the route's
 *  shared counting (factors.ts), never a second formula. */
function empACurrentRisk(): number {
  return computeRisk({
    delayCount: 0, absenceCount: 0,
    qualityCount: 1,
    hrCount: 0,
    openFollowUpCount: 2,
    highPriorityFollowUpCount: 0,
    criticalFollowUpCount: 1,
    openComplaintCount: 0, repeatedIssueCount: 1,
    openCapaCount: 0, overdueCapaCount: 0, criticalCapaCount: 0, reopenedCapaCount: 0,
  }).score;
}

describe('Phase 3 acceptance — GET /api/risk-center/trend', () => {
  let route: { GET: (req: Request) => Promise<Response> };
  let t: TestTokens;
  let ownToken = '';

  before(async () => {
    route = (await import('@/app/api/risk-center/trend/route')) as unknown as { GET: (req: Request) => Promise<Response> };
  });

  beforeEach(async () => {
    resetTestData();
    t = await registerFixtures();
    seed();
    registerUser({
      id: 'u-own', email: 'own@test.local', name: 'نطاق محدود', role: 'user',
      linkedEmployeeId: 'empA1', orgBoundaryNodeIds: ['ga'],
      permissions: { riskCenter: 'read', employees: { level: 'read', scope: 'own' } },
    });
    ownToken = await mintToken({ userId: 'u-own', email: 'own@test.local', role: 'user' });
  });

  async function get(query: string, token: string): Promise<{ status: number; body: any }> {
    const res = await route.GET(new Request(`http://localhost/api/risk-center/trend${query}` as unknown as Request, {
      headers: bearerHeaders(token),
    }));
    return { status: res.status, body: await res.json() };
  }

  it('C1. unauthenticated → 401', async () => {
    const anon = await route.GET(new Request('http://localhost/api/risk-center/trend?months=3' as unknown as Request));
    assert.equal(anon.status, 401);
  });

  it('C2. per-employee trend equals the canonical computeRisk for the month (no second formula)', async () => {
    const { status, body } = await get(`?months=3&employeeId=empA1`, t.adminToken);
    assert.equal(status, 200);
    const cur = body.trend.series.find((m: any) => m.monthKey === CUR);
    assert.ok(cur, 'current month present');
    assert.equal(cur.employeesScored, 1);
    const expected = empACurrentRisk();
    assert.equal(cur.averageScore, expected, `org-of-one average === computeRisk output (${expected})`);
    assert.equal(cur.maxScore, expected);
    assert.ok(Array.isArray(cur.top) && cur.top.length >= 1);
    assert.equal(cur.sourceCounts.followUps, 2, 'only the employee\'s month records count');
  });

  it('C3. coverage honesty: zero-follow-up month is flagged monitoringGap', async () => {
    const { body } = await get('?months=3', t.adminToken);
    const gap = body.trend.series.find((m: any) => m.monthKey === GAP);
    assert.ok(gap, 'gap month inside the window');
    assert.equal(gap.monitoringGap, true);
    assert.equal(gap.sourceCounts.followUps, 0);
    assert.equal(gap.employeesScored, 0);
    assert.equal(gap.averageScore, null, 'no score fabricated for a month without records');
  });

  it('C4. months window bounds (3..24) and ascending order', async () => {
    const { body } = await get('?months=3', t.adminToken);
    assert.deepEqual(body.trend.months, [GAP, PREV, CUR]);
    const narrow = await get('?months=99', t.adminToken);
    assert.ok(narrow.body.trend.months.length <= 24, 'window clamped at 24');
  });

  it('C5. fail-closed 404 for an out-of-scope employee (anti-enumeration)', async () => {
    const out = await get(`?months=3&employeeId=empB1`, ownToken);
    assert.equal(out.status, 404);
    assert.deepEqual(out.body, { error: 'الموظف غير موجود' });
    const missing = await get(`?months=3&employeeId=nope`, ownToken);
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, out.body, 'missing and out-of-scope are indistinguishable');
  });

  it('C6. own-scoped org trend contains only the scoped population', async () => {
    const { status, body } = await get('?months=3', ownToken);
    assert.equal(status, 200);
    const cur = body.trend.series.find((m: any) => m.monthKey === CUR);
    assert.equal(cur.sourceCounts.followUps, 2, 'empB1 row excluded from scoped counts');
    assert.equal(cur.scopedEmployees, 1);
  });
});

describe('Phase 3 acceptance — GET /api/risk-center/trace', () => {
  let route: { GET: (req: Request) => Promise<Response> };
  let t: TestTokens;
  let ownToken = '';

  before(async () => {
    route = (await import('@/app/api/risk-center/trace/route')) as unknown as { GET: (req: Request) => Promise<Response> };
  });

  beforeEach(async () => {
    resetTestData();
    t = await registerFixtures();
    seed();
    registerUser({
      id: 'u-own', email: 'own@test.local', name: 'نطاق محدود', role: 'user',
      linkedEmployeeId: 'empA1', orgBoundaryNodeIds: ['ga'],
      permissions: { riskCenter: 'read', employees: { level: 'read', scope: 'own' } },
    });
    ownToken = await mintToken({ userId: 'u-own', email: 'own@test.local', role: 'user' });
  });

  async function get(query: string, token: string): Promise<{ status: number; body: any }> {
    const res = await route.GET(new Request(`http://localhost/api/risk-center/trace${query}` as unknown as Request, {
      headers: bearerHeaders(token),
    }));
    return { status: res.status, body: await res.json() };
  }

  it('D1. unauthenticated → 401; missing employeeId → 400', async () => {
    const anon = await route.GET(new Request('http://localhost/api/risk-center/trace?employeeId=empA1' as unknown as Request));
    assert.equal(anon.status, 401);
    const { status } = await get('', t.adminToken);
    assert.equal(status, 400);
  });

  it('D2. factor counts trace to REAL record ids in the scoped tables', async () => {
    const { status, body } = await get(`?employeeId=empA1&month=${CUR}`, t.adminToken);
    assert.equal(status, 200);
    // Response shape: factorRecords = the RiskFactorRecords id map;
    // risk = the canonical computeRisk result.
    const f = body.factorRecords;
    assert.ok(f, 'factorRecords present');
    assert.ok(f.openFollowUp.includes('f-cur-open'));
    assert.ok(f.openFollowUp.includes('f-cur-crit'));
    assert.ok(f.criticalFollowUp.includes('f-cur-crit'));
    assert.ok(f.quality.includes('q-1'));
    // The month attribution excludes other months' records.
    assert.ok(!f.openFollowUp.includes('f-prev-a'));
    // repeatedIssue carries BOTH contributing ids (route parity).
    assert.ok(f.repeatedIssue.includes('f-cur-open') && f.repeatedIssue.includes('f-cur-crit'));
    // Score parity with the canonical engine.
    assert.equal(body.risk.score, empACurrentRisk());
    assert.equal(body.risk.level, levelForScore(empACurrentRisk()));
  });

  it('D3. record summaries carry exactly the traced ids (no extra disclosure)', async () => {
    const { body } = await get(`?employeeId=empA1&month=${CUR}`, t.adminToken);
    const ids = body.records.followUps.map((r: any) => r.id).sort();
    assert.deepEqual(ids, ['f-cur-crit', 'f-cur-open']);
    const qids = body.records.qualityDeductions.map((r: any) => r.id);
    assert.deepEqual(qids, ['q-1']);
    // Summaries are projection-only (no free-form payloads).
    const fu = body.records.followUps[0];
    assert.ok('subject' in fu && 'status' in fu && 'typeLabel' in fu);
  });

  it('D4. month mode discloses monitoring coverage (low coverage ≠ improvement)', async () => {
    const { body } = await get(`?employeeId=empA1&month=${CUR}`, t.adminToken);
    assert.ok(body.monitoringCoverage, 'coverage object mandatory in month mode');
    assert.equal(body.monitoringCoverage.followUpsRecorded, 3, 'all scoped month records');
    assert.equal(body.monitoringCoverage.monitoredEmployees, 2);
    // Rolling mode (no month) omits it.
    const rolling = await get(`?employeeId=empA1`, t.adminToken);
    assert.equal(rolling.body.monitoringCoverage, null);
  });

  it('D5. fail-closed 404 out-of-scope (identical body for missing)', async () => {
    const out = await get(`?employeeId=empB1`, ownToken);
    assert.equal(out.status, 404);
    const missing = await get(`?employeeId=nope`, ownToken);
    assert.equal(missing.status, 404);
    assert.deepEqual(out.body, missing.body);
  });
});
