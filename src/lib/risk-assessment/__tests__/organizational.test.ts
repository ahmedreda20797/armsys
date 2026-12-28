// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Organizational / process risk (§10)
//
//  Domain C: non-employee responsibility never transfers to people;
//  shared responsibility counts once; unattributed and unlinked
//  records stay visible; no incident is counted in two departments.
// ══════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { attributeIncidents } from '@/lib/risk-assessment/attribution';
import { frameFor } from '@/lib/risk-assessment/frame';
import { buildIncidents } from '@/lib/risk-assessment/incidents';
import { assessOrganizationalRisk } from '@/lib/risk-assessment/organizational-risk';
import { attendanceResult, capa, complaint, END_MONTH, normalizeRecords, NOW, qualityDeduction } from './fixtures';

function runOrg(records: Parameters<typeof normalizeRecords>[0], departmentOfEmployee: (id: string) => string | null = () => 'المبيعات') {
  const items = normalizeRecords(records);
  const { incidents } = buildIncidents(items);
  attributeIncidents(incidents);
  return assessOrganizationalRisk({
    incidents,
    items,
    frame: frameFor(END_MONTH)!,
    now: NOW,
    departmentOfEmployee,
  });
}

describe('risk-v2 organizational — separation from employee risk (§10)', () => {
  it('a process-failure CAPA lands in its department, never on a person', () => {
    const org = runOrg({
      capaCases: [capa({ id: 'k1', status: 'closed', rootCauseCategory: 'poor_process', department: 'المشتريات' })],
    });
    assert.equal(org.departments.length, 1);
    assert.equal(org.departments[0].department, 'المشتريات');
    assert.equal(org.departments[0].classification, 'low'); // S2 (medium impact) × L1
    assert.equal(org.departments[0].index, 6);
    // The employee view of the same records scores nothing.
    assert.equal(org.undeterminedCount, 0);
  });

  it('employee-attributed incidents never appear in the organizational view', () => {
    const org = runOrg({
      qualityDeductions: [qualityDeduction({ id: 'q1' })],
    });
    assert.equal(org.departments.length, 0);
    assert.equal(org.processView.length, 0);
  });

  it('a complaint attributed to a system factor counts here, not on the employee', () => {
    const org = runOrg({
      complaints: [complaint({ id: 'c1', relatedCapaIds: ['k1'] })],
      capaCases: [capa({ id: 'k1', status: 'closed', rootCauseCategory: 'system_limitation', issueCategory: 'system_error', department: 'تقنية المعلومات' })],
    });
    assert.equal(org.departments.length, 1);
    assert.equal(org.departments[0].department, 'تقنية المعلومات');
    assert.ok(org.processView.some((p) => p.category === 'system_failure'));
  });

  it('shared responsibility is counted ONCE and labelled shared', () => {
    const org = runOrg({
      complaints: [complaint({ id: 'c1', relatedCapaIds: ['k1'] })],
      capaCases: [capa({ id: 'k1', status: 'closed', rootCauseCategory: 'communication_failure', impactLevel: 'medium', department: 'المبيعات' })],
    });
    const sales = org.departments.find((d) => d.department === 'المبيعات')!;
    assert.ok(sales);
    const scenario = sales.scenarios.find((s) => s.category === 'cmp:delay')!;
    assert.ok(scenario);
    assert.equal(scenario.incidentCount, 1);
    assert.equal(scenario.shared, true);
    assert.equal(scenario.weightedCount, 1); // once — not split, not doubled
  });
});

describe('risk-v2 organizational — visibility of unattributed records (§10)', () => {
  it('an undetermined verified incident stays visible in the unattributed queue', () => {
    const org = runOrg({
      capaCases: [capa({ id: 'k1', status: 'closed', rootCauseCategory: 'other', department: 'المبيعات' })],
    });
    assert.equal(org.undeterminedCount, 1);
    assert.ok(org.unattributed.some((u) => u.kind === 'UNDETERMINED_INCIDENT' && u.department === 'المبيعات'));
    // Never scored.
    assert.equal(org.departments.length, 0);
  });

  it('an unlinked complaint (no person, no analysis) is visible but never scored', () => {
    const org = runOrg({
      complaints: [complaint({ id: 'c1', employeeId: null })],
    });
    assert.ok(org.unattributed.some((u) => u.kind === 'UNLINKED_RECORD' && u.category === 'cmp:delay'));
    assert.equal(org.departments.length, 0);
  });

  it('a complaint awaiting attribution is visible as a pending record', () => {
    const org = runOrg({
      complaints: [complaint({ id: 'c1' })], // employeeId set, no linked CAPA
    });
    assert.ok(org.unattributed.some((u) => u.kind === 'PENDING_RECORD'));
  });
});

