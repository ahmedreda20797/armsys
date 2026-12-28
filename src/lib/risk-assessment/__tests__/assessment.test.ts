// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — End-to-end assessment scenarios (§14)
//
//  The mandated business scenarios: statuses, confidence, modifiers,
//  breadth, KPI signal, trend, versioning, and the four distinct
//  "not assessed" outcomes. Business meaning, not just numbers.
// ══════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { assessEmployeeRisk, compareAssessments } from '@/lib/risk-assessment/assessment';
import { EXACT_INDEX } from '@/lib/risk-assessment/methodology.v2';
import { attendanceDay, attendanceResult, capa, complaint, followUp, hrDeduction, observation, qualityDeduction, EMP, END_MONTH, NOW } from './fixtures';
import type { AssessEmployeeInput } from '@/lib/risk-assessment/assessment';
import type { MonthlyKpiScore } from '@/lib/risk-assessment/types';

type Records = Partial<AssessEmployeeInput['records']>;

interface Options {
  endMonth?: string;
  kpiScores?: MonthlyKpiScore[];
  departmentMonitored?: boolean;
  sourcesStatus?: AssessEmployeeInput['sourcesStatus'];
  mode?: 'CURRENT' | 'RETROSPECTIVE';
}

function assess(records: Records, options: Options = {}) {
  return assessEmployeeRisk({
    employeeId: EMP,
    records: {
      followUps: [], observations: [], qualityDeductions: [], hrDeductions: [],
      complaints: [], capaCases: [], attendanceResults: [],
      ...records,
    },
    endMonth: options.endMonth ?? END_MONTH,
    assessmentMode: options.mode ?? 'CURRENT',
    now: NOW,
    kpiScores: options.kpiScores ?? [],
    departmentMonitored: options.departmentMonitored ?? false,
    sourcesStatus: options.sourcesStatus,
  }).assessment;
}

const kpi = (values: Array<[string, number | null]>): MonthlyKpiScore[] =>
  values.map(([monthKey, score]) => ({ monthKey, score }));

/** Coverage helpers: an unremarkable attendance result month in the frame. */
const covered = () => [attendanceResult({ id: 'cov', month: '2026-12' })];

describe('risk-v2 — the four statuses are distinct (§7.1, scenarios 1–2, 38)', () => {
  it('no records and no coverage → INSUFFICIENT_DATA (never zero risk)', () => {
    const a = assess({});
    assert.equal(a.status, 'INSUFFICIENT_DATA');
    assert.equal(a.classification, null);
    assert.equal(a.index, null);
  });

  it('coverage present, nothing eligible → NO_IDENTIFIED_RISK (not "zero")', () => {
    const a = assess({ attendanceResults: covered() });
    assert.equal(a.status, 'NO_IDENTIFIED_RISK');
    assert.equal(a.classification, null);
    assert.equal(a.index, null);
  });

  it('unresolved records, nothing verified → PENDING_VERIFICATION', () => {
    const a = assess({
      hrDeductions: [hrDeduction({ id: 'h1', status: 'pending' })],
      attendanceResults: covered(),
    });
    assert.equal(a.status, 'PENDING_VERIFICATION');
    assert.equal(a.classification, null);
    assert.equal(a.pendingVerification.count, 1);
  });

  it('verified attributable incidents → ASSESSED', () => {
    const a = assess({ observations: [observation({ id: 'o1' })] });
    assert.equal(a.status, 'ASSESSED');
    assert.equal(a.classification, 'low');
    assert.equal(a.index, 6); // S2 (medium default) × L1
  });
});

