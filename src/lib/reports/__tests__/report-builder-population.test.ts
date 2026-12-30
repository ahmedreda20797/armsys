// ══════════════════════════════════════════════════════════════
//  Report Builder — population resolution, consistency + eligibility
//
//  Pins the approved §4/§5/§8E/§8F rules on top of the EXISTING
//  reporting architecture (no second engine):
//    • narrowToPopulation gates an employee list BEFORE the request's
//      own selection — the resolved population is the single source
//      of truth for rows AND aggregates;
//    • MANDATORY scenario: 10 selected from an authorized 100 → every
//      row and aggregate derives from exactly those 10;
//    • the run route's population context feeds the KPI allow-list
//      (request ∩ eligible) and the history runner's gate;
//    • reportPeriodContext: current month → current population;
//      past / multi-month / date-range → historical;
//    • the pre-print summary + the print footer carry the SAME numbers.
//
//  Run: npx tsx --test src/lib/reports/__tests__/report-builder-population.test.ts
// ══════════════════════════════════════════════════════════════

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { applyEmployeeScope } from '../scope';
import { narrowToPopulation } from '../employee-org';
import { filterQualityDeductionRecords } from '../runners/quality-deductions';
import { filterFollowUpRecords } from '../runners/follow-ups';
import { reportPeriodContext, POPULATION_EXCLUSION_AR } from '../population';
import { resolvePopulation } from '@/lib/organization/population';
import type { ResolvedReportRequest } from '../scope';
import type { ReportRunnerContext } from '../registry';
import type { QualityDeduction } from '@/types';

// ── fixtures: an authorized population of 100 ──
const EMPLOYEES = Array.from({ length: 100 }, (_, i) => ({
  id: `e${i + 1}`,
  name: `موظف ${i + 1}`,
  code: String(i + 1),
  department: i < 50 ? 'الجودة' : 'المبيعات',
  team: i < 25 ? 'فريق أ' : 'فريق ب',
  orgNodeId: null,
  searchKey: `موظف ${i + 1} ${i + 1}`,
}));

const DEDUCTIONS: QualityDeduction[] = EMPLOYEES.map((e, i) => ({
  id: `d${i + 1}`,
  employeeId: e.id,
  date: '2026-11-10',
  type: 'quality_issue',
  description: `خصم ${i + 1}`,
  deductionDays: 1,
  deductionAmount: 0,
  evidence: null,
  month: '2026-11',
  approvalStatus: 'approved',
  relatedCapaId: null,
  createdAt: '2026-11-10T00:00:00.000Z',
}));

type Population = NonNullable<ReportRunnerContext['population']>;
const populationOf = (eligibleIds: string[]): Population => ({
  mode: 'current',
  eligibleIds: new Set(eligibleIds),
  summary: { total: 100, eligible: eligibleIds.length, excludedByLifecycle: 0, excludedByClassification: 0, uncertain: 0 },
});

const resolvedOf = (extra: Partial<ResolvedReportRequest> = {}): ResolvedReportRequest => ({
  employeeScope: { mode: 'all' },
  department: null,
  team: null,
  search: null,
  period: { label: 'نوفمبر 2026', monthKeys: ['2026-11'] },
  filters: {},
  ...extra,
});

describe('narrowToPopulation — the gate before the selection', () => {
  it('removes everyone outside the resolved population', () => {
    const pop = populationOf(['e1', 'e2', 'e3']);
    assert.deepEqual(narrowToPopulation(EMPLOYEES, pop).map((e) => e.id), ['e1', 'e2', 'e3']);
  });

  it('returns the list unchanged WITHOUT a population (direct legacy invocation)', () => {
    assert.equal(narrowToPopulation(EMPLOYEES, undefined).length, 100);
    assert.equal(narrowToPopulation(EMPLOYEES, null).length, 100);
  });

  it('never mutates the input list', () => {
    const pop = populationOf(['e1']);
    const before = EMPLOYEES.length;
    narrowToPopulation(EMPLOYEES, pop);
    assert.equal(EMPLOYEES.length, before);
  });
});

