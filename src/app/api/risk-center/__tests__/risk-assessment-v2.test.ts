// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Route acceptance (§14 scenarios 33–37)
//
//  GET /api/risk-center        → riskAssessment (list + organizational)
//  GET /api/risk-center/trace  → riskAssessment (full evidence trace)
//  GET /api/risk-center/trend  → riskAssessment (per-frame series)
//
//  Under test:
//    • versioning: methodologyVersion + configFingerprint + frame
//      stated on every response; CURRENT vs RETROSPECTIVE labelled
//      by the frame, never by how it was selected (33/34)
//    • authorization: canonical result identical with and without
//      HR access; restricted evidence is omitted, never zeroed;
//      fail-closed 404 unchanged (35/36)
//    • consistency: the same person + frame yields the same
//      status / classification / index / confidence through the
//      list, the trace and the trend (37)
//    • degrade: an engine failure returns available:false with the
//      legacy v1 fields intact — missing is never zero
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
import {
  attendanceResult,
  followUp as followUpFixture,
  hrDeduction,
  qualityDeduction,
} from '@/lib/risk-assessment/__tests__/fixtures';

function monthKeyOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
const CUR = monthKeyOf(new Date());
/** Ascending: the last n months INCLUDING the current one. */
function monthsBack(n: number): string[] {
  const out: string[] = [];
  const now = new Date();
  for (let i = n - 1; i >= 0; i -= 1) {
    out.push(monthKeyOf(new Date(now.getFullYear(), now.getMonth() - i, 1)));
  }
  return out;
}
const ALL_MONTHS = monthsBack(10);
const PREV = monthsBack(2)[0];
const FUTURE = '2027-06';
const day = (month: string, d: number): string => `${month}-${String(d).padStart(2, '0')}`;
const displayDate = (month: string, d: number): string =>
  `${String(d).padStart(2, '0')}/${month.slice(5, 7)}/${month.slice(0, 4)}`;

function seed(): void {
  setTable('employees', [
    { id: 'empA1', name: 'أحمد', code: 'A1', department: 'العمليات', orgNodeId: null },
    { id: 'empB1', name: 'سارة', code: 'B1', department: 'تدريب', orgNodeId: null },
  ]);
  setTable('qualityDeductions', [
    qualityDeduction({ id: 'q-1', employeeId: 'empA1', date: displayDate(CUR, 8), month: CUR }),
  ]);
  setTable('hrDeductions', [
    hrDeduction({ id: 'h-1', employeeId: 'empA1', deductionDate: day(CUR, 9), month: CUR }),
  ]);
  // A non-incident follow-up: keeps the department "monitored" (§7.2)
  // without contributing an incident of its own.
  setTable('followUps', [
    followUpFixture({ id: 'fu-train', employeeId: 'empA1', date: day(CUR, 5), followUpType: 'training', department: 'العمليات' }),
  ]);
  setTable('complaints', []);
  setTable('capaCases', []);
  setTable('attendance', []);
  setTable('attendanceResults', ALL_MONTHS.flatMap((m) => [
    attendanceResult({ id: `res-A1-${m}`, employeeId: 'empA1', month: m, daily: [] }),
    attendanceResult({ id: `res-B1-${m}`, employeeId: 'empB1', month: m, daily: [] }),
  ]));
  setTable('monthSnapshots', ALL_MONTHS.map((m) => ({
    id: `snap-${m}`,
    monthKey: m,
    // The stored EmployeeScoreEntry shape (frozenScore reads `.score`).
    employeeScores: { empA1: { score: 95 }, empB1: { score: 90 } },
  })));
}

const RESTRICTED_PERMS = {
  riskCenter: 'read',
  employees: { level: 'read' as const, scope: 'own' },
  // The viewer sees the Risk Center but NOT the HR-deduction or CAPA
  // evidence sections (the Employee 360 section gate).
  employee360: { level: 'read' as const, sections: { hrDeductions: 'none' as const, capa: 'none' as const } },
};

