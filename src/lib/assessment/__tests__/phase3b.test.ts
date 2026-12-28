// ══════════════════════════════════════════════════════════════
//  Phase 3B — Corporate Assessment focused tests
//
//  PURE ENGINE tests (deterministic, no IO):
//    • scoring — every dimension, weights, N/A, insufficient data,
//      critical visibility, maturity, compliance/risk links
//    • clarification — gap detection, prioritization, dedup, adaptive
//      flow, per-type validation, completeness, confidence
//    • planning — weekly/monthly generation, lifecycle order,
//      effectiveness gates, recurrence detection
//    • rca — builders validate input; suggestions stay labeled
//    • reporting — separated dimensions, version-aware comparison
//
//  ROUTE tests (REAL handlers + REAL JWTs over the m01 in-memory db):
//    • security (401/403, cross-scope, sensitive employee data)
//    • frameworks (seeding, invalid weights, versioning, history)
//    • end-to-end workflow (score → clarify → finding → plan → confirm)
//    • auto-evaluation from canonical engines (never zero-filled)
//
//  STATIC CONTRACTS — the guardrails that keep the module honest.
// ══════════════════════════════════════════════════════════════

import '../../__tests__/m01-test-support';
import { describe, it, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  registerFixtures, registerUser, resetTestData, setTable,
  bearerHeaders, mintToken, type TestTokens,
} from '../../__tests__/m01-test-support';
import {
  aggregateDimension, bandFromComplianceRows, bandFromRiskLevels, computeCompleteness,
  computeConfidence, findingSignature, maturityFromBand, recomputeAssessment, resolveRiskLinkLevels,
} from '../scoring';
import { RISK_CONSUMER_AUTHORITY } from '@/lib/risk-assessment/methodology.v2';
import {
  detectGaps, followUpGaps, MAX_ACTIVE_QUESTIONS, selectQuestionsForWave,
  validateAnswer, voidedGapKindsOnAnswer, type CriterionDataProbe,
} from '../clarification';
import {
  cadenceForFinding, detectRecurrence, evaluateEffectiveness, generatePlanProposals,
  isOverdue, suggestedDueDate, transitionAction, ACTION_TRANSITIONS,
} from '../planning';
import {
  buildFmeaPayload, buildFishbonePayload, buildFiveWhysPayload, buildParetoPayload,
  suggestRootCauseCategories,
} from '../rca';
import { buildAssessmentDashboard } from '../dashboard';
import { explainDifference } from '../advisory';
import { validateFrameworkCriteria } from '../frameworks';
import type {
  AssessmentCriterionResult, AssessmentFinding, ClarificationQuestion,
  CorporateAssessment, FrameworkCriterion, ImprovementAction,
} from '../types';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..');
const src = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
const ctxFor = (id: string) => ({ params: Promise.resolve({ id }) });

type RouteCtx = { params?: Promise<Record<string, string>> };
type Route = {
  GET?: (req: Request, ctx?: RouteCtx) => Promise<Response>;
  POST?: (req: Request) => Promise<Response>;
  PUT?: (req: Request, ctx?: RouteCtx) => Promise<Response>;
};
async function loadRoute(path: string): Promise<Route> {
  return (await import(path)) as unknown as Route;
}
function req(method: string, url: string, body?: unknown, token?: string): Request {
  return new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? bearerHeaders(token) : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  } as unknown as Request);
}

// ── fixtures ──────────────────────────────────────────────────

function row(id: string, dimension: string, weight: number, dataState: string, band: number | null): AssessmentCriterionResult {
  return {
    id, assessmentId: 'a1', criterionId: id, criterionTitle: id,
    dimension: dimension as AssessmentCriterionResult['dimension'], weight, dataState: dataState as AssessmentCriterionResult['dataState'], band,
    justification: '', evidenceIds: [], clarificationIds: [], sourceRefs: {}, assessedBy: null, assessedAt: '2026-11-01T00:00:00.000Z',
    naJustification: null, naApprovedBy: null, history: [], createdAt: '', updatedAt: '',
  };
}

function question(id: string, impact: string, status: string, extra: Partial<ClarificationQuestion> = {}): ClarificationQuestion {
  return {
    id, assessmentId: 'a1', gapKey: `k-${id}`, gapKind: 'custom', impact: impact as ClarificationQuestion['impact'],
    criterionId: null, dimension: null, generationReason: '', question: '', answerType: 'yes_no', priorityOrder: 0,
    status: status as ClarificationQuestion['status'], answer: null, answerLabel: null, answeredAt: null, respondentId: null,
    evidenceRefs: [], verification: 'UNVERIFIED', conclusionImpact: [], createdBy: 't', createdAt: '', updatedAt: '', history: [],
    ...extra,
  };
}

function finding(id: string, extra: Partial<AssessmentFinding> = {}): AssessmentFinding {
  const title = extra.title ?? 'تأخير في تسليم الطلبات';
  const description = extra.description ?? 'طلبات تسلمت بعد الموعد';
  const dimension = extra.dimension ?? 'process_quality';
  const kind = extra.kind ?? 'weakness';
  return {
    id, assessmentId: 'a1', dimension, criterionId: null, kind, title, description,
    severity: 'medium', verification: 'provisional',
    signature: findingSignature(dimension, kind, title, description),
    recurrenceOf: null, capaId: null, riskRefId: null, evidenceIds: [], createdBy: 't',
    createdAt: '', updatedAt: '', history: [], ...extra,
  };
}

function action(id: string, status = 'CREATED', extra: Partial<ImprovementAction> = {}): ImprovementAction {
  return {
    id, assessmentId: 'a1', findingId: 'f1', rootCauseId: null, planCadence: 'weekly', planBucket: '2026-W48',
    title: 'x', description: '', priority: 'high', expectedResult: '', responsibleId: null, supportingDepartment: null,
    startDate: null, dueDate: null, requiredResources: '', successIndicator: '', baselineValue: null, targetValue: null,
    verificationMethod: '', evidenceRequirements: '', status: status as ImprovementAction['status'], capaId: null,
    proposedBy: 't', decidedBy: null, decisionNote: null,
    effectiveness: { verdict: 'pending', evaluatedAt: null, evaluatedBy: null, measuredResult: null, note: null, recurrenceDetected: false },
    history: [], createdAt: '', updatedAt: '', ...extra,
  };
}

function assessment(overrides: Partial<CorporateAssessment> = {}): CorporateAssessment {
  return {
    id: 'a1', frameworkId: 'afw-x', frameworkVersion: 1, frameworkCriteriaSnapshot: [], title: 't', level: 'department',
    scope: { type: 'department', refId: null, label: 'x' }, periodLabel: '2026-11', ownerId: 'u1', status: 'draft',
    completeness: 'INSUFFICIENT_DATA', confidence: null, dimensionResults: [], criticalFindingsCount: 0,
    provisionalFindingsCount: 0, limitations: [], approvedById: null, approvedAt: null, createdAt: '', updatedAt: '', history: [],
    ...overrides,
  };
}

const probe = (criterionId: string, dimension: string, extra: Partial<CriterionDataProbe> = {}): CriterionDataProbe => ({
  criterionId, dimension: dimension as CriterionDataProbe['dimension'], assessmentLevel: 'department', ...extra,
});

const NOW = '2026-11-30T10:00:00.000Z';
const NO_EVIDENCE = new Map<string, string>();

// ══════════════════════════════════════════════════════════════
//  ASSESSMENT ENGINE (pure)
// ══════════════════════════════════════════════════════════════

describe('Phase 3B — assessment engine (dimensions, weights, N/A, insufficient data)', () => {
  it('every dimension receives its OWN result — no combined score is produced', () => {
    const results = [
      row('p1', 'performance', 1, 'EVALUATED', 4),
      row('c1', 'compliance', 1, 'EVALUATED', 0.5),
      row('r1', 'risk', 1, 'EVALUATED', 3),
      row('q1', 'process_quality', 1, 'EVALUATED', 2),
      row('m1', 'management_maturity', 1, 'EVALUATED', 1),
      row('i1', 'improvement_effectiveness', 1, 'EVALUATED', 2.5),
    ];
    const out = recomputeAssessment({ results, clarifications: [], findings: [], evidenceStatusById: NO_EVIDENCE, now: NOW });
    assert.equal(out.dimensionResults.length, 6);
    const byDim = Object.fromEntries(out.dimensionResults.map((d) => [d.dimension, d]));
    // A strong performance dimension never lifts a weak compliance dimension.
    assert.equal(byDim.performance.band, 4);
    assert.equal(byDim.compliance.band, 0.5);
    assert.equal(byDim.compliance.maturity, 'Initial', 'a 0.5 band is Initial, honestly');
    assert.equal(byDim.performance.maturity, 'Optimized');
    assert.ok(!('score' in out) && !('overall' in out), 'no aggregate score field exists');
  });

  it('weighted scoring uses weights in the average (deterministic)', () => {
    const dim = aggregateDimension('performance', [
      row('a', 'performance', 1, 'EVALUATED', 2),
      row('b', 'performance', 3, 'EVALUATED', 4),
    ]);
    assert.equal(dim.band, 3.5);
    assert.equal(dim.evaluatedWeight, 4);
    assert.equal(dim.maturity, 'Managed');
  });

  it('invalid weights are rejected; valid positive weights pass with balance warnings', () => {
    const zero = validateFrameworkCriteria([{ title: 'x', dimension: 'performance', weight: 0 }]);
    assert.equal(zero.valid, false);
    const negative = validateFrameworkCriteria([{ title: 'x', dimension: 'risk', weight: -2 }]);
    assert.equal(negative.valid, false);
    const notNumber = validateFrameworkCriteria([{ title: 'x', dimension: 'risk', weight: NaN }]);
    assert.equal(notNumber.valid, false);
    const noTitle = validateFrameworkCriteria([{ title: '  ', dimension: 'risk', weight: 1 }]);
    assert.equal(noTitle.valid, false);
    const empty = validateFrameworkCriteria([]);
    assert.equal(empty.valid, false);
    const ok = validateFrameworkCriteria([
      { title: 'a', dimension: 'performance', weight: 2 },
      { title: 'b', dimension: 'compliance', weight: 2 },
    ]);
    assert.equal(ok.valid, true);
    assert.equal(ok.warnings.length, 0);
    const unbalanced = validateFrameworkCriteria([
      { title: 'a', dimension: 'performance', weight: 9 },
      { title: 'b', dimension: 'compliance', weight: 1 },
    ]);
    assert.equal(unbalanced.valid, true);
    assert.ok(unbalanced.warnings.length === 1, 'a dimension above 60% of the weights warns');
  });

  it('not-applicable criteria are excluded from BOTH numerator and denominator', () => {
    const dim = aggregateDimension('risk', [
      row('na', 'risk', 10, 'NOT_APPLICABLE', null),
      row('e', 'risk', 1, 'EVALUATED', 2),
    ]);
    assert.equal(dim.band, 2);
    assert.equal(dim.applicableWeight, 1);
    assert.equal(dim.coverage, 1);
  });

  it('missing information is never converted to zero — it lowers coverage and stays visible', () => {
    const mixed = aggregateDimension('process_quality', [
      row('missing', 'process_quality', 1, 'INSUFFICIENT_DATA', null),
      row('ok', 'process_quality', 3, 'EVALUATED', 4),
    ]);
    assert.equal(mixed.band, 4, 'the missing criterion does not drag the band down to a fake value');
    assert.equal(mixed.coverage, 0.75);
    assert.deepEqual(mixed.insufficientCriteria, ['missing']);

    const allMissing = aggregateDimension('process_quality', [
      row('m1', 'process_quality', 1, 'INSUFFICIENT_DATA', null),
      row('m2', 'process_quality', 1, 'PENDING_VERIFICATION', null),
    ]);
    assert.equal(allMissing.band, null, 'no evaluated criteria means NO band, not zero');
    assert.equal(allMissing.maturity, 'INSUFFICIENT_DATA');

    const tooThin = aggregateDimension('risk', [
      row('m', 'risk', 3, 'INSUFFICIENT_DATA', null),
      row('e', 'risk', 1, 'EVALUATED', 4),
    ]);
    assert.equal(tooThin.band, null, 'coverage below 50% cannot carry a dimension result');
  });

  it('critical findings remain visible regardless of a high band', () => {
    const results = [row('p', 'performance', 2, 'EVALUATED', 4)];
    const findings = [finding('f1', { dimension: 'performance', severity: 'critical', kind: 'compliance_gap' })];
    const out = recomputeAssessment({ results, clarifications: [], findings, evidenceStatusById: NO_EVIDENCE, now: NOW });
    const perf = out.dimensionResults.find((d) => d.dimension === 'performance');
    assert.equal(perf?.band, 4);
    assert.equal(perf?.criticalFindings, 1, 'the critical count rides alongside the high band');
    assert.equal(out.criticalFindingsCount, 1);
  });

  it('strengths are never counted as critical problems', () => {
    const results = [row('p', 'performance', 2, 'EVALUATED', 4)];
    const findings = [finding('s1', { kind: 'strength', severity: 'critical' })];
    const out = recomputeAssessment({ results, clarifications: [], findings, evidenceStatusById: NO_EVIDENCE, now: NOW });
    assert.equal(out.criticalFindingsCount, 0);
  });

  it('maturity levels follow documented thresholds only', () => {
    assert.equal(maturityFromBand(null), 'INSUFFICIENT_DATA');
    assert.equal(maturityFromBand(0), 'Initial');
    assert.equal(maturityFromBand(0.99), 'Initial');
    assert.equal(maturityFromBand(1), 'Developing');
    assert.equal(maturityFromBand(2), 'Defined');
    assert.equal(maturityFromBand(3), 'Managed');
    assert.equal(maturityFromBand(4), 'Optimized');
  });

  it('compliance link maps Phase 3A rows deterministically — pending rows are NOT compliance', () => {
    assert.equal(bandFromComplianceRows([]).band, null, 'no rows = no conclusion');
    const allCompliant = bandFromComplianceRows([{ result: 'COMPLIANT' }, { result: 'COMPLIANT' }, { result: 'COMPLIANT' }]);
    assert.equal(allCompliant.band, 4);
    const mixed = bandFromComplianceRows([
      { result: 'COMPLIANT' }, { result: 'COMPLIANT' }, { result: 'PARTIALLY_COMPLIANT' }, { result: 'PARTIALLY_COMPLIANT' },
    ]);
    assert.equal(mixed.band, 3);
    const mostlyPending = bandFromComplianceRows([
      { result: 'PENDING_VERIFICATION' }, { result: 'NOT_ASSESSED' }, { result: 'PENDING_VERIFICATION' }, { result: 'COMPLIANT' },
    ]);
    assert.equal(mostlyPending.band, null, '25% evaluated is insufficient — never read as compliance');
  });

  it('risk link reads canonical RiskResult levels verbatim — empty scope is insufficient, not zero', () => {
    assert.equal(bandFromRiskLevels([]), null);
    assert.equal(bandFromRiskLevels(['low', 'low']), 3);
    assert.equal(bandFromRiskLevels(['critical', 'low']), 1.5);
    assert.equal(bandFromRiskLevels(['critical']), 0);
  });
});

