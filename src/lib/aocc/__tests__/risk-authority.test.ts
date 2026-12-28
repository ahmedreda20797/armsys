// ═══════════════════════════════════════════════════════════════
//  AOCC — the risk-v2 consumer authority (docs/RISK-METHODOLOGY.md §11)
//
//  AOCC had NO unit tests before this file. The contract pinned here:
//    • the SHIPPED risk-v1 authority keeps every heuristic byte-identical;
//    • under risk-v2 the rules read the canonical classification of an
//      ASSESSED result only — a non-assessed employee never escalates;
//    • the composite input is ordinal rank × 25, never the raw index;
//    • the stale riskScore ≥ 36 factor is gone under risk-v2;
//    • the alert figure is signalStrength (قوة الإشارة), and its one
//      risk term is removed under risk-v2.
// ═══════════════════════════════════════════════════════════════

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  aoccEffectiveRiskLevel,
  aoccRiskCompositeInput,
  aoccRiskRowFromCorrelation,
  aoccRiskRowOf,
  aoccRiskSortKey,
  aoccRiskStatement,
  type AoccRiskAssessmentRow,
} from '../risk-authority';
import { calculatePriorityScore } from '../priority-engine';
import { collectEvents, correlateAllEmployees, correlateEmployee, analyzeDepartmentHealth, generateActions } from '../event-collector';
import type { PriorityScore } from '../types';
import { generateDecisions, predictiveAlerts, generateExecutivePriorities } from '../decision-engine';
import { RISK_CONSUMER_AUTHORITY } from '@/lib/risk-assessment/methodology.v2';
import type { EmployeeCorrelation, RawDataBundle } from '../types';
import type { OperationalEvent } from '../types';

const ASSESSED_CRITICAL: AoccRiskAssessmentRow = { employeeId: 'e1', status: 'ASSESSED', classification: 'critical', index: 75 };
const ASSESSED_HIGH: AoccRiskAssessmentRow = { employeeId: 'e2', status: 'ASSESSED', classification: 'high', index: 38 };
const PENDING: AoccRiskAssessmentRow = { employeeId: 'e1', status: 'PENDING_VERIFICATION', classification: null, index: null };
const NO_DATA: AoccRiskAssessmentRow = { employeeId: 'e1', status: 'INSUFFICIENT_DATA', classification: null, index: null };

// ── the helpers ──

describe('aocc risk authority — the shipped default', () => {
  it("the shipped authority is 'risk-v1'", () => {
    assert.equal(RISK_CONSUMER_AUTHORITY, 'risk-v1');
  });

  it('risk-v1 reads the legacy level verbatim — the canonical row is ignored', () => {
    assert.equal(aoccEffectiveRiskLevel('critical', PENDING), 'critical');
    assert.equal(aoccEffectiveRiskLevel('critical', PENDING, 'risk-v1'), 'critical');
    assert.equal(aoccRiskCompositeInput(55, ASSESSED_CRITICAL), 55);
    assert.deepEqual(aoccRiskSortKey(55, ASSESSED_CRITICAL), [55, 0]);
    assert.equal(aoccRiskStatement(55, ASSESSED_CRITICAL), 'درجة المخاطر 55');
  });
});

