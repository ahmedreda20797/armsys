// ══════════════════════════════════════════════════════════════
//  Follow-up Intelligence — monitoring analytics tests (Phase 3 §5)
//  Pins the defensible ACTIVITY definitions, canonical predicates,
//  recurring grouping, coverage, and the internal-monitoring-only
//  domain boundary.
// ══════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildMonitoringAnalytics,
  recordInPeriod,
  weekStartKey,
  type MonitoringPeriod,
} from '../monitoring';

const NOW = new Date('2026-11-20T10:00:00Z');
const PERIOD: MonitoringPeriod = { from: '2026-11-01', to: '2026-11-30', label: '2026-11' };

describe('followup-intelligence — period + week helpers', () => {
  it('membership uses the canonical record date by string compare', () => {
    assert.equal(recordInPeriod({ date: '2026-11-01' }, PERIOD), true);
    assert.equal(recordInPeriod({ date: '2026-11-30' }, PERIOD), true);
    assert.equal(recordInPeriod({ date: '2026-10-31' }, PERIOD), false);
    assert.equal(recordInPeriod({ date: '' }, PERIOD), false);
    assert.equal(recordInPeriod({}, PERIOD), false);
  });
  it('week buckets start on Monday (UTC-safe)', () => {
    assert.equal(weekStartKey('2026-11-20'), '2026-11-16'); // Friday → Monday
    assert.equal(weekStartKey('2026-11-16'), '2026-11-16'); // Monday itself
    assert.equal(weekStartKey('2026-11-01'), '2026-10-26'); // Sunday → previous Monday
  });
});

describe('followup-intelligence — analytics', () => {
  const records = [
    // In-period monitoring records by two quality-team creators
    { id: 'f1', employeeId: 'e1', date: '2026-11-02', status: 'open', priorityLevel: 'high', followUpType: 'quality', createdById: 'q1', createdByName: 'رائد', createdAt: '2026-11-02T08:00:00Z', updatedAt: '2026-11-02T08:00:00Z', responsiblePerson: 'q2', responsiblePersonName: 'سارة', department: 'المبيعات' },
    { id: 'f2', employeeId: 'e1', date: '2026-11-10', status: 'resolved', priorityLevel: 'low', followUpType: 'quality', createdById: 'q1', createdByName: 'رائد', createdAt: '2026-11-10T08:00:00Z', updatedAt: '2026-11-13T08:00:00Z', responsiblePerson: 'q2', responsiblePersonName: 'سارة', department: 'المبيعات' },
    { id: 'f3', employeeId: 'e2', date: '2026-11-15', status: 'under_follow_up', priorityLevel: 'critical', followUpType: 'behavior', createdById: 'q2', createdByName: 'سارة', createdAt: '2026-11-15T08:00:00Z', updatedAt: '2026-11-15T08:00:00Z', responsiblePerson: 'q2', responsiblePersonName: 'سارة', nextFollowUpDate: '2026-11-10', department: 'التشغيل' },
    // Out of period — excluded from everything
    { id: 'f4', employeeId: 'e3', date: '2026-10-15', status: 'open', priorityLevel: 'low', followUpType: 'quality', createdById: 'q1', createdByName: 'رائد', createdAt: '2026-10-15T08:00:00Z', updatedAt: '2026-10-15T08:00:00Z' },
    // Unparseable date — excluded (cannot verify membership)
    { id: 'f5', employeeId: 'e2', date: '', status: 'open', priorityLevel: 'low', followUpType: 'quality', createdById: 'q1', createdByName: 'رائد' },
  ];

  it('computes totals with canonical predicates only', () => {
    const a = buildMonitoringAnalytics({ records, period: PERIOD, now: NOW, totalEmployees: 10 });
    assert.equal(a.totals.records, 3);
    assert.equal(a.totals.active, 2);       // f1 open + f3 under_follow_up
    assert.equal(a.totals.closed, 1);       // f2 resolved
    assert.equal(a.totals.completionRate, 33.3);
    assert.equal(a.totals.overdue, 1);      // f3: nextFollowUpDate 2026-11-10 < now, active
    assert.ok(a.metricsBasis.includes('ليس هدفاً'));
  });

  it('builds day/week/month activity series from record dates', () => {
    const a = buildMonitoringAnalytics({ records, period: PERIOD, now: NOW, totalEmployees: 10 });
    assert.deepEqual(a.byMonth, [{ key: '2026-11', count: 3 }]);
    assert.equal(a.byWeek.length, 2); // weeks of 2026-11-02 and 2026-11-09/16
    assert.equal(a.byDay.length, 3);
  });

  it('groups recurring observations deterministically (employee + type)', () => {
    const a = buildMonitoringAnalytics({ records, period: PERIOD, now: NOW, totalEmployees: 10 });
    const rec = a.recurring.find((g) => g.key === 'e1|quality')!;
    assert.ok(rec);
    assert.equal(rec.count, 2);
    assert.equal(rec.firstDate, '2026-11-02');
    assert.equal(rec.lastDate, '2026-11-10');
    assert.deepEqual(rec.recordIds.sort(), ['f1', 'f2']);
    // e2|behavior occurs once — not recurring
    assert.equal(a.recurring.some((g) => g.key === 'e2|behavior'), false);
  });

  it('computes quality-team workload with defensible definitions', () => {
    const a = buildMonitoringAnalytics({ records, period: PERIOD, now: NOW, totalEmployees: 10 });
    const q1 = a.byCreator.find((w) => w.actorId === 'q1')!;
    assert.equal(q1.recordsCreated, 2);
    assert.equal(q1.distinctEmployees, 1);
    assert.equal(q1.closedRecords, 1);
    assert.equal(q1.avgClosureDays, 3); // f2: created 10th, updated 13th
    const q2resp = a.byResponsible.find((w) => w.actorId === 'q2')!;
    assert.equal(q2resp.recordsCreated, 3);
    assert.equal(q2resp.overdueRecords, 1);
  });

  it('coverage = monitored / authorized population (never a volume target)', () => {
    const a = buildMonitoringAnalytics({ records, period: PERIOD, now: NOW, totalEmployees: 10 });
    assert.equal(a.coverage.monitoredEmployees, 2);
    assert.equal(a.coverage.coveragePercent, 20);
    assert.deepEqual(a.coverage.monitoredEmployeeIds.sort(), ['e1', 'e2']);
  });

  it('department distribution uses the stored snapshot field', () => {
    const a = buildMonitoringAnalytics({ records, period: PERIOD, now: NOW, totalEmployees: 10 });
    const sales = a.byDepartment.find((d) => d.department === 'المبيعات')!;
    assert.equal(sales.count, 2);
    assert.equal(sales.monitoredEmployees, 1);
  });
});
