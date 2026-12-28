// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Incident clustering (§5.6) + attribution (§5.7)
// ══════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { attributeIncidents, isUndeterminedIncident } from '@/lib/risk-assessment/attribution';
import { buildIncidents } from '@/lib/risk-assessment/incidents';
import { normalizeFollowUps } from '@/lib/risk-assessment/evidence/follow-ups';
import { normalizeObservations } from '@/lib/risk-assessment/evidence/observations';
import { normalizeQualityDeductions, normalizeHrDeductions } from '@/lib/risk-assessment/evidence/deductions';
import { normalizeComplaints } from '@/lib/risk-assessment/evidence/complaints';
import { normalizeCapaCases } from '@/lib/risk-assessment/evidence/capa';
import type { NormalizedEvidence } from '@/lib/risk-assessment/types';
import type {
  CapaRecord,
  ComplaintRecord,
  FollowUpRecord,
  HrDeductionRecord,
  ObservationRecord,
  QualityDeductionRecord,
} from '@/lib/risk-assessment/types';
import {
  capa,
  complaint,
  followUp,
  hrDeduction,
  observation,
  qualityDeduction,
  EMP,
} from './fixtures';

/** A record bundle, normalized exactly like assessEmployeeRisk does. */
interface RecordsBundle {
  followUps?: FollowUpRecord[];
  observations?: ObservationRecord[];
  qualityDeductions?: QualityDeductionRecord[];
  hrDeductions?: HrDeductionRecord[];
  complaints?: ComplaintRecord[];
  capaCases?: CapaRecord[];
}

function normalize(records: RecordsBundle): NormalizedEvidence[] {
  return [
    ...normalizeFollowUps(records.followUps ?? []),
    ...normalizeObservations(records.observations ?? []),
    ...normalizeQualityDeductions(records.qualityDeductions ?? []),
    ...normalizeHrDeductions(records.hrDeductions ?? []),
    ...normalizeComplaints(records.complaints ?? []),
    ...normalizeCapaCases(records.capaCases ?? []),
  ];
}

/** Normalize → cluster → attribute, the way assessEmployeeRisk does. */
function run(records: RecordsBundle) {
  const { incidents } = buildIncidents(normalize(records));
  attributeIncidents(incidents);
  return incidents;
}

describe('risk-v2 incidents — merge rules (§5.6)', () => {
  it('an explicit follow-up ↔ deduction link merges into ONE incident', () => {
    const incidents = run({
      followUps: [followUp({ id: 'fu1', relatedDeductionId: 'qd1', date: '2026-12-10' })],
      qualityDeductions: [qualityDeduction({ id: 'qd1' })],
    });
    assert.equal(incidents.length, 1);
    assert.equal(incidents[0].members.length, 2);
    // The verified record governs: category and verification from the deduction.
    assert.equal(incidents[0].category, 'quality_issue');
    assert.equal(incidents[0].verification, 'RECORD_APPROVAL');
  });

  it('a CAPA attaches as ANALYSIS — it never merges its source records together', () => {
    const incidents = run({
      followUps: [followUp({ id: 'fuA', relatedCapaId: 'k1', date: '2026-12-01' }), followUp({ id: 'fuB', relatedCapaId: 'k1', date: '2026-12-15' })],
      capaCases: [capa({ id: 'k1', status: 'closed', rootCauseCategory: 'human_error' })],
    });
    // Two sibling incidents, each carrying the CAPA as analysis.
    assert.equal(incidents.length, 2);
    assert.ok(incidents.every((i) => i.members.some((m) => m.key === 'capa:k1')));
    assert.ok(incidents.every((i) => i.weight === 1));
  });

  it('a CAPA linked to a source is not counted as an extra occurrence', () => {
    const incidents = run({
      complaints: [complaint({ id: 'c1', relatedCapaIds: ['k1'] })],
      capaCases: [capa({ id: 'k1', status: 'closed', rootCauseCategory: 'human_error', impactLevel: 'high' })],
    });
    assert.equal(incidents.length, 1);
    // One incident = weight 1 (not 2) — the CAPA is analysis, not an occurrence.
    assert.equal(incidents[0].weight, 1);
    // Severity from the VERIFIED member (CAPA impact), not the complaint.
    assert.equal(incidents[0].severity?.value, 3);
    assert.equal(incidents[0].severity?.verified, true);
    // Category from the OCCURRENCE (the complaint), not the analysis.
    assert.equal(incidents[0].category, 'cmp:delay');
    assert.equal(incidents[0].dimension, 'customer');
  });

  it('a migration marker merges the observation with its legacy deduction, which becomes MIGRATED_DUPLICATE', () => {
    const records = {
      observations: [observation({ id: 'o1', clientRequestId: 'legacy_quality_migration:qd-old' })],
      qualityDeductions: [qualityDeduction({ id: 'qd-old' })],
    };
    const items = normalize(records);
    const { incidents } = buildIncidents(items);
    assert.equal(incidents.length, 1);
    const deduction = items.find((i) => i.key === 'qualityDeduction:qd-old')!;
    assert.equal(deduction.state, 'EXCLUDED');
    assert.equal(deduction.stateReason, 'MIGRATED_DUPLICATE');
    attributeIncidents(incidents);
    // One incident, one count — the duplicate never inflates the score.
    assert.equal(incidents[0].weight, 1);
  });

  it('same employee + category + calendar day WITHOUT links stays two incidents, flagged possibleOverlap', () => {
    const incidents = run({ qualityDeductions: [qualityDeduction({ id: 'q1', date: '10/12/2026' }), qualityDeduction({ id: 'q2', date: '10/12/2026' })] });
    assert.equal(incidents.length, 2);
    assert.ok(incidents.every((i) => i.possibleOverlap === true));
    // Two independent incidents → weighted count 2, not 1.
    assert.equal(incidents.reduce((s, i) => s + i.weight, 0), 2);
  });

  it('linked records on the same day are NOT flagged possibleOverlap', () => {
    const incidents = run({
      followUps: [followUp({ id: 'f1', relatedDeductionId: 'q1', date: '2026-12-10' })],
      qualityDeductions: [qualityDeduction({ id: 'q1', date: '10/12/2026' })],
    });
    assert.equal(incidents.length, 1);
    assert.equal(incidents[0].possibleOverlap, false);
  });

  it('a CAPA with no linked source record is its own occurrence', () => {
    const incidents = run({ capaCases: [capa({ id: 'solo', status: 'closed', rootCauseCategory: 'human_error' })] });
    assert.equal(incidents.length, 1);
    assert.equal(incidents[0].category, 'quality_issue'); // issueCategory default
    assert.equal(incidents[0].weight, 1);
  });

  it('records that are not evidence of risk form no incident at all', () => {
    const { incidents } = buildIncidents(normalize({
      followUps: [followUp({ id: 'pos', followUpType: 'positive' }), followUp({ id: 'can', status: 'cancelled' })],
      qualityDeductions: [qualityDeduction({ id: 'rej', approvalStatus: 'rejected' }), qualityDeduction({ id: 'arc', archived: true })],
    }));
    assert.equal(incidents.length, 0);
  });
});