describe('risk-v2 — isolated vs repeated issues (§6.3, scenarios 3–6)', () => {
  it('one isolated low-severity issue → low (3)', () => {
    const a = assess({ observations: [observation({ id: 'o1', severity: 'low' })] });
    assert.equal(a.index, 3);
    assert.equal(a.classification, 'low');
  });

  it('one isolated critical issue → high, not critical (severity dominates frequency)', () => {
    const a = assess({ observations: [observation({ id: 'o1', severity: 'critical' })] });
    assert.equal(a.index, 25);
    assert.equal(a.classification, 'high');
  });

  it('repeated low-severity issues (3) → still low (9) — frequency alone does not escalate', () => {
    const a = assess({
      observations: [
        observation({ id: 'o1', severity: 'low', month: '2026-10', observationDate: '10/10/2026' }),
        observation({ id: 'o2', severity: 'low', month: '2026-11', observationDate: '10/11/2026' }),
        observation({ id: 'o3', severity: 'low', month: '2026-12', observationDate: '10/12/2026' }),
      ],
    });
    assert.equal(a.index, 9);
    assert.equal(a.classification, 'low');
  });

  it('repeated critical issues (5) → critical (100)', () => {
    const a = assess({
      observations: [1, 2, 3, 4, 5].map((n) =>
        observation({ id: `o${n}`, severity: 'critical', month: '2026-12', observationDate: `1${n}/12/2026` })),
    });
    assert.equal(a.index, 100);
    assert.equal(a.classification, 'critical');
  });
});

describe('risk-v2 — duplicate evidence and conflicts (§5.6, scenarios 7, 31, 32)', () => {
  it('the same issue in multiple modules counts ONCE (scenario 7)', () => {
    const a = assess({
      followUps: [followUp({ id: 'fu1', relatedDeductionId: 'q1' })],
      qualityDeductions: [qualityDeduction({ id: 'q1' })],
      capaCases: [capa({ id: 'k1', relatedFollowUpId: 'fu1', relatedQualityDeductionId: 'q1', status: 'closed', rootCauseCategory: 'human_error' })],
    });
    const quality = a.dimensions.find((d) => d.dimension === 'quality')!;
    assert.equal(quality.scenarios.length, 1);
    assert.equal(quality.scenarios[0].weightedCount, 1);
    assert.equal(quality.scenarios[0].incidentCount, 1);
    assert.equal(a.index, 6); // S2 × L1
  });

  it('a migrated duplicate never inflates the score (scenario 31)', () => {
    const a = assess({
      observations: [observation({ id: 'o1', severity: 'low', clientRequestId: 'legacy_quality_migration:qd-old' })],
      qualityDeductions: [qualityDeduction({ id: 'qd-old' })],
    });
    const quality = a.dimensions.find((d) => d.dimension === 'quality')!;
    assert.equal(quality.scenarios[0].weightedCount, 1);
    assert.equal(a.excludedCount, 1); // the migrated duplicate, visible in the trace
    assert.equal(a.index, 3);
  });

  it('an unreviewed priority never raises severity over the verified record (scenario 32)', () => {
    const a = assess({
      followUps: [followUp({ id: 'fu1', relatedDeductionId: 'q1', priorityLevel: 'critical' })],
      qualityDeductions: [qualityDeduction({ id: 'q1', type: 'quality_issue' })],
    });
    const quality = a.dimensions.find((d) => d.dimension === 'quality')!;
    assert.equal(quality.scenarios[0].severity, 2); // verified deduction governs
    assert.equal(a.index, 6);
  });
});

describe('risk-v2 — attendance legitimacy (§5.3, scenarios 8–10)', () => {
  it('an approved permission/leave day is never employee risk (scenario 8/9)', () => {
    const a = assess({
      attendanceResults: [attendanceResult({
        id: 'r1',
        month: '2026-12',
        daily: [attendanceDay('2026-12-10', { ruleApplied: 'excuse-approved', status: 'exempt', absenceDeductionDays: 1, deductionDays: 1 })],
      })],
    });
    assert.equal(a.status, 'NO_IDENTIFIED_RISK');
    assert.equal(a.classification, null);
  });

  it('a confirmed unauthorized absence is assessed (scenario 10)', () => {
    const a = assess({
      attendanceResults: [attendanceResult({
        id: 'r1',
        month: '2026-12',
        daily: [attendanceDay('2026-12-10', { status: 'absent', ruleApplied: 'attendance-absent', absenceDeductionDays: 1, deductionDays: 1 })],
      })],
    });
    assert.equal(a.status, 'ASSESSED');
    const attendance = a.dimensions.find((d) => d.dimension === 'attendance')!;
    assert.equal(attendance.scenarios[0].category, 'unauthorized_absence');
    assert.equal(a.index, 13);
    assert.equal(a.classification, 'medium');
  });
});