describe('aocc risk authority — under risk-v2', () => {
  it('only an ASSESSED classification is readable; non-assessed is null', () => {
    assert.equal(aoccEffectiveRiskLevel('critical', ASSESSED_CRITICAL, 'risk-v2'), 'critical');
    assert.equal(aoccEffectiveRiskLevel('critical', PENDING, 'risk-v2'), null, 'pending never escalates');
    assert.equal(aoccEffectiveRiskLevel('critical', NO_DATA, 'risk-v2'), null);
    assert.equal(aoccEffectiveRiskLevel('critical', null, 'risk-v2'), null, 'no engine result');
    assert.equal(aoccEffectiveRiskLevel(null, null, 'risk-v2'), null);
  });

  it('the composite input is ordinal rank × 25 — never the raw index', () => {
    assert.equal(aoccRiskCompositeInput(55, ASSESSED_CRITICAL, 'risk-v2'), 75);
    assert.equal(aoccRiskCompositeInput(55, ASSESSED_HIGH, 'risk-v2'), 50);
    assert.equal(aoccRiskCompositeInput(55, { employeeId: 'e', status: 'ASSESSED', classification: 'medium', index: null }, 'risk-v2'), 25);
    assert.equal(aoccRiskCompositeInput(55, { employeeId: 'e', status: 'ASSESSED', classification: 'low', index: null }, 'risk-v2'), 0);
    assert.equal(aoccRiskCompositeInput(55, PENDING, 'risk-v2'), 0, 'a non-assessed employee contributes nothing');
  });

  it('the evidence statement names التصنيف/المؤشر or الحالة — never a bare score', () => {
    assert.equal(aoccRiskStatement(55, ASSESSED_CRITICAL, 'risk-v2'), 'التصنيف المنهجي: حرج — مؤشر الخطر 75');
    assert.equal(aoccRiskStatement(55, PENDING, 'risk-v2'), 'حالة التقييم: بانتظار التحقق');
  });

  it('the sort key is classification rank then index; non-assessed last', () => {
    assert.deepEqual(aoccRiskSortKey(55, ASSESSED_CRITICAL, 'risk-v2'), [3, 75]);
    assert.deepEqual(aoccRiskSortKey(55, ASSESSED_HIGH, 'risk-v2'), [2, 38]);
    assert.deepEqual(aoccRiskSortKey(55, PENDING, 'risk-v2'), [-1, -1]);
  });

  it('the row readers resolve by employee id', () => {
    assert.equal(aoccRiskRowOf([ASSESSED_CRITICAL, ASSESSED_HIGH], 'e2'), ASSESSED_HIGH);
    assert.equal(aoccRiskRowOf(undefined, 'e1'), null);
    assert.deepEqual(
      aoccRiskRowFromCorrelation({ employeeId: 'e1', riskStatus: 'ASSESSED', riskClassification: 'critical', riskIndex: 75 }),
      ASSESSED_CRITICAL,
    );
    assert.equal(aoccRiskRowFromCorrelation({ employeeId: 'e1' }), null, 'no canonical fields → null');
  });
});

// ── the priority engine — the stale factor ──

function eventWithRiskScore(riskScore: number, riskLevel?: string): OperationalEvent {
  return {
    id: 'ev-1',
    type: 'sla_breach',
    severity: 'high',
    timestamp: '2026-12-01T00:00:00.000Z',
    employeeId: 'e1',
    employeeName: 'أحمد',
    department: null,
    source: 'riskCenter',
    sourceRecordId: 'e1',
    actionUrl: null,
    targetPage: 'riskCenter',
    status: 'open',
    title: 'حدث',
    description: '',
    metadata: riskLevel ? { riskScore, riskLevel } : { riskScore },
  } as unknown as OperationalEvent;
}

describe('aocc priority engine — the stale riskScore ≥ 36 factor', () => {
  it('risk-v1 keeps the factor (today)', () => {
    const scored: PriorityScore = calculatePriorityScore(eventWithRiskScore(40), 'risk-v1');
    assert.ok(scored.factors.some((f) => f.key === 'risk_score_high'), 'the legacy factor fires at 40');
  });

  it('risk-v2 removes it — the classification factor carries the result instead', () => {
    const scored = calculatePriorityScore(eventWithRiskScore(40), 'risk-v2');
    assert.equal(scored.factors.some((f) => f.key === 'risk_score_high'), false, 'the stale factor is gone');
  });

  it('the classification factor still fires on a canonical risk event under risk-v2', () => {
    const scored = calculatePriorityScore(eventWithRiskScore(75, 'critical'), 'risk-v2');
    assert.ok(scored.factors.some((f) => f.key === 'critical_risk'), 'the classification factor fires');
    assert.equal(scored.factors.some((f) => f.key === 'risk_score_high'), false);
  });

  it("the default argument IS the shipped authority — v1 behaviour with no argument", () => {
    assert.deepEqual(calculatePriorityScore(eventWithRiskScore(40)), calculatePriorityScore(eventWithRiskScore(40), 'risk-v1'));
  });
});