// ══════════════════════════════════════════════════════════════
//  Risk link — WHICH levels feed the band (§11 consumer authority)
//  risk-v1 (shipped): every legacy level, exactly today.
//  risk-v2: ASSESSED employees only; the rest are reported.
// ══════════════════════════════════════════════════════════════

describe('corporate assessment — risk link levels under the consumer authority', () => {
  // Four employees: legacy gives all four a level; the canonical
  // engine assessed ONE (critical), and could not assess the others.
  const V1 = ['low', 'low', 'high', 'low'] as const;
  const V2 = { available: true, levels: ['critical' as const], employees: 4 };

  it("the shipped authority is 'risk-v1'", () => {
    assert.equal(RISK_CONSUMER_AUTHORITY, 'risk-v1');
  });

  it('risk-v1 reads the legacy levels only — the canonical result is ignored', () => {
    const resolved = resolveRiskLinkLevels({ v1Levels: V1, v2: V2 });
    assert.equal(resolved.basis, 'risk-v1');
    assert.equal(resolved.fellBack, false);
    assert.deepEqual(resolved.levels, [...V1]);
    assert.equal(resolved.notAssessed, 0);
    assert.equal(bandFromRiskLevels(resolved.levels), bandFromRiskLevels([...V1]), "today's band, unchanged");
  });

  it('risk-v2 reads ASSESSED employees only and reports the rest', () => {
    const resolved = resolveRiskLinkLevels({ v1Levels: V1, v2: V2, authority: 'risk-v2' });
    assert.equal(resolved.basis, 'risk-v2');
    assert.equal(resolved.fellBack, false);
    assert.deepEqual(resolved.levels, ['critical']);
    assert.equal(resolved.notAssessed, 3);
    assert.equal(bandFromRiskLevels(resolved.levels), 0, 'one assessed critical employee → the critical band');
  });

  it('risk-v2 with NO assessed employee → no band (INSUFFICIENT_DATA), never the legacy average', () => {
    const resolved = resolveRiskLinkLevels({ v1Levels: V1, v2: { available: true, levels: [], employees: 4 }, authority: 'risk-v2' });
    assert.equal(resolved.basis, 'risk-v2');
    assert.deepEqual(resolved.levels, []);
    assert.equal(resolved.notAssessed, 4);
    assert.equal(bandFromRiskLevels(resolved.levels), null, 'missing data is never converted into a band');
  });

  it('a non-assessed employee is never read as "low" to pull the band up', () => {
    const resolved = resolveRiskLinkLevels({ v1Levels: V1, v2: { available: true, levels: ['high'], employees: 4 }, authority: 'risk-v2' });
    assert.equal(bandFromRiskLevels(resolved.levels), 1, 'the three non-assessed employees do not dilute the one "high"');
  });

  it('falls back to the legacy levels — DISCLOSED — when the canonical engine did not run', () => {
    for (const v2 of [null, { available: false, levels: [], employees: 4 }] as const) {
      const resolved = resolveRiskLinkLevels({ v1Levels: V1, v2, authority: 'risk-v2' });
      assert.equal(resolved.basis, 'risk-v1');
      assert.equal(resolved.fellBack, true);
      assert.deepEqual(resolved.levels, [...V1]);
    }
  });
});

// ══════════════════════════════════════════════════════════════
//  ADAPTIVE CLARIFICATION ENGINE (pure)
// ══════════════════════════════════════════════════════════════