describe('risk-v2 — deductions pending vs approved (scenarios 11–12)', () => {
  it('a PENDING HR deduction never scores (scenario 11)', () => {
    const a = assess({
      hrDeductions: [hrDeduction({ id: 'h1', status: 'pending' })],
      attendanceResults: covered(),
    });
    assert.equal(a.status, 'PENDING_VERIFICATION');
    assert.equal(a.index, null);
  });

  it('an APPROVED HR deduction scores in the conduct dimension (scenario 12)', () => {
    const a = assess({ hrDeductions: [hrDeduction({ id: 'h1' })] });
    assert.equal(a.status, 'ASSESSED');
    const conduct = a.dimensions.find((d) => d.dimension === 'conduct')!;
    assert.equal(conduct.scenarios[0].category, 'policy_violation');
    assert.equal(a.index, 6);
    assert.equal(a.classification, 'low');
  });
});

describe('risk-v2 — observations verified vs unverified (scenarios 13–14)', () => {
  it('a pending observation stays out of the score (scenario 13)', () => {
    const a = assess({
      observations: [observation({ id: 'o1', approvalStatus: 'pending' })],
      attendanceResults: covered(),
    });
    assert.equal(a.status, 'PENDING_VERIFICATION');
  });

  it('an approved observation scores (scenario 14)', () => {
    const a = assess({ observations: [observation({ id: 'o1' })] });
    assert.equal(a.status, 'ASSESSED');
  });
});

describe('risk-v2 — complaints and responsibility (scenarios 15–16, 22–25)', () => {
  it('a complaint without confirmed employee responsibility does not score (scenario 15)', () => {
    const a = assess({
      complaints: [complaint({ id: 'c1', relatedCapaIds: ['k1'] })],
      capaCases: [capa({ id: 'k1', status: 'closed', rootCauseCategory: 'poor_process', department: 'المشتريات' })],
      attendanceResults: covered(),
    });
    assert.equal(a.status, 'NO_IDENTIFIED_RISK');
    assert.equal(a.index, null);
  });

  it('a complaint WITH confirmed employee responsibility scores (scenario 16)', () => {
    const a = assess({
      complaints: [complaint({ id: 'c1', relatedCapaIds: ['k1'] })],
      capaCases: [capa({ id: 'k1', status: 'closed', rootCauseCategory: 'human_error', impactLevel: 'high' })],
    });
    assert.equal(a.status, 'ASSESSED');
    assert.equal(a.index, 13); // S3 × L1
    assert.equal(a.classification, 'medium');
  });

  it('a supplier/system-caused operational delay never reaches the employee (scenario 22)', () => {
    const a = assess({
      complaints: [complaint({ id: 'c1', complaintType: 'delay', relatedCapaIds: ['k1'] })],
      capaCases: [capa({ id: 'k1', status: 'closed', rootCauseCategory: 'system_limitation', issueCategory: 'operations_error' })],
      attendanceResults: covered(),
    });
    assert.equal(a.status, 'NO_IDENTIFIED_RISK');
    assert.equal(a.undeterminedCount, 0);
  });

  it('an employee-caused operational delay does (scenario 23)', () => {
    const a = assess({
      complaints: [complaint({ id: 'c1', complaintType: 'delay', relatedCapaIds: ['k1'] })],
      capaCases: [capa({ id: 'k1', status: 'closed', rootCauseCategory: 'human_error', issueCategory: 'operations_error' })],
    });
    assert.equal(a.status, 'ASSESSED');
    // The category comes from the OCCURRENCE record (the complaint),
    // not the analysis CAPA — customer dimension.
    const customer = a.dimensions.find((d) => d.dimension === 'customer')!;
    assert.equal(customer.scenarios[0].category, 'cmp:delay');
  });

  it('shared responsibility scores at half weight (scenario 24)', () => {
    const a = assess({
      complaints: [complaint({ id: 'c1', relatedCapaIds: ['k1'] })],
      capaCases: [capa({ id: 'k1', status: 'closed', rootCauseCategory: 'communication_failure', impactLevel: 'high' })],
    });
    const customer = a.dimensions.find((d) => d.dimension === 'customer')!;
    assert.equal(customer.scenarios[0].weightedCount, 0.5);
    assert.equal(a.index, 13); // S3 × L1
  });

  it('undetermined responsibility stays undetermined and visible (scenario 25)', () => {
    const a = assess({
      capaCases: [capa({ id: 'k1', status: 'closed', rootCauseCategory: 'other' })],
      attendanceResults: covered(),
    });
    assert.equal(a.status, 'PENDING_VERIFICATION');
    assert.equal(a.undeterminedCount, 1);
    assert.equal(a.index, null);
    assert.ok(a.recommendations.some((r) => r.includes('إسناد')));
  });
});

