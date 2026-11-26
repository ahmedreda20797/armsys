// ══════════════════════════════════════════════════════════════
//  Risk Intelligence — factor counting tests (Phase 3)
//
//  Pins the PARITY between the shared factor module and the rules
//  the Risk Center route has always applied, plus the traceability
//  contract (record ids behind every factor count).
// ══════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildRiskFactors,
  recordInMonth,
  thirtyDaysAgoKey,
  type RiskSourceTables,
} from '../factors';
import { computeRisk } from '@/lib/metrics';

const NOW = new Date('2026-11-20T12:00:00Z');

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

/** Identity resolver that treats employeeId as the identity (tests). */
const byEmployeeId = (id: string | null | undefined) => (id ? `emp:${id}` : null);

describe('risk-intelligence factors — month attribution', () => {
  it('attributes each table through its OWN stored date fields', () => {
    // YYYY-MM prefix (followUps.date)
    assert.equal(recordInMonth({ date: '2026-11-05' }, ['date'], '2026-11'), true);
    assert.equal(recordInMonth({ date: '2026-10-31' }, ['date'], '2026-11'), false);
    // DD/MM/YYYY display date (qualityDeductions.date)
    assert.equal(recordInMonth({ date: '05/11/2026' }, ['month', 'date'], '2026-11'), true);
    assert.equal(recordInMonth({ date: '31/10/2026' }, ['month', 'date'], '2026-11'), false);
    // stored month key wins first (qualityDeductions.month)
    assert.equal(recordInMonth({ month: '2026-11', date: '31/10/2026' }, ['month', 'date'], '2026-11'), true);
    // MM/YYYY labels
    assert.equal(recordInMonth({ month: '11/2026' }, ['month'], '2026-11'), true);
    // ISO timestamp (complaints.createdAt)
    assert.equal(recordInMonth({ createdAt: '2026-11-02T08:00:00Z' }, ['createdAt'], '2026-11'), true);
    // unattributable shapes never match
    assert.equal(recordInMonth({ date: '' }, ['date'], '2026-11'), false);
    assert.equal(recordInMonth({}, ['date'], '2026-11'), false);
  });

  it('thirtyDaysAgoKey returns the ISO day 30 days back', () => {
    assert.equal(thirtyDaysAgoKey(NOW), '2026-10-21');
  });
});