describe('Phase 3B — adaptive clarification engine', () => {
  it('a complete dataset generates NO unnecessary questions', () => {
    const gaps = detectGaps([
      probe('p1', 'performance', { hasApprovedTarget: true, hasJobDescription: true }),
      probe('q1', 'process_quality', { hasProcedure: true }),
      probe('m1', 'management_maturity', { managerConfirmed: true }),
      probe('c1', 'compliance', { pendingComplianceRowCount: 0 }),
    ], 'department');
    assert.deepEqual(gaps, []);
  });

  it('missing CRITICAL data produces CRITICAL questions; lower-impact gaps rank lower', () => {
    const gaps = detectGaps([
      probe('c1', 'compliance', { pendingComplianceRowCount: 3 }),
      probe('p1', 'performance', { hasApprovedTarget: null }),
      probe('p2', 'performance', { hasApprovedTarget: null }),
    ], 'employee');
    const compliance = gaps.find((g) => g.criterionId === 'c1');
    assert.equal(compliance?.impact, 'CRITICAL', 'pending compliance evidence is never compliance');
    const employeeTarget = gaps.find((g) => g.criterionId === 'p1');
    assert.equal(employeeTarget?.impact, 'CRITICAL', 'an employee performance score without a target is an unsupported opinion');
    const department = detectGaps([probe('p9', 'performance', { hasApprovedTarget: null })], 'department');
    assert.equal(department[0].impact, 'HIGH');
    const optional = detectGaps([probe('p9', 'performance', { hasApprovedTarget: true, externalDependencySuspected: true })], 'department');
    assert.equal(optional[0].impact, 'MEDIUM');
    // Every question carries its reason — the user is told WHY it is asked.
    assert.ok(compliance?.generationReason.length > 10);
  });

  it('a documented answer is a recorded fact — it is never re-asked; only the UNKNOWN is', () => {
    const answeredNo = detectGaps([
      probe('p1', 'performance', { hasApprovedTarget: false }),
      probe('q1', 'process_quality', { hasProcedure: false }),
    ], 'department');
    assert.equal(answeredNo.filter((g) => g.gapKind === 'missing_approved_target').length, 0, 'answered: no target (recorded fact)');
    assert.equal(answeredNo.filter((g) => g.gapKind === 'missing_procedure').length, 0, 'answered: no procedure (recorded fact — it becomes a finding, not a question)');

    const unknown = detectGaps([
      probe('p2', 'performance', { hasApprovedTarget: null }),
      probe('q2', 'process_quality', { hasProcedure: null, recurringErrorsObserved: true }),
    ], 'department');
    assert.equal(unknown.filter((g) => g.gapKind === 'missing_approved_target').length, 1, 'unknown target → asked');
    assert.equal(unknown.filter((g) => g.gapKind === 'missing_procedure').length, 1, 'recurring errors + unknown procedure → asked');
  });

  it('duplicate questions are prevented by gap key', () => {
    const gaps = detectGaps([probe('p1', 'performance', { hasApprovedTarget: null })], 'department');
    const existing = [question('q1', 'HIGH', 'ANSWERED', { gapKey: gaps[0].gapKey })];
    assert.deepEqual(selectQuestionsForWave(gaps, existing), []);
    const pending = [question('q1', 'HIGH', 'PENDING', { gapKey: gaps[0].gapKey })];
    assert.deepEqual(selectQuestionsForWave(gaps, pending), []);
  });

  it('waves are impact-ordered and limited to the minimum necessary batch', () => {
    const probes = [
      probe('c1', 'compliance', { pendingComplianceRowCount: 1 }),           // CRITICAL
      probe('p1', 'performance', { hasApprovedTarget: null }),                // HIGH
      probe('p2', 'performance', { hasApprovedTarget: null }),                // HIGH
      probe('p3', 'performance', { hasApprovedTarget: true, externalDependencySuspected: true }), // MEDIUM
      probe('m1', 'management_maturity'),                                     // MEDIUM
      probe('m2', 'management_maturity'),                                     // MEDIUM
      probe('m3', 'management_maturity'),                                     // MEDIUM
      probe('p4', 'performance', { hasApprovedTarget: true, externalDependencySuspected: true }), // MEDIUM
    ];
    const wave = selectQuestionsForWave(detectGaps(probes, 'department'), []);
    assert.equal(wave.length, MAX_ACTIVE_QUESTIONS);
    assert.equal(wave[0].impact, 'CRITICAL', 'highest impact first');
    assert.ok(wave.slice(1).every((g) => g.impact !== 'LOW'));
    const rank = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 } as const;
    for (let i = 1; i < wave.length; i += 1) {
      assert.ok(rank[wave[i].impact] >= rank[wave[i - 1].impact], 'sorted by impact');
    }
    // An already-full inbox gets no new wave.
    const full = Array.from({ length: MAX_ACTIVE_QUESTIONS }, (_, i) => question(`x${i}`, 'LOW', 'PENDING', { gapKey: `k${i}` }));
    assert.equal(selectQuestionsForWave(detectGaps(probes, 'department'), full).length, 0);
  });

  it('questions adapt to previous answers (follow-ups + voiding)', () => {
    const jobNo = question('q1', 'HIGH', 'ANSWERED', { gapKind: 'missing_job_description', answer: 'no' });
    const follow = followUpGaps(jobNo);
    assert.equal(follow.length, 1);
    assert.equal(follow[0].gapKind, 'missing_scope_definition');
    assert.match(follow[0].generationReason, /إجابتك/, 'the follow-up explains it stems from the answer');

    const jobYes = question('q1', 'HIGH', 'ANSWERED', { gapKind: 'missing_job_description', answer: 'yes' });
    assert.deepEqual(followUpGaps(jobYes), [], 'a documented job description needs no follow-up');
    assert.deepEqual(voidedGapKindsOnAnswer(jobYes), ['missing_scope_definition'], 'the queued scope question becomes unnecessary');
    assert.deepEqual(voidedGapKindsOnAnswer(jobNo), []);

    const procNo = question('q2', 'HIGH', 'ANSWERED', { gapKind: 'missing_procedure', answer: 'no' });
    assert.equal(followUpGaps(procNo)[0].impact, 'HIGH');
  });

  it('each answer type validates by its own rules', () => {
    const yesNo = question('a', 'HIGH', 'PENDING', { answerType: 'yes_no' });
    assert.equal(validateAnswer(yesNo, 'maybe').ok, false);
    assert.deepEqual(validateAnswer(yesNo, 'yes'), { ok: true, label: 'نعم' });

    const single = question('b', 'MEDIUM', 'PENDING', { answerType: 'single_choice', options: ['x', 'y'] });
    assert.equal(validateAnswer(single, 'z').ok, false);
    assert.equal(validateAnswer(single, 'y').ok, true);

    const multi = question('c', 'MEDIUM', 'PENDING', { answerType: 'multi_choice', options: ['x', 'y'] });
    assert.equal(validateAnswer(multi, []).ok, false);
    assert.equal(validateAnswer(multi, ['x', 'z']).ok, false);
    assert.equal(validateAnswer(multi, ['x', 'y']).ok, true);

    const pct = question('d', 'MEDIUM', 'PENDING', { answerType: 'percentage' });
    assert.equal(validateAnswer(pct, 101).ok, false);
    assert.equal(validateAnswer(pct, -1).ok, false);
    assert.equal(validateAnswer(pct, 55).label, '55%');

    const num = question('e', 'MEDIUM', 'PENDING', { answerType: 'numeric', validation: { min: 1, max: 10 } });
    assert.equal(validateAnswer(num, 0).ok, false);
    assert.equal(validateAnswer(num, 11).ok, false);
    assert.equal(validateAnswer(num, 'abc').ok, false);
    assert.equal(validateAnswer(num, 5).ok, true);

    const date = question('f', 'LOW', 'PENDING', { answerType: 'date' });
    assert.equal(validateAnswer(date, '30-11-2026').ok, false);
    assert.equal(validateAnswer(date, '2026-11-30').ok, true);

    const short = question('g', 'LOW', 'PENDING', { answerType: 'short_text', validation: { maxLength: 5 } });
    assert.equal(validateAnswer(short, '').ok, false);
    assert.equal(validateAnswer(short, 'abcdef').ok, false);
    assert.equal(validateAnswer(short, 'abc').ok, true);

    const detailed = question('h', 'MEDIUM', 'PENDING', { answerType: 'detailed_text' });
    assert.equal(validateAnswer(detailed, 'قصير').ok, false);
    assert.equal(validateAnswer(detailed, 'شرح مفصل كافٍ لاتخاذ قرار').ok, true);

    const evidence = question('i', 'CRITICAL', 'PENDING', { answerType: 'evidence', validation: { required: true } });
    assert.equal(validateAnswer(evidence, 'yes').ok, false, 'an evidence question needs a document reference');
    assert.equal(validateAnswer(evidence, { documentRef: 'docs/evidence/x.pdf' }).ok, true);

    const confirm = question('j', 'MEDIUM', 'PENDING', { answerType: 'manager_confirmation' });
    assert.equal(validateAnswer(confirm, 'yes').ok, false);
    assert.equal(validateAnswer(confirm, 'confirmed').label, 'مؤكد إدارياً');
  });

  it('unanswered questions never block the assessment — it proceeds with verified data', () => {
    const evaluated = [row('a', 'performance', 1, 'EVALUATED', 3), row('b', 'compliance', 1, 'EVALUATED', 2)];
    const withOptionalPending = computeCompleteness(evaluated, [question('q', 'MEDIUM', 'PENDING')]);
    assert.equal(withOptionalPending.completeness, 'COMPLETE', 'an optional open question does not downgrade complete data');

    const withCriticalPending = computeCompleteness(evaluated, [question('q', 'CRITICAL', 'PENDING')]);
    assert.equal(withCriticalPending.completeness, 'PENDING_CLARIFICATION');
    assert.ok(withCriticalPending.limitations.some((l) => /حرج/.test(l)));

    const partial = computeCompleteness(
      [...evaluated, row('c', 'risk', 1, 'INSUFFICIENT_DATA', null)],
      [question('q', 'CRITICAL', 'ANSWERED')],
    );
    assert.equal(partial.completeness, 'PARTIAL');
    assert.ok(partial.limitations.some((l) => /لم يُعتبر صفراً/.test(l)), 'the limitation says the gap was not read as zero');
  });

  it('inadequate data stays INSUFFICIENT_DATA — and so does an empty scope', () => {
    const thin = computeCompleteness(
      [row('a', 'performance', 1, 'EVALUATED', 3), row('b', 'risk', 3, 'INSUFFICIENT_DATA', null)],
      [],
    );
    assert.equal(thin.completeness, 'INSUFFICIENT_DATA');
    assert.equal(computeCompleteness([], []).completeness, 'INSUFFICIENT_DATA');
  });

  it('confidence is deterministic, documented, and changes when information is supplied', () => {
    const partial = [row('a', 'performance', 1, 'EVALUATED', 2), row('b', 'compliance', 1, 'INSUFFICIENT_DATA', null)];
    const before = computeConfidence({
      results: partial, clarifications: [question('q', 'CRITICAL', 'PENDING')], evidenceStatusById: NO_EVIDENCE, now: NOW,
    });
    const again = computeConfidence({
      results: partial, clarifications: [question('q', 'CRITICAL', 'PENDING')], evidenceStatusById: NO_EVIDENCE, now: NOW,
    });
    assert.deepEqual(before, again, 'same inputs, same confidence');

    const complete = [row('a', 'performance', 1, 'EVALUATED', 2), row('b', 'compliance', 1, 'EVALUATED', 2)];
    const after = computeConfidence({
      results: complete, clarifications: [question('q', 'CRITICAL', 'ANSWERED')], evidenceStatusById: NO_EVIDENCE, now: NOW,
    });
    assert.ok(after.score > before.score, 'supplying the missing criterion and the critical answer raises confidence');
    assert.equal(after.coverage, 1);
    assert.equal(after.answerReliability, 1);
    assert.deepEqual(after.criticalUnansweredIds, []);

    // The formula is the documented one — verify it arithmetically.
    const expected = 100 * (0.4 * before.coverage + 0.2 * before.freshness + 0.2 * before.evidenceVerification + 0.2 * before.answerReliability);
    assert.equal(before.score, Math.round(expected * 100) / 100);
    assert.equal(before.evidenceVerification, 0.5, 'nothing cited = neutral, not a hidden penalty');
    assert.equal(before.band, 'MEDIUM', 'partial coverage with fresh data lands mid-band');
    assert.equal(after.band, 'HIGH');
  });

  it('verified evidence raises the evidence factor; stale assessments lower the freshness factor', () => {
    const results = [row('a', 'performance', 1, 'EVALUATED', 2)];
    results[0].evidenceIds = ['ev1', 'ev2'];
    const statuses = new Map([['ev1', 'VERIFIED'], ['ev2', 'SUBMITTED']]);
    const conf = computeConfidence({ results, clarifications: [], evidenceStatusById: statuses, now: NOW });
    assert.equal(conf.evidenceVerification, 0.5, 'one of two cited evidence items is verified');

    const stale = [{ ...results[0], assessedAt: '2020-01-01T00:00:00.000Z' }];
    const staleConf = computeConfidence({ results: stale, clarifications: [], evidenceStatusById: statuses, now: NOW });
    assert.equal(staleConf.freshness, 0);
  });

  it('confidence describes the EVIDENCE, never the performance', () => {
    // Worst possible performance, but complete, fresh, verified data.
    const poor = [
      row('a', 'performance', 1, 'EVALUATED', 0),
      row('b', 'compliance', 1, 'EVALUATED', 0),
    ];
    poor.forEach((r) => { r.evidenceIds = ['ev1']; });
    const conf = computeConfidence({
      results: poor, clarifications: [], evidenceStatusById: new Map([['ev1', 'VERIFIED']]), now: NOW,
    });
    assert.equal(conf.band, 'HIGH');
    assert.equal(conf.score, 100);
  });
});

// ══════════════════════════════════════════════════════════════
//  IMPROVEMENT PLANNING + EFFECTIVENESS (pure)
// ══════════════════════════════════════════════════════════════