describe('risk-v2 — CAPA and corrective effectiveness (scenarios 17–21)', () => {
  it('a department-level process CAPA is organizational, not the employee (scenario 17)', () => {
    const a = assess({
      capaCases: [capa({ id: 'k1', status: 'corrective_action', rootCauseCategory: 'poor_process' })],
      attendanceResults: covered(),
    });
    assert.equal(a.status, 'NO_IDENTIFIED_RISK');
  });

  it('a confirmed employee-failure CAPA scores (scenario 18)', () => {
    const a = assess({
      capaCases: [capa({ id: 'k1', status: 'verification', rootCauseCategory: 'human_error', impactLevel: 'high' })],
    });
    assert.equal(a.status, 'ASSESSED');
    assert.equal(a.index, 13);
  });

  it('a completed action without effectiveness verification changes nothing but is flagged (scenario 19)', () => {
    const a = assess({
      qualityDeductions: [qualityDeduction({ id: 'q1' })],
      capaCases: [capa({ id: 'k1', status: 'closed', rootCauseCategory: 'human_error', relatedQualityDeductionId: 'q1', correctiveStatus: 'completed' })],
    });
    assert.equal(a.correctiveEffectiveness, 'NOT_VERIFIED');
    assert.equal(a.index, 6); // no modifier fired
    assert.ok(a.recommendations.some((r) => r.includes('فعالية')));
  });

  it('an action verified effective with no recurrence LOWERS likelihood (scenario 20, R3)', () => {
    const a = assess({
      observations: [
        observation({ id: 'o1', severity: 'low', month: '2026-10', observationDate: '10/10/2026', relatedCapaId: 'k1' }),
        observation({ id: 'o2', severity: 'low', month: '2026-11', observationDate: '10/11/2026', relatedCapaId: 'k1' }),
      ],
      capaCases: [capa({
        id: 'k1', status: 'closed', rootCauseCategory: 'human_error', impactLevel: 'low',
        verificationResult: 'effective', verificationDate: '2026-12-20',
      })],
    });
    const quality = a.dimensions.find((d) => d.dimension === 'quality')!;
    // Base L2 (2 incidents) → R3 −1 → L1.
    assert.equal(quality.scenarios[0].baseLikelihood, 2);
    assert.equal(quality.scenarios[0].likelihood, 1);
    assert.ok(quality.scenarios[0].appliedModifiers.some((m) => m.id === 'R3'));
    assert.equal(a.index, 3);
    assert.equal(a.correctiveEffectiveness, 'EFFECTIVE');
  });

  it('recurrence after a completed corrective action RAISES likelihood (scenario 21, R1 + FAILED)', () => {
    const a = assess({
      qualityDeductions: [
        qualityDeduction({ id: 'q1', month: '2026-11', date: '10/11/2026' }),
        qualityDeduction({ id: 'q2', month: '2026-12', date: '10/12/2026' }),
      ],
      capaCases: [capa({
        id: 'k1', status: 'closed', rootCauseCategory: 'human_error',
        relatedQualityDeductionId: 'q1',
        // The CAPA links both occurrences (siblings — two incidents).
        createdAt: '2026-11-01T00:00:00.000Z',
        closureDate: '20/11/2026',
        correctiveStatus: 'completed',
      })],
    });
    // Give the CAPA the second link too (multi-occurrence analysis).
    const capaCase = { ...capa({
      id: 'k1', status: 'closed', rootCauseCategory: 'human_error',
      createdAt: '2026-11-01T00:00:00.000Z', closureDate: '20/11/2026', correctiveStatus: 'completed',
    }), relatedQualityDeductionId: 'q1' };
    const withBothLinks = assessEmployeeRisk({
      employeeId: EMP,
      records: {
        followUps: [], observations: [], hrDeductions: [], complaints: [], attendanceResults: [],
        qualityDeductions: [
          qualityDeduction({ id: 'q1', month: '2026-11', date: '10/11/2026' }),
          qualityDeduction({ id: 'q2', month: '2026-12', date: '10/12/2026' }),
        ],
        capaCases: [capaCase],
      },
      endMonth: END_MONTH,
      assessmentMode: 'CURRENT',
      now: NOW,
      kpiScores: [],
      departmentMonitored: false,
    }).assessment;

    const quality = withBothLinks.dimensions.find((d) => d.dimension === 'quality')!;
    // Two independent incidents (siblings) → base L2, R1 +1 → L3.
    assert.equal(quality.scenarios[0].baseLikelihood, 2);
    assert.equal(quality.scenarios[0].likelihood, 3);
    assert.ok(quality.scenarios[0].appliedModifiers.some((m) => m.id === 'R1'));
    assert.equal(withBothLinks.index, 19); // S2 (quality_issue deduction) × L3
    assert.equal(withBothLinks.correctiveEffectiveness, 'FAILED');
    void a;
  });
});

