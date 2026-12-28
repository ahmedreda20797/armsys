// ══════════════════════════════════════════════════════════════
//  Executive Insights — deterministic engine tests (Phase 3 §10/§G)
//  Thresholds are test-pinned; missing data is a limitation, never
//  a negative verdict; no insight without evidence in the records.
// ══════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildExecutiveInsights,
  INSIGHT_THRESHOLDS,
  resolveRiskHeadcountRule,
  riskHeadcountFrame,
  type InsightsInput,
  type RiskHeadcountFrame,
} from '../engine';
import { RISK_CONSUMER_AUTHORITY, RISK_METHODOLOGY_VERSION, CONFIG_FINGERPRINT } from '@/lib/risk-assessment/methodology.v2';
import type { AssessEmployeeResult } from '@/lib/risk-assessment/assessment';
import type { AssessmentStatus, RiskClassification } from '@/lib/risk-assessment/types';

const NOW = new Date('2026-11-20T12:00:00Z');
const WINDOW = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'] as const;

function baseInput(overrides: Partial<InsightsInput> = {}): InsightsInput {
  return {
    windowMonths: WINDOW,
    periodLabel: 'يوليو — نوفمبر 2026',
    riskTrend: [],
    kpiSeries: [],
    followUps: [],
    observations: [],
    qualityDeductions: [],
    capaCases: [],
    now: NOW,
    ...overrides,
  };
}

const kinds = (input: InsightsInput) => input && buildExecutiveInsights(input).map((i) => i.kind);
const byKind = (input: InsightsInput, kind: string) =>
  buildExecutiveInsights(input).filter((i) => i.kind === kind);

describe('executive-insights — RISK_TREND_WORSENING', () => {
  it('fires on a rising two-month average and pins the delta', () => {
    const input = baseInput({
      riskTrend: [
        { monthKey: '2026-09', averageScore: 10, monitoredEmployees: 5, sourceCounts: { followUps: 4 } },
        { monthKey: '2026-10', averageScore: 13.5, monitoredEmployees: 5, sourceCounts: { followUps: 6 } },
      ],
    });
    const [ins] = byKind(input, 'RISK_TREND_WORSENING');
    assert.ok(ins, 'a rising average must produce an insight');
    assert.equal(ins.level, 'attention'); // below the high band (26)
    assert.ok(ins.what.includes('10'));
    assert.ok(ins.what.includes('13.5'));
    assert.ok(ins.limitations.length >= 2, 'coverage limitations are mandatory');
  });

  it('urgent level only when the latest month enters the high band', () => {
    const input = baseInput({
      riskTrend: [
        { monthKey: '2026-09', averageScore: 24, monitoredEmployees: 5, sourceCounts: { followUps: 4 } },
        { monthKey: '2026-10', averageScore: 27, monitoredEmployees: 5, sourceCounts: { followUps: 6 } },
      ],
    });
    assert.equal(byKind(input, 'RISK_TREND_WORSENING')[0]?.level, 'urgent');
  });

  it('never fires on an improving or flat trend', () => {
    const flat = baseInput({
      riskTrend: [
        { monthKey: '2026-09', averageScore: 12, monitoredEmployees: 5, sourceCounts: { followUps: 4 } },
        { monthKey: '2026-10', averageScore: 12, monitoredEmployees: 5, sourceCounts: { followUps: 4 } },
      ],
    });
    const good = baseInput({
      riskTrend: [
        { monthKey: '2026-09', averageScore: 15, monitoredEmployees: 5, sourceCounts: { followUps: 4 } },
        { monthKey: '2026-10', averageScore: 9, monitoredEmployees: 5, sourceCounts: { followUps: 4 } },
      ],
    });
    assert.deepEqual(kinds(flat).filter((k) => k === 'RISK_TREND_WORSENING'), []);
    assert.deepEqual(kinds(good).filter((k) => k === 'RISK_TREND_WORSENING'), []);
  });

  it('null months never produce a delta — only the honest gap disclosure', () => {
    const input = baseInput({
      riskTrend: [
        { monthKey: '2026-09', averageScore: null, monitoredEmployees: 0, sourceCounts: { followUps: 0 } },
        { monthKey: '2026-10', averageScore: null, monitoredEmployees: 0, sourceCounts: { followUps: 0 } },
      ],
    });
    // No worsening insight can exist (nulls never compare), but the
    // zero-record months MUST still surface as a monitoring gap.
    const all = buildExecutiveInsights(input);
    assert.deepEqual(all.filter((i) => i.kind === 'RISK_TREND_WORSENING'), []);
    assert.equal(all.filter((i) => i.kind === 'RISK_MONITORING_GAP').length, 1);
  });
});