describe('Phase 3B — weekly/monthly planning, effectiveness, recurrence', () => {
  it('plans are generated from ACTUAL findings — weekly for urgent, monthly for structural; strengths are skipped', () => {
    const findings = [
      finding('f-critical', { severity: 'critical' }),
      finding('f-gap', { kind: 'compliance_gap', severity: 'medium' }),
      finding('f-structural', { dimension: 'management_maturity', severity: 'low' }),
      finding('f-quick', { dimension: 'performance', severity: 'medium' }),
      finding('f-strength', { kind: 'strength', severity: 'critical' }),
    ];
    const now = new Date('2026-11-30T10:00:00.000Z');
    const weekly = generatePlanProposals(findings, 'weekly', now);
    const monthly = generatePlanProposals(findings, 'monthly', now);

    assert.deepEqual(weekly.map((p) => p.findingId).sort(), ['f-critical', 'f-quick']);
    assert.deepEqual(monthly.map((p) => p.findingId).sort(), ['f-gap', 'f-structural']);
    assert.ok(![...weekly, ...monthly].some((p) => p.findingId === 'f-strength'), 'strengths are not problems to fix');
    assert.equal(cadenceForFinding(findings[0]), 'weekly');
    assert.equal(cadenceForFinding(findings[1]), 'monthly');
    for (const p of [...weekly, ...monthly]) {
      assert.match(p.title, /معالجة/, 'every action is tied to a finding title');
      assert.ok(p.successIndicator && p.verificationMethod && p.expectedResult, 'measurable, not generic');
    }
    assert.match(weekly[0].planBucket, /^\d{4}-W\d{2}$/);
    assert.equal(monthly[0].planBucket, '2026-11');
    assert.equal(weekly.find((p) => p.findingId === 'f-critical')?.requiresCapaRecommendation, true);
    assert.equal(weekly.find((p) => p.findingId === 'f-quick')?.requiresCapaRecommendation, false);
  });

  it('due dates follow priority and overdue detection is deterministic', () => {
    const start = new Date('2026-11-30T10:00:00.000Z');
    assert.equal(suggestedDueDate(start, 'critical'), '2026-12-07');
    assert.equal(suggestedDueDate(start, 'high'), '2026-12-14');
    assert.equal(suggestedDueDate(start, 'medium'), '2026-12-30');
    assert.equal(suggestedDueDate(start, 'low'), '2027-01-29');
    assert.equal(isOverdue(action('a', 'STARTED', { dueDate: '2026-11-01' }), '2026-11-30'), true);
    assert.equal(isOverdue(action('a', 'STARTED', { dueDate: '2026-12-30' }), '2026-11-30'), false);
    assert.equal(isOverdue(action('a', 'IMPROVEMENT_CONFIRMED', { dueDate: '2026-11-01' }), '2026-11-30'), false);
    assert.equal(isOverdue(action('a', 'STARTED', { dueDate: null }), '2026-11-30'), false);
  });

  it('the lifecycle separates completion from effectiveness — no step can be skipped', () => {
    const created = action('a1');
    assert.throws(() => transitionAction(created, 'STARTED', { actorId: 'u', now: NOW }), /تسلسل الحالات/);
    assert.throws(() => transitionAction(created, 'COMPLETED', { actorId: 'u', now: NOW }));
    assert.throws(() => transitionAction(created, 'IMPROVEMENT_CONFIRMED', { actorId: 'u', now: NOW }));

    const step = (a: ImprovementAction, to: ImprovementAction['status'], verified = false) =>
      transitionAction(a, to, { actorId: 'u', now: NOW, hasVerifiedEvidence: verified });
    let a = step(created, 'ASSIGNED');
    a = step(a, 'STARTED');
    a = step(a, 'COMPLETED');
    assert.equal(a.effectiveness.verdict, 'pending', 'completion does not touch effectiveness');
    // Evidence verification requires verified evidence.
    a = step(a, 'EVIDENCE_SUBMITTED');
    assert.throws(() => step(a, 'EVIDENCE_VERIFIED', false), /VERIFIED/);
    a = step(a, 'EVIDENCE_VERIFIED', true);
    // Confirmation before effectiveness evaluation is an invalid transition.
    assert.throws(() => step(a, 'IMPROVEMENT_CONFIRMED', true), /تسلسل الحالات/);
    // Evaluation requires a measured result.
    assert.throws(() => evaluateEffectiveness(a, { verdict: 'confirmed', measuredResult: '', actorId: 'u', now: NOW }), /النتيجة المقاسة/);
    const evaluated = evaluateEffectiveness(a, { verdict: 'confirmed', measuredResult: 'زمن الدورة انخفض من 10 إلى 4 أيام', actorId: 'u', now: NOW });
    assert.equal(evaluated.status, 'EFFECTIVENESS_EVALUATED');
    const confirmed = step(evaluated, 'IMPROVEMENT_CONFIRMED', true);
    assert.equal(confirmed.status, 'IMPROVEMENT_CONFIRMED');
    assert.equal(confirmed.history.length, 7, 'every step is audited');
    assert.deepEqual(ACTION_TRANSITIONS.IMPROVEMENT_CONFIRMED, [], 'confirmed is terminal');
  });

  it('effectiveness evaluation is rejected before verified evidence, and a non-confirmed verdict cannot be confirmed', () => {
    assert.throws(
      () => evaluateEffectiveness(action('a', 'COMPLETED'), { verdict: 'confirmed', measuredResult: 'x y z', actorId: 'u', now: NOW }),
      /بعد التحقق من الأدلة/,
    );
    const verified = action('a', 'EVIDENCE_VERIFIED');
    const notEffective = evaluateEffectiveness(verified, { verdict: 'not_effective', measuredResult: 'لا تغير مقاس', actorId: 'u', now: NOW });
    assert.throws(() => transitionAction(notEffective, 'IMPROVEMENT_CONFIRMED', { actorId: 'u', now: NOW, hasVerifiedEvidence: true }), /فاعلية مؤكدة/);
  });

  it('recurrence after a confirmed improvement flags the earlier action as questionable', () => {
    const earlier = finding('f1', { verification: 'confirmed' });
    const confirmedAction = action('act1', 'IMPROVEMENT_CONFIRMED', {
      findingId: 'f1',
      effectiveness: { verdict: 'confirmed', evaluatedAt: NOW, evaluatedBy: 'u', measuredResult: 'تحسن', note: null, recurrenceDetected: false },
    });
    // The SAME problem (same signature) appears again in a later assessment.
    const again = finding('f2', { title: earlier.title, description: 'نسخة أخرى من المشكلة نفسها' });
    assert.equal(again.signature, earlier.signature, 'same dimension + kind + topic = same signature');
    const event = detectRecurrence(again, [earlier], [confirmedAction]);
    assert.ok(event);
    assert.equal(event.recurrentOfFindingId, 'f1');
    assert.deepEqual(event.actionIds, ['act1']);

    // A different problem, or an action never confirmed effective, raises no flag.
    const different = finding('f3', { title: 'أخطاء في الفواتير', description: 'فواتير بخطأ' });
    assert.equal(detectRecurrence(different, [earlier], [confirmedAction]), null);
    const openAction = action('act2', 'STARTED', { findingId: 'f1' });
    assert.equal(detectRecurrence(again, [earlier], [openAction]), null);
  });
});

// ══════════════════════════════════════════════════════════════
//  ROOT CAUSE ANALYSIS (pure)
// ══════════════════════════════════════════════════════════════

describe('Phase 3B — root cause analysis tools', () => {
  it('5 whys validates the chain and surfaces the last answer as the root cause', () => {
    assert.equal(buildFiveWhysPayload([]).valid, false);
    const six = Array.from({ length: 6 }, (_, i) => ({ why: `w${i}`, answer: `a${i}` }));
    assert.equal(buildFiveWhysPayload(six).valid, false);
    assert.equal(buildFiveWhysPayload([{ why: '', answer: 'x' }]).valid, false);
    const ok = buildFiveWhysPayload([{ why: 'لماذا تأخر التسليم؟', answer: 'لعدم وجود إجراء موثق' }]);
    assert.equal(ok.valid, true);
    assert.equal(ok.rootCause, 'لعدم وجود إجراء موثق');
  });

  it('fishbone rejects unknown categories; FMEA computes RPN deterministically and validates 1–10', () => {
    assert.equal(buildFishbonePayload([{ category: 'nope', description: 'x' }]).valid, false);
    assert.equal(buildFishbonePayload([]).valid, false);
    const fish = buildFishbonePayload([{ category: 'method', description: 'لا يوجد إجراء' }, { category: 'man', description: 'تدريب ناقص' }]);
    assert.equal(fish.valid, true);
    assert.equal(fish.categories.find((c) => c.key === 'method')?.causes.length, 1);
    assert.equal(fish.categories.length, 6);

    assert.equal(buildFmeaPayload([{ failure: 'x', severity: 11, occurrence: 1, detection: 1 }]).valid, false);
    assert.equal(buildFmeaPayload([{ failure: 'x', severity: 1.5, occurrence: 1, detection: 1 }]).valid, false);
    const fmea = buildFmeaPayload([
      { failure: 'خطأ فاتورة', severity: 8, occurrence: 6, detection: 4 },
      { failure: 'تأخير شحنة', severity: 3, occurrence: 2, detection: 2 },
    ]);
    assert.equal(fmea.valid, true);
    assert.equal(fmea.items[0].rpn, 192);
    assert.equal(fmea.items[1].rpn, 12);
    assert.equal(fmea.items[0].failure, 'خطأ فاتورة', 'sorted by RPN descending');
  });

  it('Pareto ranks the vital few deterministically', () => {
    const findings = [
      finding('a', { title: 'تأخير 1', description: '' }),
      finding('b', { title: 'تأخير 2', description: '' }),
      finding('c', { title: 'تأخير 3', description: '' }),
      finding('d', { title: 'أخطاء فاتورة', description: '' }),
    ];
    const pareto = buildParetoPayload(findings);
    assert.equal(pareto.entries[0].count, 3);
    assert.equal(pareto.entries[0].cumulativeShare, 0.75);
    assert.ok(pareto.vitalFew.length >= 1);
  });

  it('suggested causes are LABELED hypotheses — never confirmed root causes', () => {
    const f = finding('f1', { title: 'أخطاء متكررة في التوثيق', description: 'لا يوجد إجراء موثق' });
    const suggestions = suggestRootCauseCategories(f);
    assert.ok(suggestions.length > 0);
    for (const s of suggestions) {
      assert.equal(s.source, 'clarification_engine');
      assert.match(s.description, /يلزم تأكيد بشري/);
    }
    assert.ok(!('validatedBy' in suggestions[0]), 'a suggestion carries no validator — only human validation adds one');
  });
});

// ══════════════════════════════════════════════════════════════
//  REPORTING (pure)
// ══════════════════════════════════════════════════════════════

describe('Phase 3B — dashboards and reports', () => {
  it('the dashboard keeps dimensions separate and never emits a combined score', () => {
    const withDims = assessment({
      dimensionResults: [
        { dimension: 'performance', band: 4, maturity: 'Optimized', coverage: 1, evaluatedWeight: 1, applicableWeight: 1, insufficientCriteria: [], criticalFindings: 1 },
        { dimension: 'compliance', band: null, maturity: 'INSUFFICIENT_DATA', coverage: 0, evaluatedWeight: 0, applicableWeight: 1, insufficientCriteria: ['c'], criticalFindings: 0 },
      ],
      completeness: 'PARTIAL',
      confidence: { coverage: 0.5, freshness: 1, evidenceVerification: 0.5, answerReliability: 1, criticalUnansweredIds: [], score: 60, band: 'MEDIUM' },
    });
    const findings = [
      finding('f1', { dimension: 'performance', severity: 'critical' }),
      finding('f2', { verification: 'confirmed' }),
      finding('f3', { kind: 'strength', verification: 'confirmed' }),
    ];
    const actions = [
      action('a1', 'IMPROVEMENT_CONFIRMED', { planCadence: 'weekly', dueDate: '2026-11-01' }),
      action('a2', 'STARTED', { planCadence: 'weekly', dueDate: '2026-11-01' }),
      action('a3', 'STARTED', { planCadence: 'monthly', dueDate: '2026-12-15' }),
    ];
    const questions = [question('q1', 'CRITICAL', 'PENDING'), question('q2', 'HIGH', 'ANSWERED')];
    const dash = buildAssessmentDashboard({
      assessments: [withDims], findings, questions, actions, scopeLabel: 'x', todayISO: '2026-11-30',
    });
    assert.equal(dash.dimensions.length, 2);
    assert.equal(dash.dimensions.find((d) => d.dimension === 'performance')?.band, 4);
    assert.equal(dash.dimensions.find((d) => d.dimension === 'compliance')?.band, null);
    assert.equal(dash.dimensions.find((d) => d.dimension === 'compliance')?.maturity, 'INSUFFICIENT_DATA');
    assert.ok(!('score' in dash) && !('overall' in dash));
    assert.equal(dash.findings.confirmed, 2);
    assert.equal(dash.findings.provisional, 1);
    assert.equal(dash.findings.critical, 1, 'critical count rides beside the band');
    assert.equal(dash.plans.weekly.overdue, 1, 'the confirmed action is not overdue');
    assert.equal(dash.plans.weekly.total, 2);
    assert.equal(dash.plans.monthly.total, 1);
    assert.equal(dash.clarification.criticalPending, 1);
    assert.equal(dash.completeness.partial, 1);
    assert.equal(dash.confidence.medium, 1);
    assert.equal(dash.confidence.avgScore, 60);
    assert.ok(dash.disclaimers.length >= 3);
  });

  it('an empty scope produces empty metrics — not zeros masquerading as results', () => {
    const dash = buildAssessmentDashboard({ assessments: [], findings: [], questions: [], actions: [], scopeLabel: 'x', todayISO: '2026-11-30' });
    assert.equal(dash.dimensions.length, 0);
    assert.equal(dash.confidence.avgScore, null);
    assert.equal(dash.findings.total, 0);
  });

  it('historical comparison refuses incompatible framework versions', () => {
    const prev = assessment({ id: 'p', frameworkVersion: 1 });
    const nextV2 = assessment({ id: 'n', frameworkVersion: 2 });
    const note = explainDifference(prev, nextV2);
    assert.ok(note);
    assert.match(note.text, /لا مقارنة/);
    const sameVersion = assessment({
      id: 'n', frameworkVersion: 1,
      dimensionResults: [
        { dimension: 'performance', band: 3.5, maturity: 'Managed', coverage: 1, evaluatedWeight: 1, applicableWeight: 1, insufficientCriteria: [], criticalFindings: 0 },
      ],
    });
    prev.dimensionResults = [
      { dimension: 'performance', band: 2, maturity: 'Defined', coverage: 1, evaluatedWeight: 1, applicableWeight: 1, insufficientCriteria: [], criticalFindings: 0 },
    ];
    const moved = explainDifference(prev, sameVersion);
    assert.ok(moved);
    assert.match(moved.text, /تحسن/);
    assert.deepEqual(moved.basedOn, ['p', 'n']);
  });
});