describe('risk-v2 — recency, trend and chronicity (§6.4–6.5, scenarios 26–28)', () => {
  it('an old incident outside the frame does not score but remains in the evidence (scenario 26)', () => {
    const result = assessEmployeeRisk({
      employeeId: EMP,
      records: {
        followUps: [], observations: [], hrDeductions: [], complaints: [], capaCases: [],
        qualityDeductions: [qualityDeduction({ id: 'q-old', month: '2026-05', date: '10/05/2026' })],
        attendanceResults: covered(),
      },
      endMonth: END_MONTH,
      assessmentMode: 'CURRENT',
      now: NOW,
      kpiScores: [],
      departmentMonitored: false,
    });
    assert.equal(result.assessment.status, 'NO_IDENTIFIED_RISK');
    assert.equal(result.assessment.index, null);
    // History is not erased: the old record stays visible in the evidence set.
    assert.ok(result.evidence.items.some((i) => i.recordId === 'q-old' && i.state === 'ELIGIBLE'));
  });

  it('chronic recurrence across BOTH preceding frames raises likelihood (R2)', () => {
    const a = assess({
      observations: [
        observation({ id: 'o1', severity: 'low', month: '2026-05', observationDate: '10/05/2026' }),
        observation({ id: 'o2', severity: 'low', month: '2026-08', observationDate: '10/08/2026' }),
        observation({ id: 'o3', severity: 'low', month: '2026-11', observationDate: '10/11/2026' }),
      ],
    });
    const quality = a.dimensions.find((d) => d.dimension === 'quality')!;
    assert.equal(quality.scenarios[0].baseLikelihood, 1);
    assert.equal(quality.scenarios[0].likelihood, 2);
    assert.ok(quality.scenarios[0].appliedModifiers.some((m) => m.id === 'R2'));
    assert.equal(a.index, 6);
  });

  it('recent deterioration and improvement are detected; a non-comparable frame gets no direction (scenario 27/28)', () => {
    // Improving: previous frame assessed low, current frame nothing —
    // both on a sufficient evidence base.
    const previous = assess({
      observations: [observation({ id: 'o1', month: '2026-08', observationDate: '10/08/2026' })],
      attendanceResults: [attendanceResult({ id: 'cov9', month: '2026-09' })],
    }, { endMonth: '2026-09' });
    const current = assess({ attendanceResults: covered() });
    assert.equal(previous.status, 'ASSESSED');
    assert.equal(current.status, 'NO_IDENTIFIED_RISK');
    const improved = compareAssessments(current, previous);
    assert.equal(improved.direction, 'improving');
    assert.equal(improved.comparable, true);
    assert.equal(improved.reason, null);
    assert.deepEqual(improved.from, { classification: 'low', index: 6, status: 'ASSESSED' });
    assert.deepEqual(improved.to, { classification: null, index: null, status: 'NO_IDENTIFIED_RISK' });

    // Deteriorating: previous frame clean, current frame assessed medium.
    const clean = assess({
      attendanceResults: [attendanceResult({ id: 'cov9', month: '2026-09' })],
    }, { endMonth: '2026-09' });
    const worse = assess({
      attendanceResults: [attendanceResult({
        id: 'r1', month: '2026-12',
        daily: [attendanceDay('2026-12-10', { status: 'absent', ruleApplied: 'attendance-absent', absenceDeductionDays: 1, deductionDays: 1 })],
      })],
    });
    assert.equal(compareAssessments(worse, clean).direction, 'deteriorating');

    // Undetermined: one side is PENDING_VERIFICATION — never fabricated.
    const pending = assess({
      hrDeductions: [hrDeduction({ id: 'h1', status: 'pending' })],
      attendanceResults: covered(),
    });
    const blocked = compareAssessments(pending, clean);
    assert.equal(blocked.direction, 'undetermined');
    assert.equal(blocked.comparable, false);
    assert.equal(blocked.reason, 'NOT_ASSESSED');
    assert.equal(blocked.from, null);
    assert.equal(blocked.to, null);

    // Undetermined: a frame with no systematic coverage has LOW confidence
    // — its conclusion is liable to change, so it is not compared (§6.10).
    const uncovered = assess({
      observations: [observation({ id: 'o1', month: '2026-08', observationDate: '10/08/2026' })],
    }, { endMonth: '2026-09' });
    assert.equal(uncovered.confidence.level, 'LOW');
    const lowConfidence = compareAssessments(current, uncovered);
    assert.equal(lowConfidence.direction, 'undetermined');
    assert.equal(lowConfidence.comparable, false);
    assert.equal(lowConfidence.reason, 'LOW_CONFIDENCE');

    // Undetermined: the two frames were computed under different rules (§8).
    const mismatch = compareAssessments(
      { ...worse, configFingerprint: 'deadbeef' },
      clean,
    );
    assert.equal(mismatch.comparable, false);
    assert.equal(mismatch.reason, 'METHODOLOGY_MISMATCH');

    // Every reason code above is otherwise null on a comparable pair.
    assert.notEqual(improved.reason, 'NOT_ASSESSED');
  });

  it('within one classification the index is an ordered position — it gives the direction; equal is stable (§6.10)', () => {
    const one = assess({
      observations: [observation({ id: 'o1', severity: 'low' })],
      attendanceResults: covered(),
    });
    const two = assess({
      observations: [
        observation({ id: 'o1', severity: 'low', observationDate: '10/12/2026' }),
        observation({ id: 'o2', severity: 'low', observationDate: '11/12/2026' }),
      ],
      attendanceResults: covered(),
    });
    // S1×L1 = 3 and S1×L2 = 6 are both Low.
    assert.equal(one.classification, 'low');
    assert.equal(two.classification, 'low');
    assert.equal(one.index, 3);
    assert.equal(two.index, 6);

    assert.equal(compareAssessments(two, one).direction, 'deteriorating');
    assert.equal(compareAssessments(one, two).direction, 'improving');
    const stable = compareAssessments(one, one);
    assert.equal(stable.direction, 'stable');
    assert.equal(stable.comparable, true);
  });
});