describe('executive-insights — RISK_MONITORING_GAP', () => {
  it('discloses zero-follow-up months as info', () => {
    const input = baseInput({
      riskTrend: [
        { monthKey: '2026-09', averageScore: null, monitoredEmployees: 0, sourceCounts: { followUps: 0 } },
        { monthKey: '2026-10', averageScore: 8, monitoredEmployees: 3, sourceCounts: { followUps: 5 } },
        { monthKey: '2026-11', averageScore: null, monitoredEmployees: 0, sourceCounts: { followUps: 0 } },
      ],
    });
    const [ins] = byKind(input, 'RISK_MONITORING_GAP');
    assert.ok(ins);
    assert.equal(ins.level, 'info');
    assert.ok(ins.what.includes('2026-09'));
    assert.ok(ins.what.includes('2026-11'));
    assert.ok(!ins.what.includes('2026-10'));
  });

  it('no gap months → no disclosure', () => {
    const input = baseInput({
      riskTrend: [
        { monthKey: '2026-10', averageScore: 8, monitoredEmployees: 3, sourceCounts: { followUps: 5 } },
      ],
    });
    assert.deepEqual(kinds(input), []);
  });
});

describe('executive-insights — KPI_NOTABLE_DROP / RISE', () => {
  it('flags a drop ≥ threshold with frozen-score evidence', () => {
    const input = baseInput({
      kpiSeries: [
        { employeeId: 'emp-1', employeeName: 'أحمد', month: '2026-09', score: 88 },
        { employeeId: 'emp-1', employeeName: 'أحمد', month: '2026-10', score: 81 },
      ],
    });
    const [ins] = byKind(input, 'KPI_NOTABLE_DROP');
    assert.ok(ins);
    assert.ok(ins.what.includes('88'));
    assert.ok(ins.what.includes('81'));
    assert.deepEqual(ins.evidence.employeeIds, ['emp-1']);
    assert.equal(ins.evidence.recordIds[0], '2026-09');
  });

  it('big drop (≥ 2× threshold) is urgent', () => {
    const input = baseInput({
      kpiSeries: [
        { employeeId: 'emp-1', employeeName: 'أحمد', month: '2026-09', score: 90 },
        { employeeId: 'emp-1', employeeName: 'أحمد', month: '2026-10', score: 78 },
      ],
    });
    assert.equal(byKind(input, 'KPI_NOTABLE_DROP')[0]?.level, 'urgent');
  });

  it('rise ≥ threshold is info, never celebrated as a cause', () => {
    const input = baseInput({
      kpiSeries: [
        { employeeId: 'emp-1', employeeName: 'أحمد', month: '2026-09', score: 70 },
        { employeeId: 'emp-1', employeeName: 'أحمد', month: '2026-10', score: 76 },
      ],
    });
    const [ins] = byKind(input, 'KPI_NOTABLE_RISE');
    assert.ok(ins);
    assert.equal(ins.level, 'info');
    assert.ok(ins.limitations.some((l) => l.includes('غياب')), 'rise limitation discloses monitoring dependence');
  });

  it('sub-threshold deltas stay silent', () => {
    const input = baseInput({
      kpiSeries: [
        { employeeId: 'emp-1', employeeName: 'أحمد', month: '2026-09', score: 80 },
        { employeeId: 'emp-1', employeeName: 'أحمد', month: '2026-10', score: 82 },
      ],
    });
    assert.deepEqual(kinds(input), []);
  });

  it('null scores never enter comparisons', () => {
    const input = baseInput({
      kpiSeries: [
        { employeeId: 'emp-1', employeeName: 'أحمد', month: '2026-09', score: null },
        { employeeId: 'emp-1', employeeName: 'أحمد', month: '2026-10', score: 70 },
      ],
    });
    assert.deepEqual(kinds(input), []);
  });
});

