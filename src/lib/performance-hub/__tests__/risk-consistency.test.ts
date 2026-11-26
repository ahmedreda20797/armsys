// ══════════════════════════════════════════════════════════════
//  P0-B REPRODUCTION — Risk score consistency: History vs Risk Center
//
//  Both views must produce IDENTICAL canonical operational risk
//  scores for identical employee identity, scope, inputs and as-of
//  semantics. This test exercises BOTH code paths end-to-end on the
//  same record set and asserts score equality.
//
//  Known divergence under test: hub counts repeating types per type;
//  Risk Center counts a per-type flag (0/1). With ≥2 repeating types
//  the hub score exceeds the canonical score.
// ══════════════════════════════════════════════════════════════

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  computePeriodRisk,
  type HubPeriodRiskRecords,
} from '@/lib/performance-hub/risk-block';
import {
  computeRisk,
  type RiskInput,
} from '@/lib/metrics';
import { buildRiskFactors } from '@/lib/risk-intelligence/factors';
import { employeeIdentityKey } from '@/lib/risk/employee-identity';

// ── Canonical Risk Center identity resolver for the test set ──
const employees = [
  { id: 'emp-1', code: 'EMP-1', name: 'أحمد' },
];
const idKey = (recordId: string | null | undefined) =>
  recordId ? employeeIdentityKey({ code: null, name: recordId }) : null;

const NOW = new Date('2026-11-20T12:00:00Z');

function fu(
  id: string,
  status: string,
  priorityLevel: 'low' | 'medium' | 'high' | 'critical' = 'medium',
  followUpType: string = 'quality',
  date: string = '2026-11-05',
) {
  return { id, employeeId: 'emp-1', status, priorityLevel, followUpType, date };
}

function buildRecords(followUps: any[]): HubPeriodRiskRecords {
  return {
    attendanceResult: null,
    qualityDeductionCount: 0,
    hrCount: 0,
    followUps,
    complaints: [],
    capaCases: [],
    now: NOW,
  };
}

