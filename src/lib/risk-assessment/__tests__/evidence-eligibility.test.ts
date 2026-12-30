// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Evidence eligibility per source (§5.3)
//
//  Business-meaning assertions: which record states count, which
//  stay pending, which are excluded and WHY.
// ══════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { normalizeFollowUps } from '@/lib/risk-assessment/evidence/follow-ups';
import { normalizeObservations } from '@/lib/risk-assessment/evidence/observations';
import { normalizeQualityDeductions, normalizeHrDeductions } from '@/lib/risk-assessment/evidence/deductions';
import { normalizeAttendanceResults } from '@/lib/risk-assessment/evidence/attendance';
import { normalizeComplaints } from '@/lib/risk-assessment/evidence/complaints';
import { normalizeCapaCases } from '@/lib/risk-assessment/evidence/capa';
import { evaluateKpiSignal } from '@/lib/risk-assessment/evidence/kpi';
import { attendanceDay, attendanceResult, complaint, capa, followUp, hrDeduction, observation, qualityDeduction, EMP } from './fixtures';

const stateOf = (items: ReturnType<typeof normalizeFollowUps>, id: string) =>
  items.find((i) => i.recordId === id)!;

describe('risk-v2 evidence — Daily Follow-up (§5.3.1)', () => {
  it('an incident-type follow-up is PENDING — it cannot verify itself (score consequence unchanged)', () => {
    const [item] = normalizeFollowUps([followUp({ id: 'fu1' })]);
    assert.equal(item.state, 'PENDING');
    // §4 RECORD-DOCTRINE — the reason names the ACTUAL pending cause:
    // the record IS documented internally; what is pending is the
    // verification step, never its documentation.
    assert.equal(item.stateReason, 'INTERNAL_PENDING_VERIFICATION');
    assert.equal(item.category, 'quality_issue');
    assert.equal(item.dimension, 'quality');
    // Severity from an unreviewed priority is flagged unverified.
    assert.equal(item.severity?.verified, false);
  });

  // ── §4 RECORD-DOCTRINE — three SEPARATE concepts ──
  it('§4: a complete internal follow-up is "recorded — awaiting verification", NEVER "undocumented"', () => {
    const [item] = normalizeFollowUps([
      followUp({ id: 'fu-doc', subject: 'تأخر في الرد على العميل', detailedDescription: 'تم رصد تأخر 3 أيام' }),
    ]);
    assert.equal(item.state, 'PENDING');
    assert.equal(item.stateReason, 'INTERNAL_PENDING_VERIFICATION');
  });

  it('§4: a follow-up with no employee on the record reports MISSING attribution', () => {
    const [item] = normalizeFollowUps([followUp({ id: 'fu-noemp', employeeId: undefined })]);
    assert.equal(item.state, 'PENDING');
    assert.equal(item.stateReason, 'MISSING_EMPLOYEE_ATTRIBUTION');
  });

  it('§4: a follow-up with neither subject nor description reports INSUFFICIENT details', () => {
    const [item] = normalizeFollowUps([followUp({ id: 'fu-empty', subject: '', detailedDescription: '  ' })]);
    assert.equal(item.state, 'PENDING');
    assert.equal(item.stateReason, 'INSUFFICIENT_INCIDENT_DETAILS');
  });

  it('§4: the absence of an external attachment NEVER changes the pending reason', () => {
    const bare = normalizeFollowUps([followUp({ id: 'fu-bare', evidence: null, attachments: [] })])[0];
    const withAttachment = normalizeFollowUps([followUp({ id: 'fu-att', evidence: 'https://drive/x', attachments: ['a.png'] })])[0];
    assert.equal(bare.stateReason, 'INTERNAL_PENDING_VERIFICATION');
    assert.equal(withAttachment.stateReason, 'INTERNAL_PENDING_VERIFICATION');
    // Both are PENDING with weight 0 — no automatic approval, no
    // automatic rejection, and attachments alone never make a record
    // risk-eligible.
    assert.equal(bare.state, 'PENDING');
    assert.equal(withAttachment.state, 'PENDING');
  });

  it('cancelled and non-incident types are excluded with reasons', () => {
    const items = normalizeFollowUps([
      followUp({ id: 'fu-c', status: 'cancelled' }),
      followUp({ id: 'fu-p', followUpType: 'positive' }),
      followUp({ id: 'fu-t', followUpType: 'training' }),
    ]);
    assert.equal(stateOf(items, 'fu-c').stateReason, 'CANCELLED');
    assert.equal(stateOf(items, 'fu-p').stateReason, 'NON_INCIDENT_TYPE');
    assert.equal(stateOf(items, 'fu-t').stateReason, 'NON_INCIDENT_TYPE');
  });

  it('a dynamic follow-up type keeps its own key and the operational default', () => {
    const [item] = normalizeFollowUps([followUp({ id: 'fu-d', followUpType: 'warehouse_safety' })]);
    assert.equal(item.category, 'fu:warehouse_safety');
    assert.equal(item.dimension, 'operational');
  });

  it('explicit links are collected for clustering (CAPA + either deduction table)', () => {
    const [item] = normalizeFollowUps([
      followUp({ id: 'fu-l', relatedCapaId: 'capa-9', relatedDeductionId: 'qd-9' }),
    ]);
    assert.ok(item.links.includes('capa:capa-9'));
    assert.ok(item.links.includes('qualityDeduction:qd-9'));
    assert.ok(item.links.includes('hrDeduction:qd-9'));
  });

  it('month attribution tolerates the stored date shapes', () => {
    const [iso] = normalizeFollowUps([followUp({ id: 'a', date: '2026-11-05' })]);
    assert.equal(iso.monthKey, '2026-11');
    assert.equal(iso.isoDay, '2026-11-05');
  });
});

