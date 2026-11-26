// ══════════════════════════════════════════════════════════════
//  Risk Intelligence — historical trend tests (Phase 3 §6.3)
//  Coverage disclosure + canonical per-month scores + honest
//  monitoring-gap flags (missing data is never an improvement).
// ══════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildRiskTrend, trendMonthKeys } from '../trend';
import { computeRisk } from '@/lib/metrics';
import type { RiskSourceTables } from '../factors';

const NOW = new Date('2026-11-20T12:00:00Z');
const byEmployeeId = (id: string | null | undefined) => (id ? `emp:${id}` : null);

function tablesOf(overrides: Partial<RiskSourceTables> = {}): RiskSourceTables {
  return {
    attendance: [],
    qualityDeductions: [],
    hrDeductions: [],
    followUps: [],
    complaints: [],
    capaCases: [],
    ...overrides,
  };
}

describe('risk-intelligence trend — month keys', () => {
  it('builds ascending keys ending at the current month', () => {
    assert.deepEqual(trendMonthKeys(3, NOW), ['2026-09', '2026-10', '2026-11']);
  });
  it('crosses the year boundary correctly', () => {
    const jan = new Date('2026-01-15T00:00:00Z');
    assert.deepEqual(trendMonthKeys(3, jan), ['2025-11', '2025-12', '2026-01']);
  });
});

describe('risk-intelligence trend — series + coverage', () => {
  it('computes canonical per-month scores and org aggregates', () => {
    const tables = tablesOf({
      followUps: [
        { id: 'f1', employeeId: 'e1', date: '2026-09-10', status: 'open', priorityLevel: 'critical', followUpType: 'quality' },
        { id: 'f2', employeeId: 'e1', date: '2026-10-05', status: 'open', priorityLevel: 'high', followUpType: 'quality' },
        { id: 'f3', employeeId: 'e2', date: '2026-10-06', status: 'open', priorityLevel: 'low', followUpType: 'behavior' },
      ],
    });
    const trend = buildRiskTrend(tables, byEmployeeId, {
      months: ['2026-09', '2026-10', '2026-11'],
      now: NOW,
      scopedEmployees: 4,
    });

    assert.equal(trend.series.length, 3);
    assert.equal(trend.basis, 'month-attributed');

    const sep = trend.series[0];
    assert.equal(sep.monthKey, '2026-09');
    assert.equal(sep.employeesScored, 1);
    // Canonical engine parity — the trend NEVER re-implements scoring.
    const expected = computeRisk({
      delayCount: 0, absenceCount: 0, qualityCount: 0, hrCount: 0,
      openFollowUpCount: 1, highPriorityFollowUpCount: 0, criticalFollowUpCount: 1,
      openComplaintCount: 0, repeatedIssueCount: 0,
      openCapaCount: 0, overdueCapaCount: 0, criticalCapaCount: 0, reopenedCapaCount: 0,
    });
    assert.equal(sep.top[0].score, expected.score);
    // 13 canonical points (3 open + 10 critical) = medium band (≥11)
    assert.equal(sep.levelCounts.medium, 1);
    assert.equal(sep.levelCounts.critical, 0);

    const oct = trend.series[1];
    assert.equal(oct.employeesScored, 2);
    // Coverage: 2 of 4 scoped employees monitored
    assert.equal(oct.monitoredEmployees, 2);
    assert.equal(oct.coveragePercent, 50);
    assert.equal(oct.monitoringGap, false);

    // November has no records — honest empty month with a gap flag
    const nov = trend.series[2];
    assert.equal(nov.employeesScored, 0);
    assert.equal(nov.averageScore, null);
    assert.equal(nov.monitoringGap, true);

    // Direction over the last two SCORED months (Oct avg < Sep avg)
    assert.equal(trend.direction, 'improving');
  });

  it('flags monitoring gaps so decreases are never read as improvement', () => {
    const tables = tablesOf({
      followUps: [
        { id: 'f1', employeeId: 'e1', date: '2026-10-05', status: 'open', priorityLevel: 'high', followUpType: 'q' },
      ],
    });
    const trend = buildRiskTrend(tables, byEmployeeId, {
      months: ['2026-10', '2026-11'],
      now: NOW,
      scopedEmployees: 1,
    });
    const nov = trend.series[1];
    assert.equal(nov.monitoringGap, true);
    assert.equal(nov.sourceCounts.followUps, 0);
    // With only one scored month, direction stays null — no claim.
    assert.equal(trend.direction, null);
  });

  it('single-employee mode collapses to that identity only', () => {
    const tables = tablesOf({
      followUps: [
        { id: 'f1', employeeId: 'e1', date: '2026-10-05', status: 'open', priorityLevel: 'low', followUpType: 'q' },
        { id: 'f2', employeeId: 'e2', date: '2026-10-06', status: 'open', priorityLevel: 'critical', followUpType: 'q' },
      ],
    });
    const onlyE1 = (id: string | null | undefined) => (id === 'e1' ? 'emp:e1' : null);
    const trend = buildRiskTrend(tables, onlyE1, {
      months: ['2026-10'],
      now: NOW,
      scopedEmployees: 1,
    });
    const oct = trend.series[0];
    assert.equal(oct.employeesScored, 1);
    assert.equal(oct.monitoredEmployees, 1);
    // e2's critical follow-up never enters e1's series
    assert.equal(oct.maxScore, computeRisk({
      delayCount: 0, absenceCount: 0, qualityCount: 0, hrCount: 0,
      openFollowUpCount: 1, highPriorityFollowUpCount: 0, criticalFollowUpCount: 0,
      openComplaintCount: 0, repeatedIssueCount: 0,
      openCapaCount: 0, overdueCapaCount: 0, criticalCapaCount: 0, reopenedCapaCount: 0,
    }).score);
  });
});