describe('P0-B — risk score consistency (canonical formula parity)', () => {
  it('two repeating follow-up types: hub path MUST equal canonical path', () => {
    // 'quality' twice, 'behavior' twice within the same month → both
    // views should flag repetition identically.
    const records = buildRecords([
      fu('f-q-1', 'open', 'medium', 'quality', '2026-11-01'),
      fu('f-q-2', 'open', 'medium', 'quality', '2026-11-02'),
      fu('f-b-1', 'open', 'medium', 'behavior', '2026-11-03'),
      fu('f-b-2', 'open', 'medium', 'behavior', '2026-11-04'),
    ]);

    const hub = computePeriodRisk(records);

    // Canonical path: buildRiskFactors over the same month-attributed
    // records, then computeRisk — identical inputs, identical engine.
    const tables = {
      attendance: [],
      qualityDeductions: [],
      hrDeductions: [],
      followUps: records.followUps,
      complaints: [],
      capaCases: [],
    };
    const factors = buildRiskFactors(tables, idKey, {
      monthKey: '2026-11',
      now: NOW,
      thirtyDaysAgoStr: '2026-10-21',
    });
    const bundle = factors.get(idKey('emp-1') as string);
    assert.ok(bundle, 'emp-1 must be in the factor bundle map');
    const canonical = computeRisk(bundle!.input);

    // REQUIRED outcome: identical operational risk score.
    assert.equal(
      hub.score,
      canonical.score,
      `hub score ${hub.score} !== canonical score ${canonical.score} — repeatedIssueCount counting diverges`,
    );
    assert.equal(hub.level, canonical.level);
  });

  it('single repeating type: paths agree', () => {
    const records = buildRecords([
      fu('f-q-1', 'open', 'medium', 'quality', '2026-11-01'),
      fu('f-q-2', 'open', 'medium', 'quality', '2026-11-02'),
    ]);
    const hub = computePeriodRisk(records);

    const tables = {
      attendance: [], qualityDeductions: [], hrDeductions: [],
      followUps: records.followUps, complaints: [], capaCases: [],
    };
    const factors = buildRiskFactors(tables, idKey, {
      monthKey: '2026-11', now: NOW, thirtyDaysAgoStr: '2026-10-21',
    });
    const bundle = factors.get(idKey('emp-1') as string);
    const canonical = computeRisk(bundle!.input);
    assert.equal(hub.score, canonical.score);
  });

  it('no repetition: paths agree', () => {
    const records = buildRecords([
      fu('f-q-1', 'open', 'medium', 'quality', '2026-11-01'),
      fu('f-b-1', 'open', 'medium', 'behavior', '2026-11-02'),
    ]);
    const hub = computePeriodRisk(records);

    const tables = {
      attendance: [], qualityDeductions: [], hrDeductions: [],
      followUps: records.followUps, complaints: [], capaCases: [],
    };
    const factors = buildRiskFactors(tables, idKey, {
      monthKey: '2026-11', now: NOW, thirtyDaysAgoStr: '2026-10-21',
    });
    const bundle = factors.get(idKey('emp-1') as string);
    const canonical = computeRisk(bundle!.input);
    assert.equal(hub.score, canonical.score);
  });

  it('fixed: two repeating types produce equal hub and canonical scores (no per-type inflation)', () => {
    const records = buildRecords([
      fu('f-q-1', 'open', 'medium', 'quality', '2026-11-01'),
      fu('f-q-2', 'open', 'medium', 'quality', '2026-11-02'),
      fu('f-b-1', 'open', 'medium', 'behavior', '2026-11-03'),
      fu('f-b-2', 'open', 'medium', 'behavior', '2026-11-04'),
    ]);
    const hub = computePeriodRisk(records);

    // Canonical path.
    const tables = {
      attendance: [], qualityDeductions: [], hrDeductions: [],
      followUps: records.followUps, complaints: [], capaCases: [],
    };
    const factors = buildRiskFactors(tables, idKey, {
      monthKey: '2026-11', now: NOW, thirtyDaysAgoStr: '2026-10-21',
    });
    const bundle = factors.get(idKey('emp-1') as string);
    const canonical = computeRisk(bundle!.input);

    // After fix: hub no longer inflates repeatedIssueCount per type.
    assert.equal(hub.score, canonical.score);
    assert.equal(hub.score, computeRisk({
      delayCount: 0, absenceCount: 0, qualityCount: 0, hrCount: 0,
      openFollowUpCount: 4, highPriorityFollowUpCount: 0, criticalFollowUpCount: 0,
      openComplaintCount: 0,
      repeatedIssueCount: 1, openCapaCount: 0, overdueCapaCount: 0,
      criticalCapaCount: 0, reopenedCapaCount: 0,
    }).score);
  });

  it('mixed statuses/priorities and open complaints: follow-up factors agree', () => {
    const records = buildRecords([
      fu('f-1', 'open', 'critical'),
      fu('f-2', 'under_follow_up', 'high'),
      fu('f-3', 'closed', 'high'),
      fu('f-4', 'cancelled', 'critical'),
      fu('f-5', 'resolved', 'low'),
      fu('f-6', 'under_review', 'low', 'training'),
      fu('f-7', 'open', 'low', 'training'),
    ]);
    records.complaints = [
      { id: 'c-1', employeeId: 'emp-1', status: 'open', createdAt: '2026-11-10T00:00:00Z' },
      { id: 'c-2', employeeId: 'emp-1', status: 'closed', createdAt: '2026-11-11T00:00:00Z' },
      // Loader contract: loadComplaints(employeeId) pre-scopes to the
      // employee — another employee's complaint never reaches this path.
    ] as any;
    const hub = computePeriodRisk(records);

    const factors = buildRiskFactors(
      { attendance: [], qualityDeductions: [], hrDeductions: [], followUps: records.followUps, complaints: records.complaints, capaCases: [] },
      idKey,
      { monthKey: '2026-11', now: NOW, thirtyDaysAgoStr: '2026-10-21' },
    );
    const bundle = factors.get(idKey('emp-1') as string)!;
    assert.equal(hub.score, computeRisk(bundle.input).score);
    assert.equal(bundle.input.openFollowUpCount, 4, 'open + under_follow_up + under_review ×2');
    assert.equal(bundle.input.criticalFollowUpCount, 2, 'priority counts include every status on both paths');
    assert.equal(bundle.input.openComplaintCount, 1);
  });
});

