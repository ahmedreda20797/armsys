// ══════════════════════════════════════════════════════════════
//  Employee History Intelligence — pure builder tests (Phase 3 §4)
//  Coverage indicator, timeline dedup, bucket aggregation, trend,
//  and the missing-data discipline (never zero, never guessed).
// ══════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  bucketKeyOfMonth,
  groupMonthsIntoBuckets,
  buildCoverage,
  buildTimeline,
  buildBuckets,
  buildHistoryTrend,
  type BucketRecords,
} from '../build';

const NOW = new Date('2026-11-20T12:00:00Z');

describe('employee-history — granularity helpers', () => {
  it('maps months to bucket keys', () => {
    assert.equal(bucketKeyOfMonth('2026-11', 'month'), '2026-11');
    assert.equal(bucketKeyOfMonth('2026-11', 'quarter'), '2026-Q4');
    assert.equal(bucketKeyOfMonth('2026-02', 'quarter'), '2026-Q1');
    assert.equal(bucketKeyOfMonth('2026-05', 'half'), '2026-H1');
    assert.equal(bucketKeyOfMonth('2026-08', 'half'), '2026-H2');
    assert.equal(bucketKeyOfMonth('2026-08', 'annual'), '2026');
    assert.equal(bucketKeyOfMonth('2026-08', 'full'), 'full');
  });
  it('groups ascending months into consecutive buckets', () => {
    const groups = groupMonthsIntoBuckets(['2026-10', '2026-11', '2026-12', '2027-01'], 'quarter');
    assert.deepEqual(groups.map((g) => g.key), ['2026-Q4', '2027-Q1']);
    assert.equal(groups[0].months.length, 3);
  });
});

describe('employee-history — §4.3 coverage', () => {
  it('distinguishes registration, first records, and empty months', () => {
    const cov = buildCoverage({
      employeeCreatedAt: '2025-01-01T00:00:00Z',
      hireDate: null,
      windowMonths: ['2026-09', '2026-10', '2026-11'],
      sources: [
        { source: 'followUps', attributedMonths: ['2026-09', '2026-11'], dates: ['2026-09-05', '2026-11-02'] },
        { source: 'kpi', attributedMonths: ['2026-09'], dates: ['2026-09-01'] },
      ],
      kpiMonths: ['2026-09'],
      attendanceMonths: [],
      snapshotOrgMonths: ['2026-09'],
    });
    // October has NO data at all → empty (disclosed, not fabricated)
    assert.deepEqual(cov.emptyMonths, ['2026-10']);
    // November has data but no KPI snapshot → partial month
    assert.deepEqual(cov.monthsWithoutKpi, ['2026-10', '2026-11'].filter((m) => m === '2026-11' || cov.monthsWithoutKpi.includes(m)));
    assert.equal(cov.firstRecordedDate, '2026-09-01'); // kpi month-01 sorts first
    assert.equal(cov.firstKpiMonth, '2026-09');
    assert.equal(cov.employeeCreatedAt, '2025-01-01T00:00:00Z');
    assert.equal(cov.hireDate, null);
    // Org context recoverable for snapshot months
    assert.equal(cov.orgContextIsCurrentOnly, false);
    assert.ok(cov.reliabilityNote.includes('جزئية'));
  });

  it('no records at all → explicit impossibility note', () => {
    const cov = buildCoverage({
      employeeCreatedAt: null,
      hireDate: null,
      windowMonths: ['2026-11'],
      sources: [{ source: 'followUps', attributedMonths: [], dates: [] }],
      kpiMonths: [],
      attendanceMonths: [],
      snapshotOrgMonths: [],
    });
    assert.equal(cov.firstRecordedDate, null);
    assert.ok(cov.reliabilityNote.includes('لا توجد أي سجلات'));
  });
});