describe('executive-insights — recurring patterns', () => {
  it('RECURRING_QUALITY_OBSERVATIONS groups by employee+category at ≥ N', () => {
    const observations = Array.from({ length: INSIGHT_THRESHOLDS.recurringOccurrences }, (_, i) => ({
      id: `obs-${i + 1}`,
      employeeId: 'emp-1',
      categoryId: 'cat-a',
      categoryName: 'متابعة العملاء',
      department: 'العمليات',
    }));
    const [ins] = byKind(baseInput({ observations }), 'RECURRING_QUALITY_OBSERVATIONS');
    assert.ok(ins);
    assert.equal(ins.evidence.recordCount, INSIGHT_THRESHOLDS.recurringOccurrences);
    assert.deepEqual(ins.evidence.departments, ['العمليات']);
    assert.ok(ins.evidence.recordIds.includes('obs-1'));
  });

  it('below the recurrence threshold → silent', () => {
    const observations = Array.from({ length: INSIGHT_THRESHOLDS.recurringOccurrences - 1 }, (_, i) => ({
      id: `obs-${i + 1}`,
      employeeId: 'emp-1',
      categoryId: 'cat-a',
      categoryName: 'متابعة العملاء',
    }));
    assert.deepEqual(kinds(baseInput({ observations })), []);
  });

  it('2× the recurrence threshold escalates to urgent', () => {
    const n = INSIGHT_THRESHOLDS.recurringOccurrences * 2;
    const observations = Array.from({ length: n }, (_, i) => ({
      id: `obs-${i + 1}`,
      employeeId: 'emp-1',
      categoryId: 'cat-a',
      categoryName: 'تأخير المتابعة',
    }));
    assert.equal(byKind(baseInput({ observations }), 'RECURRING_QUALITY_OBSERVATIONS')[0]?.level, 'urgent');
  });

  it('RECURRING_FOLLOW_UP_PATTERNS groups by employee+type', () => {
    const followUps = Array.from({ length: INSIGHT_THRESHOLDS.recurringOccurrences }, (_, i) => ({
      id: `fu-${i + 1}`,
      employeeId: 'emp-2',
      followUpType: 'quality_violation',
    }));
    const [ins] = byKind(baseInput({ followUps }), 'RECURRING_FOLLOW_UP_PATTERNS');
    assert.ok(ins);
    assert.ok(ins.what.includes('emp-2'));
    assert.equal(ins.level, 'attention');
  });
});

describe('executive-insights — OVERDUE_CAPA_CONCENTRATION', () => {
  it('groups overdue non-terminal CAPAs per department at ≥ N', () => {
    const capaCases = Array.from({ length: INSIGHT_THRESHOLDS.overdueCapaPerDepartment }, (_, i) => ({
      id: `capa-${i + 1}`,
      employeeId: 'emp-1',
      department: 'المبيعات',
      status: 'open',
      correctiveDueDate: '2026-10-01', // well before NOW
    }));
    const [ins] = byKind(baseInput({ capaCases }), 'OVERDUE_CAPA_CONCENTRATION');
    assert.ok(ins, 'overdue open CAPAs must concentrate');
    assert.equal(ins.level, 'urgent');
    assert.equal(ins.evidence.recordCount, INSIGHT_THRESHOLDS.overdueCapaPerDepartment);
    assert.ok(ins.evidence.departments.includes('المبيعات'));
  });

  it('terminal CAPAs never count, even if past due', () => {
    const capaCases = Array.from({ length: INSIGHT_THRESHOLDS.overdueCapaPerDepartment }, (_, i) => ({
      id: `capa-${i + 1}`,
      department: 'المبيعات',
      status: 'closed',
      correctiveDueDate: '2026-10-01',
    }));
    assert.deepEqual(kinds(baseInput({ capaCases })), []);
  });

  it('future due dates are not overdue', () => {
    const capaCases = Array.from({ length: INSIGHT_THRESHOLDS.overdueCapaPerDepartment }, (_, i) => ({
      id: `capa-${i + 1}`,
      department: 'المبيعات',
      status: 'open',
      correctiveDueDate: '2027-01-01',
    }));
    assert.deepEqual(kinds(baseInput({ capaCases })), []);
  });
});