// ─────────────────────────────────────────────────────────────
//  KNOWN, DOCUMENTED temporal distinctions (NOT defects) — pinned
//  so they can never become silent again. The Performance Hub is a
//  PERIOD view that still carries the employee's CURRENT open CAPA
//  cases; the Risk Center's month-attributed mode answers "what was
//  RECORDED in that month". These are different questions.
// ══════════════════════════════════════════════════════════════
describe('P0-B — documented temporal distinctions between Hub and Risk Center', () => {
  const oldOpenCapa = {
    id: 'capa-old', capaId: 'CAPA-2026-001', title: 'قديم', department: 'd',
    employeeId: 'emp-1', status: 'open', priority: 'high', slaDays: 30,
    createdAt: '2026-08-01T00:00:00Z', relatedFollowUpId: null, relatedRiskId: null,
    relatedComplaintId: null, relatedQualityDeductionId: null, relatedHrDeductionId: null,
    createdBy: 'u',
  } as any;

  it('an open CAPA created in an EARLIER month: Hub counts it, Risk Center month mode does not', () => {
    const hub = computePeriodRisk(buildRecords([fu('f-1', 'open')]));
    const withCapa = buildRecords([fu('f-1', 'open')]);
    withCapa.capaCases = [oldOpenCapa] as any;
    const hubWithCapa = computePeriodRisk(withCapa);
    assert.ok(hubWithCapa.score > hub.score, 'the period view carries the still-open CAPA');

    const month = buildRiskFactors(
      { attendance: [], qualityDeductions: [], hrDeductions: [], followUps: withCapa.followUps, complaints: [], capaCases: [oldOpenCapa] },
      idKey, { monthKey: '2026-11', now: NOW, thirtyDaysAgoStr: '2026-10-21' },
    ).get(idKey('emp-1') as string)!;
    assert.equal(month.input.openCapaCount, 0, 'month mode attributes CAPA by createdAt');

    // In ROLLING mode (current state) the Risk Center does count it —
    // the same question the Hub answers for CAPA.
    const rolling = buildRiskFactors(
      { attendance: [], qualityDeductions: [], hrDeductions: [], followUps: withCapa.followUps, complaints: [], capaCases: [oldOpenCapa] },
      idKey, { monthKey: null, now: NOW, thirtyDaysAgoStr: '2026-10-21' },
    ).get(idKey('emp-1') as string)!;
    assert.equal(rolling.input.openCapaCount, 1);
    assert.equal(rolling.input.overdueCapaCount, 1);
  });

  it('the repeated-issue window is anchored to NOW in the canonical path', () => {
    // Two same-type records 12 days apart: repeated while both sit
    // inside the 30-day window…
    const near = buildRecords([fu('a', 'open', 'medium', 'quality', '2026-11-10'), fu('b', 'open', 'medium', 'quality', '2026-11-12')]);
    const inWindow = buildRiskFactors(
      { attendance: [], qualityDeductions: [], hrDeductions: [], followUps: near.followUps, complaints: [], capaCases: [] },
      idKey, { monthKey: '2026-11', now: NOW, thirtyDaysAgoStr: '2026-10-21' },
    ).get(idKey('emp-1') as string)!;
    assert.equal(inWindow.input.repeatedIssueCount, 1);

    // …and NOT repeated once both fall before the window, even though
    // they are still same-type records inside the same month.
    const earlier = buildRiskFactors(
      { attendance: [], qualityDeductions: [], hrDeductions: [], followUps: near.followUps, complaints: [], capaCases: [] },
      idKey, { monthKey: '2026-11', now: NOW, thirtyDaysAgoStr: '2026-11-15' },
    ).get(idKey('emp-1') as string)!;
    assert.equal(earlier.input.repeatedIssueCount, 0);
  });
});