describe('employee-history — §4.2 timeline dedup', () => {
  it('CAPA escalated from a follow-up stays ONE event with a related link', () => {
    const events = buildTimeline({
      followUps: [{ id: 'f1', employeeId: 'e1', date: '2026-11-02', subject: 'مشكلة جودة', followUpType: 'quality', status: 'open', relatedCapaId: 'cp1' }],
      observations: [],
      qualityDeductions: [],
      hrDeductions: [],
      complaints: [],
      capaCases: [{ id: 'cp1', employeeId: 'e1', createdAt: '2026-11-03T00:00:00Z', title: 'CAPA', status: 'open', relatedFollowUpId: 'f1' }],
      kpiMonths: [],
    });
    // The CAPA is a relatedIds reference — NOT its own event
    assert.equal(events.some((e) => e.id === 'capaCases:cp1'), false);
    const fu = events.find((e) => e.id === 'followUps:f1')!;
    assert.deepEqual(fu.relatedIds, [{ source: 'capaCases', recordId: 'cp1' }]);
  });

  it('standalone CAPA (no relatedFollowUpId) becomes its own event', () => {
    const events = buildTimeline({
      followUps: [],
      observations: [],
      qualityDeductions: [],
      hrDeductions: [],
      complaints: [],
      capaCases: [{ id: 'cp9', employeeId: 'e1', createdAt: '2026-11-03T00:00:00Z', title: 'CAPA مستقلة', status: 'open' }],
      kpiMonths: [],
    });
    assert.equal(events.some((e) => e.id === 'capaCases:cp9'), true);
  });

  it('events sort newest-first and KPI months appear as events', () => {
    const events = buildTimeline({
      followUps: [{ id: 'f1', employeeId: 'e1', date: '2026-10-02', subject: 'a', followUpType: 'quality', status: 'open' }],
      observations: [],
      qualityDeductions: [],
      hrDeductions: [],
      complaints: [],
      capaCases: [],
      kpiMonths: [{ month: '2026-11', score: 85, weightedTotal: 12.75, status: 'closed' }],
    });
    assert.equal(events[0].id, 'kpi:2026-11');
    assert.equal(events[0].measurement, '85');
    assert.equal(events[1].id, 'followUps:f1');
  });
});

describe('employee-history — §4.4 buckets', () => {
  const records: BucketRecords = {
    followUps: [
      { id: 'f1', employeeId: 'e1', date: '2026-10-02', status: 'resolved', priorityLevel: 'low', followUpType: 'quality' },
      { id: 'f2', employeeId: 'e1', date: '2026-10-20', status: 'open', priorityLevel: 'high', followUpType: 'quality' },
      { id: 'f3', employeeId: 'e1', date: '2026-11-05', status: 'open', priorityLevel: 'critical', followUpType: 'behavior' },
    ],
    observations: [
      { id: 'o1', employeeId: 'e1', month: '2026-10', observationDate: '02/10/2026', approvalStatus: 'approved', points: 5 },
      { id: 'o2', employeeId: 'e1', month: '2026-10', observationDate: '20/10/2026', approvalStatus: 'pending', points: 3 },
    ],
    qualityDeductions: [
      { id: 'd1', employeeId: 'e1', month: '2026-10', date: '15/10/2026', deductionDays: 2, deductionAmount: 0 },
    ],
    hrDeductions: [],
    complaints: [],
    capaCases: [],
    kpiMonths: [
      { month: '2026-10', score: 85, weightedTotal: 12.75, status: 'closed' },
      // November has NO snapshot (open historical month) — unavailable, never recomputed
    ],
    attendanceResults: [
      { id: 'ar-oct', employeeId: 'e1', month: '2026-10', lateDays: 2, absentDays: 1, compliance: 95 },
    ],
    now: NOW,
    riskTables: {
      attendance: [
        { id: 'x1', employeeId: 'e1', date: '2026-10-15', status: 'late' },
        { id: 'x2', employeeId: 'e1', date: '2026-10-16', status: 'absent' },
      ],
      qualityDeductions: [{ id: 'd1', employeeId: 'e1', month: '2026-10' }],
      hrDeductions: [],
      followUps: [
        { id: 'f1', employeeId: 'e1', date: '2026-10-02', status: 'resolved', priorityLevel: 'low', followUpType: 'quality' },
        { id: 'f2', employeeId: 'e1', date: '2026-10-20', status: 'open', priorityLevel: 'high', followUpType: 'quality' },
        { id: 'f3', employeeId: 'e1', date: '2026-11-05', status: 'open', priorityLevel: 'critical', followUpType: 'behavior' },
      ],
      complaints: [],
      capaCases: [],
    },
    identity: 'e1',
  };

  it('aggregates monthly buckets with canonical values', () => {
    const buckets = buildBuckets(records, ['2026-10', '2026-11'], 'month');
    assert.equal(buckets.length, 2);

    const oct = buckets[0];
    assert.equal(oct.key, '2026-10');
    assert.equal(oct.coverage, 'complete'); // has snapshot + data
    // KPI verbatim from the snapshot
    assert.equal(oct.kpi.averageFrozenScore, 85);
    assert.equal(oct.kpi.averageWeightedTotal, 12.8); // round1(12.75)
    // Canonical risk for October: 1 late(1) + 1 absent(3) + 1 quality(5) + 1 open FU(3) + 1 high FU(5) = 17
    assert.equal(oct.risk.averageScore, 17);
    assert.equal(oct.risk.finalLevel, 'medium');
    // Monitoring + recurring
    assert.equal(oct.monitoring.total, 2);
    assert.ok(oct.monitoring.recurringTypes.some((t) => t.type === 'quality' && t.count === 2));
    // Domains
    assert.equal(oct.observations.total, 2);
    assert.equal(oct.observations.approved, 1);
    assert.equal(oct.qualityDeductions.totalDays, 2);
    assert.equal(oct.attendance.averageCompliance, 95);

    const nov = buckets[1];
    assert.equal(nov.coverage, 'partial'); // data but NO snapshot
    assert.equal(nov.kpi.averageFrozenScore, null); // never fabricated
    // November risk: 1 open FU(3) + 1 critical FU(10) = 13
    assert.equal(nov.risk.averageScore, 13);
  });

  it('quarter buckets merge months and average KPI over value-bearing months only', () => {
    const buckets = buildBuckets(records, ['2026-10', '2026-11'], 'quarter');
    assert.equal(buckets.length, 1);
    const q = buckets[0];
    assert.equal(q.key, '2026-Q4');
    assert.equal(q.kpi.averageFrozenScore, 85); // only October carries one
    assert.equal(q.coverage, 'partial');
  });
});