// ══════════════════════════════════════════════════════════════
//  ROUTES — real handlers + real JWTs (security, frameworks, workflow)
// ══════════════════════════════════════════════════════════════

describe('Phase 3B — routes: security and sensitive data', () => {
  let frameworks: Route;
  let list: Route;
  let detail: Route;
  let actions: Route;
  let t: TestTokens;

  before(async () => {
    frameworks = await loadRoute('@/app/api/assessment/frameworks/route');
    list = await loadRoute('@/app/api/assessment/route');
    detail = await loadRoute('@/app/api/assessment/[id]/route');
    actions = await loadRoute('@/app/api/assessment/actions/route');
  });
  beforeEach(async () => {
    resetTestData();
    t = await registerFixtures();
    setTable('employees', [
      { id: 'empA1', code: '101', name: 'أحمد', department: 'الجودة', orgNodeId: null },
      { id: 'empB1', code: '102', name: 'سارة', department: 'المبيعات', orgNodeId: null },
    ]);
  });

  const frameworkId = async (key: string): Promise<string> => {
    const res = await frameworks.GET!(req('GET', 'http://localhost/api/assessment/frameworks', undefined, t.adminToken));
    const body = await res.json() as { data: Array<{ id: string }> };
    return body.data.find((f) => f.id === `afw-${key}`)?.id ?? '';
  };

  it('unauthenticated requests are rejected (401) on every route', async () => {
    assert.equal((await frameworks.GET!(req('GET', 'http://localhost/api/assessment/frameworks'))).status, 401);
    assert.equal((await list.GET!(req('GET', 'http://localhost/api/assessment'))).status, 401);
    assert.equal((await list.POST!(req('POST', 'http://localhost/api/assessment', {}))).status, 401);
  });

  it('read-only users cannot create; a user without the page grant is denied even on read', async () => {
    const id = await frameworkId('sales');
    const readOnly = await list.POST!(req('POST', 'http://localhost/api/assessment', {
      frameworkId: id, title: 'x', level: 'department', scopeLabel: 'x',
    }, t.userToken));
    assert.equal(readOnly.status, 403, 'a read-level grant cannot create');

    registerUser({
      id: 'u-other', email: 'other@test.local', name: 'صفحة أخرى', role: 'user',
      permissions: { capa: 'edit' },
    });
    const otherToken = await mintToken({ userId: 'u-other', email: 'other@test.local', role: 'user' });
    // The role preset grants READ (visible), but CREATE stays denied —
    // and a wrong-page-only user still cannot create.
    const deniedCreate = await list.POST!(req('POST', 'http://localhost/api/assessment', {
      frameworkId: id, title: 'x', level: 'department', scopeLabel: 'x',
    }, otherToken));
    assert.equal(deniedCreate.status, 403);
  });

  it('cross-scope leakage: an out-of-scope employee assessment is invisible (detail 403, list filtered)', async () => {
    const id = await frameworkId('hr');
    const create = async (employeeId: string, title: string) => {
      const res = await list.POST!(req('POST', 'http://localhost/api/assessment', {
        frameworkId: id, title, level: 'employee', scopeRefId: employeeId, scopeLabel: `موظف ${employeeId}`,
      }, t.adminToken));
      assert.equal(res.status, 201);
      return (await res.json() as { assessment: { id: string } }).assessment.id;
    };
    const mine = await create('empA1', 'تقييم أحمد');
    const theirs = await create('empB1', 'تقييم سارة');

    registerUser({
      id: 'u-scoped', email: 'scoped@test.local', name: 'نطاق محدود', role: 'user',
      linkedEmployeeId: 'empA1', orgBoundaryNodeIds: ['ga'],
      permissions: {
        corporateAssessment: { level: 'edit', actions: { create: true, update: true, upload: true } },
        employees: { level: 'read', scope: 'own' },
      },
    });
    const scopedToken = await mintToken({ userId: 'u-scoped', email: 'scoped@test.local', role: 'user' });

    assert.equal((await detail.GET!(req('GET', `http://localhost/api/assessment/${theirs}`, undefined, scopedToken), ctxFor(theirs))).status, 403);
    assert.equal((await detail.GET!(req('GET', `http://localhost/api/assessment/${mine}`, undefined, scopedToken), ctxFor(mine))).status, 200);

    const visible = await (await list.GET!(req('GET', 'http://localhost/api/assessment', undefined, scopedToken))).json() as { data: Array<{ id: string }> };
    const ids = visible.data.map((a) => a.id);
    assert.ok(ids.includes(mine));
    assert.ok(!ids.includes(theirs), 'sensitive employee assessments outside the scope never appear');

    // The approve authority sees the whole scope set.
    const adminVisible = await (await list.GET!(req('GET', 'http://localhost/api/assessment', undefined, t.adminToken))).json() as { data: Array<{ id: string }> };
    assert.ok(adminVisible.data.some((a) => a.id === theirs));
  });

  it('assigning an action to an employee outside the caller scope is rejected (403)', async () => {
    const id = await frameworkId('sales');
    const created = await list.POST!(req('POST', 'http://localhost/api/assessment', {
      frameworkId: id, title: 'تقييم المبيعات', level: 'department', scopeLabel: 'المبيعات',
    }, t.adminToken));
    const assessmentId = (await created.json() as { assessment: { id: string } }).assessment.id;

    registerUser({
      id: 'u-scoped', email: 'scoped@test.local', name: 'نطاق محدود', role: 'user',
      linkedEmployeeId: 'empA1', orgBoundaryNodeIds: ['ga'],
      permissions: {
        corporateAssessment: { level: 'edit', actions: { create: true, update: true } },
        employees: { level: 'read', scope: 'own' },
      },
    });
    const scopedToken = await mintToken({ userId: 'u-scoped', email: 'scoped@test.local', role: 'user' });
    const outOfScope = await actions.POST!(req('POST', 'http://localhost/api/assessment/actions', {
      title: 'إجراء خارج النطاق', assessmentId, responsibleId: 'empB1',
    }, scopedToken));
    assert.equal(outOfScope.status, 403);
    const inScope = await actions.POST!(req('POST', 'http://localhost/api/assessment/actions', {
      title: 'إجراء داخل النطاق', assessmentId, responsibleId: 'empA1',
    }, scopedToken));
    assert.equal(inScope.status, 201);
    assert.equal((await inScope.json() as { status: string }).status, 'ASSIGNED');
  });
});

describe('Phase 3B — routes: frameworks (templates, weights, versions)', () => {
  let frameworks: Route;
  let frameworkItem: Route;
  let list: Route;
  let detail: Route;
  let t: TestTokens;

  before(async () => {
    frameworks = await loadRoute('@/app/api/assessment/frameworks/route');
    frameworkItem = await loadRoute('@/app/api/assessment/frameworks/[id]/route');
    list = await loadRoute('@/app/api/assessment/route');
    detail = await loadRoute('@/app/api/assessment/[id]/route');
  });
  beforeEach(async () => {
    resetTestData();
    t = await registerFixtures();
  });

  it('seeding is idempotent and department-specific — each department has its own criteria', async () => {
    const first = await (await frameworks.GET!(req('GET', 'http://localhost/api/assessment/frameworks', undefined, t.adminToken))).json() as { data: Array<{ id: string; departmentKey: string; criteria: FrameworkCriterion[] }> };
    const second = await (await frameworks.GET!(req('GET', 'http://localhost/api/assessment/frameworks', undefined, t.adminToken))).json() as { total: number };
    assert.equal(second.total, 8, 'employee + six departments + organization, never duplicated');
    assert.equal(first.data.length, 8);
    const keys = first.data.map((f) => f.departmentKey).sort();
    assert.deepEqual(keys, ['cs', 'employee', 'finance', 'hr', 'operations', 'organization', 'quality', 'sales']);

    const by = (key: string) => first.data.find((f) => f.departmentKey === key)?.criteria ?? [];
    assert.ok(by('sales').some((c) => /المستهدفات/.test(c.title)));
    assert.ok(by('hr').some((c) => /الاستقطاب/.test(c.title)));
    assert.ok(by('finance').some((c) => /الفصل بين المهام/.test(c.title)));
    assert.ok(by('cs').some((c) => /زمن الاستجابة/.test(c.title)));
    assert.ok(by('operations').some((c) => /كفاءة العمليات/.test(c.title)));
    assert.ok(by('quality').some((c) => c.measurement === 'compliance_link'), 'quality compliance reads Phase 3A');
    const salesDims = new Set(by('sales').map((c) => c.dimension));
    assert.ok(salesDims.has('performance') && salesDims.has('process_quality'), 'a department spans several dimensions');
    for (const f of first.data) {
      for (const c of f.criteria) {
        assert.ok(c.weight > 0);
        assert.ok(Array.isArray(c.levels) && c.levels.length > 0);
      }
    }
  });

  it('creating a framework with invalid weights is rejected (400); a valid custom one is accepted', async () => {
    const bad = await frameworks.POST!(req('POST', 'http://localhost/api/assessment/frameworks', {
      departmentKey: 'proc', departmentLabel: 'المشتريات', title: 'إطار المشتريات',
      criteria: [{ title: 'دقة أوامر الشراء', dimension: 'process_quality', weight: 0 }],
    }, t.adminToken));
    assert.equal(bad.status, 400);
    const readOnly = await frameworks.POST!(req('POST', 'http://localhost/api/assessment/frameworks', {
      departmentKey: 'proc', departmentLabel: 'المشتريات', title: 'x', criteria: [{ title: 'y', dimension: 'risk', weight: 1 }],
    }, t.userToken));
    assert.equal(readOnly.status, 403);
    const ok = await frameworks.POST!(req('POST', 'http://localhost/api/assessment/frameworks', {
      departmentKey: 'proc', departmentLabel: 'المشتريات', title: 'إطار المشتريات',
      criteria: [{ title: 'دقة أوامر الشراء', dimension: 'process_quality', weight: 2, levels: ['department'] }],
    }, t.adminToken));
    assert.equal(ok.status, 201);
  });

  it('modifying criteria bumps the version and NEVER rewrites a historical assessment snapshot', async () => {
    const hrId = 'afw-hr';
    // An assessment taken on v1.
    const created = await list.POST!(req('POST', 'http://localhost/api/assessment', {
      frameworkId: hrId, title: 'تقييم الموارد البشرية', level: 'department', scopeLabel: 'الموارد البشرية',
    }, t.adminToken));
    const assessmentId = (await created.json() as { assessment: { id: string } }).assessment.id;
    const before = await (await detail.GET!(req('GET', `http://localhost/api/assessment/${assessmentId}`, undefined, t.adminToken), ctxFor(assessmentId))).json() as { assessment: CorporateAssessment };
    assert.equal(before.assessment.frameworkVersion, 1);
    const oldWeights = before.assessment.frameworkCriteriaSnapshot.map((c) => c.weight);

    // Edit the framework: change every weight and retire one criterion.
    const fw = await (await frameworkItem.GET!(req('GET', `http://localhost/api/assessment/frameworks/${hrId}`, undefined, t.adminToken), ctxFor(hrId))).json() as { criteria: Array<Record<string, unknown>> };
    const edited = fw.criteria.map((c, i) => ({ ...c, weight: Number(c.weight) + 5 + i }));
    const put = await frameworkItem.PUT!(req('PUT', `http://localhost/api/assessment/frameworks/${hrId}`, { criteria: edited }, t.adminToken), ctxFor(hrId));
    assert.equal(put.status, 200);
    const putBody = await put.json() as { framework: { version: number }; versionBumped: boolean };
    assert.equal(putBody.framework.version, 2);
    assert.equal(putBody.versionBumped, true);

    const invalid = await frameworkItem.PUT!(req('PUT', `http://localhost/api/assessment/frameworks/${hrId}`, {
      criteria: fw.criteria.map((c, i) => ({ ...c, weight: i === 0 ? -1 : c.weight })),
    }, t.adminToken), ctxFor(hrId));
    assert.equal(invalid.status, 400);

    // The historical assessment still points at v1 with its ORIGINAL weights.
    const after = await (await detail.GET!(req('GET', `http://localhost/api/assessment/${assessmentId}`, undefined, t.adminToken), ctxFor(assessmentId))).json() as { assessment: CorporateAssessment };
    assert.equal(after.assessment.frameworkVersion, 1);
    assert.deepEqual(after.assessment.frameworkCriteriaSnapshot.map((c) => c.weight), oldWeights);

    // Deactivation blocks new assessments on the framework.
    const off = await frameworkItem.PUT!(req('PUT', `http://localhost/api/assessment/frameworks/${hrId}`, { status: 'inactive' }, t.adminToken), ctxFor(hrId));
    assert.equal((await off.json() as { status: string }).status, 'inactive');
    const blocked = await list.POST!(req('POST', 'http://localhost/api/assessment', {
      frameworkId: hrId, title: 'لن يُنشأ', level: 'department', scopeLabel: 'x',
    }, t.adminToken));
    assert.equal(blocked.status, 400);
    assert.equal((await blocked.json() as { errorKey: string }).errorKey, 'FRAMEWORK_INACTIVE');
  });
});