describe('executive-insights — ACTIVE_CASES_AGING', () => {
  it('flags ≥ 3 active follow-ups aged ≥ 30 days from createdAt', () => {
    const followUps = Array.from({ length: 3 }, (_, i) => ({
      id: `fu-${i + 1}`,
      employeeId: `emp-${i + 1}`,
      department: 'العمليات',
      status: 'open',
      createdAt: '2026-10-01T00:00:00Z', // 50 days before NOW
    }));
    const [ins] = byKind(baseInput({ followUps }), 'ACTIVE_CASES_AGING');
    assert.ok(ins);
    assert.ok(ins.title.includes('30'));
    assert.equal(ins.evidence.recordCount, 3);
    assert.equal(ins.evidence.employeeIds.length, 3);
    assert.deepEqual(ins.evidence.departments, ['العمليات']);
  });

  it('young or resolved cases never age into the insight', () => {
    const followUps = [
      { id: 'fu-new', employeeId: 'emp-1', status: 'open', createdAt: '2026-11-15T00:00:00Z' },
      { id: 'fu-old-closed', employeeId: 'emp-2', status: 'closed', createdAt: '2026-09-01T00:00:00Z' },
    ];
    assert.deepEqual(kinds(baseInput({ followUps })), []);
  });
});

describe('executive-insights — DEDUCTIONS_CONCENTRATION', () => {
  it('groups effective deductions per department at ≥ N and sums days', () => {
    const qualityDeductions = Array.from({ length: INSIGHT_THRESHOLDS.deductionsPerDepartment }, (_, i) => ({
      id: `ded-${i + 1}`,
      department: 'التحضير',
      deductionDays: 1,
    }));
    const [ins] = byKind(baseInput({ qualityDeductions }), 'DEDUCTIONS_CONCENTRATION');
    assert.ok(ins);
    assert.equal(ins.evidence.recordCount, INSIGHT_THRESHOLDS.deductionsPerDepartment);
    assert.ok(ins.title.includes('5'), 'total days appear in the headline');
    assert.deepEqual(ins.evidence.departments, ['التحضير']);
  });

  it('below threshold → silent', () => {
    const qualityDeductions = Array.from({ length: INSIGHT_THRESHOLDS.deductionsPerDepartment - 1 }, (_, i) => ({
      id: `ded-${i + 1}`,
      department: 'التحضير',
      deductionDays: 2,
    }));
    assert.deepEqual(kinds(baseInput({ qualityDeductions })), []);
  });
});

describe('executive-insights — ordering, evidence bounds and honesty', () => {
  it('sorts urgent before attention before info', () => {
    const input = baseInput({
      riskTrend: [
        { monthKey: '2026-09', averageScore: 10, monitoredEmployees: 5, sourceCounts: { followUps: 4 } },
        { monthKey: '2026-10', averageScore: 13, monitoredEmployees: 5, sourceCounts: { followUps: 6 } },
        { monthKey: '2026-11', averageScore: null, monitoredEmployees: 0, sourceCounts: { followUps: 0 } },
      ],
      followUps: Array.from({ length: 3 }, (_, i) => ({
        id: `fu-${i + 1}`,
        employeeId: `emp-${i + 1}`,
        status: 'open',
        createdAt: '2026-10-01T00:00:00Z',
      })),
    });
    const levels = buildExecutiveInsights(input).map((i) => i.level);
    const rank = { urgent: 0, attention: 1, info: 2 } as const;
    for (let i = 1; i < levels.length; i++) {
      assert.ok(rank[levels[i - 1]] <= rank[levels[i]], 'levels must be non-decreasing');
    }
  });

  it('evidence ids stay bounded at maxEvidenceIds', () => {
    const followUps = Array.from({ length: 40 }, (_, i) => ({
      id: `fu-${i + 1}`,
      employeeId: 'emp-1',
      followUpType: 'quality_violation',
    }));
    const [ins] = byKind(baseInput({ followUps }), 'RECURRING_FOLLOW_UP_PATTERNS');
    assert.ok(ins);
    assert.ok(ins.evidence.recordIds.length <= INSIGHT_THRESHOLDS.maxEvidenceIds);
    assert.equal(ins.evidence.recordCount, 40, 'count stays true even when ids are bounded');
  });

  it('every insight carries whyItMatters, limitations and a suggested review', () => {
    const input = baseInput({
      riskTrend: [
        { monthKey: '2026-09', averageScore: 10, monitoredEmployees: 5, sourceCounts: { followUps: 4 } },
        { monthKey: '2026-10', averageScore: 14, monitoredEmployees: 5, sourceCounts: { followUps: 6 } },
      ],
    });
    const all = buildExecutiveInsights(input);
    assert.ok(all.length >= 1);
    for (const ins of all) {
      assert.ok(ins.whyItMatters.length > 0);
      assert.ok(ins.limitations.length > 0, 'missing data must be disclosed');
      assert.ok(ins.suggestedAttention.length > 0);
      assert.ok(!ins.suggestedAttention.includes('عقاب'), 'suggestions are investigations, not discipline');
    }
  });

  it('empty input → zero insights, never fabricated ones', () => {
    assert.deepEqual(kinds(baseInput()), []);
  });
});