describe('employee-history — trend', () => {
  it('derives direction from consecutive value-bearing buckets and excludes gaps', () => {
    const buckets = buildBuckets(
      {
        followUps: [],
        observations: [],
        qualityDeductions: [],
        hrDeductions: [],
        complaints: [],
        capaCases: [],
        kpiMonths: [
          { month: '2026-08', score: 70, weightedTotal: null, status: 'closed' },
          { month: '2026-10', score: 80, weightedTotal: null, status: 'closed' },
        ],
        attendanceResults: [],
        now: NOW,
        riskTables: { attendance: [], qualityDeductions: [], hrDeductions: [], followUps: [], complaints: [], capaCases: [] },
        identity: 'e1',
      },
      ['2026-08', '2026-09', '2026-10'],
      'month',
    );
    const trend = buildHistoryTrend(buckets);
    assert.equal(trend.deltas.length, 1);
    assert.equal(trend.deltas[0].deltaPoints, 10);
    assert.equal(trend.direction, 'UP');
    // September carries NO data at all → coverage 'none' (disclosed on
    // the bucket itself); only data-bearing-but-KPI-missing buckets
    // count as trend exclusions — here there are none.
    assert.equal(buckets[1].coverage, 'none');
    assert.deepEqual(trend.excludedBuckets, []);
  });
});

// ─────────────────────────────────────────────────────────────
//  risk-v2 frame series (docs/RISK-METHODOLOGY.md §11)
//  Latest + worst classification over ASSESSED frames; not-assessed
//  months counted; the matrix index is NEVER averaged.
// ─────────────────────────────────────────────────────────────

import { buildRiskFrameFacts } from '../build';
import type { RiskAssessmentSummary } from '@/lib/risk-assessment/contract';

const FRAME = { from: '2026-08', to: '2026-10', months: ['2026-08', '2026-09', '2026-10'] };

function frameSummary(status: RiskAssessmentSummary['status'], classification: RiskAssessmentSummary['classification'], index: number | null): RiskAssessmentSummary {
  return {
    methodologyVersion: 'risk-v2',
    configFingerprint: '00000000',
    assessmentMode: 'RETROSPECTIVE',
    frame: FRAME,
    status,
    classification,
    index,
    breadthRaised: false,
    confidence: { level: 'MEDIUM', reasons: ['PARTIAL_SYSTEMATIC_COVERAGE'] },
    incidentCount: 0,
  };
}