describe('risk-v2 evidence — Quality Observations (§5.4)', () => {
  it('an approved point-deduction observation is ELIGIBLE (record approval)', () => {
    const [item] = normalizeObservations([observation({ id: 'o1' })]);
    assert.equal(item.state, 'ELIGIBLE');
    assert.equal(item.verification, 'RECORD_APPROVAL');
    assert.equal(item.responsibility, 'EMPLOYEE_RESPONSIBLE');
    assert.equal(item.severity?.verified, true);
    assert.equal(item.monthKey, '2026-12');
  });

  it('pending approval stays PENDING; rejected / bonus / non-point are excluded', () => {
    const items = normalizeObservations([
      observation({ id: 'o-p', approvalStatus: 'pending' }),
      observation({ id: 'o-r', approvalStatus: 'rejected' }),
      observation({ id: 'o-b', isBonus: true }),
      observation({ id: 'o-n', applyPointDeduction: false }),
    ]);
    assert.equal(stateOf(items, 'o-p').stateReason, 'AWAITING_APPROVAL');
    assert.equal(stateOf(items, 'o-r').stateReason, 'REJECTED');
    assert.equal(stateOf(items, 'o-b').stateReason, 'BONUS');
    assert.equal(stateOf(items, 'o-n').stateReason, 'NOT_A_DEDUCTION');
  });

  it('a migration marker identifies the legacy deduction it replaces', () => {
    const [item] = normalizeObservations([
      observation({ id: 'o-m', clientRequestId: 'legacy_quality_migration:qd-77' }),
    ]);
    assert.equal(item.migratedSourceKey, 'qualityDeduction:qd-77');
  });

  it('severity follows the observation own scale', () => {
    const [critical] = normalizeObservations([observation({ id: 'o-c', severity: 'critical' })]);
    assert.equal(critical.severity?.value, 4);
  });
});