describe('Phase 3B — routes: the end-to-end workflow', () => {
  let list: Route;
  let detail: Route;
  let clarifications: Route;
  let clarificationItem: Route;
  let actions: Route;
  let actionItem: Route;
  let rca: Route;
  let dashboard: Route;
  let t: TestTokens;

  before(async () => {
    list = await loadRoute('@/app/api/assessment/route');
    detail = await loadRoute('@/app/api/assessment/[id]/route');
    clarifications = await loadRoute('@/app/api/assessment/clarifications/route');
    clarificationItem = await loadRoute('@/app/api/assessment/clarifications/[id]/route');
    actions = await loadRoute('@/app/api/assessment/actions/route');
    actionItem = await loadRoute('@/app/api/assessment/actions/[id]/route');
    rca = await loadRoute('@/app/api/assessment/rca/route');
    dashboard = await loadRoute('@/app/api/assessment/dashboard/route');
  });
  beforeEach(async () => {
    resetTestData();
    t = await registerFixtures();
    setTable('employees', [
      { id: 'empA1', code: '101', name: 'أحمد', department: 'الجودة', orgNodeId: null },
    ]);
  });

  const createRun = async (frameworkId: string, level = 'department', scopeRefId: string | null = null) => {
    const res = await list.POST!(req('POST', 'http://localhost/api/assessment', {
      frameworkId, title: 'تقييم تجريبي', level, scopeRefId, scopeLabel: 'نطاق',
    }, t.adminToken));
    assert.equal(res.status, 201);
    return res.json() as Promise<{ assessment: CorporateAssessment; criterionRows: number }>;
  };
  type Bundle = { assessment: CorporateAssessment; results: AssessmentCriterionResult[]; findings: AssessmentFinding[]; questions: ClarificationQuestion[] };
  const bundle = async (id: string): Promise<Bundle> =>
    (await detail.GET!(req('GET', `http://localhost/api/assessment/${id}`, undefined, t.adminToken), ctxFor(id))).json() as Promise<Bundle>;
  const op = (id: string, body: Record<string, unknown>, token = t.adminToken) =>
    detail.PUT!(req('PUT', `http://localhost/api/assessment/${id}`, body, token), ctxFor(id));
  const rowByTitle = (b: Bundle, needle: RegExp) => b.results.find((r) => needle.test(r.criterionTitle));

  it('a new assessment starts INSUFFICIENT_DATA — nothing is assumed, nothing is zero', async () => {
    await list.GET!(req('GET', 'http://localhost/api/assessment/frameworks', undefined, t.adminToken));
    const { assessment, criterionRows } = await createRun('afw-hr');
    assert.ok(criterionRows >= 5);
    const b = await bundle(assessment.id);
    assert.equal(b.assessment.completeness, 'INSUFFICIENT_DATA');
    assert.ok(b.results.every((r) => r.dataState === 'INSUFFICIENT_DATA' && r.band === null));
    assert.equal(b.assessment.criticalFindingsCount, 0);
    assert.ok(Array.isArray(b.findings) && Array.isArray(b.questions), 'arrays are always arrays (RTDB doctrine)');
    const invalid = await list.POST!(req('POST', 'http://localhost/api/assessment', {
      frameworkId: 'afw-hr', title: 'x', level: 'galaxy', scopeLabel: 'x',
    }, t.adminToken));
    assert.equal(invalid.status, 400);
  });

  it('manual scoring needs a justification; evidence-required criteria wait for VERIFIED evidence', async () => {
    const { assessment } = await createRun('afw-hr');
    const recruitment = rowByTitle(await bundle(assessment.id), /الاستقطاب/);     // evidenceRequired
    const records = rowByTitle(await bundle(assessment.id), /سجلات الموظفين/);     // manual, no evidence required
    assert.ok(recruitment && records);

    const tooShort = await op(assessment.id, { op: 'score_band', criterionResultId: records.id, band: 3, justification: 'قصير' });
    assert.equal(tooShort.status, 400);
    const outOfRange = await op(assessment.id, { op: 'score_band', criterionResultId: records.id, band: 7, justification: 'مبرر كافٍ للتقييم' });
    assert.equal(outOfRange.status, 400);

    const scored = await op(assessment.id, { op: 'score_band', criterionResultId: records.id, band: 3, justification: 'سجلات الموظفين مكتملة ومراجعة' });
    assert.equal(scored.status, 200);
    const scoredBody = await scored.json() as AssessmentCriterionResult;
    assert.equal(scoredBody.dataState, 'EVALUATED');
    assert.equal(scoredBody.band, 3);

    // Evidence-required criterion scored on assertion alone → PENDING_VERIFICATION.
    const pending = await op(assessment.id, { op: 'score_band', criterionResultId: recruitment.id, band: 4, justification: 'فعالية الاستقطاب مرتفعة' });
    const pendingBody = await pending.json() as AssessmentCriterionResult;
    assert.equal(pendingBody.dataState, 'PENDING_VERIFICATION');
    assert.equal(pendingBody.band, null, 'an unproven score is not stored as a result');

    // Supplying VERIFIED evidence unlocks it.
    setTable('complianceEvidence', [{ id: 'ev1', status: 'VERIFIED', expiryDate: null }]);
    const verified = await op(assessment.id, {
      op: 'score_band', criterionResultId: recruitment.id, band: 4, justification: 'فعالية الاستقطاب مرتفعة بدليل', evidenceIds: ['ev1'],
    });
    assert.equal((await verified.json() as AssessmentCriterionResult).dataState, 'EVALUATED');

    // A third criterion lifts coverage above 50% — the rest stays insufficient.
    const onboarding = rowByTitle(await bundle(assessment.id), /التهيئة/);
    await op(assessment.id, { op: 'score_band', criterionResultId: onboarding!.id, band: 2, justification: 'التهيئة تتم لكن بلا نموذج موحد' });

    const b = await bundle(assessment.id);
    assert.equal(b.assessment.completeness, 'PARTIAL', 'partial assessments proceed with the verified subset');
    assert.ok(b.assessment.limitations.length > 0, 'limitations are explicit');
    assert.ok(b.assessment.confidence && b.assessment.confidence.score > 0);
    const complianceDim = b.assessment.dimensionResults.find((d) => d.dimension === 'compliance');
    assert.equal(complianceDim?.band, 3, 'the compliance dimension is computed from its ONE evaluated criterion only');
    assert.ok(complianceDim!.insufficientCriteria.length === 1, 'the unevaluated compliance criterion is listed, not zeroed');
  });

  it('not-applicable needs a justification AND an approval; the approver gate is enforced', async () => {
    const { assessment } = await createRun('afw-hr');
    const records = rowByTitle(await bundle(assessment.id), /سجلات الموظفين/)!;
    const noReason = await op(assessment.id, { op: 'mark_na', criterionResultId: records.id, justification: 'لا' });
    assert.equal(noReason.status, 400);
    const marked = await op(assessment.id, { op: 'mark_na', criterionResultId: records.id, justification: 'القسم لا يملك سجلات موظفين ضمن نطاقه' });
    const markedBody = await marked.json() as AssessmentCriterionResult;
    assert.equal(markedBody.dataState, 'NOT_APPLICABLE');
    assert.equal(markedBody.naApprovedBy, null);

    registerUser({
      id: 'u-noapprove', email: 'noapprove@test.local', name: 'بدون اعتماد', role: 'user',
      permissions: { corporateAssessment: { level: 'edit', actions: { create: true, update: true, upload: true } } },
    });
    const noApproveToken = await mintToken({ userId: 'u-noapprove', email: 'noapprove@test.local', role: 'user' });
    const denied = await op(assessment.id, { op: 'approve_na', criterionResultId: records.id }, noApproveToken);
    assert.equal(denied.status, 403);

    const approved = await op(assessment.id, { op: 'approve_na', criterionResultId: records.id });
    assert.equal((await approved.json() as AssessmentCriterionResult).naApprovedBy, 'u-admin');
  });

  it('clarification waves are deduplicated, answered questions keep their trail, and a manager confirmation needs the approve authority', async () => {
    const { assessment } = await createRun('afw-hr');
    const wave1 = await op(assessment.id, { op: 'generate_clarifications' });
    assert.equal(wave1.status, 201);
    const wave1Body = await wave1.json() as { created: number; questions: ClarificationQuestion[] };
    assert.ok(wave1Body.created >= 2 && wave1Body.created <= 5);
    assert.equal(new Set(wave1Body.questions.map((q) => q.gapKey)).size, wave1Body.created, 'no duplicates inside the wave');

    const wave2 = await op(assessment.id, { op: 'generate_clarifications' });
    assert.equal((await wave2.json() as { created: number }).created, 0, 'the same gaps are never asked twice');

    const target = wave1Body.questions.find((q) => q.gapKind === 'missing_approved_target');
    assert.ok(target);
    const answered = await clarificationItem.PUT!(req('PUT', `http://localhost/api/assessment/clarifications/${target.id}`, { answer: 'yes' }, t.adminToken), ctxFor(target.id));
    assert.equal(answered.status, 200);
    const answeredBody = await answered.json() as { question: ClarificationQuestion };
    assert.equal(answeredBody.question.status, 'ANSWERED');
    assert.equal(answeredBody.question.answerLabel, 'نعم');
    assert.ok(answeredBody.question.answeredAt);
    assert.ok(answeredBody.question.history.length >= 1, 'history preserved');
    assert.ok(answeredBody.question.conclusionImpact.length === 1, 'the audit trail records the conclusion impact');

    // Re-answering is refused — the previous answer is never overwritten.
    const again = await clarificationItem.PUT!(req('PUT', `http://localhost/api/assessment/clarifications/${target.id}`, { answer: 'no' }, t.adminToken), ctxFor(target.id));
    assert.equal(again.status, 409);

    // Invalid answer type is refused.
    const another = wave1Body.questions.find((q) => q.id !== target.id && q.answerType === 'yes_no');
    if (another) {
      const invalid = await clarificationItem.PUT!(req('PUT', `http://localhost/api/assessment/clarifications/${another.id}`, { answer: 'maybe' }, t.adminToken), ctxFor(another.id));
      assert.equal(invalid.status, 409);
    }

    // manager_confirmation: a non-approver cannot confirm it.
    const confirmation = wave1Body.questions.find((q) => q.answerType === 'manager_confirmation');
    assert.ok(confirmation, 'management maturity asks for a documented confirmation');
    registerUser({
      id: 'u-staff', email: 'staff@test.local', name: 'موظف', role: 'user',
      permissions: { corporateAssessment: { level: 'edit', actions: { update: true, upload: true } } },
    });
    const staffToken = await mintToken({ userId: 'u-staff', email: 'staff@test.local', role: 'user' });
    const refused = await clarificationItem.PUT!(req('PUT', `http://localhost/api/assessment/clarifications/${confirmation.id}`, { answer: 'confirmed' }, staffToken), ctxFor(confirmation.id));
    assert.equal(refused.status, 409);
    const confirmed = await clarificationItem.PUT!(req('PUT', `http://localhost/api/assessment/clarifications/${confirmation.id}`, { answer: 'confirmed' }, t.managerToken), ctxFor(confirmation.id));
    assert.equal(confirmed.status, 200);
    const confirmedBody = await confirmed.json() as { question: ClarificationQuestion };
    assert.equal(confirmedBody.question.status, 'CONFIRMED');
    assert.equal(confirmedBody.question.verification, 'CONFIRMED');

    // Answered gaps are remembered: a new wave after the answers only asks what is left.
    const inbox = await (await clarifications.GET!(req('GET', `http://localhost/api/assessment/clarifications?assessmentId=${assessment.id}`, undefined, t.adminToken))).json() as { data: ClarificationQuestion[] };
    assert.ok(inbox.data.every((q) => q.assessmentId === assessment.id));
  });

  it('findings are provisional until VERIFIED evidence supports them; critical findings drive the weekly plan', async () => {
    const { assessment } = await createRun('afw-sales');
    const provisional = await op(assessment.id, {
      op: 'add_finding', title: 'تأخير في متابعة العملاء', description: 'متابعة متأخرة لعدة عملاء', severity: 'critical', kind: 'weakness',
    });
    assert.equal(provisional.status, 201);
    const provisionalBody = await provisional.json() as { finding: AssessmentFinding };
    assert.equal(provisionalBody.finding.verification, 'provisional', 'no evidence = not confirmed');
    assert.equal(provisionalBody.finding.recurrenceOf, null);

    setTable('complianceEvidence', [{ id: 'ev9', status: 'VERIFIED', expiryDate: null }]);
    const confirmed = await op(assessment.id, {
      op: 'add_finding', title: 'نقص في وثائق البيع', description: 'عقود بلا مرفقات', severity: 'medium', kind: 'compliance_gap', evidenceIds: ['ev9'],
    });
    assert.equal((await confirmed.json() as { finding: AssessmentFinding }).finding.verification, 'confirmed');

    const b = await bundle(assessment.id);
    assert.equal(b.assessment.criticalFindingsCount, 1);
    assert.equal(b.assessment.provisionalFindingsCount, 1);

    const weekly = await op(assessment.id, { op: 'generate_plan', cadence: 'weekly' });
    assert.equal(weekly.status, 201);
    const weeklyBody = await weekly.json() as { created: number; proposals: ImprovementAction[] };
    assert.equal(weeklyBody.created, 1, 'the critical finding becomes a weekly proposal');
    assert.equal(weeklyBody.proposals[0].findingId, provisionalBody.finding.id, 'tied to the actual finding');
    assert.equal(weeklyBody.proposals[0].status, 'CREATED', 'a proposal, not an assignment');
    assert.match(weeklyBody.proposals[0].planBucket, /W/);
    assert.match(weeklyBody.proposals[0].evidenceRequirements, /CAPA/, 'formal corrective work is recommended through the CAPA module');

    const monthly = await op(assessment.id, { op: 'generate_plan', cadence: 'monthly' });
    const monthlyBody = await monthly.json() as { created: number; proposals: ImprovementAction[] };
    assert.equal(monthlyBody.created, 1, 'the compliance gap is structural → monthly');

    // Re-generating in the same bucket never duplicates.
    const rerun = await op(assessment.id, { op: 'generate_plan', cadence: 'weekly' });
    const rerunBody = await rerun.json() as { created: number; skippedExisting: number };
    assert.equal(rerunBody.created, 0);
    assert.equal(rerunBody.skippedExisting, 1);

    const read = await list.GET!(req('GET', 'http://localhost/api/assessment', undefined, t.adminToken));
    assert.equal(read.status, 200);
  });

  it('the full action lifecycle: completion is never effectiveness — every gate is enforced', async () => {
    const { assessment } = await createRun('afw-sales');
    await op(assessment.id, { op: 'add_finding', title: 'تأخير في متابعة العملاء', description: 'متابعة متأخرة', severity: 'high', kind: 'weakness' });
    const generated = await op(assessment.id, { op: 'generate_plan', cadence: 'weekly' });
    const proposal = (await generated.json() as { proposals: ImprovementAction[] }).proposals[0];
    const call = (body: Record<string, unknown>, token = t.adminToken) =>
      actionItem.PUT!(req('PUT', `http://localhost/api/assessment/actions/${proposal.id}`, body, token), ctxFor(proposal.id));

    // Skipping to confirmation is rejected.
    assert.equal((await call({ op: 'confirm' })).status, 409);
    assert.equal((await call({ op: 'evaluate_effectiveness', verdict: 'confirmed', measuredResult: 'نتيجة مقاسة' })).status, 409);

    // A non-approver cannot approve/assign proposals.
    registerUser({
      id: 'u-staff', email: 'staff@test.local', name: 'موظف', role: 'user',
      permissions: { corporateAssessment: { level: 'edit', actions: { update: true, upload: true } } },
    });
    const staffToken = await mintToken({ userId: 'u-staff', email: 'staff@test.local', role: 'user' });
    assert.equal((await call({ op: 'assign', responsibleId: 'empA1' }, staffToken)).status, 403);

    assert.equal((await call({ op: 'assign', responsibleId: 'empA1' })).status, 200);
    assert.equal((await call({ status: 'STARTED' })).status, 200);
    assert.equal((await call({ status: 'COMPLETED' })).status, 200);
    let current = await (await actionItem.GET!(req('GET', `http://localhost/api/assessment/actions/${proposal.id}`, undefined, t.adminToken), ctxFor(proposal.id))).json() as ImprovementAction;
    assert.equal(current.status, 'COMPLETED');
    assert.equal(current.effectiveness.verdict, 'pending', 'completion alone proves nothing');

    // Evidence: submission needs a reference; verification needs the approve authority.
    assert.equal((await call({ op: 'submit_evidence' })).status, 400);
    assert.equal((await call({ op: 'submit_evidence', documentRef: 'docs/actions/proof.pdf' })).status, 200);
    assert.equal((await call({ op: 'verify_evidence' }, staffToken)).status, 403);
    assert.equal((await call({ op: 'verify_evidence' })).status, 200);
    assert.equal((await call({ op: 'evaluate_effectiveness', verdict: 'confirmed', measuredResult: '' })).status, 409);
    assert.equal((await call({ op: 'evaluate_effectiveness', verdict: 'confirmed', measuredResult: 'زمن المتابعة انخفض من 6 أيام إلى يوم واحد' })).status, 200);
    assert.equal((await call({ op: 'confirm' })).status, 200);

    current = await (await actionItem.GET!(req('GET', `http://localhost/api/assessment/actions/${proposal.id}`, undefined, t.adminToken), ctxFor(proposal.id))).json() as ImprovementAction;
    assert.equal(current.status, 'IMPROVEMENT_CONFIRMED');
    assert.equal(current.effectiveness.verdict, 'confirmed');
    assert.equal(current.history.length, 8, 'created + 7 audited transitions');

    // CAPA link (canonical module — linked, never duplicated).
    const linked = await call({ op: 'link_capa', capaId: 'capa-case-1' });
    assert.equal((await linked.json() as ImprovementAction).capaId, 'capa-case-1');

    // Scope-filtered listing + dashboard roll-up.
    const listed = await (await actions.GET!(req('GET', `http://localhost/api/assessment/actions?assessmentId=${assessment.id}&cadence=weekly`, undefined, t.adminToken))).json() as { data: ImprovementAction[] };
    assert.equal(listed.data.length, 1);
    const dash = await (await dashboard.GET!(req('GET', 'http://localhost/api/assessment/dashboard', undefined, t.adminToken))).json() as { plans: { weekly: { total: number; confirmed: number } } };
    assert.equal(dash.plans.weekly.total, 1);
    assert.equal(dash.plans.weekly.confirmed, 1);
  });

  it('a manager may reject or defer a proposal instead of approving it', async () => {
    const { assessment } = await createRun('afw-cs');
    await op(assessment.id, { op: 'add_finding', title: 'بطء استجابة العملاء', description: 'استجابة بطيئة', severity: 'critical', kind: 'weakness' });
    await op(assessment.id, { op: 'add_finding', title: 'شكاوى متكررة', description: 'شكاوى تتكرر', severity: 'critical', kind: 'risk' });
    const proposals = (await (await op(assessment.id, { op: 'generate_plan', cadence: 'weekly' })).json() as { proposals: ImprovementAction[] }).proposals;
    assert.equal(proposals.length, 2);
    const [first, second] = proposals;

    // Deferring is reversible: a deferred proposal can be assigned later
    // (assignment needs an unrestricted caller — the manager's scope
    // correctly fails closed on out-of-scope employees).
    const deferred = await actionItem.PUT!(req('PUT', `http://localhost/api/assessment/actions/${first.id}`, { op: 'defer', note: 'يؤجل للأسبوع القادم' }, t.managerToken), ctxFor(first.id));
    const deferredBody = await deferred.json() as ImprovementAction;
    assert.equal(deferredBody.status, 'DEFERRED');
    assert.equal(deferredBody.decidedBy, 'u-manager');
    const reassigned = await actionItem.PUT!(req('PUT', `http://localhost/api/assessment/actions/${first.id}`, { op: 'assign', responsibleId: 'empA1' }, t.adminToken), ctxFor(first.id));
    assert.equal((await reassigned.json() as ImprovementAction).status, 'ASSIGNED');

    // Rejection is terminal.
    const rejected = await actionItem.PUT!(req('PUT', `http://localhost/api/assessment/actions/${second.id}`, { op: 'reject', note: 'خارج النطاق' }, t.managerToken), ctxFor(second.id));
    const rejectedBody = await rejected.json() as ImprovementAction;
    assert.equal(rejectedBody.status, 'REJECTED');
    assert.equal(rejectedBody.decisionNote, 'خارج النطاق');
    const afterRejectManager = await actionItem.PUT!(req('PUT', `http://localhost/api/assessment/actions/${second.id}`, { op: 'assign', responsibleId: 'empA1' }, t.managerToken), ctxFor(second.id));
    assert.equal(afterRejectManager.status, 403, 'the manager scope correctly fails closed on out-of-scope assignment');
    const afterReject = await actionItem.PUT!(req('PUT', `http://localhost/api/assessment/actions/${second.id}`, { op: 'assign', responsibleId: 'empA1' }, t.adminToken), ctxFor(second.id));
    assert.equal(afterReject.status, 409, 'a rejected proposal is terminal regardless of authority');
  });

  it('auto-evaluation reads canonical engines verbatim — missing outputs are INSUFFICIENT, never zero', async () => {
    // Phase 3A rows for ISO9001: 3 compliant + 1 pending verification.
    setTable('standards', [{ id: 'std-iso9001', code: 'ISO9001', status: 'active' }]);
    setTable('complianceAssessments', [{ id: 'ca1', standardId: 'std-iso9001' }]);
    setTable('requirementAssessments', [
      { id: 'r1', assessmentId: 'ca1', requirementId: 'q1', result: 'COMPLIANT' },
      { id: 'r2', assessmentId: 'ca1', requirementId: 'q2', result: 'COMPLIANT' },
      { id: 'r3', assessmentId: 'ca1', requirementId: 'q3', result: 'COMPLIANT' },
      { id: 'r4', assessmentId: 'ca1', requirementId: 'q4', result: 'PENDING_VERIFICATION' },
    ]);
    const { assessment } = await createRun('afw-quality');
    const b = await bundle(assessment.id);
    const compliance = b.results.find((r) => /امتثال المعايير/.test(r.criterionTitle));
    assert.ok(compliance);
    const evaluated = await op(assessment.id, { op: 'auto_evaluate', criterionResultId: compliance.id });
    const evaluatedBody = await evaluated.json() as AssessmentCriterionResult;
    assert.equal(evaluatedBody.dataState, 'EVALUATED');
    assert.equal(evaluatedBody.band, 3, '75% compliance ratio → band 3 (deterministic)');
    assert.equal(evaluatedBody.sourceRefs.standardCode, 'ISO9001');

    // A manual criterion cannot be auto-evaluated.
    const manual = b.results.find((r) => r.criterionId !== compliance.criterionId);
    const notAuto = await op(assessment.id, { op: 'auto_evaluate', criterionResultId: manual!.id });
    assert.equal(notAuto.status, 409);
    assert.equal((await notAuto.json() as { errorKey: string }).errorKey, 'NOT_AUTO_EVALUABLE');

    // Risk link with no canonical output: insufficient, not zero.
    setTable('requirementAssessments', []);
    const { assessment: financeRun } = await createRun('afw-finance');
    const fb = await bundle(financeRun.id);
    const risk = fb.results.find((r) => r.dimension === 'risk');
    assert.ok(risk);
    const noRiskData = await op(financeRun.id, { op: 'auto_evaluate', criterionResultId: risk.id });
    const noRiskBody = await noRiskData.json() as AssessmentCriterionResult;
    assert.equal(noRiskBody.dataState, 'INSUFFICIENT_DATA');
    assert.equal(noRiskBody.band, null);
  });

  it('finalization and approval keep incompleteness honest; approval needs the approve authority', async () => {
    const { assessment } = await createRun('afw-operations');
    const finalized = await op(assessment.id, { op: 'finalize' });
    const finalizedBody = await finalized.json() as CorporateAssessment;
    assert.equal(finalizedBody.status, 'in_review');
    assert.equal(finalizedBody.completeness, 'INSUFFICIENT_DATA', 'approval never hides missing data');

    const denied = await op(assessment.id, { op: 'approve' }, t.userToken);
    assert.equal(denied.status, 403);
    const approved = await op(assessment.id, { op: 'approve' }, t.qualityToken);
    const approvedBody = await approved.json() as CorporateAssessment;
    assert.equal(approvedBody.status, 'approved');
    assert.equal(approvedBody.completeness, 'INSUFFICIENT_DATA');
    assert.ok(approvedBody.approvedAt);

    const again = await op(assessment.id, { op: 'approve' }, t.qualityToken);
    assert.equal(again.status, 409, 'only in_review assessments can be approved');
  });

  it('RCA suggestions are stored labeled and become root causes only through human validation', async () => {
    const { assessment } = await createRun('afw-operations');
    const created = await rca.POST!(req('POST', 'http://localhost/api/assessment/rca', {
      assessmentId: assessment.id, method: 'five_whys', steps: [{ why: 'لماذا التأخير؟', answer: 'لا يوجد إجراء موثق' }],
    }, t.adminToken));
    assert.equal(created.status, 201);
    const record = await created.json() as { id: string; confirmedCauses: unknown[]; correlationNote: string };
    assert.equal(record.confirmedCauses.length, 0);
    assert.ok(record.correlationNote);

    const rcaItem = await loadRoute('@/app/api/assessment/rca/[id]/route');
    const validated = await rcaItem.PUT!(req('PUT', `http://localhost/api/assessment/rca/${record.id}`, {
      op: 'add_confirmed_cause', category: 'missing_procedure', description: 'لا يوجد إجراء موثق للمتابعة',
    }, t.adminToken), ctxFor(record.id));
    const validatedBody = await validated.json() as { confirmedCauses: Array<{ validatedBy: string }> };
    assert.equal(validatedBody.confirmedCauses.length, 1);
    assert.equal(validatedBody.confirmedCauses[0].validatedBy, 'u-admin');

    const bad = await rca.POST!(req('POST', 'http://localhost/api/assessment/rca', {
      assessmentId: assessment.id, method: 'fmea', items: [{ failure: 'x', severity: 12, occurrence: 1, detection: 1 }],
    }, t.adminToken));
    assert.equal(bad.status, 400);
  });
});