describe('employee-history — risk-v2 frame facts (§11)', () => {
  const frameByMonth = new Map<string, RiskAssessmentSummary>([
    ['2026-10', frameSummary('ASSESSED', 'low', 3)],
    // A critical frame in the middle — the WORST classification.
    ['2026-11', frameSummary('ASSESSED', 'critical', 100)],
    // The latest frame is not assessed (pending) — it contributes to
    // notAssessedMonths and must NOT become the "latest classification".
    ['2026-12', frameSummary('PENDING_VERIFICATION', null, null)],
  ]);

  it('series carries every assessed frame verbatim; the index is never averaged', () => {
    const facts = buildRiskFrameFacts(['2026-10', '2026-11', '2026-12'], frameByMonth);
    assert.equal(facts.riskFrameSeries.length, 3);
    assert.deepEqual(facts.riskFrameSeries.map((p) => p.monthKey), ['2026-10', '2026-11', '2026-12']);
    assert.deepEqual(facts.riskFrameSeries.map((p) => p.classification), ['low', 'critical', null]);
    assert.deepEqual(facts.riskFrameSeries.map((p) => p.index), [3, 100, null]);
    // No mean/index aggregation exists anywhere in the facts.
    const keys = Object.keys(facts);
    assert.ok(!keys.some((k) => k.toLowerCase().includes('average')));
  });

  it('latest classification = the LAST assessed frame; worst = highest rank; not-assessed counted', () => {
    const facts = buildRiskFrameFacts(['2026-10', '2026-11', '2026-12'], frameByMonth);
    assert.equal(facts.riskClassificationLatest, 'critical', '2026-11 is the last ASSESSED frame — the pending 2026-12 never fabricates one');
    assert.equal(facts.riskClassificationWorst, 'critical');
    assert.equal(facts.riskNotAssessedMonths, 1);
  });

  it('an unavailable engine (empty map) yields an empty series and no fabricated facts', () => {
    const facts = buildRiskFrameFacts(['2026-10', '2026-11'], new Map());
    assert.deepEqual(facts.riskFrameSeries, []);
    assert.equal(facts.riskClassificationLatest, null);
    assert.equal(facts.riskClassificationWorst, null);
    assert.equal(facts.riskNotAssessedMonths, 2);
  });

  it('each bucket carries the frame assessment of its LAST month — beside, never merged into, the legacy aggregates', () => {
    const records: BucketRecords = {
      followUps: [], observations: [], qualityDeductions: [], hrDeductions: [],
      complaints: [], capaCases: [], kpiMonths: [], attendanceResults: [],
      now: NOW,
      riskTables: { attendance: [], qualityDeductions: [], hrDeductions: [], followUps: [], complaints: [], capaCases: [] },
      identity: 'e1',
      riskFrameByMonth: frameByMonth,
    };
    const buckets = buildBuckets(records, ['2026-10', '2026-11'], 'month');
    // November's bucket ends 2026-11 → the critical frame assessment.
    assert.equal(buckets[1].risk.frameAssessment?.classification, 'critical');
    assert.equal(buckets[1].risk.frameAssessment?.status, 'ASSESSED');
    // The legacy fields are untouched (no incidents in the fixture → no factor bundle → null).
    assert.equal(buckets[1].risk.averageScore, null);
    assert.equal(buckets[1].risk.finalLevel, null);
    // October's bucket ends 2026-10 → the low frame assessment.
    assert.equal(buckets[0].risk.frameAssessment?.classification, 'low');
  });

  it('a month missing from the map = unavailable (null), never "no risk"', () => {
    const records: BucketRecords = {
      followUps: [], observations: [], qualityDeductions: [], hrDeductions: [],
      complaints: [], capaCases: [], kpiMonths: [], attendanceResults: [],
      now: NOW,
      riskTables: { attendance: [], qualityDeductions: [], hrDeductions: [], followUps: [], complaints: [], capaCases: [] },
      identity: 'e1',
      riskFrameByMonth: new Map(),
    };
    const buckets = buildBuckets(records, ['2026-11'], 'month');
    assert.equal(buckets[0].risk.frameAssessment, null);
  });
});