// ── the collector ──

function bundle(over: Partial<RawDataBundle> = {}): RawDataBundle {
  return {
    stats: {},
    capaItems: [],
    complaintItems: [],
    followUpItems: [],
    riskEmployees: [
      { employeeId: 'e1', employeeName: 'أحمد', department: 'الجودة', position: null, riskScore: 55, riskLevel: 'critical', trend: 'stable', openCases: 2 },
      { employeeId: 'e2', employeeName: 'سعيد', department: 'الجودة', position: null, riskScore: 30, riskLevel: 'high', trend: 'stable', openCases: 0 },
    ],
    notifications: [],
    ...over,
  };
}

describe('aocc collector — risk events behind the authority', () => {
  it('risk-v1: today’s events, byte-identical metadata', () => {
    const events = collectEvents(bundle());
    const [risk] = events.filter((e) => e.type === 'risk_critical');
    assert.ok(risk, 'a critical employee raises an event');
    assert.ok(risk.description, 'the event carries a description');
    assert.equal(risk.description, 'درجة المخاطر: 55');
    assert.equal(risk.metadata.riskScore, 55);
    assert.equal(risk.metadata.riskLevel, 'critical');
  });

  it('risk-v2: the event carries the canonical statement and the rank × 25 input', () => {
    const events = collectEvents(bundle({ riskAssessmentEmployees: [ASSESSED_CRITICAL] }), 'risk-v2');
    const [risk] = events.filter((e) => e.type === 'risk_critical');
    assert.ok(risk);
    assert.equal(risk.metadata.riskScore, 75, 'ordinal rank × 25, not the index');
    assert.equal(risk.metadata.riskLevel, 'critical');
    assert.ok(risk.description!.includes('التصنيف المنهجي'), 'the evidence names the classification');
    assert.ok(!risk.description!.includes('55'));
  });

  it('risk-v2: a PENDING_VERIFICATION employee never raises a risk event — even when the legacy level is critical', () => {
    const events = collectEvents(bundle({ riskAssessmentEmployees: [PENDING] }), 'risk-v2');
    assert.deepEqual(events.filter((e) => e.type === 'risk_critical' || e.type === 'risk_high'), []);
  });

  it('risk-v2: a non-assessed employee never lands in the correlated high/critical set', () => {
    const correlations = correlateAllEmployees(bundle({ riskAssessmentEmployees: [PENDING, NO_DATA] }), 'risk-v2');
    assert.deepEqual(correlations, []);
    const withAssessed = correlateAllEmployees(bundle({ riskAssessmentEmployees: [ASSESSED_CRITICAL] }), 'risk-v2');
    assert.equal(withAssessed.length, 1, 'the assessed critical employee correlates');
    assert.equal(withAssessed[0].riskStatus, 'ASSESSED');
    assert.equal(withAssessed[0].riskClassification, 'critical');
  });

  it('risk-v2: a pending employee’s operational status is not critical through risk alone', () => {
    const correlation = correlateEmployee('e1', bundle({ riskAssessmentEmployees: [PENDING] }), 'risk-v2');
    assert.ok(correlation);
    assert.equal(correlation.operationalStatus, 'healthy', 'no open actions + no assessed risk → healthy');
    assert.equal(correlation.riskStatus, 'PENDING_VERIFICATION');
  });

  it('the department health trend follows the classification COUNTS under risk-v2', () => {
    const data = bundle({
      riskAssessmentEmployees: [ASSESSED_CRITICAL, ASSESSED_HIGH],
    });
    // Both employees are in dept الجودة: a critical → declining.
    assert.equal(analyzeDepartmentHealth('الجودة', data, 'risk-v2').trend, 'declining');
    // No assessed employee → stable (unknown is never a verdict).
    assert.equal(analyzeDepartmentHealth('الجودة', bundle({ riskAssessmentEmployees: [PENDING] }), 'risk-v2').trend, 'stable');
    // Assessed, nothing at high or above → improving.
    assert.equal(
      analyzeDepartmentHealth('الجودة', bundle({
        riskAssessmentEmployees: [{ employeeId: 'e1', status: 'ASSESSED', classification: 'low', index: null }],
      }), 'risk-v2').trend,
      'improving',
    );
  });
});