describe('risk-v2 evidence — Quality deductions (§WORKFLOW parity)', () => {
  it('approved → ELIGIBLE; legacy (no status) → ELIGIBLE with LEGACY_LIVE flag', () => {
    const [approved] = normalizeQualityDeductions([qualityDeduction({ id: 'q1' })]);
    assert.equal(approved.state, 'ELIGIBLE');
    assert.equal(approved.verification, 'RECORD_APPROVAL');
    assert.equal(approved.legacyNoApproval, false);

    const [legacy] = normalizeQualityDeductions([qualityDeduction({ id: 'q2', approvalStatus: undefined })]);
    assert.equal(legacy.state, 'ELIGIBLE');
    assert.equal(legacy.verification, 'LEGACY_LIVE');
    assert.equal(legacy.legacyNoApproval, true);
  });

  it('pending → PENDING; rejected / archived → EXCLUDED', () => {
    const items = normalizeQualityDeductions([
      qualityDeduction({ id: 'q-p', approvalStatus: 'pending' }),
      qualityDeduction({ id: 'q-r', approvalStatus: 'rejected' }),
      qualityDeduction({ id: 'q-a', archived: true }),
    ]);
    assert.equal(stateOf(items, 'q-p').stateReason, 'AWAITING_APPROVAL');
    assert.equal(stateOf(items, 'q-r').stateReason, 'REJECTED');
    assert.equal(stateOf(items, 'q-a').stateReason, 'ARCHIVED');
  });

  it('type drives severity: quality_issue 2, compliance 3, safety 4', () => {
    const items = normalizeQualityDeductions([
      qualityDeduction({ id: 'a', type: 'quality_issue' }),
      qualityDeduction({ id: 'b', type: 'compliance' }),
      qualityDeduction({ id: 'c', type: 'safety' }),
    ]);
    assert.equal(stateOf(items, 'a').severity?.value, 2);
    assert.equal(stateOf(items, 'b').severity?.value, 3);
    assert.equal(stateOf(items, 'c').severity?.value, 4);
  });
});

describe('risk-v2 evidence — HR deductions (§5.4)', () => {
  it('approved → ELIGIBLE; pending → PENDING; rejected / archived → EXCLUDED', () => {
    const items = normalizeHrDeductions([
      hrDeduction({ id: 'h1' }),
      hrDeduction({ id: 'h2', status: 'pending' }),
      hrDeduction({ id: 'h3', status: 'rejected' }),
      hrDeduction({ id: 'h4', archived: true }),
    ]);
    assert.equal(stateOf(items, 'h1').state, 'ELIGIBLE');
    assert.equal(stateOf(items, 'h2').stateReason, 'AWAITING_APPROVAL');
    assert.equal(stateOf(items, 'h3').stateReason, 'REJECTED');
    assert.equal(stateOf(items, 'h4').stateReason, 'ARCHIVED');
  });

  it('no severity field exists — all HR deductions count as Moderate (documented)', () => {
    const [item] = normalizeHrDeductions([hrDeduction({ id: 'h-s' })]);
    assert.equal(item.severity?.value, 2);
    assert.equal(item.category, 'policy_violation');
    assert.equal(item.dimension, 'conduct');
  });
});