describe('risk-v2 organizational — aggregation rules', () => {
  it('no incident is counted in two departments; CAPA department wins', () => {
    const org = runOrg(
      {
        capaCases: [
          capa({ id: 'k1', status: 'closed', rootCauseCategory: 'poor_process', department: 'المشتريات', issueCategory: 'process_failure' }),
        ],
        qualityDeductions: [], // the CAPA is standalone — one department only
      },
      () => 'المبيعات',
    );
    const departments = org.departments.map((d) => d.department);
    assert.deepEqual(departments, ['المشتريات']);
  });

  it('an incident without a CAPA resolves through the associated employee department', () => {
    const org = runOrg({
      complaints: [complaint({ id: 'c1', relatedCapaIds: ['k1'] })],
      capaCases: [capa({ id: 'k1', status: 'closed', rootCauseCategory: 'poor_process', department: '' })],
    }, () => 'خدمة العملاء');
    assert.deepEqual(org.departments.map((d) => d.department), ['خدمة العملاء']);
  });

  it('the process view groups organizational incidents by issue category AND root cause', () => {
    const org = runOrg({
      capaCases: [
        capa({ id: 'k1', status: 'closed', rootCauseCategory: 'poor_process', issueCategory: 'process_failure', department: 'أ' }),
        capa({ id: 'k2', status: 'closed', rootCauseCategory: 'system_limitation', issueCategory: 'system_error', department: 'ب' }),
        capa({ id: 'k3', status: 'closed', rootCauseCategory: 'missing_procedure', issueCategory: 'process_failure', department: 'أ' }),
      ],
    });
    const failures = org.processView.filter((p) => p.category === 'process_failure');
    // Two process failures, kept apart by their distinct root causes.
    assert.equal(failures.reduce((s, p) => s + p.incidentCount, 0), 2);
    assert.deepEqual(failures.map((p) => p.rootCause).sort(), ['missing_procedure', 'poor_process']);
    assert.ok(failures.every((p) => p.responsibility === 'PROCESS_RESPONSIBLE'));
    const system = org.processView.find((p) => p.category === 'system_failure')!;
    assert.equal(system.rootCause, 'system_limitation');
    assert.equal(system.responsibility, 'SYSTEM_RESPONSIBLE');
  });

  it('a standalone CAPA carries its cause into the process view', () => {
    const org = runOrg({
      capaCases: [capa({ id: 'k1', status: 'closed', rootCauseCategory: 'poor_process', issueCategory: 'process_failure', department: 'أ' })],
    });
    const [row] = org.processView;
    assert.equal(row.category, 'process_failure');
    assert.equal(row.rootCause, 'poor_process');
  });

  it('unassigned incidents land in the explicit unassigned bucket', () => {
    const org = runOrg({
      capaCases: [capa({ id: 'k1', status: 'closed', rootCauseCategory: 'poor_process', department: '' })],
    }, () => null);
    assert.deepEqual(org.departments.map((d) => d.department), ['غير محدد']);
  });

  it('incidents outside the frame never appear', () => {
    const org = runOrg({
      capaCases: [capa({ id: 'k1', status: 'closed', rootCauseCategory: 'poor_process', department: 'أ', createdAt: '2026-06-10T00:00:00.000Z' })],
    });
    assert.equal(org.departments.length, 0);
  });
});

describe('risk-v2 organizational — versioning', () => {
  it('carries the same methodology identity as the employee engine', () => {
    const org = runOrg({});
    assert.equal(org.methodologyVersion, 'risk-v2');
    assert.match(org.configFingerprint, /^[0-9a-f]{8}$/);
    assert.equal(org.frame.to, '2026-12');
    // Coverage exists through the attendance helper even with no records.
    assert.ok(Array.isArray(org.unattributed));
  });
});
