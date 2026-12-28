// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Consumer rule input (§11 compat plan)
//
//  Pins the ONE decision every consuming module's rules depend on:
//  which engine's classification they read, and the guarantee that a
//  non-assessed status never escalates.
// ══════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { resolveRiskRuleInput } from '@/lib/risk-assessment/consumer';
import { RISK_CONSUMER_AUTHORITY } from '@/lib/risk-assessment/methodology.v2';
import { summarizeAssessment } from '@/lib/risk-assessment/assessment';
import type { RiskAssessmentSummary } from '@/lib/risk-assessment/contract';
import {
  attendanceResult,
  hrDeduction,
  observation,
  qualityDeduction,
  EMP,
  END_MONTH,
  NOW,
} from './fixtures';
import { assessEmployeeRisk } from '@/lib/risk-assessment/assessment';

type Records = Partial<Parameters<typeof assessEmployeeRisk>[0]['records']>;

/** An engine result summarised exactly the way consumers receive it. */
function summaryOf(records: Records): RiskAssessmentSummary {
  return summarizeAssessment(
    assessEmployeeRisk({
      employeeId: EMP,
      records: {
        followUps: [], observations: [], qualityDeductions: [], hrDeductions: [],
        complaints: [], capaCases: [], attendanceResults: [], ...records,
      },
      endMonth: END_MONTH, assessmentMode: 'CURRENT', now: NOW, kpiScores: [], departmentMonitored: false,
    }).assessment,
  );
}

const covered = () => [
  attendanceResult({ id: 'cov', month: '2026-12', daily: [] }),
  attendanceResult({ id: 'cov2', month: '2026-11', daily: [] }),
  attendanceResult({ id: 'cov3', month: '2026-10', daily: [] }),
];

describe('risk-v2 consumer rule input — the default authority preserves today', () => {
  it("the shipped authority is 'risk-v1' — nothing decides on an unvalidated engine", () => {
    assert.equal(RISK_CONSUMER_AUTHORITY, 'risk-v1');
  });

  it('under risk-v1 the rules read the legacy level; the v2 summary is carried, not deciding', () => {
    const v2 = summaryOf({
      observations: [1, 2, 3, 4, 5].map((n) =>
        observation({ id: `o${n}`, severity: 'critical', month: '2026-12', observationDate: `1${n}/12/2026` })),
      attendanceResults: covered(),
    });
    assert.equal(v2.classification, 'critical');

    const rule = resolveRiskRuleInput({ v1Level: 'low', v2, authority: 'risk-v1' });
    assert.equal(rule.basis, 'risk-v1');
    assert.equal(rule.level, 'low');
    assert.equal(rule.assessed, true);
    assert.equal(rule.fellBack, false);
    assert.equal(rule.assessment, v2, 'the canonical summary still reaches the consumer output');
  });

  it('the default argument IS the shipped authority', () => {
    const rule = resolveRiskRuleInput({ v1Level: 'medium', v2: null });
    assert.equal(rule.basis, 'risk-v1');
    assert.equal(rule.level, 'medium');
  });
});

describe('risk-v2 consumer rule input — under the risk-v2 authority', () => {
  it('an ASSESSED classification is what the rules read', () => {
    const v2 = summaryOf({
      qualityDeductions: [qualityDeduction({ id: 'q1' })],
      attendanceResults: covered(),
    });
    const rule = resolveRiskRuleInput({ v1Level: 'critical', v2, authority: 'risk-v2' });
    assert.equal(rule.basis, 'risk-v2');
    assert.equal(rule.level, v2.classification);
    assert.equal(rule.assessed, true);
    assert.equal(rule.fellBack, false);
  });

  it('a non-assessed status never escalates — no identified risk', () => {
    const v2 = summaryOf({ attendanceResults: covered() });
    assert.equal(v2.status, 'NO_IDENTIFIED_RISK');
    const rule = resolveRiskRuleInput({ v1Level: 'critical', v2, authority: 'risk-v2' });
    assert.equal(rule.assessed, false);
    assert.equal(rule.level, null);
  });

  it('a non-assessed status never escalates — pending verification', () => {
    const v2 = summaryOf({
      hrDeductions: [hrDeduction({ id: 'h1', status: 'pending' })],
      attendanceResults: covered(),
    });
    assert.equal(v2.status, 'PENDING_VERIFICATION');
    const rule = resolveRiskRuleInput({ v1Level: 'high', v2, authority: 'risk-v2' });
    assert.equal(rule.assessed, false);
    assert.equal(rule.level, null);
  });

  it('a non-assessed status never escalates — insufficient data', () => {
    const v2 = summaryOf({});
    assert.equal(v2.status, 'INSUFFICIENT_DATA');
    const rule = resolveRiskRuleInput({ v1Level: 'critical', v2, authority: 'risk-v2' });
    assert.equal(rule.assessed, false);
    assert.equal(rule.level, null);
  });

  it('the summary is viewer-independent — no evidence detail leaks into it', () => {
    const v2 = summaryOf({
      qualityDeductions: [qualityDeduction({ id: 'q1', description: 'confidential note' })],
      attendanceResults: covered(),
    });
    // Sorted with the SAME comparator Object.keys(...).sort() uses.
    assert.deepEqual(Object.keys(v2).sort(), [
      'assessmentMode', 'breadthRaised', 'classification', 'confidence', 'configFingerprint',
      'frame', 'incidentCount', 'index', 'methodologyVersion', 'status',
    ].sort());
    assert.ok(!JSON.stringify(v2).includes('q1'));
    assert.ok(!JSON.stringify(v2).includes('confidential'));
  });
});

describe('risk-v2 consumer rule input — an unavailable engine is reported, never "no risk"', () => {
  it('risk-v2 authority without a computed result falls back to the legacy level and says so', () => {
    const rule = resolveRiskRuleInput({ v1Level: 'high', v2: null, authority: 'risk-v2' });
    assert.equal(rule.basis, 'risk-v1');
    assert.equal(rule.level, 'high');
    assert.equal(rule.fellBack, true);
    assert.equal(rule.assessment, null);
  });

  it('no level at all is "not assessed", never a zero or a placeholder band', () => {
    const rule = resolveRiskRuleInput({ v1Level: null, v2: null, authority: 'risk-v1' });
    assert.equal(rule.assessed, false);
    assert.equal(rule.level, null);
  });
});