describe('risk-v2 evidence — Attendance (canonical monthly results)', () => {
  it('late tiers map to their own severities', () => {
    const items = normalizeAttendanceResults([
      attendanceResult({
        id: 'r1',
        daily: [
          attendanceDay('2026-12-01', { status: 'late', ruleApplied: 'attendance-late', lateTier: 'late15', lateDeductionDays: 0.25, deductionDays: 0.25 }),
          attendanceDay('2026-12-02', { status: 'late', ruleApplied: 'attendance-late', lateTier: 'late30', lateDeductionDays: 0.5, deductionDays: 0.5 }),
          attendanceDay('2026-12-03', { status: 'late', ruleApplied: 'attendance-late', lateTier: 'late60', lateDeductionDays: 1, deductionDays: 1 }),
        ],
      }),
    ]);
    const eligible = items.filter((i) => i.state === 'ELIGIBLE');
    assert.equal(eligible.length, 3);
    assert.deepEqual(eligible.map((i) => i.severity?.value).sort(), [1, 2, 3]);
    assert.ok(eligible.every((i) => i.category === 'lateness'));
    assert.ok(eligible.every((i) => i.verification === 'ENGINE_DETERMINATION'));
  });

  it('confirmed unauthorized absence is ELIGIBLE at severity 3', () => {
    const items = normalizeAttendanceResults([
      attendanceResult({
        id: 'r2',
        daily: [attendanceDay('2026-12-05', { status: 'absent', ruleApplied: 'attendance-absent', absenceDeductionDays: 1, deductionDays: 1 })],
      }),
    ]);
    assert.equal(items.length, 1);
    assert.equal(items[0].state, 'ELIGIBLE');
    assert.equal(items[0].category, 'unauthorized_absence');
    assert.equal(items[0].severity?.value, 3);
  });

  it('approved leave, waivers and the free allowance are never employee risk', () => {
    const items = normalizeAttendanceResults([
      attendanceResult({
        id: 'r3',
        daily: [
          attendanceDay('2026-12-07', { ruleApplied: 'excuse-approved', status: 'exempt', absenceDeductionDays: 1, deductionDays: 1 }),
          attendanceDay('2026-12-08', { ruleApplied: 'excuse-approved-exempt', status: 'exempt' }),
          attendanceDay('2026-12-09', { ruleApplied: 'request-approved', status: 'exempt' }),
          attendanceDay('2026-12-10', { waived: true, waivedTypes: ['late'] }),
          attendanceDay('2026-12-11', { autoFree: true, absenceDeductionDays: 1, deductionDays: 1 }),
        ],
      }),
    ]);
    assert.ok(items.every((i) => i.state === 'EXCLUDED'));
    assert.deepEqual(
      items.map((i) => i.stateReason).sort(),
      ['ALLOWANCE', 'APPROVED', 'APPROVED', 'APPROVED', 'WAIVED'],
    );
  });

  it('pending-request days are PENDING; no-record days are unresolved or data absence', () => {
    const items = normalizeAttendanceResults([
      attendanceResult({
        id: 'r4',
        daily: [
          attendanceDay('2026-12-14', { ruleApplied: 'excuse-pending', pendingFinalization: true, unaccounted: true, absenceDeductionDays: 1, deductionDays: 1 }),
          // No record AND a deduction after the allowance: an unaccounted
          // absence — awaiting review, neither confirmed nor dropped.
          attendanceDay('2026-12-15', { ruleApplied: 'no-record', unaccounted: true, absenceDeductionDays: 1, deductionDays: 1 }),
          // No record and no deduction: pure data absence.
          attendanceDay('2026-12-17', { ruleApplied: 'no-record', unaccounted: true }),
          attendanceDay('2026-12-16', { ruleApplied: 'biometric-checkin' }),
        ],
      }),
    ]);
    assert.equal(stateOf(items, 'r4#14/12/2026').state, 'PENDING');
    assert.equal(stateOf(items, 'r4#14/12/2026').stateReason, 'AWAITING_FINALIZATION');
    assert.equal(stateOf(items, 'r4#15/12/2026').state, 'PENDING');
    assert.equal(stateOf(items, 'r4#15/12/2026').stateReason, 'AWAITING_FINALIZATION');
    assert.equal(stateOf(items, 'r4#15/12/2026').category, 'unauthorized_absence');
    assert.equal(stateOf(items, 'r4#17/12/2026').state, 'EXCLUDED');
    assert.equal(stateOf(items, 'r4#17/12/2026').stateReason, 'NO_RECORD');
    assert.equal(stateOf(items, 'r4#16/12/2026').stateReason, 'NON_EVENT');
  });

  it('a single fingerprint day is ELIGIBLE at severity 1', () => {
    const items = normalizeAttendanceResults([
      attendanceResult({
        id: 'r5',
        daily: [attendanceDay('2026-12-17', { ruleApplied: 'biometric-checkout-only', singleFingerprintDeductionDays: 0.5, deductionDays: 0.5 })],
      }),
    ]);
    assert.equal(items[0].state, 'ELIGIBLE');
    assert.equal(items[0].severity?.value, 1);
    assert.equal(items[0].monthKey, '2026-12');
  });
});