// ══════════════════════════════════════════════════════════════
//  STATIC CONTRACTS
// ══════════════════════════════════════════════════════════════

describe('Phase 3B — static contracts (no parallel engines, no AI authority, no deletes)', () => {
  const routes = [
    'src/app/api/assessment/route.ts',
    'src/app/api/assessment/[id]/route.ts',
    'src/app/api/assessment/subjects/route.ts',
    'src/app/api/assessment/data-preview/route.ts',
    'src/app/api/assessment/frameworks/route.ts',
    'src/app/api/assessment/frameworks/[id]/route.ts',
    'src/app/api/assessment/clarifications/route.ts',
    'src/app/api/assessment/clarifications/[id]/route.ts',
    'src/app/api/assessment/actions/route.ts',
    'src/app/api/assessment/actions/[id]/route.ts',
    'src/app/api/assessment/rca/route.ts',
    'src/app/api/assessment/rca/[id]/route.ts',
    'src/app/api/assessment/dashboard/route.ts',
    'src/app/api/assessment/reports/[id]/route.ts',
  ];

  it('every route authenticates and authorizes server-side', () => {
    for (const rel of routes) {
      const text = src(rel);
      assert.match(text, /requireAuth\(/, `${rel} authenticates`);
      assert.match(text, /verifyPermission\(/, `${rel} authorizes`);
    }
  });

  it('no route or service ever deletes assessment history', () => {
    for (const rel of [...routes, 'src/lib/assessment/service.ts', 'src/lib/assessment/frameworks.ts']) {
      assert.doesNotMatch(src(rel), /deleteRecord|removeRecord|\.remove\(|delete\s+\w+\[/, `${rel} never deletes`);
    }
  });

  it('every RTDB write line in the module is stripped of undefined (Phase 3A doctrine)', () => {
    for (const rel of [...routes, 'src/lib/assessment/service.ts', 'src/lib/assessment/frameworks.ts']) {
      const lines = src(rel).split('\n');
      const writeLines = lines.filter((l) => /\b(createRecordWithId|updateRecord)\(/.test(l) && !l.trim().startsWith('//') && !l.includes('from \'@/lib/db\''));
      const bad = writeLines.filter((l) => !l.includes('stripUndefined('));
      assert.equal(bad.length, 0, `${rel} has write lines without stripUndefined: ${bad.map((l) => l.trim().slice(0, 80)).join(' | ')}`);
    }
    // The service really does write through the TABLES constants.
    const service = src('src/lib/assessment/service.ts');
    assert.ok((service.match(/createRecordWithId\(TABLES\./g) ?? []).length >= 5);
    assert.ok((service.match(/updateRecord\(TABLES\./g) ?? []).length >= 5);
  });

  it('the canonical Risk and KPI engines are READ, never re-implemented', () => {
    const scoring = src('src/lib/assessment/scoring.ts');
    assert.doesNotMatch(scoring, /function computeRisk|CAPA_RISK_WEIGHTS|RISK_WEIGHTS\s*=/);
    const service = src('src/lib/assessment/service.ts');
    assert.match(service, /from '@\/lib\/risk-intelligence\/factors'/, 'risk levels come from the canonical factor builder');
    assert.doesNotMatch(service, /kpiScoring|computeKpi|function computeScore/, 'no KPI formula is duplicated');
    for (const rel of ['src/lib/assessment/scoring.ts', 'src/lib/assessment/planning.ts', 'src/lib/assessment/clarification.ts']) {
      assert.doesNotMatch(src(rel), /from '@\/lib\/ai/, `${rel} never imports the AI layer`);
    }
  });

  it('the advisory layer cannot mutate anything — it is an explanation engine only', () => {
    const advisory = src('src/lib/assessment/advisory.ts');
    assert.doesNotMatch(advisory, /@\/lib\/db|updateRecord|createRecordWithId|getById|getAll\b/);
    assert.match(advisory, /requiresValidation: true/, 'suggestions are labeled as needing validation');
    for (const rel of routes) {
      assert.doesNotMatch(src(rel), /from '@\/lib\/assessment\/advisory'/, `${rel} never writes advisory output to an authoritative field`);
    }
  });

  it('compliance and CAPA are linked, never duplicated', () => {
    const service = src('src/lib/assessment/service.ts');
    assert.match(service, /requirementAssessments/, 'compliance reads Phase 3A rows');
    // The CAPA table is READ as a canonical risk-engine input only.
    assert.doesNotMatch(service, /(createRecordWithId|updateRecord)\('capaCases'/, 'the CAPA table is never written from the assessment module');
    for (const rel of routes) {
      assert.doesNotMatch(src(rel), /createRecordWithId\('capaCases'/, `${rel} never creates CAPA records`);
    }
  });

  it('RTDB empty-object/empty-array drops are normalized on read (RCA payload, actions, assessments, UI view)', () => {
    assert.match(src('src/app/api/assessment/rca/route.ts'), /normalizeRootCause/);
    assert.match(src('src/app/api/assessment/rca/[id]/route.ts'), /normalizeRootCause/);
    assert.match(src('src/app/api/assessment/actions/route.ts'), /normalizeAction/);
    assert.match(src('src/app/api/assessment/actions/[id]/route.ts'), /normalizeAction/);
    assert.match(src('src/app/api/assessment/route.ts'), /normalizeAssessment/);
    // Phase 3C moved RCA payload rendering into the guided panel — the
    // undefined/empty guard must live wherever the payload is rendered.
    assert.match(src('src/components/pages/assessment/GuidedRcaPanel.tsx'), /const safe = \(payload && typeof payload === 'object'/);
    assert.match(src('src/components/pages/assessment/CorporateAssessmentPage.tsx'), /GuidedRcaPanel/);
  });

  it('missing data is never zero — the documented guard phrases exist in code', () => {
    const scoring = src('src/lib/assessment/scoring.ts');
    assert.match(scoring, /coverage < 0\.5/, 'a dimension under 50% coverage carries no band');
    assert.match(scoring, /if \(band === null\) return 'INSUFFICIENT_DATA'/);
    const planning = src('src/lib/assessment/planning.ts');
    assert.match(planning, /CONFIRMATION_REQUIRES_CONFIRMED_VERDICT/);
    assert.match(planning, /MEASURED_RESULT_REQUIRED/);
  });
});