describe('risk-v2 — KPI signal handling (§5.9, scenarios 29–30)', () => {
  it('missing KPI history → INSUFFICIENT_DATA signal; attendance alone still covers (scenario 29)', () => {
    const a = assess({ attendanceResults: covered() });
    assert.equal(a.kpiSignal, 'INSUFFICIENT_DATA');
    assert.equal(a.status, 'NO_IDENTIFIED_RISK');
    assert.equal(a.confidence.level, 'MEDIUM');
    assert.ok(a.confidence.reasons.includes('PARTIAL_SYSTEMATIC_COVERAGE'));
  });

  it('sustained KPI decline + verified quality incident raises likelihood (scenario 30, R4)', () => {
    const a = assess({
      qualityDeductions: [qualityDeduction({ id: 'q1' })],
    }, {
      kpiScores: kpi([['2026-09', 100], ['2026-10', 92], ['2026-11', 85], ['2026-12', 70]]),
    });
    const quality = a.dimensions.find((d) => d.dimension === 'quality')!;
    assert.equal(quality.scenarios[0].baseLikelihood, 1);
    assert.equal(quality.scenarios[0].likelihood, 2);
    assert.ok(quality.scenarios[0].appliedModifiers.some((m) => m.id === 'R4'));
    assert.equal(a.index, 13);
    assert.equal(a.kpiSignal, 'SUSTAINED_DECLINE');
  });

  it('sustained decline WITHOUT a verified incident is an unsupported signal — no score effect', () => {
    const a = assess({ attendanceResults: covered() }, {
      kpiScores: kpi([['2026-09', 100], ['2026-10', 92], ['2026-11', 85], ['2026-12', 70]]),
    });
    assert.equal(a.status, 'NO_IDENTIFIED_RISK');
    assert.equal(a.kpiSignal, 'UNSUPPORTED_SIGNAL');
    assert.equal(a.index, null);
    assert.ok(a.recommendations.some((r) => r.includes('مراجعة إدارية')));
  });
});