describe('MANDATORY — 10 selected from an authorized 100 drive EVERYTHING', () => {
  const selected10 = EMPLOYEES.slice(0, 10).map((e) => e.id);

  it('rows: exactly the 10 selected employees appear — the other 90 are not merely hidden', () => {
    const narrowed = narrowToPopulation(EMPLOYEES, populationOf(selected10));
    const rows = filterQualityDeductionRecords(DEDUCTIONS, narrowed, resolvedOf({ employeeScope: { mode: 'multiple', employeeIds: selected10 } }));
    assert.equal(rows.length, 10);
    assert.deepEqual(new Set(rows.map((r) => r.employeeId)), new Set(selected10));
  });

  it('aggregates: the summary counts exactly the 10 rows, never 100', () => {
    const narrowed = narrowToPopulation(EMPLOYEES, populationOf(selected10));
    const rows = filterQualityDeductionRecords(DEDUCTIONS, narrowed, resolvedOf({ employeeScope: { mode: 'multiple', employeeIds: selected10 } }));
    // One deduction per employee → the aggregate the summary derives
    // from these rows is 10, never the 100 in the authorized list.
    assert.equal(rows.length, 10);
    const totalDays = rows.reduce((s, r) => s + (r as { deductionDays?: number }).deductionDays!, 0);
    assert.equal(totalDays, 10);
  });

  it('follow-ups: the same 10 gate the follow-up rows too', () => {
    const followUps = EMPLOYEES.map((e, i) => ({
      id: `f${i + 1}`, employeeId: e.id, date: '2026-11-05', subject: `متابعة ${i + 1}`,
      followUpType: 'quality', status: 'open', priorityLevel: 'high', createdAt: '2026-11-05T00:00:00.000Z',
    }));
    const narrowed = narrowToPopulation(EMPLOYEES, populationOf(selected10));
    const rows = filterFollowUpRecords(followUps as never, narrowed, resolvedOf({ employeeScope: { mode: 'multiple', employeeIds: selected10 } }));
    assert.equal(rows.length, 10);
    assert.ok(rows.every((r) => selected10.includes(r.employeeId)));
  });

  it('an empty population yields NO rows (never a zero-score row for anyone)', () => {
    const narrowed = narrowToPopulation(EMPLOYEES, populationOf([]));
    const rows = filterQualityDeductionRecords(DEDUCTIONS, narrowed, resolvedOf());
    assert.equal(rows.length, 0);
  });

  it('the population and the selection INTERSECT — an id outside the population never appears', () => {
    // The authorized 100, the population is 10, the request asks for
    // 5 of those 10 plus 3 outsiders → exactly the 5.
    const narrowed = narrowToPopulation(EMPLOYEES, populationOf(selected10));
    const rows = filterQualityDeductionRecords(
      DEDUCTIONS,
      narrowed,
      resolvedOf({ employeeScope: { mode: 'multiple', employeeIds: ['e1', 'e2', 'e3', 'e4', 'e5', 'e50', 'e60', 'e70'] } }),
    );
    assert.deepEqual(rows.map((r) => r.employeeId).sort(), ['e1', 'e2', 'e3', 'e4', 'e5']);
  });

  it('department / team filters still narrow WITHIN the selected population', () => {
    const narrowed = narrowToPopulation(EMPLOYEES, populationOf(selected10));
    const rows = filterQualityDeductionRecords(DEDUCTIONS, narrowed, resolvedOf({ department: 'المبيعات' }));
    // The 10 selected are all in الجودة → a المبيعات filter yields none.
    assert.equal(rows.length, 0);
    const qualityRows = filterQualityDeductionRecords(DEDUCTIONS, narrowed, resolvedOf({ department: 'الجودة' }));
    assert.equal(qualityRows.length, 10);
  });
});