const canonicalOf = (row: any) => ({
  status: row.status,
  classification: row.classification,
  index: row.index,
  confidence: row.confidence.level,
});

describe('risk-v2 routes — GET /api/risk-center (list)', () => {
  let route: { GET: (req: Request) => Promise<Response> };
  let t: TestTokens;
  let nohrToken = '';

  before(async () => {
    route = (await import('@/app/api/risk-center/route')) as unknown as { GET: (req: Request) => Promise<Response> };
  });

  beforeEach(async () => {
    resetTestData();
    t = await registerFixtures();
    seed();
    registerUser({
      id: 'u-nohr', email: 'nohr@test.local', name: 'بدون قسم موارد بشرية', role: 'user',
      linkedEmployeeId: 'empA1', orgBoundaryNodeIds: ['ga'],
      permissions: RESTRICTED_PERMS,
    });
    nohrToken = await mintToken({ userId: 'u-nohr', email: 'nohr@test.local', role: 'user' });
  });

  async function get(query: string, token: string): Promise<{ status: number; body: any }> {
    const res = await route.GET(new Request(`http://localhost/api/risk-center${query}` as unknown as Request, {
      headers: bearerHeaders(token),
    }));
    return { status: res.status, body: await res.json() };
  }

  it('E1. the envelope states the methodology identity and the frame explicitly (scenario 33)', async () => {
    const { status, body } = await get('', t.adminToken);
    assert.equal(status, 200);
    const v2 = body.riskAssessment;
    assert.equal(v2.available, true);
    assert.equal(v2.methodologyVersion, 'risk-v2');
    assert.match(v2.configFingerprint, /^[0-9a-f]{8}$/);
    assert.equal(v2.assessmentMode, 'CURRENT');
    assert.equal(v2.frameMonths, 3);
    assert.equal(v2.frame.to, CUR);
    assert.equal(v2.frame.months.length, 3);
    assert.deepEqual(v2.frame.months, monthsBack(3));
    // Rows + counts: one row per person; counts agree with the rows.
    assert.equal(v2.employees.length, 2);
    assert.equal(v2.summary.employees, 2);
    const byStatusSum = Object.values(v2.summary.byStatus).reduce((a: number, b: any) => a + b, 0);
    assert.equal(byStatusSum, 2);
    // Every row carries the never-zero contract: null, not 0, when unassessed.
    for (const row of v2.employees) {
      assert.ok(['ASSESSED', 'NO_IDENTIFIED_RISK', 'PENDING_VERIFICATION', 'INSUFFICIENT_DATA'].includes(row.status));
      if (row.status !== 'ASSESSED') assert.equal(row.index, null);
    }
    // The empA1 row is ASSESSED (approved deduction) and low/6 (S2 × L1).
    const a1 = v2.employees.find((r: any) => r.employeeId === 'empA1');
    assert.equal(a1.status, 'ASSESSED');
    assert.equal(a1.classification, 'low');
    assert.equal(a1.index, 6);
    // Full systematic coverage + monitored department → HIGH confidence.
    assert.equal(a1.confidence.level, 'HIGH');
    // An unrestricted viewer has no restricted sources and no notice.
    assert.deepEqual(v2.restrictedSources, []);
    assert.equal(v2.notice, null);
  });

  it('E2. retrospective month selection is labelled by the frame; a future month is refused (scenario 34)', async () => {
    const retrospective = await get(`?month=${PREV}`, t.adminToken);
    assert.equal(retrospective.body.riskAssessment.assessmentMode, 'RETROSPECTIVE');
    assert.equal(retrospective.body.riskAssessment.frame.to, PREV);
    // The v1 month-attributed basis is unaffected by the v2 frame.
    assert.equal(retrospective.body.basis, 'month');

    const future = await get(`?month=${FUTURE}`, t.adminToken);
    assert.equal(future.body.riskAssessment.available, false);
    assert.equal(future.body.riskAssessment.unavailableReason, 'INVALID_MONTH');
    assert.equal(future.body.riskAssessment.employees, null);
    assert.equal(future.body.riskAssessment.frame, null);
    // The legacy fields survive the unavailable v2 — missing is never zero.
    assert.ok(Array.isArray(future.body.employees) && future.body.employees.length > 0);
    assert.ok(future.body.summary);
  });

  it('E3. the same person + frame yields the same result through list, trace and trend (scenario 37)', async () => {
    const list = await get('', t.adminToken);
    const row = list.body.riskAssessment.employees.find((r: any) => r.employeeId === 'empA1');

    const traceRoute = (await import('@/app/api/risk-center/trace/route')) as unknown as { GET: (req: Request) => Promise<Response> };
    const traceRes = await traceRoute.GET(new Request(`http://localhost/api/risk-center/trace?employeeId=empA1` as unknown as Request, { headers: bearerHeaders(t.adminToken) }));
    const trace = await traceRes.json();
    const traceAssessment = trace.riskAssessment.assessment;
    assert.deepEqual(canonicalOf(traceAssessment), canonicalOf(row));
    assert.equal(trace.riskAssessment.employeeId, 'empA1');

    const trendRoute = (await import('@/app/api/risk-center/trend/route')) as unknown as { GET: (req: Request) => Promise<Response> };
    const trendRes = await trendRoute.GET(new Request(`http://localhost/api/risk-center/trend?months=3&employeeId=empA1` as unknown as Request, { headers: bearerHeaders(t.adminToken) }));
    const trend = await trendRes.json();
    const last = trend.riskAssessment.series[trend.riskAssessment.series.length - 1];
    assert.deepEqual(canonicalOf(last), canonicalOf(row));
  });

  it('E4. the canonical result is identical with and without HR access; HR evidence is omitted, not zeroed (scenario 35)', async () => {
    const admin = await get('', t.adminToken);
    const restricted = await get('', nohrToken);
    const adminRow = admin.body.riskAssessment.employees.find((r: any) => r.employeeId === 'empA1');
    const restrictedRow = restricted.body.riskAssessment.employees.find((r: any) => r.employeeId === 'empA1');
    assert.ok(restrictedRow, 'the scoped viewer still sees their in-scope employee');
    assert.deepEqual(canonicalOf(restrictedRow), canonicalOf(adminRow));
    assert.deepEqual(restrictedRow.confidence, adminRow.confidence);

    // The restricted viewer's response declares the restriction as a
    // viewer-level constant, with the notice.
    assert.ok(restricted.body.riskAssessment.restrictedSources.includes('hrDeduction'));
    assert.ok(restricted.body.riskAssessment.notice);
    // The canonical aggregates keep their meaning — the HR-sourced
    // dimension is NOT stripped from the classification for admin.
    assert.ok(adminRow.dimensions.some((d: any) => d.classification !== null));

    // The org view is projected too: no HR-sourced-only leak.
    for (const group of restricted.body.riskAssessment.organizationalRisk.processView) {
      assert.ok(!group.sources.includes('hrDeduction'));
    }
  });

  it('E5. an engine failure degrades to available:false while the legacy fields survive', async () => {
    const originalGetAll = dbStubs.getAll;
    dbStubs.getAll = async (table: string) => {
      if (table === 'employees') throw new Error('simulated read failure');
      return originalGetAll(table);
    };
    try {
      const { status, body } = await get('', t.adminToken);
      assert.equal(status, 200);
      assert.equal(body.riskAssessment.available, false);
      assert.equal(body.riskAssessment.unavailableReason, 'ENGINE_UNAVAILABLE');
      assert.equal(body.riskAssessment.employees, null);
      // v1 intact.
      assert.ok(Array.isArray(body.employees) && body.employees.length > 0);
      assert.ok(body.summary && typeof body.summary.totalEmployees === 'number');
    } finally {
      dbStubs.getAll = originalGetAll;
    }
  });
});