// ── the decision engine ──

function correlation(over: Partial<EmployeeCorrelation> = {}): EmployeeCorrelation {
  return {
    employeeId: 'e1',
    employeeName: 'أحمد',
    department: 'الجودة',
    position: null,
    riskScore: 55,
    riskLevel: 'critical',
    trend: 'stable',
    attendanceIssues: 0,
    lateCount: 0,
    absentCount: 0,
    deductions: 0,
    complaints: 0,
    criticalComplaints: 0,
    qualityIssues: 0,
    capaCount: 0,
    overdueCapaCount: 0,
    criticalCapaCount: 0,
    followUps: 0,
    overdueFollowUps: 0,
    openActions: 2,
    operationalStatus: 'at_risk',
    topRecommendation: null,
    recommendations: [],
    affectedModules: ['riskCenter'],
    ...over,
  };
}

describe('aocc decision engine — escalation behind the authority', () => {
  it('risk-v1: a critical employee with 2 open actions → immediate intervention (today)', () => {
    const decisions = generateDecisions({
      actions: [],
      correlations: [correlation()],
      departments: [],
      data: bundle(),
      riskAuthority: 'risk-v1',
    });
    assert.ok(decisions.some((d) => d.type === 'immediate_intervention'));
    const decision = decisions.find((d) => d.type === 'immediate_intervention')!;
    assert.equal(decision.score.risk, 55, 'the composite risk component reads the legacy score');
    assert.ok(decision.explanation.evidence.some((e) => e.statement === 'درجة المخاطر 55'), "today's evidence text");
  });

  it('risk-v2: a PENDING employee never escalates through risk — even with the legacy level critical', () => {
    const decisions = generateDecisions({
      actions: [],
      correlations: [correlation({ riskStatus: 'PENDING_VERIFICATION', riskClassification: null, riskIndex: null })],
      departments: [],
      data: bundle(),
      riskAuthority: 'risk-v2',
    });
    assert.equal(decisions.some((d) => d.type === 'immediate_intervention'), false);
    assert.equal(decisions.some((d) => d.type === 'risk_escalation'), false);
  });

  it('risk-v2: an ASSESSED critical employee escalates, and the composite reads rank × 25', () => {
    const decisions = generateDecisions({
      actions: [],
      correlations: [correlation({ riskStatus: 'ASSESSED', riskClassification: 'critical', riskIndex: 75 })],
      departments: [],
      data: bundle(),
      riskAuthority: 'risk-v2',
    });
    const decision = decisions.find((d) => d.type === 'immediate_intervention');
    assert.ok(decision);
    assert.equal(decision.score.risk, 75);
    const riskEvidence = decision.explanation.evidence.find((e) => e.module === 'riskCenter');
    assert.ok(riskEvidence);
    assert.ok(riskEvidence.statement.includes('التصنيف المنهجي'), 'the evidence names the classification');
    assert.equal(riskEvidence.metric, '75', 'the metric is the index');
  });

  it('risk-v2: an ASSESSED high employee with declining trend → risk escalation', () => {
    const decisions = generateDecisions({
      actions: [],
      correlations: [correlation({ riskLevel: 'high', riskScore: 30, trend: 'declining', openActions: 0, riskStatus: 'ASSESSED', riskClassification: 'high', riskIndex: 38 })],
      departments: [],
      data: bundle(),
      riskAuthority: 'risk-v2',
    });
    assert.ok(decisions.some((d) => d.type === 'risk_escalation'));
  });

  it("no riskAuthority argument → the shipped authority (v1) — identical to the explicit v1 call", () => {
    const input = { actions: [], correlations: [correlation()], departments: [], data: bundle() };
    assert.deepEqual(generateDecisions(input), generateDecisions({ ...input, riskAuthority: 'risk-v1' }));
  });
});

// ── the predictive alerts — signalStrength ──