describe('risk-intelligence factors — counting parity + traceability', () => {
  it('counts follow-up factors exactly like the Risk Center route', () => {
    const tables = tablesOf({
      followUps: [
        { id: 'f1', employeeId: 'e1', date: '2026-11-01', status: 'open', priorityLevel: 'high', followUpType: 'quality' },
        { id: 'f2', employeeId: 'e1', date: '2026-11-03', status: 'under_follow_up', priorityLevel: 'low', followUpType: 'quality' },
        { id: 'f3', employeeId: 'e1', date: '2026-11-04', status: 'resolved', priorityLevel: 'critical', followUpType: 'behavior' },
        { id: 'f4', employeeId: 'e2', date: '2026-11-05', status: 'closed', priorityLevel: 'low', followUpType: 'quality' },
      ],
    });
    const factors = buildRiskFactors(tables, byEmployeeId, {
      monthKey: null,
      now: NOW,
      thirtyDaysAgoStr: '2026-10-21',
    });

    const e1 = factors.get('emp:e1')!;
    // open = open + under_follow_up (f3 resolved excluded — route parity)
    assert.equal(e1.input.openFollowUpCount, 2);
    assert.deepEqual(e1.records.openFollowUp, ['f1', 'f2']);
    assert.equal(e1.input.highPriorityFollowUpCount, 1);
    assert.deepEqual(e1.records.highPriorityFollowUp, ['f1']);
    // critical counts regardless of status (route parity: priority is counted on ALL records)
    assert.equal(e1.input.criticalFollowUpCount, 1);
    assert.deepEqual(e1.records.criticalFollowUp, ['f3']);
    // repeated: e1 has quality twice within the 30-day window
    assert.equal(e1.input.repeatedIssueCount, 1);
    assert.ok(e1.records.repeatedIssue.includes('f1'));
    assert.ok(e1.records.repeatedIssue.includes('f2'));

    // Canonical engine output — the module NEVER invents a formula.
    assert.deepEqual(e1.result, computeRisk(e1.input));
    assert.equal(e1.lastActivity, '2026-11-04');

    // e2 terminal records contribute no follow-up factors
    const e2 = factors.get('emp:e2')!;
    assert.equal(e2.input.openFollowUpCount, 0);
  });

  it('counts attendance, deductions, complaints with trace ids', () => {
    const tables = tablesOf({
      attendance: [
        { id: 'a1', employeeId: 'e1', date: '2026-11-02', status: 'late' },
        { id: 'a2', employeeId: 'e1', date: '2026-11-03', status: 'absent' },
        { id: 'a3', employeeId: 'e1', date: '2026-11-04', status: 'present' },
      ],
      qualityDeductions: [{ id: 'q1', employeeId: 'e1', month: '2026-11' }],
      hrDeductions: [{ id: 'h1', employeeId: 'e1', deductionDate: '2026-11-10' }],
      complaints: [
        { id: 'c1', employeeId: 'e1', createdAt: '2026-11-05T09:00:00Z', status: 'open' },
        { id: 'c2', employeeId: 'e1', createdAt: '2026-11-06T09:00:00Z', status: 'resolved' },
      ],
    });
    const factors = buildRiskFactors(tables, byEmployeeId, {
      monthKey: null,
      now: NOW,
      thirtyDaysAgoStr: '2026-10-21',
    });
    const e1 = factors.get('emp:e1')!;
    assert.equal(e1.input.delayCount, 1);
    assert.deepEqual(e1.records.delay, ['a1']);
    assert.equal(e1.input.absenceCount, 1);
    assert.deepEqual(e1.records.absence, ['a2']);
    assert.equal(e1.input.qualityCount, 1);
    assert.deepEqual(e1.records.quality, ['q1']);
    assert.equal(e1.input.hrCount, 1);
    assert.deepEqual(e1.records.hr, ['h1']);
    // only OPEN complaints count (canonical predicate)
    assert.equal(e1.input.openComplaintCount, 1);
    assert.deepEqual(e1.records.complaint, ['c1']);
    // last activity merges tables (complaint ISO timestamp wins)
    assert.equal(e1.lastActivity, '2026-11-06T09:00:00Z');
  });

  it('counts CAPA via primary + relatedEmployeeIds links', () => {
    const tables = tablesOf({
      capaCases: [
        {
          id: 'cp1', employeeId: 'e1', relatedEmployeeIds: ['e2'],
          status: 'corrective_action', priority: 'critical',
          correctiveDueDate: '2026-11-01', createdAt: '2026-11-01T00:00:00Z',
        },
        { id: 'cp2', employeeId: 'e1', status: 'closed', priority: 'low', createdAt: '2026-10-01T00:00:00Z' },
        { id: 'cp3', employeeId: 'e3', status: 'reopened', priority: 'low', createdAt: '2026-11-02T00:00:00Z' },
      ],
    });
    const factors = buildRiskFactors(tables, byEmployeeId, {
      monthKey: null,
      now: NOW,
      thirtyDaysAgoStr: '2026-10-21',
    });
    const e1 = factors.get('emp:e1')!;
    assert.equal(e1.input.openCapaCount, 1); // cp2 closed is terminal
    assert.equal(e1.input.overdueCapaCount, 1); // due 2026-11-01 < now
    assert.equal(e1.input.criticalCapaCount, 1);
    assert.deepEqual(e1.records.openCapa, ['cp1']);
    assert.deepEqual(e1.capaIds.sort(), ['cp1', 'cp2']);

    const e2 = factors.get('emp:e2')!;
    assert.equal(e2.input.openCapaCount, 1); // indirect link counts

    const e3 = factors.get('emp:e3')!;
    assert.equal(e3.input.reopenedCapaCount, 1);
    assert.deepEqual(e3.records.reopenedCapa, ['cp3']);
  });

  it('month-attributed mode counts ONLY the requested month records', () => {
    const tables = tablesOf({
      followUps: [
        { id: 'f1', employeeId: 'e1', date: '2026-10-15', status: 'open', priorityLevel: 'high', followUpType: 'quality' },
        { id: 'f2', employeeId: 'e1', date: '2026-11-02', status: 'open', priorityLevel: 'low', followUpType: 'quality' },
      ],
      qualityDeductions: [
        { id: 'q1', employeeId: 'e1', month: '2026-10' },
        { id: 'q2', employeeId: 'e1', date: '05/11/2026' },
      ],
    });
    const factors = buildRiskFactors(tables, byEmployeeId, {
      monthKey: '2026-11',
      now: NOW,
      thirtyDaysAgoStr: '2026-10-21',
    });
    const e1 = factors.get('emp:e1')!;
    assert.equal(e1.input.openFollowUpCount, 1);
    assert.deepEqual(e1.records.openFollowUp, ['f2']);
    // DD/MM/YYYY attribution path
    assert.equal(e1.input.qualityCount, 1);
    assert.deepEqual(e1.records.quality, ['q2']);
  });

  it('unlinked identities and null resolvers contribute nothing', () => {
    const tables = tablesOf({
      followUps: [
        { id: 'f1', employeeId: null, date: '2026-11-01', status: 'open', priorityLevel: 'low', followUpType: 'x' },
      ],
      complaints: [{ id: 'c1', employeeId: null, createdAt: '2026-11-01', status: 'open' }],
    });
    const factors = buildRiskFactors(tables, byEmployeeId, {
      monthKey: null,
      now: NOW,
      thirtyDaysAgoStr: '2026-10-21',
    });
    assert.equal(factors.size, 0);
  });
});