describe('risk-v2 evidence — Complaints (§5.7 A5)', () => {
  it('a complaint with no person and no analysis is EXCLUDED (organizational visibility)', () => {
    const [item] = normalizeComplaints([complaint({ id: 'c1', employeeId: null })]);
    assert.equal(item.state, 'EXCLUDED');
    assert.equal(item.stateReason, 'UNLINKED');
  });

  it('a complaint against an employee stays PENDING until a CAPA attributes it', () => {
    const [item] = normalizeComplaints([complaint({ id: 'c2' })]);
    assert.equal(item.state, 'PENDING');
    assert.equal(item.stateReason, 'ATTRIBUTION_UNDETERMINED');
    assert.equal(item.category, 'cmp:delay');
    assert.equal(item.dimension, 'customer');
  });

  it('the linked CAPA ids are collected for clustering', () => {
    const [item] = normalizeComplaints([complaint({ id: 'c3', relatedCapaIds: ['capa-1', 'capa-2'] })]);
    assert.deepEqual(item.links, ['capa:capa-1', 'capa:capa-2']);
  });

  it('severity follows the complaint own field', () => {
    const [item] = normalizeComplaints([complaint({ id: 'c4', severity: 'critical' })]);
    assert.equal(item.severity?.value, 4);
    assert.equal(item.severity?.verified, false); // unreviewed until a CAPA governs
  });
});

describe('risk-v2 evidence — CAPA (§5.7 A1)', () => {
  it('rejected CAPAs are excluded; pre-analysis CAPAs stay PENDING (RCA_PENDING)', () => {
    const items = normalizeCapaCases([
      capa({ id: 'k-r', status: 'rejected' }),
      capa({ id: 'k-o', status: 'open', rootCauseCategory: '' }),
      capa({ id: 'k-i', status: 'investigation', rootCauseCategory: 'human_error' }),
    ]);
    assert.equal(stateOf(items, 'k-r').stateReason, 'REJECTED');
    assert.equal(stateOf(items, 'k-o').stateReason, 'RCA_PENDING');
    // A cause recorded while still investigating is NOT past analysis.
    assert.equal(stateOf(items, 'k-i').stateReason, 'RCA_PENDING');
  });

  it('human_error with an associated employee → ELIGIBLE employee attribution', () => {
    const [item] = normalizeCapaCases([capa({ id: 'k1', status: 'closed', rootCauseCategory: 'human_error' })]);
    assert.equal(item.state, 'ELIGIBLE');
    assert.equal(item.responsibility, 'EMPLOYEE_RESPONSIBLE');
    assert.equal(item.responsibilityBasis, 'RCA_RECORDED');
    assert.equal(item.verification, 'RCA_RECORDED');
  });

  it('human_error with NO associated employee → PENDING (the cause names nobody)', () => {
    const [item] = normalizeCapaCases([capa({ id: 'k2', status: 'closed', employeeId: null, relatedEmployeeIds: [] })]);
    assert.equal(item.state, 'PENDING');
    assert.equal(item.stateReason, 'NO_ASSOCIATED_EMPLOYEE');
  });

  it('non-employee root causes are ORGANIZATIONAL — never the employee', () => {
    const items = normalizeCapaCases([
      capa({ id: 'k3', rootCauseCategory: 'poor_process' }),
      capa({ id: 'k4', rootCauseCategory: 'system_limitation' }),
      capa({ id: 'k5', rootCauseCategory: 'management_issue' }),
      capa({ id: 'k6', rootCauseCategory: 'workload' }),
    ]);
    assert.equal(stateOf(items, 'k3').responsibility, 'PROCESS_RESPONSIBLE');
    assert.equal(stateOf(items, 'k4').responsibility, 'SYSTEM_RESPONSIBLE');
    assert.equal(stateOf(items, 'k5').responsibility, 'MANAGEMENT_RESPONSIBLE');
    assert.equal(stateOf(items, 'k6').responsibility, 'MANAGEMENT_RESPONSIBLE');
    assert.ok(items.every((i) => i.state === 'ORGANIZATIONAL'));
  });

  it('communication_failure is SHARED — scores for the employee at half weight', () => {
    const [item] = normalizeCapaCases([capa({ id: 'k7', rootCauseCategory: 'communication_failure' })]);
    assert.equal(item.state, 'ELIGIBLE');
    assert.equal(item.responsibility, 'SHARED_RESPONSIBILITY');
  });

  it('an unknown root cause falls back to the issue category, never to a guess', () => {
    const items = normalizeCapaCases([
      capa({ id: 'k8', rootCauseCategory: 'other' }),
      capa({ id: 'k9', rootCauseCategory: '', issueCategory: 'process_failure', rootCauseVerification: 'verified with team' }),
    ]);
    assert.equal(stateOf(items, 'k8').state, 'PENDING');
    assert.equal(stateOf(items, 'k8').stateReason, 'ATTRIBUTION_UNDETERMINED');
    assert.equal(stateOf(items, 'k9').state, 'ORGANIZATIONAL');
    assert.equal(stateOf(items, 'k9').responsibility, 'PROCESS_RESPONSIBLE');
  });

  it('issueCategory maps to the canonical category vocabulary', () => {
    const items = normalizeCapaCases([
      capa({ id: 'm1', issueCategory: 'system_error', rootCauseCategory: 'system_limitation' }),
      capa({ id: 'm2', issueCategory: 'operations_error', rootCauseCategory: 'poor_process' }),
      capa({ id: 'm3', issueCategory: 'training_issue', rootCauseCategory: 'lack_of_training' }),
    ]);
    assert.equal(stateOf(items, 'm1').category, 'system_failure');
    assert.equal(stateOf(items, 'm2').category, 'operational_error');
    assert.equal(stateOf(items, 'm3').category, 'training_gap');
    assert.equal(stateOf(items, 'm3').state, 'ELIGIBLE');
  });
});