describe('risk-v2 attribution — rules A1–A7 (§5.7)', () => {
  it('approved deductions are formally attributed to the employee (A3)', () => {
    const incidents = run({ qualityDeductions: [qualityDeduction({ id: 'q1' })] });
    assert.equal(incidents[0].responsibility, 'EMPLOYEE_RESPONSIBLE');
    assert.equal(incidents[0].responsibilityBasis, 'RECORD_APPROVAL');
    assert.equal(incidents[0].weight, 1);
  });

  it('legacy live records carry the LEGACY_LIVE flag, not a fabricated approval', () => {
    const incidents = run({ qualityDeductions: [qualityDeduction({ id: 'q-legacy', approvalStatus: undefined })] });
    assert.equal(incidents[0].weight, 1);
    assert.equal(incidents[0].verification, 'LEGACY_LIVE');
    assert.ok(incidents[0].members[0].legacyNoApproval);
  });

  it('the CAPA analysis governs the cluster (A1) — every RCA category maps correctly', () => {
    const cases: Array<[string, string, number]> = [
      ['human_error', 'EMPLOYEE_RESPONSIBLE', 1],
      ['lack_of_training', 'EMPLOYEE_RESPONSIBLE', 1],
      ['communication_failure', 'SHARED_RESPONSIBILITY', 0.5],
      ['poor_process', 'PROCESS_RESPONSIBLE', 0],
      ['missing_procedure', 'PROCESS_RESPONSIBLE', 0],
      ['workload', 'MANAGEMENT_RESPONSIBLE', 0],
      ['management_issue', 'MANAGEMENT_RESPONSIBLE', 0],
      ['system_limitation', 'SYSTEM_RESPONSIBLE', 0],
    ];
    for (const [rootCause, responsibility, weight] of cases) {
      const incidents = run({
        capaCases: [capa({ id: `k-${rootCause}`, status: 'closed', rootCauseCategory: rootCause })],
      });
      assert.equal(incidents.length, 1, rootCause);
      assert.equal(incidents[0].responsibility, responsibility, rootCause);
      assert.equal(incidents[0].weight, weight, rootCause);
      assert.equal(incidents[0].responsibilityBasis, 'RCA_RECORDED', rootCause);
    }
  });

  it('a process analysis OVERRIDES a formal record approval (A2) — the employee is not penalized', () => {
    const incidents = run({
      qualityDeductions: [qualityDeduction({ id: 'q1' })],
      capaCases: [capa({ id: 'k1', status: 'closed', rootCauseCategory: 'poor_process', relatedQualityDeductionId: 'q1' })],
    });
    assert.equal(incidents.length, 1);
    assert.equal(incidents[0].responsibility, 'PROCESS_RESPONSIBLE');
    assert.equal(incidents[0].responsibilityBasis, 'ANALYSIS_OVERRIDE');
    assert.equal(incidents[0].weight, 0);
    // Member states follow the incident: the approved deduction is no
    // longer ELIGIBLE for the employee — it is ORGANIZATIONAL.
    const deduction = incidents[0].members.find((m) => m.key === 'qualityDeduction:q1')!;
    assert.equal(deduction.state, 'ORGANIZATIONAL');
  });

  it('an UNDETERMINED root cause never strips a formal approval (no fabricated attribution)', () => {
    const incidents = run({
      qualityDeductions: [qualityDeduction({ id: 'q1' })],
      capaCases: [capa({ id: 'k1', status: 'closed', rootCauseCategory: 'other', relatedQualityDeductionId: 'q1' })],
    });
    assert.equal(incidents[0].responsibility, 'EMPLOYEE_RESPONSIBLE');
    assert.equal(incidents[0].responsibilityBasis, 'RECORD_APPROVAL');
    assert.equal(incidents[0].weight, 1);
  });

  it('an undetermined verified incident is surfaced, never scored (A7)', () => {
    const incidents = run({ capaCases: [capa({ id: 'k1', status: 'closed', rootCauseCategory: 'other' })] });
    assert.equal(incidents.length, 1);
    assert.equal(incidents[0].weight, 0);
    assert.equal(isUndeterminedIncident(incidents[0]), true);
  });

  it('an uncorroborated follow-up is pending, not an undetermined incident', () => {
    const incidents = run({ followUps: [followUp({ id: 'fu1' })] });
    assert.equal(incidents.length, 1);
    assert.equal(incidents[0].weight, 0);
    assert.equal(isUndeterminedIncident(incidents[0]), false); // unverified
    assert.equal(incidents[0].members[0].state, 'PENDING');
  });

  it('a complaint is attributed only through its linked CAPA (A5)', () => {
    const withEmployeeCapa = run({
      complaints: [complaint({ id: 'c1', relatedCapaIds: ['k1'] })],
      capaCases: [capa({ id: 'k1', status: 'closed', rootCauseCategory: 'human_error' })],
    });
    assert.equal(withEmployeeCapa[0].responsibility, 'EMPLOYEE_RESPONSIBLE');
    assert.equal(withEmployeeCapa[0].weight, 1);

    const withProcessCapa = run({
      complaints: [complaint({ id: 'c2', relatedCapaIds: ['k2'] })],
      capaCases: [capa({ id: 'k2', status: 'closed', rootCauseCategory: 'system_limitation' })],
    });
    assert.equal(withProcessCapa[0].responsibility, 'SYSTEM_RESPONSIBLE');
    assert.equal(withProcessCapa[0].weight, 0);
  });

  it('corroboration works: a follow-up linked to an attributable CAPA scores', () => {
    const incidents = run({
      followUps: [followUp({ id: 'fu1', relatedCapaId: 'k1', priorityLevel: 'critical', date: '2026-12-10' })],
      capaCases: [capa({ id: 'k1', status: 'closed', rootCauseCategory: 'human_error', impactLevel: 'high' })],
    });
    assert.equal(incidents.length, 1);
    assert.equal(incidents[0].weight, 1);
    // The follow-up member is promoted and its unreviewed priority
    // severity is superseded by the CAPA's verified impact.
    const fu = incidents[0].members.find((m) => m.key === 'followUp:fu1')!;
    assert.equal(fu.state, 'ELIGIBLE');
    assert.equal(incidents[0].severity?.value, 3);
    assert.equal(incidents[0].severity?.verified, true);
  });

  it('shared responsibility counts at half weight for the employee (§10)', () => {
    const incidents = run({ capaCases: [capa({ id: 'k1', status: 'closed', rootCauseCategory: 'communication_failure' })] });
    assert.equal(incidents[0].weight, 0.5);
  });

  it('employee scope: another employee\'s record never merges into this cluster', () => {
    const incidents = run({ qualityDeductions: [qualityDeduction({ id: 'q1', employeeId: EMP }), qualityDeduction({ id: 'q-other', employeeId: 'emp-2', date: '10/12/2026' })] });
    // Unlinked + different days: two separate incidents (no merging).
    assert.equal(incidents.length, 2);
  });
});
