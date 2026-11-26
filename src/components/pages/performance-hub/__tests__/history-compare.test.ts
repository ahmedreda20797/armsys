// ══════════════════════════════════════════════════════════════
//  P1-F — two-period comparison (pure builder tests)
//
//  Deterministic deltas between two buckets of the same
//  /api/employee-history dataset: absolute deltas only where BOTH
//  sides carry values; percentage only on a valid non-zero base;
//  missing data → not comparable (never zero); coverage mismatch
//  disclosed; same-period selection rejected.
// ══════════════════════════════════════════════════════════════

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { buildHistoryComparison, type EmployeeHistoryResponse } from '../history-compare';

const NOW = new Date();

function bucket(key: string, over: Partial<EmployeeHistoryResponse['buckets'][number]> = {}): EmployeeHistoryResponse['buckets'][number] {
  return {
    key,
    months: [key],
    monthsWithData: 1,
    coverage: 'complete',
    kpi: { averageFrozenScore: 80, averageWeightedTotal: null },
    risk: { averageScore: 12, maxScore: 12, finalLevel: 'medium', monitoringGapMonths: 0 },
    monitoring: { total: 5, active: 2, terminal: 3, overdueNow: 1 },
    observations: { total: 3 },
    qualityDeductions: { total: 2, totalDays: 4 },
    hrDeductions: { total: 1 },
    complaints: { total: 2, open: 1 },
    capa: { total: 3, active: 2, overdue: 1 },
    attendance: { monthsWithResult: 1, totalLateDays: 2, totalAbsentDays: 0, averageCompliance: 95 },
    ...over,
  };
}

function dataset(buckets: EmployeeHistoryResponse['buckets'], over: Partial<EmployeeHistoryResponse> = {}): EmployeeHistoryResponse {
  return {
    employeeId: 'emp-1',
    employeeName: 'أحمد',
    department: 'العمليات',
    period: { fromMonth: '2026-08', toMonth: '2026-11', granularity: 'quarter', isFullHistory: true },
    coverage: {
      firstRecordedDate: '2026-08-01',
      firstKpiMonth: '2026-08',
      reliabilityNote: 'تغطية كاملة',
      emptyMonths: [],
      monthsWithoutKpi: [],
      orgContextIsCurrentOnly: false,
    },
    buckets,
    trend: { direction: 'UP', excludedBuckets: [] },
    dataQuality: { notes: [] },
    generatedAt: NOW.toISOString(),
    ...over,
  };
}

describe('P1-F — buildHistoryComparison', () => {
  it('computes absolute deltas with improvement/deterioration direction', () => {
    const data = dataset([
      bucket('2026-Q3', { kpi: { averageFrozenScore: 76, averageWeightedTotal: null }, risk: { averageScore: 18, maxScore: 18, finalLevel: 'high', monitoringGapMonths: 0 } }),
      bucket('2026-Q4', { kpi: { averageFrozenScore: 84, averageWeightedTotal: null }, risk: { averageScore: 9, maxScore: 9, finalLevel: 'low', monitoringGapMonths: 0 } }),
    ]);
    const cmp = buildHistoryComparison(data, '2026-Q3', '2026-Q4')!;
    const kpi = cmp.rows.find((r) => r.metric.includes('KPI'))!;
    assert.equal(kpi.delta, 8);
    assert.equal(kpi.direction, 'higher-better');
    // Valid non-zero base → percentage present: 8/76 = 10.5%
    assert.equal((kpi as any).percent, '+10.5%');
    const risk = cmp.rows.find((r) => r.metric.includes('المخاطر'))!;
    assert.equal(risk.delta, -9);
    assert.equal(risk.direction, 'lower-better');
  });

  it('missing value on either side → not comparable (never zero)', () => {
    const data = dataset([
      bucket('2026-Q3', { kpi: { averageFrozenScore: null, averageWeightedTotal: null } }),
      bucket('2026-Q4'),
    ]);
    const cmp = buildHistoryComparison(data, '2026-Q3', '2026-Q4')!;
    const kpi = cmp.rows.find((r) => r.metric.includes('KPI'))!;
    assert.equal(kpi.a, '—');
    assert.equal(kpi.delta, null);
    assert.equal((kpi as any).percent, null);
  });

  it('zero base suppresses the percentage (no division by zero)', () => {
    const data = dataset([
      bucket('2026-Q3', { complaints: { total: 0, open: 0 } }),
      bucket('2026-Q4', { complaints: { total: 3, open: 1 } }),
    ]);
    const cmp = buildHistoryComparison(data, '2026-Q3', '2026-Q4')!;
    const complaints = cmp.rows.find((r) => r.metric.includes('الشكاوى — إجمالي'))!;
    assert.equal(complaints.delta, 3);
    assert.equal((complaints as any).percent, null, 'zero base → no fabricated percentage');
  });

  it('coverage mismatch is disclosed', () => {
    const data = dataset([
      bucket('2026-Q3', { coverage: 'partial', months: ['2026-08', '2026-09'] }),
      bucket('2026-Q4'),
    ]);
    const cmp = buildHistoryComparison(data, '2026-Q3', '2026-Q4')!;
    assert.ok(cmp.coverageNote?.includes('قابلية المقارنة'));
  });

  it('same-period or unknown keys → null', () => {
    const data = dataset([bucket('2026-Q3'), bucket('2026-Q4')]);
    assert.equal(buildHistoryComparison(data, '2026-Q3', '2026-Q3'), null);
    assert.equal(buildHistoryComparison(data, '2026-Q3', 'nope'), null);
    assert.equal(buildHistoryComparison(data, 'nope', '2026-Q4'), null);
  });

  it('different month counts disclosed (comparable populations)', () => {
    const data = dataset([
      bucket('2026-Q3', { months: ['2026-07', '2026-08', '2026-09'] }),
      bucket('2026-Q4', { months: ['2026-10'] }),
    ]);
    const cmp = buildHistoryComparison(data, '2026-Q3', '2026-Q4')!;
    assert.ok(cmp.coverageNote?.includes('عدد الأشهر'));
  });
});
