// ══════════════════════════════════════════════════════════════
//  Executive Insights — deterministic engine tests (Phase 3 §10/§G)
//  Thresholds are test-pinned; missing data is a limitation, never
//  a negative verdict; no insight without evidence in the records.
// ══════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildExecutiveInsights, INSIGHT_THRESHOLDS, type InsightsInput } from '../engine';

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