describe('risk-v2 — breadth rule end-to-end (§6.8)', () => {
  it('two dimensions at Medium raise the classification one band', () => {
    const a = assess({
      observations: [observation({ id: 'o1', severity: 'high' })],
      attendanceResults: [attendanceResult({
        id: 'r1', month: '2026-12',
        daily: [attendanceDay('2026-12-10', { status: 'absent', ruleApplied: 'attendance-absent', absenceDeductionDays: 1, deductionDays: 1 })],
      })],
    });
    assert.equal(a.breadthRaised, true);
    assert.equal(a.classification, 'high');
    assert.equal(a.index, 25); // snap target
  });
});

describe('risk-v2 — confidence (§7.2)', () => {
  it('full systematic coverage, nothing unresolved, monitored department → HIGH', () => {
    const a = assess({ attendanceResults: covered() }, {
      kpiScores: kpi([['2026-12', 95]]),
      departmentMonitored: true,
    });
    assert.equal(a.confidence.level, 'HIGH');
  });

  it('an unavailable source → LOW, but the level and index are UNCHANGED', () => {
    const baseline = assess({ observations: [observation({ id: 'o1', severity: 'high' })] });
    const degraded = assess(
      { observations: [observation({ id: 'o1', severity: 'high' })] },
      { sourcesStatus: { attendance: 'unavailable' } },
    );
    assert.equal(degraded.confidence.level, 'LOW');
    assert.ok(degraded.confidence.reasons.includes('SOURCE_UNAVAILABLE'));
    assert.equal(degraded.index, baseline.index);
    assert.equal(degraded.classification, baseline.classification);
    assert.equal(degraded.status, baseline.status);
  });

  it('unresolved records outweighing resolved ones → LOW', () => {
    const a = assess({
      followUps: [1, 2, 3].map((n) => followUp({ id: `f${n}` })),
      observations: [observation({ id: 'o1' })],
      attendanceResults: [attendanceResult({ id: 'cov', month: '2026-12', daily: [] })],
    });
    assert.equal(a.confidence.level, 'LOW');
    assert.ok(a.confidence.reasons.includes('UNRESOLVED_OUTWEIGH_RESOLVED'));
  });

  it('a missing attendance result is missing data — never zero risk', () => {
    const a = assess({});
    assert.equal(a.status, 'INSUFFICIENT_DATA');
    assert.equal(a.index, null);
  });
});

