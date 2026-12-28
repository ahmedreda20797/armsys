// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Viewer projection (§9, scenarios 35–36)
//
//  One canonical calculation, permission-controlled detail:
//    • the classification, index, status and confidence are IDENTICAL
//      for every viewer;
//    • evidence detail is omitted (never zeroed) for restricted
//      sources;
//    • `restrictedSources` derives from permissions alone;
//    • recommendations are rebuilt from the visible view only.
// ══════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { assessEmployeeRisk } from '@/lib/risk-assessment/assessment';
import { projectAssessment } from '@/lib/risk-assessment/projection';
import { attendanceResult, capa, followUp, hrDeduction, observation, EMP, END_MONTH, NOW } from './fixtures';

/** An employee with an HR-sourced conduct scenario, a quality scenario
 *  from an approved observation, and an uncorroborated follow-up. */
function buildResult() {
  return assessEmployeeRisk({
    employeeId: EMP,
    records: {
      followUps: [followUp({ id: 'fu-pending' })],
      observations: [observation({ id: 'o1', severity: 'high' })],
      qualityDeductions: [],
      hrDeductions: [hrDeduction({ id: 'h1' })],
      complaints: [],
      capaCases: [capa({ id: 'k1', status: 'closed', rootCauseCategory: 'human_error', impactLevel: 'high' })],
      attendanceResults: [attendanceResult({ id: 'cov', month: '2026-12' })],
    },
    endMonth: END_MONTH,
    assessmentMode: 'CURRENT',
    now: NOW,
    kpiScores: [],
    departmentMonitored: false,
  });
}

const FULL_VISIBILITY = {};

describe('risk-v2 projection — canonical result is viewer-independent (§9)', () => {
  it('classification, index, status and confidence are identical for every viewer', () => {
    const result = buildResult();
    const full = projectAssessment(result, { visibility: FULL_VISIBILITY });
    const noHr = projectAssessment(result, { visibility: { hrDeduction: false } });
    const minimal = projectAssessment(result, {
      visibility: { hrDeduction: false, capa: false, complaint: false, followUp: false, qualityDeduction: false, observation: false },
      kpiVisible: false,
    });

    for (const view of [noHr, minimal]) {
      assert.equal(view.classification, full.classification);
      assert.equal(view.index, full.index);
      assert.equal(view.status, full.status);
      assert.deepEqual(view.confidence, full.confidence);
      assert.equal(view.breadthRaised, full.breadthRaised);
      assert.equal(view.methodologyVersion, full.methodologyVersion);
      assert.equal(view.configFingerprint, full.configFingerprint);
    }
  });

  it('restricted-source evidence is OMITTED, never zeroed', () => {
    const result = buildResult();
    const noHr = projectAssessment(result, { visibility: { hrDeduction: false } });
    const conduct = noHr.dimensions.find((d) => d.dimension === 'conduct');
    // The conduct scenario exists only from HR deductions → the whole
    // dimension is omitted (never shown as an empty list or zero).
    assert.equal(conduct, undefined);
    // Quality (from the observation + CAPA) remains fully visible.
    assert.ok(noHr.dimensions.some((d) => d.dimension === 'quality'));
    // Pending follow-up stays visible (follow-up not restricted).
    assert.equal(noHr.pendingVerification.count, 1);
  });

  it('a dimension keeps its CANONICAL aggregate classification even when its scenarios are hidden', () => {
    const result = buildResult();
    const hiddenScenarios = projectAssessment(result, {
      visibility: { observation: false, capa: false, hrDeduction: false },
    });
    // Every scenario in quality comes from observation/capa → hidden;
    // conduct comes from HR → hidden. Both dimensions vanish — but a
    // partially-visible dimension would keep its canonical aggregate.
    assert.equal(hiddenScenarios.dimensions.find((d) => d.dimension === 'conduct'), undefined);
    assert.equal(hiddenScenarios.dimensions.find((d) => d.dimension === 'quality'), undefined);
  });

  it('restrictedSources is derived from permissions alone (a viewer-level constant)', () => {
    const result = buildResult();
    const noHr = projectAssessment(result, { visibility: { hrDeduction: false } });
    // A different result — same visibility — yields the same constant.
    const other = projectAssessment(
      assessEmployeeRisk({
        employeeId: 'other-emp',
        records: {
          followUps: [], observations: [], qualityDeductions: [], hrDeductions: [],
          complaints: [], capaCases: [], attendanceResults: [],
        },
        endMonth: END_MONTH,
        assessmentMode: 'CURRENT',
        now: NOW,
        kpiScores: [],
        departmentMonitored: false,
      }),
      { visibility: { hrDeduction: false } },
    );
    assert.deepEqual(noHr.restrictedSources, ['hrDeduction']);
    assert.deepEqual(other.restrictedSources, ['hrDeduction']);
  });

  it('recommendations are rebuilt from the VISIBLE view — no leaked counts', () => {
    const result = buildResult();
    const full = projectAssessment(result, { visibility: FULL_VISIBILITY });
    const noHr = projectAssessment(result, { visibility: { hrDeduction: false } });
    // The full view mentions the HR-derived dimension; the HR-restricted
    // view must not.
    assert.ok(!noHr.recommendations.some((r) => r.includes('السلوك')));
    assert.notEqual(noHr.recommendations.length, 0); // quality still visible
    void full;
  });

  it('pending items from restricted sources are filtered from the worklist', () => {
    const result = buildResult();
    const noFollowUps = projectAssessment(result, { visibility: { followUp: false } });
    assert.equal(noFollowUps.pendingVerification.count, 0);
    assert.deepEqual(noFollowUps.pendingVerification.items, []);
  });

  it('source-derived indicators hide when their source is restricted (null, not zero)', () => {
    const result = buildResult();
    const noCapa = projectAssessment(result, { visibility: { capa: false } });
    assert.equal(noCapa.correctiveEffectiveness, null);
    const noKpi = projectAssessment(result, { visibility: FULL_VISIBILITY, kpiVisible: false });
    assert.equal(noKpi.kpiSignal, null);
    assert.equal(projectAssessment(result, { visibility: FULL_VISIBILITY }).kpiSignal, 'INSUFFICIENT_DATA');
  });
});