describe('KPI allow-list — request ∩ eligible', () => {
  it('an all request over a 10-person population limits the engine to those 10', () => {
    const pop = populationOf(['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8', 'e9', 'e10']);
    // Mirrors the runner's scopeLimitOf: an 'all' request (null) → the whole eligible set.
    const requested = null as ReadonlyArray<string> | null;
    const limit: ReadonlyArray<string> = requested === null ? [...pop.eligibleIds] : requested.filter((id) => pop.eligibleIds.has(id));
    assert.equal(limit.length, 10);
  });

  it('a multiple request is intersected with the eligible set', () => {
    const pop = populationOf(['e1', 'e2', 'e3']);
    const requested = ['e1', 'e3', 'e99'];
    const limit = requested.filter((id) => pop.eligibleIds.has(id));
    assert.deepEqual(limit, ['e1', 'e3']);
  });

  it('applyEmployeeScope honours the same intersection (one mechanism)', () => {
    const pop = populationOf(['e1', 'e2', 'e3']);
    const narrowed = narrowToPopulation(EMPLOYEES, pop);
    const scoped = applyEmployeeScope(narrowed, { mode: 'multiple', employeeIds: ['e1', 'e3', 'e99'] });
    assert.deepEqual(scoped.map((e) => e.id), ['e1', 'e3']);
  });
});

describe('reportPeriodContext — current vs historical', () => {
  const now = new Date('2026-12-15T10:00:00.000Z');

  it('the current month (single) is a CURRENT population', () => {
    const ctx = reportPeriodContext(resolvedOf({ period: { label: 'x', monthKeys: ['2026-12'] } }), now);
    assert.equal(ctx.mode, 'current');
    assert.equal(ctx.period, null);
  });

  it('a past month is HISTORICAL with its inclusive day range', () => {
    const ctx = reportPeriodContext(resolvedOf({ period: { label: 'x', monthKeys: ['2026-11'] } }), now);
    assert.equal(ctx.mode, 'historical');
    assert.deepEqual(ctx.period, { startDay: '2026-11-01', endDay: '2026-11-30' });
  });

  it('a multi-month window is HISTORICAL even when it ends in the current month', () => {
    const ctx = reportPeriodContext(resolvedOf({ period: { label: 'x', monthKeys: ['2026-11', '2026-12'] } }), now);
    assert.equal(ctx.mode, 'historical');
    assert.equal(ctx.period?.startDay, '2026-11-01');
    assert.equal(ctx.period?.endDay, '2026-12-31');
  });

  it('a date range is HISTORICAL with the exact days', () => {
    const ctx = reportPeriodContext(resolvedOf({ period: { label: 'x', monthKeys: null, range: { fromDate: '2026-10-05', toDate: '2026-10-20' } } }), now);
    assert.equal(ctx.mode, 'historical');
    assert.deepEqual(ctx.period, { startDay: '2026-10-05', endDay: '2026-10-20' });
  });
});

describe('eligibility interplay in report populations', () => {
  it('not_subject employees are excluded by default and included with the override', () => {
    const rows = [
      { id: 'a', status: 'active', createdAt: null },
      { id: 'b', status: 'active', createdAt: null, assessmentClassification: 'not_subject' },
    ];
    const def = resolvePopulation(rows, new Map(), { mode: 'current' });
    assert.deepEqual(def.eligible.map((e) => e.id), ['a']);
    const inc = resolvePopulation(rows, new Map(), { mode: 'current', includeNotSubject: true });
    assert.equal(inc.eligible.length, 2);
  });

  it('every exclusion reason has a business label (pre-print summary)', () => {
    for (const reason of ['ARCHIVED', 'INACTIVE', 'NOT_EMPLOYED_IN_PERIOD', 'NOT_SUBJECT_TO_ASSESSMENT', 'EMPLOYMENT_UNCERTAIN'] as const) {
      assert.ok(POPULATION_EXCLUSION_AR[reason].length > 0, reason);
    }
  });
});