// ══════════════════════════════════════════════════════════════
//  Risk rule — the authority switch (docs/RISK-METHODOLOGY.md §11)
//
//  risk-v1 (shipped): the org AVERAGE rule, byte-for-byte today's
//  behaviour. risk-v2: COUNT-based — urgent when any employee is
//  Critical, attention when the High + Critical headcount rose — and
//  never a threshold on an average.
// ══════════════════════════════════════════════════════════════

function frame(
  monthKey: string,
  counts: { low?: number; medium?: number; high?: number; critical?: number; notAssessed?: number },
  overrides: Partial<RiskHeadcountFrame> = {},
): RiskHeadcountFrame {
  const byClassification = { low: counts.low ?? 0, medium: counts.medium ?? 0, high: counts.high ?? 0, critical: counts.critical ?? 0 };
  const notAssessed = counts.notAssessed ?? 0;
  const assessed = byClassification.low + byClassification.medium + byClassification.high + byClassification.critical;
  return {
    monthKey,
    methodologyVersion: 'risk-v2',
    configFingerprint: 'fp',
    assessmentMode: 'CURRENT',
    available: true,
    employees: assessed + notAssessed,
    byClassification,
    notAssessed,
    flaggedEmployeeIds: { critical: [], high: [] },
    ...overrides,
  };
}

/** A rising legacy average that stays BELOW the high band (→ v1 says "attention"). */
const RISING_AVERAGE = [
  { monthKey: '2026-09', averageScore: 10, monitoredEmployees: 5, sourceCounts: { followUps: 4 } },
  { monthKey: '2026-10', averageScore: 13.5, monitoredEmployees: 5, sourceCounts: { followUps: 6 } },
];

describe('executive-insights — risk rule under the SHIPPED authority (risk-v1)', () => {
  it("the shipped authority is 'risk-v1'", () => {
    assert.equal(RISK_CONSUMER_AUTHORITY, 'risk-v1');
  });

  it('reads the org average exactly as before — canonical Critical employees do NOT escalate', () => {
    const input = baseInput({
      riskTrend: RISING_AVERAGE,
      riskFrames: [
        frame('2026-09', { low: 4 }),
        frame('2026-10', { critical: 3, high: 2 }, { flaggedEmployeeIds: { critical: ['e1', 'e2', 'e3'], high: ['e4', 'e5'] } }),
      ],
    });
    const all = buildExecutiveInsights(input);
    assert.deepEqual(all.filter((i) => i.kind === 'RISK_CRITICAL_PRESENT'), []);
    const [trend] = all.filter((i) => i.kind === 'RISK_TREND_WORSENING');
    assert.ok(trend);
    assert.equal(trend.level, 'attention', 'the average (13.5) is below the high band');
    assert.ok(trend.what.includes('13.5'), 'the legacy average text is unchanged');
  });

  it('the explicit authority argument pins the same behaviour', () => {
    const withFrames = baseInput({ riskTrend: RISING_AVERAGE, riskFrames: [frame('2026-10', { critical: 1 })] });
    const implicit = buildExecutiveInsights(withFrames);
    const explicit = buildExecutiveInsights({ ...withFrames, riskAuthority: 'risk-v1' });
    assert.deepEqual(explicit, implicit);
  });

  it('an unavailable canonical engine changes nothing under risk-v1', () => {
    const rule = resolveRiskHeadcountRule({ v2: null });
    assert.deepEqual(rule, { basis: 'risk-v1', fellBack: false });
  });
});