describe('risk-v2 — versioning and modes (§8, scenarios 33–34)', () => {
  it('every result carries the methodology version and a config fingerprint', () => {
    const a = assess({ observations: [observation({ id: 'o1' })] });
    assert.equal(a.methodologyVersion, 'risk-v2');
    assert.match(a.configFingerprint, /^[0-9a-f]{8}$/);
    assert.equal(a.frame.months.length, 3);
    assert.equal(a.frame.to, '2026-12');
    assert.deepEqual(a.sourcesStatus, {});
  });

  it('no persisted snapshot exists — the field is present and always null (§8)', () => {
    const assessed = assess({ observations: [observation({ id: 'o1' })] });
    const notAssessed = assess({});
    assert.equal(assessed.snapshot, null);
    assert.equal(notAssessed.snapshot, null);
    assert.ok('snapshot' in assessed && 'snapshot' in notAssessed);
  });

  it('a record dated after today is not evidence yet — "capped at today" (§6.1)', () => {
    // NOW = 2026-12-24: an observation dated the 31st has not happened.
    const future = assess({
      observations: [
        observation({ id: 'o-today', observationDate: '24/12/2026' }),
        observation({ id: 'o-future', severity: 'critical', observationDate: '31/12/2026' }),
      ],
      attendanceResults: covered(),
    });
    // Only the record whose day has happened scores — S2×L1.
    assert.equal(future.status, 'ASSESSED');
    assert.equal(future.index, 6);
    assert.equal(future.dimensions[0].scenarios[0].incidentCount, 1);

    // The future record stays visible with its reason — never silently dropped.
    const result = assessEmployeeRisk({
      employeeId: EMP,
      records: {
        followUps: [], qualityDeductions: [], hrDeductions: [], complaints: [], capaCases: [],
        attendanceResults: covered(),
        observations: [observation({ id: 'o-future', severity: 'critical', observationDate: '31/12/2026' })],
      },
      endMonth: END_MONTH, assessmentMode: 'CURRENT', now: NOW, kpiScores: [], departmentMonitored: false,
    });
    const item = result.evidence.items.find((i) => i.recordId === 'o-future')!;
    assert.equal(item.state, 'EXCLUDED');
    assert.equal(item.stateReason, 'FUTURE_DATED');

    // A record dated today itself is evidence.
    const today = assess({ observations: [observation({ id: 'o-today', severity: 'critical', observationDate: '24/12/2026' })] });
    assert.equal(today.index, 25);
  });

  it('CURRENT and RETROSPECTIVE modes are labelled distinctly', () => {
    const current = assess({ observations: [observation({ id: 'o1' })] });
    const retrospective = assess({ observations: [observation({ id: 'o1' })] }, { mode: 'RETROSPECTIVE' });
    assert.equal(current.assessmentMode, 'CURRENT');
    assert.equal(retrospective.assessmentMode, 'RETROSPECTIVE');
    // Same records, same frame → same numbers (a reconstruction, not a snapshot).
    assert.equal(retrospective.index, current.index);
  });

  it('the index is always an achievable matrix position — never a probability', () => {
    const a = assess({ observations: [observation({ id: 'o1', severity: 'critical' })] });
    assert.ok(Object.values(EXACT_INDEX).includes(a.index!));
  });
});

describe('risk-v2 — recommendations (§12 of the spec)', () => {
  it('critical risk escalates immediately', () => {
    const a = assess({
      observations: [1, 2, 3, 4, 5].map((n) =>
        observation({ id: `o${n}`, severity: 'critical', month: '2026-12', observationDate: `1${n}/12/2026` })),
    });
    assert.ok(a.recommendations.some((r) => r.includes('تصعيد فوري')));
  });

  it('pending verification directs the reviewer to resolve records', () => {
    const a = assess({
      followUps: [followUp({ id: 'f1' })],
      attendanceResults: covered(),
    });
    assert.ok(a.recommendations.some((r) => r.includes('بانتظار التحقق')));
  });

  it('insufficient data names what is missing', () => {
    const a = assess({});
    assert.ok(a.recommendations.some((r) => r.includes('نتيجة الحضور')));
  });
});