describe('risk-v2 evidence — KPI supporting signal (§5.9)', () => {
  const scores = (values: Array<[string, number | null]>) =>
    values.map(([monthKey, score]) => ({ monthKey, score }));

  it('≥3 strictly-declining adjacent scored months → SUSTAINED_DECLINE', () => {
    assert.equal(
      evaluateKpiSignal(scores([['2026-09', 100], ['2026-10', 92], ['2026-11', 85], ['2026-12', 70]]), '2026-12'),
      'SUSTAINED_DECLINE',
    );
  });

  it('a flat or improving month stops the decline', () => {
    assert.equal(
      evaluateKpiSignal(scores([['2026-09', 100], ['2026-10', 92], ['2026-11', 95], ['2026-12', 70]]), '2026-12'),
      'NONE',
    );
  });

  it('an unscored month breaks the streak — continuity is never assumed', () => {
    // A gap inside the streak: the anchor streak holds only 11–12
    // (2 months) — too short to judge anything sustained.
    assert.equal(
      evaluateKpiSignal(scores([['2026-08', 100], ['2026-09', 90], ['2026-10', null], ['2026-11', 80], ['2026-12', 70]]), '2026-12'),
      'INSUFFICIENT_DATA',
    );
    // Three scored months can hold only two declining steps — not sustained.
    assert.equal(
      evaluateKpiSignal(scores([['2026-09', 100], ['2026-10', 90], ['2026-11', 80]]), '2026-12'),
      'NONE',
    );
  });

  it('fewer than two scored months → INSUFFICIENT_DATA', () => {
    assert.equal(evaluateKpiSignal(scores([['2026-12', 80]]), '2026-12'), 'INSUFFICIENT_DATA');
    assert.equal(evaluateKpiSignal([], '2026-12'), 'INSUFFICIENT_DATA');
  });

  it('the anchor is the latest scored month — a missing current month still evaluates', () => {
    // Streak 09–11 scored (100→90→80→70 = 3 steps), current month not yet scored.
    assert.equal(
      evaluateKpiSignal(scores([['2026-08', 100], ['2026-09', 90], ['2026-10', 80], ['2026-11', 70], ['2026-12', null]]), '2026-12'),
      'SUSTAINED_DECLINE',
    );
  });
});