describe('executive-insights — risk rule under the risk-v2 authority', () => {
  it('urgent when ANY employee is Critical — with no threshold on an average', () => {
    const all = buildExecutiveInsights(baseInput({
      riskTrend: RISING_AVERAGE, // a modest average — must not matter
      riskFrames: [
        frame('2026-09', { low: 5 }),
        frame('2026-10', { low: 4, critical: 1 }, { flaggedEmployeeIds: { critical: ['e-critical'], high: [] } }),
      ],
      riskAuthority: 'risk-v2',
    }));
    const [present] = all.filter((i) => i.kind === 'RISK_CRITICAL_PRESENT');
    assert.ok(present, 'a Critical employee must surface');
    assert.equal(present.level, 'urgent');
    assert.deepEqual(present.evidence.employeeIds, ['e-critical'], 'the evidence names the employee record');
    assert.equal(present.evidence.recordCount, 1);
    assert.ok(present.limitations.some((l) => l.includes('2026-10')), 'the frame is stated');
    assert.ok(!present.what.includes('13.5'), 'the average is not part of the count-based rule');
  });

  it('the legacy average insight is NOT emitted under risk-v2 — the rule is replaced, not stacked', () => {
    const all = buildExecutiveInsights(baseInput({ riskTrend: RISING_AVERAGE, riskFrames: [frame('2026-10', { low: 5 })], riskAuthority: 'risk-v2' }));
    assert.deepEqual(all.filter((i) => i.kind === 'RISK_TREND_WORSENING'), []);
    assert.deepEqual(all.filter((i) => i.kind === 'RISK_CRITICAL_PRESENT'), []);
  });

  it('attention when the High + Critical headcount rose against the frame before', () => {
    const all = buildExecutiveInsights(baseInput({
      riskFrames: [
        frame('2026-09', { low: 3, high: 1 }, { flaggedEmployeeIds: { critical: [], high: ['h1'] } }),
        frame('2026-10', { low: 1, high: 2 }, { flaggedEmployeeIds: { critical: [], high: ['h1', 'h2'] } }),
      ],
      riskAuthority: 'risk-v2',
    }));
    const [rose] = all.filter((i) => i.kind === 'RISK_TREND_WORSENING');
    assert.ok(rose);
    assert.equal(rose.level, 'attention');
    assert.ok(rose.what.includes('من 1'), 'the before count');
    assert.ok(rose.what.includes('إلى 2'), 'the after count');
    assert.deepEqual(rose.evidence.employeeIds, ['h1', 'h2']);
  });

  it('a falling or flat High + Critical headcount is not a worsening', () => {
    for (const latest of [frame('2026-10', { low: 2, high: 1 }), frame('2026-10', { high: 2 })]) {
      const all = buildExecutiveInsights(baseInput({
        riskFrames: [frame('2026-09', { low: 1, high: 2 }), latest],
        riskAuthority: 'risk-v2',
      }));
      assert.deepEqual(all.filter((i) => i.kind === 'RISK_TREND_WORSENING'), []);
    }
  });

  it('a frame with NO assessed employee is never compared (counts of nothing are not a fall)', () => {
    const all = buildExecutiveInsights(baseInput({
      riskFrames: [frame('2026-09', { notAssessed: 5 }), frame('2026-10', { high: 2, notAssessed: 3 })],
      riskAuthority: 'risk-v2',
    }));
    assert.deepEqual(all.filter((i) => i.kind === 'RISK_TREND_WORSENING'), []);
  });

  it('non-assessed employees are disclosed and NEVER escalate', () => {
    const all = buildExecutiveInsights(baseInput({
      riskFrames: [frame('2026-09', { low: 1 }), frame('2026-10', { low: 1, notAssessed: 6 })],
      riskAuthority: 'risk-v2',
    }));
    assert.deepEqual(all.filter((i) => i.kind === 'RISK_CRITICAL_PRESENT'), []);
    assert.deepEqual(all.filter((i) => i.kind === 'RISK_TREND_WORSENING'), []);
    const rule = resolveRiskHeadcountRule({
      v2: [frame('2026-09', { low: 1 }), frame('2026-10', { low: 1, notAssessed: 6 })],
      authority: 'risk-v2',
    });
    assert.ok(rule.basis === 'risk-v2');
    assert.equal(rule.criticalPresent, false);
    assert.equal(rule.latest.employees, 7);
    assert.equal(rule.latest.notAssessed, 6);
  });

  it('falls back to the legacy average rule — DISCLOSED — when the canonical engine produced no usable frame', () => {
    const rule = resolveRiskHeadcountRule({ v2: null, authority: 'risk-v2' });
    assert.deepEqual(rule, { basis: 'risk-v1', fellBack: true });
    const ruleUnavailable = resolveRiskHeadcountRule({
      v2: [frame('2026-10', {}, { available: false })],
      authority: 'risk-v2',
    });
    assert.deepEqual(ruleUnavailable, { basis: 'risk-v1', fellBack: true });

    const all = buildExecutiveInsights(baseInput({ riskTrend: RISING_AVERAGE, riskFrames: null, riskAuthority: 'risk-v2' }));
    const [trend] = all.filter((i) => i.kind === 'RISK_TREND_WORSENING');
    assert.ok(trend, 'the legacy rule ran in the fallback');
    assert.ok(trend.what.includes('13.5'));
  });

  it('an engine that RAN and found nothing assessed does not fall back to the average', () => {
    const rule = resolveRiskHeadcountRule({ v2: [frame('2026-10', { notAssessed: 4 })], authority: 'risk-v2' });
    assert.equal(rule.basis, 'risk-v2');
    assert.equal(rule.fellBack, false);
    const all = buildExecutiveInsights(baseInput({ riskTrend: RISING_AVERAGE, riskFrames: [frame('2026-10', { notAssessed: 4 })], riskAuthority: 'risk-v2' }));
    assert.deepEqual(all.filter((i) => i.kind === 'RISK_TREND_WORSENING'), []);
  });

  it('frames are read by monthKey, not by the order they arrive in', () => {
    const rule = resolveRiskHeadcountRule({
      v2: [frame('2026-10', { high: 2 }), frame('2026-09', { high: 1 })],
      authority: 'risk-v2',
    });
    assert.ok(rule.basis === 'risk-v2');
    assert.equal(rule.latest.monthKey, '2026-10');
    assert.equal(rule.previous?.monthKey, '2026-09');
    assert.equal(rule.highCriticalRose, true);
  });

  it('the monitoring-gap disclosure is authority-independent', () => {
    const riskTrend = [
      { monthKey: '2026-09', averageScore: null, monitoredEmployees: 0, sourceCounts: { followUps: 0 } },
      { monthKey: '2026-10', averageScore: null, monitoredEmployees: 0, sourceCounts: { followUps: 0 } },
    ];
    for (const riskAuthority of ['risk-v1', 'risk-v2'] as const) {
      const gaps = buildExecutiveInsights(baseInput({ riskTrend, riskFrames: [frame('2026-10', { low: 2 })], riskAuthority }))
        .filter((i) => i.kind === 'RISK_MONITORING_GAP');
      assert.equal(gaps.length, 1);
      assert.equal(gaps[0].level, 'info');
    }
  });
});