describe('aocc predictive alerts — signalStrength, not a probability', () => {
  const burnoutInput = (riskScore: number, over: Partial<EmployeeCorrelation> = {}) => ({
    actions: [],
    correlations: [correlation({ riskScore, trend: 'declining' as const, attendanceIssues: 2, ...over })],
    departments: [],
    data: bundle(),
  });
  const assessed = {
    riskStatus: 'ASSESSED',
    riskClassification: 'critical',
    riskIndex: 75,
  } as Partial<EmployeeCorrelation>;

  it('the alert carries signalStrength and no risk term under risk-v2', () => {
    const [alert] = predictiveAlerts({ ...burnoutInput(100, assessed), riskAuthority: 'risk-v2' });
    assert.ok(alert, 'a declining employee with attendance issues produces an alert');
    assert.equal(alert.signalStrength, 66, '50 + 2×8 — the risk term (100 × 0.2 = 20) is removed');
    assert.ok(!alert.reasoning.includes('درجة مخاطر'), 'the reasoning names no score');
    assert.ok(alert.reasoning.includes('التصنيف المنهجي'), 'the reasoning names the canonical classification');
    assert.ok(alert.reasoning.includes('مشاكل حضور'));
  });

  it('risk-v1 keeps today’s formula — the risk term included', () => {
    const [alert] = predictiveAlerts({ ...burnoutInput(100), riskAuthority: 'risk-v1' });
    assert.equal(alert.signalStrength, 86, '50 + 2×8 + 100×0.2');
    assert.ok(alert.reasoning.includes('درجة مخاطر 100'), "today's reasoning text");
  });

  it('alerts sort by signal strength', () => {
    const alerts = predictiveAlerts({
      ...burnoutInput(100, { employeeId: 'e-strong', attendanceIssues: 4 }),
      riskAuthority: 'risk-v2',
    });
    const strengths = alerts.map((a) => a.signalStrength);
    assert.deepEqual(strengths, [...strengths].sort((a, b) => b - a));
  });

  it('every alert shows a 0-100 signal strength with no probability semantics', () => {
    const alerts = predictiveAlerts({ ...burnoutInput(100), riskAuthority: 'risk-v1' });
    for (const a of alerts) {
      assert.ok(a.signalStrength >= 0 && a.signalStrength <= 100);
    }
  });
});

// ── the executive priorities ──

describe('aocc executive priorities — top risks behind the authority', () => {
  it('risk-v2: only ASSESSED employees, ordered by classification rank then index', () => {
    const priorities = generateExecutivePriorities(
      [],
      [
        correlation({ employeeId: 'e2', riskLevel: 'high', riskScore: 30, openActions: 0, riskStatus: 'ASSESSED', riskClassification: 'high', riskIndex: 38 }),
        correlation({ employeeId: 'e-pending', riskLevel: 'critical', riskScore: 55, openActions: 9, riskStatus: 'PENDING_VERIFICATION', riskClassification: null, riskIndex: null }),
        correlation({ employeeId: 'e1', riskStatus: 'ASSESSED', riskClassification: 'critical', riskIndex: 75 }),
      ],
      [],
      'risk-v2',
    );
    assert.equal(priorities.topRisks.length, 2, 'the pending employee is NOT a top risk');
    assert.equal(priorities.topRisks[0].affectedName, 'أحمد', 'critical ranks above high');
    assert.equal(priorities.topRisks[0].score, 75, 'the priority item score is the index');
    assert.ok(priorities.topRisks[0].title.includes('التصنيف المنهجي'), 'the title names the classification');
  });

  it('risk-v1: today’s list — the legacy score order, pending employees included', () => {
    const priorities = generateExecutivePriorities(
      [],
      [
        correlation({ employeeId: 'e2', riskLevel: 'high', riskScore: 30 }),
        correlation({ employeeId: 'e1', riskScore: 55 }),
      ],
      [],
      'risk-v1',
    );
    assert.equal(priorities.topRisks.length, 2);
    assert.equal(priorities.topRisks[0].affectedName, 'أحمد');
    assert.equal(priorities.topRisks[0].score, 55);
    assert.ok(priorities.topRisks[0].title.includes('درجة مخاطر 55'), "today's title");
  });
});
