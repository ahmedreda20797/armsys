// ══════════════════════════════════════════════════════════════
//  Performance Hub / group report — risk-v2 consumer contract (§11)
//
//  Pins the two consumer guarantees the methodology mandates for the
//  Hub and the group report:
//    • under the SHIPPED risk-v1 authority nothing changes — the
//      distribution and the escalation read the legacy level;
//    • under the risk-v2 authority a non-assessed member is counted
//      separately and NEVER lands in the level map as "low", and a
//      non-assessed assessment never escalates.
// ══════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { distributeRiskLevels, type GroupMemberSummary } from '@/lib/performance-hub/group-report';
import { RISK_CONSUMER_AUTHORITY } from '@/lib/risk-assessment/methodology.v2';
import type { RiskAssessmentSummary } from '@/lib/risk-assessment/contract';
import type { AssessmentStatus, RiskClassification } from '@/lib/risk-assessment/types';

const FRAME = { from: '2026-10', to: '2026-12', months: ['2026-10', '2026-11', '2026-12'] };

function summary(
  status: AssessmentStatus,
  classification: RiskClassification | null,
): RiskAssessmentSummary {
  return {
    methodologyVersion: 'risk-v2',
    configFingerprint: '00000000',
    assessmentMode: 'CURRENT',
    frame: FRAME,
    status,
    classification,
    index: null,
    breadthRaised: false,
    confidence: { level: 'MEDIUM', reasons: ['PARTIAL_SYSTEMATIC_COVERAGE'] },
    incidentCount: 0,
  };
}

type RiskMember = Pick<GroupMemberSummary, 'riskLevel' | 'riskAssessment'>;

/** Three members whose two engines DISAGREE — the only interesting case. */
const MEMBERS: RiskMember[] = [
  // Legacy says low; the canonical assessment says critical.
  { riskLevel: 'low', riskAssessment: summary('ASSESSED', 'critical') },
  // Legacy says high; the canonical assessment could not identify any risk.
  { riskLevel: 'high', riskAssessment: summary('NO_IDENTIFIED_RISK', null) },
  // Legacy says critical; the canonical assessment is pending verification.
  { riskLevel: 'critical', riskAssessment: summary('PENDING_VERIFICATION', null) },
  // Legacy says medium; the canonical assessment has insufficient data.
  { riskLevel: 'medium', riskAssessment: summary('INSUFFICIENT_DATA', null) },
];

describe('group report risk distribution — the shipped authority preserves today', () => {
  it("the shipped authority is 'risk-v1'", () => {
    assert.equal(RISK_CONSUMER_AUTHORITY, 'risk-v1');
  });

  it('under risk-v1 the distribution counts legacy levels — the canonical results are ignored', () => {
    const result = distributeRiskLevels(MEMBERS, 'risk-v1');
    assert.deepEqual(result.byLevel, { low: 1, high: 1, critical: 1, medium: 1 });
    assert.equal(result.basis, 'risk-v1');
    assert.equal(result.notAssessed, 0);
    assert.equal(result.unavailable, 0);
  });

  it('the default argument IS the shipped authority', () => {
    assert.equal(distributeRiskLevels(MEMBERS).basis, RISK_CONSUMER_AUTHORITY);
    assert.deepEqual(distributeRiskLevels(MEMBERS).byLevel, distributeRiskLevels(MEMBERS, 'risk-v1').byLevel);
  });

  it('a member without a legacy level is left out of the map, exactly as before, and counted', () => {
    const result = distributeRiskLevels([{ riskLevel: null, riskAssessment: null }], 'risk-v1');
    assert.deepEqual(result.byLevel, {});
    assert.equal(result.unavailable, 1);
  });
});

describe('group report risk distribution — under the risk-v2 authority', () => {
  it('only ASSESSED members are classified; non-assessed members are counted separately', () => {
    const result = distributeRiskLevels(MEMBERS, 'risk-v2');
    assert.equal(result.basis, 'risk-v2');
    assert.deepEqual(result.byLevel, { critical: 1 });
    assert.equal(result.notAssessed, 3, 'no identified risk + pending + insufficient data');
    assert.equal(result.unavailable, 0);
  });

  it('a non-assessed member is NEVER read as "low"', () => {
    const result = distributeRiskLevels(MEMBERS, 'risk-v2');
    assert.equal(result.byLevel.low, undefined);
    assert.equal('low' in result.byLevel, false);
  });

  it('a member whose v2 result is unavailable is NOT silently counted under the legacy level', () => {
    const result = distributeRiskLevels([
      { riskLevel: 'critical', riskAssessment: null },
    ], 'risk-v2');
    assert.deepEqual(result.byLevel, {});
    assert.equal(result.unavailable, 1);
    assert.equal(result.notAssessed, 0);
  });

  it('counts add up to the member count', () => {
    for (const authority of ['risk-v1', 'risk-v2'] as const) {
      const result = distributeRiskLevels(MEMBERS, authority);
      const classified = Object.values(result.byLevel).reduce((a, b) => a + b, 0);
      assert.equal(classified + result.notAssessed + result.unavailable, MEMBERS.length);
    }
  });
});