describe('risk-v2 routes — GET /api/risk-center/trace', () => {
  let route: { GET: (req: Request) => Promise<Response> };
  let t: TestTokens;
  let nohrToken = '';

  before(async () => {
    route = (await import('@/app/api/risk-center/trace/route')) as unknown as { GET: (req: Request) => Promise<Response> };
  });

  beforeEach(async () => {
    resetTestData();
    t = await registerFixtures();
    seed();
    registerUser({
      id: 'u-nohr', email: 'nohr@test.local', name: 'بدون قسم موارد بشرية', role: 'user',
      linkedEmployeeId: 'empA1', orgBoundaryNodeIds: ['ga'],
      permissions: RESTRICTED_PERMS,
    });
    nohrToken = await mintToken({ userId: 'u-nohr', email: 'nohr@test.local', role: 'user' });
  });

  async function get(query: string, token: string): Promise<{ status: number; body: any }> {
    const res = await route.GET(new Request(`http://localhost/api/risk-center/trace${query}` as unknown as Request, {
      headers: bearerHeaders(token),
    }));
    return { status: res.status, body: await res.json() };
  }

  it('F1. the evidence trace lists exactly the incidents behind the score, with their members', async () => {
    const { status, body } = await get('?employeeId=empA1', t.adminToken);
    assert.equal(status, 200);
    const v2 = body.riskAssessment;
    assert.equal(v2.available, true);
    assert.equal(v2.assessment.status, 'ASSESSED');

    const included = v2.evidence.included;
    assert.equal(included.length, 2, 'one incident per source record (quality deduction + HR deduction)');
    const categories = included.map((i: any) => i.category).sort();
    assert.deepEqual(categories, ['policy_violation', 'quality_issue']);
    for (const incident of included) {
      assert.equal(incident.weight, 1);
      assert.equal(incident.responsibility, 'EMPLOYEE_RESPONSIBLE');
      assert.ok(incident.members.length >= 1);
    }
    // No organizational attribution and no pending records for this person.
    assert.deepEqual(v2.evidence.organizational, []);
    assert.deepEqual(v2.evidence.pending, []);

    // Record summaries carry exactly the traced ids — nothing else.
    const qIds = v2.records.qualityDeductions.map((r: any) => r.id).sort();
    const hIds = v2.records.hrDeductions.map((r: any) => r.id).sort();
    assert.deepEqual(qIds, ['q-1']);
    assert.deepEqual(hIds, ['h-1']);
    // Summaries are projection-only (no free-form payloads).
    const q = v2.records.qualityDeductions[0];
    assert.ok('type' in q && 'approvalStatus' in q && !('evidence' in q));
  });

  it('F2. a viewer without the HR section sees the same classification without the HR evidence', async () => {
    const admin = await get('?employeeId=empA1', t.adminToken);
    const restricted = await get('?employeeId=empA1', nohrToken);
    assert.deepEqual(
      canonicalOf(restricted.body.riskAssessment.assessment),
      canonicalOf(admin.body.riskAssessment.assessment),
    );

    // The HR incident disappears from the visible evidence — omitted,
    // never zeroed — while the quality incident stays.
    const included = restricted.body.riskAssessment.evidence.included;
    assert.equal(included.length, 1);
    assert.equal(included[0].category, 'quality_issue');
    for (const incident of included) {
      for (const member of incident.members) {
        assert.notEqual(member.source, 'hrDeduction');
        assert.notEqual(member.source, 'capa');
      }
    }
    assert.deepEqual(restricted.body.riskAssessment.records.hrDeductions, []);
    assert.equal(restricted.body.riskAssessment.records.qualityDeductions.length, 1);
  });

  it('F3. an invalid future month is refused with an explicit reason and the v1 trace survives', async () => {
    const { status, body } = await get(`?employeeId=empA1&month=${FUTURE}`, t.adminToken);
    assert.equal(status, 200);
    assert.equal(body.riskAssessment.available, false);
    assert.equal(body.riskAssessment.unavailableReason, 'INVALID_MONTH');
    // v1 trace fields still present.
    assert.ok(body.basis && Array.isArray(body.records.followUps));
  });
});

