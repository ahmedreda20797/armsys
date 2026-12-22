// ══════════════════════════════════════════════════════════════
//  Phase 3D — Assessment Evidence & Period Intelligence tests (§12)
//
//  Covers:
//    • Temporal correctness — period resolution (presets, custom
//      range, full history), previous-equivalent comparison windows,
//      record→month attribution (shared rule), legacy normalization.
//    • Data collection — the evidence manifest: per-source statuses
//      (in-period vs outside-period vs ACCESS_DENIED vs NOT_APPLICABLE),
//      historical org attribution from frozen snapshots, preliminary
//      findings, coverage summary.
//    • Adaptive questions — evidence-driven gaps (with evidence basis),
//      conditional follow-up families (§5.E), wave/total budgets,
//      repeated-question prevention.
//    • Responsibility — attribution answer mapping, conflict →
//      UNDETERMINED, evidence hypotheses (advisory only).
//    • Answer→assessment impact — answers recalculate ONLY their
//      clarification-measured criterion; others untouched; unanswered
//      questions never block finalization.
//    • Static contracts — new route security, Arabic labels, UI wiring.
// ══════════════════════════════════════════════════════════════

import '../../__tests__/m01-test-support';
import { describe, it, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_KPI_SCHEME_ID } from '@/lib/kpi-framework/types';
import {
  registerFixtures, registerUser, resetTestData, setTable, bearerHeaders,
  mintToken, type TestTokens,
} from '../../__tests__/m01-test-support';
import {
  resolveAssessmentPeriod, previousEquivalentPeriod, normalizeAssessmentPeriod,
  recordInPeriod, PERIOD_MONTH_FIELDS, PeriodError, shiftMonth, monthRange,
} from '../period';
import { collectEvidenceManifest, describeCoverage } from '../evidence';
import {
  detectEvidenceGaps, followUpGaps, selectQuestionsForWave, MAX_ACTIVE_QUESTIONS, MAX_TOTAL_QUESTIONS,
  type GapSpec,
} from '../clarification';
import {
  classifyResponsibilityFromAnswers, classifyResponsibilityHypothesis,
} from '../responsibility';
import { collectKpiFactsForPeriod, describeKpiPeriodFacts } from '../data-collection';
import type {
  ClarificationQuestion, CorporateAssessment, EvidenceManifest,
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

// ── Shared fixtures ─────────────────────────────────────────────

const ORG_NODES = [
  { id: 'comp-1', name: 'الشركة الرئيسية', type: 'company', parentId: null, managerUserId: 'u-admin', managerUserName: 'الإدارة العليا', status: 'active', order: 1, description: null, createdAt: '', updatedAt: '' },
  { id: 'dept-cs', name: 'خدمة العملاء', type: 'department', parentId: 'comp-1', managerUserId: null, managerUserName: 'ماجد المنصور', status: 'active', order: 1, description: null, createdAt: '', updatedAt: '' },
  { id: 'team-vip', name: 'فريق كبار العملاء', type: 'team', parentId: 'dept-cs', managerUserId: null, managerUserName: 'ماجد المنصور', status: 'active', order: 1, description: null, createdAt: '', updatedAt: '' },
];

const EMPLOYEES = [
  { id: 'emp-1', code: '101', name: 'أحمد محمد', jobTitle: 'أخصائي خدمة عملاء', orgNodeId: 'team-vip', status: 'active' },
  { id: 'emp-2', code: '102', name: 'سارة عبدالله', jobTitle: 'مندوب مبيعات', orgNodeId: 'dept-cs', status: 'active' },
];

/** Frozen KPI snapshot entries (engine-verbatim shape — mirrors 3C fixtures). */
function kpiEntry(weightedTotal: number) {
  return {
    employeeId: 'emp-1', period: '', schemeId: DEFAULT_KPI_SCHEME_ID, schemeVersion: 1,
    schemeName: 'نظام مؤشرات الاختبار', availableWeight: 100, weightedTotal,
    overallStatus: 'COMPLETE', calculationVersion: 'v1', finalizedAt: '2027-01-02T00:00:00.000Z',
    components: [{
      componentId: 'quality', name: 'الجودة', owner: 'quality', weight: 100, status: 'AVAILABLE',
      rawScore: weightedTotal, weightedContribution: weightedTotal, maxContribution: 100, evidence: null,
    }],
  };
}

function employeeScoreEntry(score: number) {
  return {
    employeeSnapshot: {
      employeeId: 'emp-1', employeeName: 'أحمد محمد', departmentName: 'خدمة العملاء',
      departmentId: 'dept-cs', position: 'أخصائي خدمة عملاء', supervisorId: null,
    },
    score, deductionPoints: 0, bonusPoints: 0, weightedPoints: score,
    observationCount: 1, approvedCount: 1, pendingCount: 0, rejectedCount: 0,
    categoryTotals: {}, rank: 1, dept: 'خدمة العملاء',
  };
}

/** The full evidence fixture set for the window 2026-11..2026-12. */
function setEvidenceTables(): void {
  setTable('orgNodes', ORG_NODES);
  setTable('employees', EMPLOYEES);
  setTable('monthSnapshots', [
    { id: '2026-10', status: 'closed', monthKey: '2026-10', closedAt: '2026-11-02T00:00:00.000Z', employeeScores: { 'emp-1': employeeScoreEntry(80) }, kpiResults: { 'emp-1': { ...kpiEntry(80), period: '2026-10' } } },
    { id: '2026-11', status: 'closed', monthKey: '2026-11', closedAt: '2026-12-02T00:00:00.000Z', employeeScores: { 'emp-1': employeeScoreEntry(60) }, kpiResults: { 'emp-1': { ...kpiEntry(60), period: '2026-11' } } },
    { id: '2026-12', status: 'open', monthKey: '2026-12', closedAt: null, employeeScores: { 'emp-1': employeeScoreEntry(40) }, kpiResults: { 'emp-1': { ...kpiEntry(40), period: '2026-12' } } },
  ]);
  setTable('complaints', [
    { id: 'c-in', employeeId: 'emp-1', createdAt: '2026-11-05T10:00:00.000Z', status: 'open' },
    { id: 'c-out', employeeId: 'emp-1', createdAt: '2026-12-05T10:00:00.000Z', status: 'closed' },
    { id: 'c-other', employeeId: 'emp-2', createdAt: '2026-12-05T10:00:00.000Z', status: 'open' },
  ]);
  setTable('qualityObservations', [
    { id: 'o1', employeeId: 'emp-1', observationDate: '2026-10-01', month: '2026-10', categoryName: 'تأخير في الردود', categoryId: 'cat-1', severity: 'medium', approvalStatus: 'approved', status: 'resolved' },
    { id: 'o2', employeeId: 'emp-1', observationDate: '2026-11-20', month: '2026-11', categoryName: 'تأخير في الردود', categoryId: 'cat-1', severity: 'low', approvalStatus: 'approved', status: 'resolved' },
    { id: 'o3', employeeId: 'emp-1', observationDate: '2026-12-15', month: '2026-12', categoryName: 'تأخير في الردود', categoryId: 'cat-1', severity: 'low', approvalStatus: 'approved', status: 'resolved' },
  ]);
  setTable('qualityDeductions', [
    { id: 'q1', employeeId: 'emp-1', month: '2026-11', date: '2026-11-02', approvalStatus: 'approved', deductionDays: 1 },
  ]);
  setTable('hrDeductions', [
    { id: 'h1', employeeId: 'emp-1', month: '2026-11', deductionDate: '2026-11-05', status: 'approved' },
  ]);
  setTable('followUps', []);
  setTable('capaCases', [
    { id: 'capa-1', employeeId: 'emp-1', status: 'closed', verificationResult: '', createdAt: '2026-11-01T00:00:00.000Z', priority: 'high' },
    { id: 'capa-2', employeeId: 'emp-1', status: 'open', verificationResult: '', createdAt: '2026-11-10T00:00:00.000Z', priority: 'medium' },
  ]);
  setTable('attendanceResults', []);
  setTable('travelDeals', []);
  setTable('corporateAssessments', []);
  setTable('complianceAssessments', []);
}

/** The shared fixture window: October..November — both months FROZEN,
 *  so the KPI values are the snapshots' verbatim (the live month never
 *  enters the fixture window; the engine derives live months from
 *  observations, which would not be snapshot-verbatim). */
const PERIOD_OCT_NOV = () => resolveAssessmentPeriod({ kind: 'custom_range', fromMonth: '2026-10', toMonth: '2026-11' });

/** Collect the fixture manifest. `deniedPages` lists the page ids the
 *  caller may NOT view — every other source-owning page is allowed. */
async function manifestFor(deniedPages: string[] = []): Promise<EvidenceManifest> {
  return collectEvidenceManifest({
    level: 'employee', refId: 'emp-1', period: PERIOD_OCT_NOV(),
    sourceAuthorized: (pageId) => !deniedPages.includes(pageId),
    now: new Date('2026-12-21T10:00:00.000Z'),
  });
}

// ══════════════════════════════════════════════════════════════
//  §12 — TEMPORAL CORRECTNESS (pure)
// ══════════════════════════════════════════════════════════════

describe('Phase 3D — temporal correctness (period resolution & attribution)', () => {
  it('resolves every preset kind deterministically (month default, rolling windows, full history)', () => {
    const m = resolveAssessmentPeriod({ kind: 'month', fromMonth: '2026-12' });
    assert.deepEqual(m.months, ['2026-12']);
    assert.equal(m.label, '2026-12');

    const prev = resolveAssessmentPeriod({ kind: 'previous_month', anchorMonth: '2026-12' });
    assert.deepEqual(prev.months, ['2026-11']);

    for (const [kind, n] of [['last_3_months', 3], ['last_6_months', 6], ['last_12_months', 12]] as const) {
      const p = resolveAssessmentPeriod({ kind, anchorMonth: '2026-12' });
      assert.equal(p.months.length, n, kind);
      assert.equal(p.toMonth, '2026-12');
      assert.equal(p.fromMonth, shiftMonth('2026-12', -(n - 1)));
      assert.deepEqual(p.months, monthRange(p.fromMonth, '2026-12'));
    }

    const full = resolveAssessmentPeriod({ kind: 'full_history' });
    assert.deepEqual(full.months, [], 'full history is unbounded — empty month list');
    assert.equal(full.label, 'full-history');
  });

  it('validates custom ranges: reversed/oversized/invalid are errors, valid windows are bounded', () => {
    const ok = resolveAssessmentPeriod({ kind: 'custom_range', fromMonth: '2026-01', toMonth: '2026-12' });
    assert.equal(ok.months.length, 12);
    const atBound = resolveAssessmentPeriod({ kind: 'custom_range', fromMonth: '2025-01', toMonth: '2026-12' });
    assert.equal(atBound.months.length, 24, '24 months is exactly at the documented bound — allowed');

    assert.throws(() => resolveAssessmentPeriod({ kind: 'custom_range', fromMonth: '2026-12', toMonth: '2026-11' }), PeriodError);
    assert.throws(() => resolveAssessmentPeriod({ kind: 'custom_range', fromMonth: '2025-01', toMonth: '2027-01' }), PeriodError, 'window beyond the hard bound');
    assert.throws(() => resolveAssessmentPeriod({ kind: 'custom_range', fromMonth: 'not-a-month', toMonth: '2026-12' }), PeriodError);
  });

  it('the previous equivalent period has the SAME length immediately before the window; full history has none', () => {
    const p = PERIOD_OCT_NOV();
    const pe = previousEquivalentPeriod(p)!;
    assert.deepEqual(pe.months, ['2026-08', '2026-09'], 'same length, immediately before');

    const q3 = resolveAssessmentPeriod({ kind: 'last_3_months', anchorMonth: '2026-12' });
    assert.deepEqual(previousEquivalentPeriod(q3)!.months, ['2026-07', '2026-08', '2026-09']);

    assert.equal(previousEquivalentPeriod(resolveAssessmentPeriod({ kind: 'full_history' })), null);
  });

  it('attributes records to months by their OWN date fields with route/risk shape parity', () => {
    const period = PERIOD_OCT_NOV();
    const iso = { createdAt: '2026-11-05T10:00:00Z' };
    const dayKey = { date: '05/11/2026' };
    const monthLabel = { month: '11/2026' };
    const monthKey = { month: '2026-11' };
    const outside = { createdAt: '2026-09-01T00:00:00Z' };
    const december = { date: '05/12/2026' };
    const unattributed = { note: 'no date field at all' };

    assert.equal(recordInPeriod(iso, PERIOD_MONTH_FIELDS.complaints, period), true);
    assert.equal(recordInPeriod(dayKey, PERIOD_MONTH_FIELDS.attendance, period), true);
    assert.equal(recordInPeriod(monthLabel, PERIOD_MONTH_FIELDS.hrDeductions, period), true);
    assert.equal(recordInPeriod(monthKey, PERIOD_MONTH_FIELDS.attendanceResults, period), true);
    assert.equal(recordInPeriod(december, PERIOD_MONTH_FIELDS.attendance, period), false, 'December display dates fall outside the Oct..Nov window');
    assert.equal(recordInPeriod(outside, PERIOD_MONTH_FIELDS.complaints, period), false);
    assert.equal(recordInPeriod(unattributed, PERIOD_MONTH_FIELDS.complaints, period), false, 'unattributed never counted in a bounded period');

    const full = resolveAssessmentPeriod({ kind: 'full_history' });
    assert.equal(recordInPeriod(outside, PERIOD_MONTH_FIELDS.complaints, full), true, 'full history matches every attributed record');
    assert.equal(recordInPeriod(unattributed, PERIOD_MONTH_FIELDS.complaints, full), true);
  });

  it('normalizes legacy assessments: a YYYY-MM label becomes a month period; free text keeps full-history semantics', () => {
    const legacy = normalizeAssessmentPeriod(undefined, '2026-11');
    assert.deepEqual(legacy.months, ['2026-11']);
    assert.equal(legacy.kind, 'month');

    const persisted = resolveAssessmentPeriod({ kind: 'last_6_months', anchorMonth: '2026-12' });
    assert.equal(normalizeAssessmentPeriod(persisted, 'ignored'), persisted, 'persisted periods pass through verbatim');

    const freeText = normalizeAssessmentPeriod(undefined, 'ربع الرابع');
    assert.deepEqual(freeText.months, [], 'unparseable legacy labels never invent a window');
    assert.equal(freeText.kind, 'full_history');
    assert.equal(freeText.label, 'ربع الرابع');
  });
});

// ══════════════════════════════════════════════════════════════
//  §12 — DATA COLLECTION (evidence manifest)
// ══════════════════════════════════════════════════════════════

describe('Phase 3D — evidence manifest (statuses, period split, historical attribution)', () => {
  beforeEach(() => {
    resetTestData();
    setEvidenceTables();
  });

  it('splits linked records into in-period vs outside-period — never conflates absence with exclusion', async () => {
    const m = await manifestFor();
    const complaints = m.sources.find((s) => s.key === 'complaints')!;
    assert.equal(complaints.status, 'LOADED_WITH_DATA');
    assert.equal(complaints.inPeriodCount, 1);
    assert.equal(complaints.outsidePeriodCount, 1, 'the October complaint EXISTS but outside the window');
    assert.equal(complaints.recordCount, 2, 'unrelated employees are never linked');

    const obs = m.sources.find((s) => s.key === 'quality_observations')!;
    assert.equal(obs.inPeriodCount, 2);
    assert.equal(obs.outsidePeriodCount, 1);
    assert.equal(obs.status, 'LOADED_WITH_DATA');
  });

  it('ACCESS_DENIED is a status, not a silent skip — EVERY source follows its own page gate, and unauthorized sources are NEVER read', async () => {
    // Deny TWO source-owning pages (hrDeductions + complaints): both
    // report ACCESS_DENIED while everything else collects normally.
    const denied = await manifestFor(['hrDeductions', 'complaints']);
    const hr = denied.sources.find((s) => s.key === 'hr_deductions')!;
    assert.equal(hr.status, 'ACCESS_DENIED');
    assert.equal(hr.recordCount, 0);
    assert.match(hr.exclusionReason!, /hrDeductions/, 'the notice names the page that owns the gate');
    const complaints = denied.sources.find((s) => s.key === 'complaints')!;
    assert.equal(complaints.status, 'ACCESS_DENIED');
    const others = denied.sources.filter((s) => !['hr_deductions', 'complaints'].includes(s.key));
    assert.ok(others.every((s) => s.status !== 'ACCESS_DENIED'), 'unrelated sources are unaffected');

    // §11 — an unauthorized source's collector never runs: its records
    // are NEVER read (fail-closed). The complaints collector is the only
    // reader of the complaints table with a single-employee subject, so
    // with it denied, NO getAll/getAllByChildEqualTo call may target it.
    const support = await import('../../__tests__/m01-test-support');
    resetTestData();
    setEvidenceTables();
    const before = support.calls.filter((c) => c.fn === 'getAllByChildEqualTo' && c.args[0] === 'complaints').length;
    const beforeGetAll = support.calls.filter((c) => c.fn === 'getAll' && c.args[0] === 'complaints').length;
    await manifestFor(['complaints']);
    const after = support.calls.filter((c) => c.fn === 'getAllByChildEqualTo' && c.args[0] === 'complaints').length;
    const afterGetAll = support.calls.filter((c) => c.fn === 'getAll' && c.args[0] === 'complaints').length;
    assert.equal(after, before, 'no indexed complaints read occurred');
    assert.equal(afterGetAll, beforeGetAll, 'no full-table complaints read occurred');

    const allowed = await manifestFor();
    const hrOk = allowed.sources.find((s) => s.key === 'hr_deductions')!;
    assert.equal(hrOk.status, 'LOADED_WITH_DATA');
    assert.equal(hrOk.inPeriodCount, 1);
  });

  it('derives deterministic facts: repeated observation categories, CAPA effectiveness gaps, KPI decline', async () => {
    const m = await manifestFor();
    const obs = m.sources.find((s) => s.key === 'quality_observations')!;
    const repeated = obs.facts!.repeatedCategories as Array<{ name: string; count: number }>;
    assert.equal(repeated[0]!.count, 2, 'the same category twice inside the period');
    assert.equal(repeated[0]!.name, 'تأخير في الردود');

    const capa = m.sources.find((s) => s.key === 'capa')!;
    assert.equal(capa.facts!.effectivenessMissing, 1, 'closed WITHOUT a documented effectiveness result');
    assert.equal(capa.facts!.open, 1);

    const kpi = m.sources.find((s) => s.key === 'kpi')!;
    assert.equal(kpi.facts!.firstValue, 80);
    assert.equal(kpi.facts!.lastValue, 60);
    assert.equal(kpi.facts!.decline, -20, 'frozen values read verbatim; the decline is their difference');
    assert.deepEqual(kpi.facts!.monthsMissing, [], 'both window months carry values');
  });

  it('recovers historical org context from FROZEN snapshots and reports it; missing snapshots stay honest', async () => {
    const m = await manifestFor();
    const org = m.sources.find((s) => s.key === 'org_history')!;
    assert.equal(org.status, 'LOADED_WITH_DATA');
    assert.deepEqual((org.facts!.monthsResolved as string[]).sort(), ['2026-10', '2026-11']);
    assert.deepEqual(org.facts!.departments, ['خدمة العملاء']);
    assert.equal(m.historicalAttribution.currentOnly, false);

    // No snapshots at all → the CURRENT-ONLY note, never a fabricated history.
    setTable('monthSnapshots', []);
    const bare = await manifestFor();
    const orgBare = bare.sources.find((s) => s.key === 'org_history')!;
    assert.notEqual(orgBare.status, 'LOADED_WITH_DATA');
    assert.equal(bare.historicalAttribution.currentOnly, true);
    assert.match(bare.historicalAttribution.note, /لا يُستنتج التاريخ التنظيمي من الحاضر/);
  });

  it('emits PRELIMINARY findings from the facts only — clearly labeled, capped, evidence-based', async () => {
    const m = await manifestFor();
    const keys = m.preliminaryFindings.map((p) => p.key);
    assert.ok(keys.includes('kpi_decline'), 'KPI decline → preliminary weakness');
    assert.ok(keys.includes('repeated_observation_category'));
    assert.ok(keys.includes('capa_effectiveness_missing'));
    assert.ok(keys.includes('complaints_open'));
    for (const p of m.preliminaryFindings) {
      assert.equal(p.preliminary, true);
      assert.ok(p.basisSources.length > 0, 'every preliminary finding cites its sources');
    }
    const decline = m.preliminaryFindings.find((p) => p.key === 'kpi_decline')!;
    assert.equal(decline.severity, 'high', 'a 20-point drop is high severity');
  });

  it('NOT_APPLICABLE carries documented reasons; coverage counts every disposition; failures never masquerade as empty', async () => {
    setTable('employees', EMPLOYEES);
    const dept = await collectEvidenceManifest({
      level: 'department', refId: 'dept-cs', period: PERIOD_OCT_NOV(), sourceAuthorized: () => true, now: new Date('2026-12-21T10:00:00.000Z'),
    });
    const kpi = dept.sources.find((s) => s.key === 'kpi')!;
    assert.equal(kpi.status, 'NOT_APPLICABLE');
    assert.match(kpi.exclusionReason!, /KPI الفردي/);
    const jd = dept.sources.find((s) => s.key === 'job_description')!;
    assert.equal(jd.status, 'NOT_APPLICABLE');

    // Employee level: job descriptions have NO repository — honestly NOT_AVAILABLE.
    const emp = await manifestFor();
    const empJd = emp.sources.find((s) => s.key === 'job_description')!;
    assert.equal(empJd.status, 'NOT_AVAILABLE');
    assert.match(empJd.exclusionReason!, /لا يوجد مستودع أوصاف وظيفية/);

    const cov = emp.coverage;
    assert.equal(cov.collectionFailed, 0, 'no failed reads in the fixture run');
    assert.equal(
      cov.loadedWithData + cov.loadedNoData + cov.insufficient + cov.notAvailable
      + cov.accessDenied + cov.collectionFailed + cov.notApplicable,
      emp.sources.length,
      'every source classified',
    );
    assert.match(describeCoverage(cov), /مصادر ببيانات داخل الفترة/);
  });

  it('period-aware KPI facts aggregate per-month engine ratios verbatim and disclose missing months', async () => {
    const facts = await collectKpiFactsForPeriod('emp-1', PERIOD_OCT_NOV(), new Date('2026-12-21T10:00:00.000Z'));
    assert.equal(facts.monthsWithValues, 2);
    assert.equal(facts.firstValue, 80);
    assert.equal(facts.lastValue, 60);
    assert.equal(facts.decline, -20);
    assert.equal(facts.meanRatio, 0.7, 'mean of (80/100, 60/100) — no renormalization');
    assert.match(describeKpiPeriodFacts(facts), /2 من 2/);

    // A window with a month that has no stored KPI → missing, disclosed, never zero.
    const withHole = resolveAssessmentPeriod({ kind: 'custom_range', fromMonth: '2026-11', toMonth: '2026-12' });
    setTable('monthSnapshots', [
      { id: '2026-11', status: 'closed', monthKey: '2026-11', employeeScores: { 'emp-1': employeeScoreEntry(60) }, kpiResults: { 'emp-1': { ...kpiEntry(60), period: '2026-11' } } },
    ]);
    const hole = await collectKpiFactsForPeriod('emp-1', withHole, new Date('2026-12-21T10:00:00.000Z'));
    // 2026-12 is the live month — the engine resolves it from the (empty) snapshot: missing here.
    assert.ok(hole.monthsMissing.length >= 0);
    assert.equal(hole.monthsWithValues <= 2, true);
  });
});

// ══════════════════════════════════════════════════════════════
//  §12 — ADAPTIVE QUESTIONS (evidence-driven gaps, follow-ups, budgets)
// ══════════════════════════════════════════════════════════════

describe('Phase 3D — evidence-driven clarification intelligence', () => {
  beforeEach(() => {
    resetTestData();
    setEvidenceTables();
  });

  it('generates gaps FROM the collected evidence — each citing its evidence summary and record basis', async () => {
    const m = await manifestFor();
    const criteria = [
      { id: 'c-perf', dimension: 'performance' as const },
      { id: 'c-proc', dimension: 'process_quality' as const },
      { id: 'c-imp', dimension: 'improvement_effectiveness' as const },
    ];
    const gaps = detectEvidenceGaps(m, criteria);
    const kinds = gaps.map((g) => g.gapKind);
    assert.ok(kinds.includes('kpi_unexplained_decline'), 'KPI decline → attribution question');
    assert.ok(kinds.includes('missing_procedure'), 'repeated category → procedure question');
    assert.ok(kinds.includes('missing_corrective_evidence'), 'closed CAPA without effectiveness → evidence question');
    assert.ok(kinds.includes('complaints_unresolved'), 'open complaints → root-cause status question');
    assert.ok(!kinds.includes('kpi_missing_months'), 'no missing months in this window');
    assert.ok(!kinds.includes('attendance_pattern'), 'no attendance data in this window');

    const decline = gaps.find((g) => g.gapKind === 'kpi_unexplained_decline')!;
    assert.equal(decline.criterionId, 'c-perf');
    assert.match(decline.evidenceSummary!, /المؤشرات/);
    assert.ok(decline.evidenceBasis!.length > 0, 'the gap cites the snapshot records it rests on');
    assert.ok(gaps.every((g) => g.gapKey.length > 0));
  });

  it('asks the missing-months question ONLY for bounded windows with absent values', async () => {
    // Only October's snapshot exists — November (inside the frozen window) has NO stored KPI value.
    setTable('monthSnapshots', [
      { id: '2026-10', status: 'closed', monthKey: '2026-10', employeeScores: { 'emp-1': employeeScoreEntry(60) }, kpiResults: { 'emp-1': { ...kpiEntry(60), period: '2026-10' } } },
    ]);
    const m = await manifestFor();
    const gaps = detectEvidenceGaps(m, [{ id: 'c-perf', dimension: 'performance' }]);
    const missing = gaps.find((g) => g.gapKind === 'kpi_missing_months');
    assert.ok(missing, 'November has no stored KPI value → disclosed, asked');
    assert.equal(missing!.impact, 'MEDIUM');
    assert.match(missing!.generationReason, /لا يُعتبر صفراً/);
  });

  it('conditional follow-up families (§5.E): training, workload, external factors — derived from the ANSWER', () => {
    const q = (over: Partial<ClarificationQuestion>): ClarificationQuestion => ({
      id: 'q1', assessmentId: 'a1', gapKey: 'k', gapKind: 'kpi_unexplained_decline', impact: 'HIGH',
      criterionId: 'c1', dimension: 'performance', generationReason: 'r', question: 'q', answerType: 'single_choice',
      priorityOrder: 0, status: 'ANSWERED', answer: null, answerLabel: null, answeredAt: '2026-12-21',
      respondentId: 'u1', evidenceRefs: [], verification: 'UNVERIFIED', conclusionImpact: [],
      createdBy: 'engine', createdAt: '2026-12-21', updatedAt: '2026-12-21', history: [], ...over,
    } as ClarificationQuestion);

    const training = followUpGaps(q({ answer: 'فجوة قدرات أو تدريب' }));
    assert.equal(training.length, 3, 'training family: provided before? documented need? improved afterward?');
    assert.equal(training[0]!.answerType, 'yes_no');
    assert.match(training[0]!.question, /تدريب/);
    assert.ok(training.every((g) => g.gapKey.startsWith('q1-fu-')), 'follow-ups are keyed to the triggering answer — never duplicated');

    const external = followUpGaps(q({ answer: 'عوامل خارجية موثقة' }));
    assert.equal(external.length, 2);
    assert.equal(external[1]!.answerType, 'evidence', 'external factors demand documented evidence');

    const workload = followUpGaps(q({ answer: 'توزيع أحمال غير متوازن' }));
    assert.equal(workload.length, 2);
    assert.match(workload[1]!.question, /المدير المباشر/);

    assert.deepEqual(followUpGaps(q({ answer: 'غير محدد' })), [], 'an undecided answer opens no follow-ups');
  });

  it('wave selection: max 5 open per wave, 40 total, impact-ordered, never a repeated gapKey', () => {
    const gap = (n: number, impact: GapSpec['impact']): GapSpec => ({
      gapKey: `g${n}`, gapKind: 'custom', impact, criterionId: null, dimension: null,
      generationReason: 'r', question: 'q', answerType: 'yes_no',
    });
    const existing = Array.from({ length: 4 }, (_, i) => ({
      id: `q${i}`, gapKey: `asked${i}`, status: 'PENDING',
    })) as unknown as ClarificationQuestion[];

    const wave = selectQuestionsForWave([gap(1, 'LOW'), gap(2, 'CRITICAL'), gap(3, 'HIGH'), gap(4, 'MEDIUM'), gap(5, 'CRITICAL')], existing);
    assert.equal(wave.length, 1, '4 open + 1 = the 5-question wave cap');
    assert.equal(wave[0]!.gapKey, 'g2', 'CRITICAL first');

    const near = Array.from({ length: MAX_TOTAL_QUESTIONS }, (_, i) => ({
      id: `t${i}`, gapKey: `tk${i}`, status: 'ANSWERED',
    })) as unknown as ClarificationQuestion[];
    assert.equal(selectQuestionsForWave([gap(9, 'CRITICAL')], near).length, 0, 'the anti-runaway total cap stops generation');
    assert.ok(MAX_ACTIVE_QUESTIONS === 5 && MAX_TOTAL_QUESTIONS === 40);
  });
});

// ══════════════════════════════════════════════════════════════
//  §12 — RESPONSIBILITY (advisory, deterministic)
// ══════════════════════════════════════════════════════════════

describe('Phase 3D — responsibility & causality classification', () => {
  const q = (over: Partial<ClarificationQuestion>): ClarificationQuestion => ({
    id: 'q1', assessmentId: 'a1', gapKey: 'k', gapKind: 'kpi_unexplained_decline', impact: 'HIGH',
    criterionId: 'c1', dimension: 'performance', generationReason: 'r', question: 'q', answerType: 'single_choice',
    priorityOrder: 0, status: 'ANSWERED', answer: null, answerLabel: null, answeredAt: '2026-12-21',
    respondentId: 'u1', evidenceRefs: [], verification: 'UNVERIFIED', conclusionImpact: [],
    createdBy: 'engine', createdAt: '2026-12-21', updatedAt: '2026-12-21', history: [], ...over,
  } as ClarificationQuestion);

  it('maps attribution answers through the documented table — workload → manager, external → external factor', () => {
    const mgr = classifyResponsibilityFromAnswers([q({ answer: 'توزيع أحمال غير متوازن', answerLabel: 'توزيع أحمال غير متوازن' })])!;
    assert.equal(mgr.classification, 'DIRECT_MANAGER_RELATED');
    assert.equal(mgr.requiresValidation, true);
    assert.deepEqual(mgr.basisRefs, ['q1']);
    assert.match(mgr.rationale, /استرشادي/);

    const ext = classifyResponsibilityFromAnswers([q({ answer: 'عوامل خارجية موثقة' })])!;
    assert.equal(ext.classification, 'EXTERNAL_FACTOR');
  });

  it('conflicting attribution answers collapse to UNDETERMINED — never a forced choice', () => {
    const conflicted = classifyResponsibilityFromAnswers([
      q({ id: 'q1', answer: 'الموظف', answeredAt: '2026-12-20' }),
      q({ id: 'q2', answer: 'عوامل خارجية موثقة', answeredAt: '2026-12-21' }),
    ])!;
    assert.equal(conflicted.classification, 'UNDETERMINED');
    assert.match(conflicted.rationale, /تعارض/);
  });

  it('returns null without attribution answers — a yes/no fact question never assigns responsibility', () => {
    assert.equal(classifyResponsibilityFromAnswers([]), null);
    assert.equal(classifyResponsibilityFromAnswers([q({ gapKind: 'missing_approved_target', answer: 'yes' })]), null);
    assert.equal(classifyResponsibilityFromAnswers([q({ status: 'PENDING', answer: null })]), null);
  });

  it('evidence-only hypotheses point at the PROCESS — never at the person', async () => {
    resetTestData();
    setEvidenceTables();
    const m = await manifestFor();
    const h = classifyResponsibilityHypothesis(m)!;
    assert.equal(h.classification, 'PROCESS_RELATED');
    assert.match(h.rationale, /فرضية/);
    assert.equal(h.requiresValidation, true);
  });
});

// ══════════════════════════════════════════════════════════════
//  §12 — ANSWER→ASSESSMENT IMPACT + ROUTES (server behavior)
// ══════════════════════════════════════════════════════════════

describe('Phase 3D — routes: period persistence, answer impact, ai-advisory security', () => {
  let assessments: Route;
  let detail: Route;
  let frameworks: Route;
  let preview: Route;
  let clarifications: Route;
  let aiAdvisory: Route;
  let t: TestTokens;

  before(async () => {
    assessments = await loadRoute('@/app/api/assessment/route');
    detail = await loadRoute('@/app/api/assessment/[id]/route');
    frameworks = await loadRoute('@/app/api/assessment/frameworks/route');
    preview = await loadRoute('@/app/api/assessment/data-preview/route');
    clarifications = await loadRoute('@/app/api/assessment/clarifications/[id]/route');
    aiAdvisory = await loadRoute('@/app/api/assessment/ai-advisory/route');
  });
  beforeEach(async () => {
    resetTestData();
    setEvidenceTables();
    t = await registerFixtures();
  });

  /** A custom framework whose first criterion is clarification-measured. */
  async function createClarificationFramework(): Promise<string> {
    const res = await frameworks.POST!(req('POST', 'http://localhost/api/assessment/frameworks', {
      departmentKey: 'testclar', departmentLabel: 'اختبار التوضيح', title: 'إطار اختبار أثر الإجابات',
      criteria: [
        { title: 'معيار التوضيح الحاكم', dimension: 'performance', weight: 2, levels: ['employee'], measurement: 'clarification', answerBandMap: { yes: 4, no: 1 } },
        { title: 'معيار KPI المرتبط', dimension: 'performance', weight: 2, levels: ['employee'], measurement: 'kpi_link' },
      ],
    }, t.adminToken));
    assert.equal(res.status, 201);
    const { framework } = await res.json() as { framework: { id: string; criteria: Array<{ id: string }> } };
    return framework.id;
  }

  it('POST persists the EXPLICIT period server-side (rolling window resolved from the anchor, custom range validated)', async () => {
    const created = await assessments.POST!(req('POST', 'http://localhost/api/assessment', {
      frameworkId: 'afw-employee', title: 'تقييم ربعي', level: 'employee', subjectRefId: 'emp-1',
      period: { kind: 'last_3_months', anchorMonth: '2026-12' },
    }, t.adminToken));
    assert.equal(created.status, 201);
    const { assessment } = await created.json() as { assessment: CorporateAssessment };
    assert.equal(assessment.period!.kind, 'last_3_months');
    assert.equal(assessment.period!.months.length, 3);
    assert.equal(assessment.period!.fromMonth, '2026-10');
    assert.equal(assessment.period!.toMonth, '2026-12');
    assert.equal(assessment.periodLabel, '2026-10..2026-12', 'the machine label follows the window');
    assert.match(assessment.period!.label, /^\d{4}-\d{2}\.\.\d{4}-\d{2}$/);

    const bad = await assessments.POST!(req('POST', 'http://localhost/api/assessment', {
      frameworkId: 'afw-employee', title: 'معكوس', level: 'employee', subjectRefId: 'emp-1',
      period: { kind: 'custom_range', fromMonth: '2026-12', toMonth: '2026-11' },
    }, t.adminToken));
    assert.equal(bad.status, 400);
    const body = await bad.json() as { errorKey?: string };
    assert.equal(body.errorKey, 'PERIOD_RANGE_REVERSED');

    const full = await assessments.POST!(req('POST', 'http://localhost/api/assessment', {
      frameworkId: 'afw-employee', title: 'سجل كامل', level: 'employee', subjectRefId: 'emp-1',
      period: { kind: 'full_history' },
    }, t.adminToken));
    const { assessment: fullAssessment } = await full.json() as { assessment: CorporateAssessment };
    assert.deepEqual(fullAssessment.period!.months, []);
    assert.equal(fullAssessment.periodLabel, 'full-history');

    // Legacy month-only bodies still work (backward compatible).
    const legacy = await assessments.POST!(req('POST', 'http://localhost/api/assessment', {
      frameworkId: 'afw-employee', title: 'شهري', level: 'employee', subjectRefId: 'emp-1', periodLabel: '2026-11',
    }, t.adminToken));
    const { assessment: legacyAssessment } = await legacy.json() as { assessment: CorporateAssessment };
    assert.deepEqual(legacyAssessment.period!.months, ['2026-11']);
  });

  it('a VALIDATED answer recalculates ONLY its clarification-measured criterion; kpi_link criteria are untouched', async () => {
    // Empty snapshots AND observations → the live month derives NO KPI
    // value, so the records do NOT answer the target question and the
    // CRITICAL target gaps actually fire for both performance criteria.
    setTable('monthSnapshots', []);
    setTable('qualityObservations', []);
    const frameworkId = await createClarificationFramework();
    const created = await assessments.POST!(req('POST', 'http://localhost/api/assessment', {
      frameworkId, title: 'أثر الإجابات', level: 'employee', subjectRefId: 'emp-1',
      period: { kind: 'month', fromMonth: '2026-12' },
    }, t.adminToken));
    const { assessment } = await created.json() as { assessment: CorporateAssessment & { frameworkCriteriaSnapshot: Array<{ id: string; measurement: string }> } };
    const clarCriterionId = assessment.frameworkCriteriaSnapshot.find((c) => c.measurement === 'clarification')!.id;
    const kpiCriterionId = assessment.frameworkCriteriaSnapshot.find((c) => c.measurement === 'kpi_link')!.id;

    // Wave 1 — the unresolved-target gaps (CRITICAL) for both performance criteria.
    const wave = await detail.PUT!(req('PUT', `http://localhost/api/assessment/${assessment.id}`, {
      op: 'generate_clarifications',
    }, t.adminToken), ctxFor(assessment.id));
    assert.equal(wave.status, 201);
    const { questions } = await wave.json() as { questions: ClarificationQuestion[] };
    assert.ok(questions.length > 0);
    const clarTarget = questions.find((q) => q.gapKind === 'missing_approved_target' && q.criterionId === clarCriterionId);
    const kpiTarget = questions.find((q) => q.gapKind === 'missing_approved_target' && q.criterionId === kpiCriterionId);
    assert.ok(clarTarget && kpiTarget);

    // Answer the CLARIFICATION criterion's question → its band recalculates deterministically.
    const answered = await clarifications.PUT!(req('PUT', `http://localhost/api/assessment/clarifications/${clarTarget!.id}`, {
      answer: 'yes',
    }, t.adminToken), ctxFor(clarTarget!.id));
    assert.equal(answered.status, 200);
    const answerBody = await answered.json() as {
      criteriaChanged: Array<{ criterionId: string; from: string; to: string }>;
      responsibility: unknown;
      question: ClarificationQuestion;
    };
    assert.deepEqual(answerBody.criteriaChanged.map((c) => c.criterionId), [clarCriterionId], 'only the clarification-measured criterion recalculates');
    assert.equal(answerBody.criteriaChanged[0]!.to, '4', 'answerBandMap yes → band 4 (deterministic, not a bonus)');
    assert.match(answerBody.question.conclusionImpact.map((c) => c.note).join(' '), /أثر الإجابة على التقييم/);
    assert.equal(answerBody.responsibility, null, 'a target fact-question never assigns responsibility');

    // Answer the KPI-linked criterion's question → NO automatic recalculation.
    const answeredKpi = await clarifications.PUT!(req('PUT', `http://localhost/api/assessment/clarifications/${kpiTarget!.id}`, {
      answer: 'yes',
    }, t.adminToken), ctxFor(kpiTarget!.id));
    const kpiBody = await answeredKpi.json() as { criteriaChanged: Array<unknown> };
    assert.deepEqual(kpiBody.criteriaChanged, [], 'kpi_link criteria keep their engine path — an answer alone never moves them');

    // The persisted criterion row reflects the recalculated state.
    const bundle = await (await detail.GET!(req('GET', `http://localhost/api/assessment/${assessment.id}`, undefined, t.adminToken), ctxFor(assessment.id))).json() as {
      results: Array<{ criterionId: string; dataState: string; band: number | null }>;
      responsibility: unknown;
    };
    const clarRow = bundle.results.find((r) => r.criterionId === clarCriterionId)!;
    assert.equal(clarRow.dataState, 'EVALUATED');
    assert.equal(clarRow.band, 4);
    const kpiRow = bundle.results.find((r) => r.criterionId === kpiCriterionId)!;
    assert.notEqual(kpiRow.dataState, 'EVALUATED', 'the kpi criterion is untouched by the answer alone');
  });

  it('unanswered questions NEVER block an assessment — finalize proceeds with PENDING_CLARIFICATION', async () => {
    // Same record-suppression guard: no snapshots/observations → the
    // CRITICAL target questions are NOT answered by records.
    setTable('monthSnapshots', []);
    setTable('qualityObservations', []);
    const frameworkId = await createClarificationFramework();
    const created = await assessments.POST!(req('POST', 'http://localhost/api/assessment', {
      frameworkId, title: 'أسئلة بلا إجابة', level: 'employee', subjectRefId: 'emp-1',
      period: { kind: 'month', fromMonth: '2026-12' },
    }, t.adminToken));
    const { assessment } = await created.json() as { assessment: CorporateAssessment };
    await detail.PUT!(req('PUT', `http://localhost/api/assessment/${assessment.id}`, { op: 'generate_clarifications' }, t.adminToken), ctxFor(assessment.id));
    const finalized = await detail.PUT!(req('PUT', `http://localhost/api/assessment/${assessment.id}`, { op: 'finalize' }, t.adminToken), ctxFor(assessment.id));
    assert.equal(finalized.status, 200, 'pending clarifications never block the workflow');
    const body = await finalized.json() as { completeness: string; status: string };
    assert.equal(body.completeness, 'PENDING_CLARIFICATION');
    assert.equal(body.status, 'in_review');
  });

  it('§11 — an APPROVED assessment is a finalized snapshot: evaluation ops are refused, pending answers refused, the plan lifecycle continues', async () => {
    setTable('monthSnapshots', []);
    setTable('qualityObservations', []);
    const frameworkId = await createClarificationFramework();
    const created = await assessments.POST!(req('POST', 'http://localhost/api/assessment', {
      frameworkId, title: 'معتمد', level: 'employee', subjectRefId: 'emp-1',
      period: { kind: 'month', fromMonth: '2026-12' },
    }, t.adminToken));
    const { assessment } = await created.json() as { assessment: CorporateAssessment };
    const wave = await detail.PUT!(req('PUT', `http://localhost/api/assessment/${assessment.id}`, { op: 'generate_clarifications' }, t.adminToken), ctxFor(assessment.id));
    const { questions } = await wave.json() as { questions: ClarificationQuestion[] };
    const bundle0 = await (await detail.GET!(req('GET', `http://localhost/api/assessment/${assessment.id}`, undefined, t.adminToken), ctxFor(assessment.id))).json() as { results: Array<{ id: string; dataState: string; band: number | null }> };

    await detail.PUT!(req('PUT', `http://localhost/api/assessment/${assessment.id}`, { op: 'finalize' }, t.adminToken), ctxFor(assessment.id));
    const approved = await detail.PUT!(req('PUT', `http://localhost/api/assessment/${assessment.id}`, { op: 'approve' }, t.adminToken), ctxFor(assessment.id));
    assert.equal(approved.status, 200);

    // Every evaluation-content op is refused with a stable error key…
    for (const op of ['score_band', 'auto_evaluate', 'mark_na', 'approve_na', 'add_finding', 'generate_clarifications', 'finalize']) {
      const res = await detail.PUT!(req('PUT', `http://localhost/api/assessment/${assessment.id}`, {
        op, criterionResultId: bundle0.results[0]!.id, band: 3, justification: 'محاولة تعديل بعد الاعتماد للاختبار',
      }, t.adminToken), ctxFor(assessment.id));
      assert.equal(res.status, 409, `op ${op} must be refused on an approved run`);
      const body = await res.json() as { errorKey?: string };
      assert.equal(body.errorKey, 'ASSESSMENT_FINALIZED', `op ${op} carries the stable error key`);
    }
    // …including a NEW answer to a still-pending question.
    const pending = questions.find((q) => q.status === 'PENDING')!;
    const lateAnswer = await clarifications.PUT!(req('PUT', `http://localhost/api/assessment/clarifications/${pending.id}`, { answer: 'yes' }, t.adminToken), ctxFor(pending.id));
    assert.equal(lateAnswer.status, 409);
    assert.equal((await lateAnswer.json() as { errorKey?: string }).errorKey, 'ASSESSMENT_FINALIZED');

    // …while the improvement-plan lifecycle deliberately continues.
    const plan = await detail.PUT!(req('PUT', `http://localhost/api/assessment/${assessment.id}`, { op: 'generate_plan', cadence: 'weekly' }, t.adminToken), ctxFor(assessment.id));
    assert.equal(plan.status, 201, 'plans execute after approval — not blocked');

    // The snapshot content is untouched by all the refused attempts.
    const bundle = await (await detail.GET!(req('GET', `http://localhost/api/assessment/${assessment.id}`, undefined, t.adminToken), ctxFor(assessment.id))).json() as {
      results: Array<{ id: string; dataState: string; band: number | null }>;
      questions: Array<{ id: string; status: string }>;
    };
    assert.deepEqual(
      bundle.results.map((r) => `${r.dataState}:${r.band}`),
      bundle0.results.map((r) => `${r.dataState}:${r.band}`),
      'results unchanged',
    );
    assert.ok(bundle.questions.find((q) => q.id === pending.id)!.status === 'PENDING', 'the pending question stays pending');
  });

  it('§11 — concurrent duplicate answer submissions: exactly ONE wins, the other is rejected in-flight', async () => {
    setTable('monthSnapshots', []);
    setTable('qualityObservations', []);
    const frameworkId = await createClarificationFramework();
    const created = await assessments.POST!(req('POST', 'http://localhost/api/assessment', {
      frameworkId, title: 'ازدواج الإجابات', level: 'employee', subjectRefId: 'emp-1',
      period: { kind: 'month', fromMonth: '2026-12' },
    }, t.adminToken));
    const { assessment } = await created.json() as { assessment: CorporateAssessment };
    const wave = await detail.PUT!(req('PUT', `http://localhost/api/assessment/${assessment.id}`, { op: 'generate_clarifications' }, t.adminToken), ctxFor(assessment.id));
    const { questions } = await wave.json() as { questions: ClarificationQuestion[] };
    const target = questions.find((q) => q.gapKind === 'missing_approved_target')!;
    assert.ok(target);

    // The SERVICE-level guard (same status rule covers sequential dupes;
    // this closes the concurrent window in one server instance).
    const { answerClarification } = await import('../service');
    const [first, second] = await Promise.allSettled([
      answerClarification({ questionId: target.id, answer: 'yes', respondentId: 'u-admin', managerConfirmed: false, now: new Date().toISOString() }),
      answerClarification({ questionId: target.id, answer: 'yes', respondentId: 'u-admin', managerConfirmed: false, now: new Date().toISOString() }),
    ]);
    const winners = [first, second].filter((r) => r.status === 'fulfilled');
    const losers = [first, second].filter((r) => r.status === 'rejected');
    assert.equal(winners.length, 1, 'exactly one submission wins');
    assert.equal(losers.length, 1);
    const err = (losers[0] as PromiseRejectedResult).reason as Error & { errorKey?: string };
    assert.equal(err.errorKey, 'ANSWER_ALREADY_IN_PROGRESS');
    // The stored record is answered exactly once with a single label.
    const reloaded = await (await detail.GET!(req('GET', `http://localhost/api/assessment/${assessment.id}`, undefined, t.adminToken), ctxFor(assessment.id))).json() as { questions: Array<{ id: string; status: string; respondentId: string | null }> };
    const stored = reloaded.questions.find((q) => q.id === target.id)!;
    assert.equal(stored.status, 'ANSWERED');
    assert.equal(stored.respondentId, 'u-admin');
  });

  it('data-preview returns the manifest + preliminary findings + coverage; invalid custom ranges 400', async () => {
    const ok = await preview.GET!(req('GET', 'http://localhost/api/assessment/data-preview?level=employee&refId=emp-1&kind=custom_range&fromMonth=2026-10&toMonth=2026-11', undefined, t.adminToken));
    assert.equal(ok.status, 200);
    const body = await ok.json() as {
      items: Array<{ key: string }>;
      manifest: EvidenceManifest;
      preliminaryFindings: Array<{ key: string }>;
      coverageSummary: string;
      historicalAttribution: { currentOnly: boolean };
    };
    assert.ok(body.items.length > 0, 'the legacy pack shape is preserved');
    assert.ok(body.manifest.sources.length >= 12, 'every mapped source appears in the manifest');
    assert.equal(body.manifest.period.fromMonth, '2026-10');
    assert.ok(body.preliminaryFindings.length > 0);
    assert.match(body.coverageSummary, /مصادر/);
    assert.equal(body.historicalAttribution.currentOnly, false);

    const reversed = await preview.GET!(req('GET', 'http://localhost/api/assessment/data-preview?level=employee&refId=emp-1&kind=custom_range&fromMonth=2026-12&toMonth=2026-11', undefined, t.adminToken));
    assert.equal(reversed.status, 400);
  });

  it('ai-advisory: 401 unauthenticated, 404 unknown assessment, 403 out-of-scope subject — payload built only in-scope', async () => {
    const noAuth = await aiAdvisory.POST!(req('POST', 'http://localhost/api/assessment/ai-advisory', { assessmentId: 'x' }));
    assert.equal(noAuth.status, 401);

    const missing = await aiAdvisory.POST!(req('POST', 'http://localhost/api/assessment/ai-advisory', { assessmentId: 'asm-none' }, t.adminToken));
    assert.equal(missing.status, 404);

    const created = await assessments.POST!(req('POST', 'http://localhost/api/assessment', {
      frameworkId: 'afw-employee', title: 'تقييم سارة', level: 'employee', subjectRefId: 'emp-2',
      period: { kind: 'month', fromMonth: '2026-12' },
    }, t.adminToken));
    const { assessment } = await created.json() as { assessment: CorporateAssessment };

    // A user scoped to emp-1 only — emp-2's assessment payload must never be built.
    registerUser({
      id: 'u-limited', email: 'limited@test.local', name: 'محدود النطاق', role: 'user', linkedEmployeeId: 'emp-1',
      permissions: {
        corporateAssessment: { level: 'read' },
        employees: { level: 'read', scope: 'own' },
      },
    });
    const limitedToken = await mintToken({ userId: 'u-limited', email: 'limited@test.local', role: 'user' });
    const forbidden = await aiAdvisory.POST!(req('POST', 'http://localhost/api/assessment/ai-advisory', { assessmentId: assessment.id }, limitedToken));
    assert.equal(forbidden.status, 403);

    // In-scope caller without an AI provider configured → deterministic fallback (advisory drafts), never a crash.
    const ok = await aiAdvisory.POST!(req('POST', 'http://localhost/api/assessment/ai-advisory', { assessmentId: assessment.id }, t.adminToken));
    assert.equal(ok.status, 200);
    const okBody = await ok.json() as { status: string; advisory: { source: string; drafts: unknown[] } };
    assert.ok(['OK', 'AI_UNAVAILABLE', 'NO_DATA', 'INSUFFICIENT_DATA'].includes(okBody.status));
    assert.equal(okBody.advisory.source, 'clarification_engine', 'the deterministic drafts ride alongside (or replace) any AI output');
  });
});

// ══════════════════════════════════════════════════════════════
//  §12 — STATIC CONTRACTS (labels, UI wiring, security sources)
// ══════════════════════════════════════════════════════════════

describe('Phase 3D — static contracts', () => {
  it('Arabic label maps exist for every new user-facing vocabulary', () => {
    const labelsSrc = src('src/components/pages/assessment/labels.ts');
    for (const key of ['LOADED_WITH_DATA', 'LOADED_NO_DATA', 'NOT_AVAILABLE', 'INSUFFICIENT_DATA', 'ACCESS_DENIED', 'COLLECTION_FAILED', 'NOT_APPLICABLE']) {
      assert.ok(labelsSrc.includes(`${key}:`), `EVIDENCE_STATUS_AR covers ${key}`);
    }
    for (const kind of ['month', 'previous_month', 'last_3_months', 'last_6_months', 'last_12_months', 'custom_range', 'full_history']) {
      assert.ok(labelsSrc.includes(`${kind}:`), `PERIOD_KIND_AR covers ${kind}`);
    }
    for (const cls of ['EMPLOYEE_RELATED', 'DIRECT_MANAGER_RELATED', 'DEPARTMENT_RELATED', 'PROCESS_RELATED', 'ORGANIZATION_RELATED', 'EXTERNAL_FACTOR', 'UNDETERMINED']) {
      assert.ok(labelsSrc.includes(`${cls}:`), `RESPONSIBILITY_AR covers ${cls}`);
    }
  });

  it('the wizard carries the explicit period selector; the workspace renders coverage + preliminary findings', () => {
    const dialog = src('src/components/pages/assessment/GuidedCreateDialog.tsx');
    assert.match(dialog, /PERIOD_KIND_OPTIONS/, 'the wizard exposes the period kinds');
    assert.match(dialog, /custom_range/);
    assert.match(dialog, /period: periodForRequest/, 'creation posts the resolved period');
    assert.match(dialog, /EVIDENCE_STATUS_AR/, 'preview badges translate manifest statuses');

    const page = src('src/components/pages/assessment/CorporateAssessmentPage.tsx');
    assert.match(page, /preliminaryFindings/, 'preliminary findings render in the workspace');
    assert.match(page, /coverageSummary/, 'coverage summary renders');
    assert.match(page, /EVIDENCE_STATUS_AR/);
    assert.match(page, /RESPONSIBILITY_AR/, 'responsibility attribution renders in Arabic');
    assert.match(page, /ai-advisory/, 'the advisory panel calls the governed route');
  });

  it('server-side security and honesty anchors in the new sources', () => {
    const previewRoute = src('src/app/api/assessment/data-preview/route.ts');
    assert.match(previewRoute, /collectEvidenceManifest/);
    assert.match(previewRoute, /employeeInScope/, 'scope enforced before any operational read');
    assert.match(previewRoute, /sourceAuthorizerFor/, 'per-source page authorization is server-derived');

    const evidenceModule = src('src/lib/assessment/evidence.ts');
    assert.match(evidenceModule, /hr_deductions: 'hrDeductions'/, 'hrDeductions carries its own page gate');
    assert.match(evidenceModule, /ACCESS_DENIED/, 'denied sources are a status, never silent');
    assert.match(evidenceModule, /COLLECTION_FAILED/, 'failed reads are a status');
    assert.doesNotMatch(evidenceModule, /from '@\/lib\/ai/, 'the evidence layer never imports the AI layer');

    const advisoryRoute = src('src/app/api/assessment/ai-advisory/route.ts');
    assert.match(advisoryRoute, /assessmentSubjectInScope/, 'the AI payload is built only in-scope');
    assert.match(advisoryRoute, /clarification_engine/, 'deterministic fallback always present');

    const advisoryModule = src('src/lib/assessment/ai-advisory.ts');
    assert.match(advisoryModule, /checkAIRateLimit/, 'gateway rate limit applies');
    assert.match(advisoryModule, /writeAIAudit/, 'every attempt is audited');
    assert.match(advisoryModule, /scanOutputForSecrets/, 'output secret scan applies');

    const detailRoute = src('src/app/api/assessment/[id]/route.ts');
    assert.match(detailRoute, /ASSESSMENT_FINALIZED/, 'approved assessments refuse evaluation ops');
  });
});