describe('executive-insights — riskHeadcountFrame (per PERSON, never per duplicate record)', () => {
  const result = (status: AssessmentStatus, classification: RiskClassification | null): AssessEmployeeResult => ({
    assessment: {
      status,
      classification,
    } as unknown as AssessEmployeeResult['assessment'],
    evidence: { items: [], incidents: [] },
    scenarios: [],
  });

  it('counts ASSESSED people by classification, non-assessed separately, and names the flagged records', () => {
    const assessments = new Map<string, AssessEmployeeResult>([
      ['k-1', result('ASSESSED', 'critical')],
      ['k-2', result('ASSESSED', 'high')],
      ['k-3', result('ASSESSED', 'low')],
      ['k-4', result('PENDING_VERIFICATION', null)],
      ['k-5', result('INSUFFICIENT_DATA', null)],
      ['k-6', result('NO_IDENTIFIED_RISK', null)],
    ]);
    const primaries = new Map<string, { id: string }>([['k-1', { id: 'rec-1' }], ['k-2', { id: 'rec-2' }]]);
    const headcount = riskHeadcountFrame({ monthKey: '2026-10', assessmentMode: 'CURRENT', assessments }, primaries);
    assert.deepEqual(headcount.byClassification, { low: 1, medium: 0, high: 1, critical: 1 });
    assert.equal(headcount.notAssessed, 3);
    assert.equal(headcount.employees, 6);
    assert.deepEqual(headcount.flaggedEmployeeIds, { critical: ['rec-1'], high: ['rec-2'] });
    assert.equal(headcount.available, true);
    assert.equal(headcount.methodologyVersion, RISK_METHODOLOGY_VERSION);
    assert.equal(headcount.configFingerprint, CONFIG_FINGERPRINT);
  });

  it('the explicit in-scope people count wins when it exceeds the engine results', () => {
    const assessments = new Map<string, AssessEmployeeResult>([['k-1', result('ASSESSED', 'low')]]);
    assert.equal(riskHeadcountFrame({ monthKey: '2026-10', assessmentMode: 'CURRENT', assessments }, new Map(), 9).employees, 9);
  });
});