describe('risk-v2 routes — GET /api/risk-center/trend', () => {
  let route: { GET: (req: Request) => Promise<Response> };
  let t: TestTokens;
  let nohrToken = '';

  before(async () => {
    route = (await import('@/app/api/risk-center/trend/route')) as unknown as { GET: (req: Request) => Promise<Response> };
  });

  beforeEach(async () => {
    resetTestData();
    t = await registerFixtures();
    seed();
    registerUser({
      id: 'u-nohr', email: 'nohr@test.local', name: 'بدون قسم موارد بشرية', role: 'user',
      linkedEmployeeId: 'empA1', orgBoundaryNodeIds: ['ga'],
      permissions: RESTRICTED_PERMS,
    });
    nohrToken = await mintToken({ userId: 'u-nohr', email: 'nohr@test.local', role: 'user' });
  });

  async function get(query: string, token: string): Promise<{ status: number; body: any }> {
    const res = await route.GET(new Request(`http://localhost/api/risk-center/trend${query}` as unknown as Request, {
      headers: bearerHeaders(token),
    }));
    return { status: res.status, body: await res.json() };
  }

  it('G1. per-frame series: the current frame is CURRENT, earlier frames are labelled reconstructions (§8)', async () => {
    const { status, body } = await get('?months=3&employeeId=empA1', t.adminToken);
    assert.equal(status, 200);
    const v2 = body.riskAssessment;
    assert.equal(v2.available, true);
    assert.equal(v2.mode, 'employee');
    assert.equal(v2.months.length, 3);
    assert.equal(v2.series.length, 3);
    // Frames are ascending and 3 months long, ending at each month.
    assert.deepEqual(v2.months, monthsBack(3));
    for (const point of v2.series) {
      assert.equal(point.frame.months.length, 3);
      assert.equal(point.frame.to, point.monthKey);
    }
    assert.equal(v2.series[v2.series.length - 1].assessmentMode, 'CURRENT');
    assert.equal(v2.series[0].assessmentMode, 'RETROSPECTIVE');
  });

  it('G2. comparable frames give a direction; the population series is counts, never an average', async () => {
    const employee = await get('?months=3&employeeId=empA1', t.adminToken);
    const comparisons = employee.body.riskAssessment.comparisons;
    assert.ok(comparisons.vsFirst, 'three comparable frames → a comparison exists');
    assert.equal(comparisons.vsFirst.comparable, true);
    assert.ok(['improving', 'deteriorating', 'stable'].includes(comparisons.vsFirst.direction));
    assert.equal(comparisons.vsFirst.reason, null);
    assert.equal(comparisons.vsFirst.fromMonthKey, monthsBack(3)[0]);
    assert.equal(comparisons.vsFirst.toMonthKey, CUR);
    // The deduction exists only in the current frame → no identified
    // risk before it ranks BELOW the assessed frame (§6.10).
    assert.equal(comparisons.vsFirst.direction, 'deteriorating');

    const org = await get('?months=3', t.adminToken);
    assert.equal(org.body.riskAssessment.mode, 'organization');
    for (const point of org.body.riskAssessment.series) {
      const sum = Object.values(point.byStatus).reduce((a: number, b: any) => a + b, 0);
      assert.equal(sum, point.employees);
      const classSum = Object.values(point.byClassification).reduce((a: number, b: any) => a + b, 0);
      assert.ok(classSum <= point.byStatus.ASSESSED, 'classification counts over ASSESSED only');
    }
    // No fabricated aggregate comparison.
    assert.equal(org.body.riskAssessment.comparisons, null);
  });

  it('G3. fail-closed 404 for an out-of-scope employee — identical body for missing (scenario 36)', async () => {
    const out = await get('?months=3&employeeId=empB1', nohrToken);
    assert.equal(out.status, 404);
    const missing = await get('?months=3&employeeId=nope', nohrToken);
    assert.equal(missing.status, 404);
    assert.deepEqual(out.body, missing.body);
  });
});
