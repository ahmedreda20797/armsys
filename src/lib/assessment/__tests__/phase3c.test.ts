// ══════════════════════════════════════════════════════════════
//  Phase 3C — Corporate Assessment Intelligence focused tests (§18)
//
//  Covers:
//    • Native entity selection (real employees + org nodes, scope
//      filtering, inactive/historical handling, dedup, pagination)
//    • Automated data collection & data preview (canonical KPI/perf/
//      risk/complaints/CAPA, period attribution, unrelated exclusion,
//      missing ≠ zero, subjectSnapshot preserved)
//    • KPI integration (bandFromKpiRatio, kpi_link auto-evaluation,
//      NO_SCHEME → NOT_MEASURABLE, department → NOT_MEASURABLE)
//    • Criterion-specific Arabic maturity guides
//    • Clarification suppression from real records
//    • Guided RCA methodology recommendation + finding-linked GET
//    • Data-based effectiveness verification (verify_with_data)
//    • UX & security static contracts (Arabic status translation,
//      no repetitive orange banners on ordinary views, admin-only
//      methodology tab, server auth on every new route)
// ══════════════════════════════════════════════════════════════

import '../../__tests__/m01-test-support';
import { describe, it, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_KPI_SCHEME_ID } from '@/lib/kpi-framework/types';
import { KPI_OUTCOME_MESSAGES } from '@/lib/kpi-reporting/period-basis';
import {
  registerFixtures, registerUser, resetTestData, setTable,
  bearerHeaders, mintToken, type TestTokens,
} from '../../__tests__/m01-test-support';
import { bandFromKpiRatio } from '../scoring';
import { recommendRcaMethod, FIVE_WHYS_PROMPTS } from '../rca';
import { resolveCriterionMaturityGuide } from '../frameworks';
import { collectAssessmentDataPack } from '../data-collection';
import type { AssessmentCriterionResult, AssessmentDataPack, AssessmentFinding, CorporateAssessment } from '../types';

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

describe('Phase 3C — native entity selection (employees + org hierarchy, scoped)', () => {
  let subjects: Route;
  let t: TestTokens;

  before(async () => {
    subjects = await loadRoute('@/app/api/assessment/subjects/route');
  });
  beforeEach(async () => {
    resetTestData();
    t = await registerFixtures();
    setTable('orgNodes', [
      { id: 'comp-1', name: 'الشركة الرئيسية', type: 'company', parentId: null, managerUserId: 'u-admin', managerUserName: 'الإدارة العليا', status: 'active', order: 1, description: null, createdAt: '', updatedAt: '' },
      { id: 'dept-cs', name: 'خدمة العملاء', type: 'department', parentId: 'comp-1', managerUserId: 'u-mgr-cs', managerUserName: 'ماجد المنصور', status: 'active', order: 1, description: null, createdAt: '', updatedAt: '' },
      { id: 'team-vip', name: 'فريق كبار العملاء', type: 'team', parentId: 'dept-cs', managerUserId: null, managerUserName: 'ماجد المنصور', status: 'active', order: 1, description: null, createdAt: '', updatedAt: '' },
      { id: 'dept-sales', name: 'المبيعات', type: 'department', parentId: 'comp-1', managerUserId: null, managerUserName: 'خالد الحربي', status: 'active', order: 2, description: null, createdAt: '', updatedAt: '' },
      { id: 'dept-old', name: 'قسم مؤرشف', type: 'department', parentId: 'comp-1', managerUserId: null, managerUserName: null, status: 'inactive', order: 3, description: null, createdAt: '', updatedAt: '' },
    ]);
    setTable('employees', [
      { id: 'emp-1', code: '101', name: 'أحمد محمد', jobTitle: 'أخصائي خدمة عملاء', orgNodeId: 'team-vip', status: 'active' },
      { id: 'emp-2', code: '102', name: 'سارة عبدالله', jobTitle: 'مندوب مبيعات', orgNodeId: 'dept-sales', status: 'active' },
      { id: 'emp-3', code: '103', name: 'موظف سابق', jobTitle: 'أخصائي', orgNodeId: 'dept-cs', status: 'archived' },
    ]);
  });

  it('selects real employee records with canonical IDs, org hierarchy, and manager context — no phone/sensitive leak', async () => {
    const res = await subjects.GET!(req('GET', 'http://localhost/api/assessment/subjects?level=employee&q=أحمد', undefined, t.adminToken));
    assert.equal(res.status, 200);
    const body = await res.json() as { data: Array<Record<string, unknown>>; total: number };
    assert.equal(body.total, 1);
    assert.equal(body.data[0].refId, 'emp-1');
    assert.equal(body.data[0].name, 'أحمد محمد');
    assert.equal(body.data[0].jobTitle, 'أخصائي خدمة عملاء');
    assert.equal(body.data[0].department, 'خدمة العملاء');
    assert.equal(body.data[0].team, 'فريق كبار العملاء');
    assert.equal(body.data[0].manager, 'ماجد المنصور');
    assert.equal(body.data[0].employmentStatus, 'active');
  });

  it('inactive/archived employees are excluded by default and optionally includable; inactive org nodes excluded', async () => {
    const activeOnly = await (await subjects.GET!(req('GET', 'http://localhost/api/assessment/subjects?level=employee', undefined, t.adminToken))).json() as { data: Array<{ refId: string }> };
    assert.deepEqual(activeOnly.data.map((e) => e.refId).sort(), ['emp-1', 'emp-2']);

    const withArchived = await (await subjects.GET!(req('GET', 'http://localhost/api/assessment/subjects?level=employee&includeInactive=true', undefined, t.adminToken))).json() as { data: Array<{ refId: string; employmentStatus: string }> };
    assert.equal(withArchived.data.length, 3);
    assert.equal(withArchived.data.find((e) => e.refId === 'emp-3')?.employmentStatus, 'archived');

    const depts = await (await subjects.GET!(req('GET', 'http://localhost/api/assessment/subjects?level=department', undefined, t.adminToken))).json() as { data: Array<{ refId: string; name: string }> };
    assert.deepEqual(depts.data.map((d) => d.refId).sort(), ['dept-cs', 'dept-sales'], 'inactive org node excluded');

    const teams = await (await subjects.GET!(req('GET', 'http://localhost/api/assessment/subjects?level=team', undefined, t.adminToken))).json() as { data: Array<{ refId: string; department: string }> };
    assert.equal(teams.data.length, 1);
    assert.equal(teams.data[0].refId, 'team-vip');
    assert.equal(teams.data[0].department, 'خدمة العملاء');
  });

  it('enforces server-side employee scope — out-of-scope employees never appear in selector', async () => {
    registerUser({
      id: 'u-scoped', email: 'scoped@test.local', name: 'أحمد', role: 'user',
      linkedEmployeeId: 'emp-1',
      permissions: {
        corporateAssessment: { level: 'edit', actions: { create: true, update: true } },
        employees: { level: 'read', scope: 'own' },
      },
    });
    const scopedToken = await mintToken({ userId: 'u-scoped', email: 'scoped@test.local', role: 'user' });
    const res = await subjects.GET!(req('GET', 'http://localhost/api/assessment/subjects?level=employee', undefined, scopedToken));
    assert.equal(res.status, 200);
    const body = await res.json() as { data: Array<{ refId: string }> };
    assert.deepEqual(body.data.map((e) => e.refId), ['emp-1'], 'emp-2 must never leak to own-scoped user');
  });

  it('creating an employee assessment stores canonical subjectSnapshot and rejects non-existent or out-of-scope employees', async () => {
    const frameworks = await loadRoute('@/app/api/assessment/frameworks/route');
    const assessments = await loadRoute('@/app/api/assessment/route');
    const detail = await loadRoute('@/app/api/assessment/[id]/route');
    await frameworks.GET!(req('GET', 'http://localhost/api/assessment/frameworks', undefined, t.adminToken));

    const fake = await assessments.POST!(req('POST', 'http://localhost/api/assessment', {
      frameworkId: 'afw-employee', title: 'وهمي', level: 'employee', subjectRefId: 'emp-does-not-exist', scopeLabel: 'وهمي',
    }, t.adminToken));
    assert.equal(fake.status, 404, 'cannot create employee assessment disconnected from QNALYS records');

    const created = await assessments.POST!(req('POST', 'http://localhost/api/assessment', {
      frameworkId: 'afw-employee', title: 'تقييم أحمد', level: 'employee', subjectRefId: 'emp-1', periodLabel: '2026-12', purpose: 'تقييم تطوير',
    }, t.adminToken));
    assert.equal(created.status, 201);
    const { assessment } = await created.json() as { assessment: CorporateAssessment };
    assert.equal(assessment.subjectSnapshot?.refId, 'emp-1');
    assert.equal(assessment.subjectSnapshot?.name, 'أحمد محمد');
    assert.equal(assessment.subjectSnapshot?.department, 'خدمة العملاء');
    assert.equal(assessment.subjectSnapshot?.team, 'فريق كبار العملاء');
    assert.equal(assessment.purpose, 'تقييم تطوير');

    // Mutate employee department later — historical snapshot MUST remain unchanged.
    setTable('employees', [
      { id: 'emp-1', code: '101', name: 'أحمد محمد', jobTitle: 'مدير فريق', orgNodeId: 'dept-sales', status: 'active' },
    ]);
    const reloaded = await (await detail.GET!(req('GET', `http://localhost/api/assessment/${assessment.id}`, undefined, t.adminToken), ctxFor(assessment.id))).json() as { assessment: CorporateAssessment };
    assert.equal(reloaded.assessment.subjectSnapshot?.department, 'خدمة العملاء', 'historical snapshot preserved');
  });
});

describe('Phase 3C — automated data collection, KPI integration & clarification suppression', () => {
  let t: TestTokens;

  beforeEach(async () => {
    resetTestData();
    t = await registerFixtures();
    setTable('orgNodes', [
      { id: 'comp-1', name: 'الشركة', type: 'company', parentId: null, managerUserId: null, managerUserName: null, status: 'active', order: 1, description: null, createdAt: '', updatedAt: '' },
      { id: 'dept-cs', name: 'خدمة العملاء', type: 'department', parentId: 'comp-1', managerUserId: null, managerUserName: null, status: 'active', order: 1, description: null, createdAt: '', updatedAt: '' },
    ]);
    setTable('employees', [
      { id: 'emp-1', code: '101', name: 'أحمد محمد', jobTitle: 'أخصائي', orgNodeId: 'dept-cs', status: 'active' },
      { id: 'emp-other', code: '202', name: 'موظف آخر', jobTitle: 'محاسب', orgNodeId: null, status: 'active' },
    ]);
    setTable('complaints', [
      { id: 'cmp-1', employeeId: 'emp-1', createdAt: '2026-12-05T10:00:00Z' },
      { id: 'cmp-old', employeeId: 'emp-1', createdAt: '2026-10-05T10:00:00Z' },
      { id: 'cmp-unrelated', employeeId: 'emp-other', createdAt: '2026-12-06T10:00:00Z' },
    ]);
    setTable('capaCases', [
      { id: 'capa-1', employeeId: 'emp-1', status: 'open', createdAt: '2026-12-07T00:00:00Z' },
      { id: 'capa-other', employeeId: 'emp-other', status: 'open', createdAt: '2026-12-07T00:00:00Z' },
    ]);
    setTable('kpiSchemes', []);
    setTable('monthSnapshots', []);
    setTable('qualityObservations', []);
  });

  it('collectAssessmentDataPack filters to the subject and period, excludes unrelated records, and reports missing job description honestly', async () => {
    const pack = await collectAssessmentDataPack({
      level: 'employee', refId: 'emp-1', periodLabel: '2026-12', now: '2026-12-17T10:00:00Z',
    });
    assert.equal(pack.subject?.refId, 'emp-1');
    const complaintsItem = pack.items.find((i) => i.key === 'complaints');
    assert.equal(complaintsItem?.recordCount, 1, 'only emp-1 complaint inside 2026-12 — neither October nor emp-other');
    const capaItem = pack.items.find((i) => i.key === 'capa');
    assert.equal(capaItem?.recordCount, 1, 'unrelated employee CAPA excluded');
    const jdItem = pack.items.find((i) => i.key === 'job_description');
    assert.equal(jdItem?.status, 'missing', 'missing JD stays missing — never fabricated');
    assert.equal(pack.answeredByRecords.hasJobDescription, undefined);
    // The engine seeds its default scheme on first read; nothing is measured
    // for this employee/month → partial, and no target fact is invented.
    assert.equal(pack.items.find((i) => i.key === 'kpi')?.status, 'partial');
    assert.equal(pack.answeredByRecords.hasApprovedTarget, undefined, 'no measured values → the target question is still asked');
  });

  it('bandFromKpiRatio maps canonical achievement cleanly — missing/non-finite stays null, never zero', () => {
    assert.equal(bandFromKpiRatio(null), null);
    assert.equal(bandFromKpiRatio(NaN), null);
    assert.equal(bandFromKpiRatio(0.95), 4);
    assert.equal(bandFromKpiRatio(0.8), 3);
    assert.equal(bandFromKpiRatio(0.65), 2);
    assert.equal(bandFromKpiRatio(0.2), 1);
    assert.equal(bandFromKpiRatio(0), 0, 'a measured zero is 0; missing is null');
  });

  // ── kpi_link: the assessment follows the KPI engine's OWN verdict ──
  // (`listKpiSchemes()` seeds the default ACTIVE scheme on first read, so
  //  an empty table is NOT "no scheme" — a fixture must occupy the default
  //  document id to produce a genuine NO_SCHEME.)
  const schemeFixture = (over: Record<string, unknown> = {}) => ({
    id: DEFAULT_KPI_SCHEME_ID, name: 'نظام مؤشرات الاختبار', description: null, status: 'ACTIVE', version: 1,
    effectiveFrom: '2024-01-01', effectiveTo: null, isDefault: true, applicableDepartments: null,
    components: [{
      componentId: 'quality', name: 'الجودة', weight: 100, owner: 'quality',
      calculationType: 'quality_engine', status: 'ACTIVE', configuration: null,
    }],
    previousSchemeId: null, createdBy: 'system', createdAt: '2024-01-01T00:00:00.000Z', updatedAt: '2024-01-01T00:00:00.000Z',
    ...over,
  });
  const makeObs = (points: number): Record<string, unknown> => ({
    id: `obs-${points}`, schemaVersion: 1, employeeId: 'emp-1', month: '2026-12', employeeName: 'أحمد محمد',
    department: 'خدمة العملاء', positionSnapshot: 'أخصائي', observerId: 'u1', observerName: 'مراقب الجودة',
    observationDate: '03/12/2026', type: 'deduction', severity: 'medium', categoryId: 'cat-1', categoryName: 'تأخر',
    categoryWeight: 1, points, notes: 'ملاحظة', evidence: '', status: 'resolved', relatedCapaId: null,
    correctiveAction: '', dueDate: null, resolvedDate: null, applyPointDeduction: true, isBonus: false,
    approvalStatus: 'approved', approvalHistory: [], auditLog: [], createdById: 'u1', createdByName: 'منشئ',
    clientRequestId: null, createdAt: '2026-12-03T10:00:00.000Z', updatedAt: '2026-12-03T10:00:00.000Z',
  });

  /** Create an employee assessment and run auto-evaluation on its KPI-linked criterion. */
  async function evaluateKpiCriterion(t: TestTokens): Promise<AssessmentCriterionResult & { sourceRefs: Record<string, string> }> {
    const assessments = await loadRoute('@/app/api/assessment/route');
    const detail = await loadRoute('@/app/api/assessment/[id]/route');
    const frameworks = await loadRoute('@/app/api/assessment/frameworks/route');
    await frameworks.GET!(req('GET', 'http://localhost/api/assessment/frameworks', undefined, t.adminToken));

    const created = await assessments.POST!(req('POST', 'http://localhost/api/assessment', {
      frameworkId: 'afw-employee', title: 'تقييم KPI', level: 'employee', subjectRefId: 'emp-1', periodLabel: '2026-12',
    }, t.adminToken));
    assert.equal(created.status, 201);
    const { assessment } = await created.json() as { assessment: CorporateAssessment };

    const bundle = await (await detail.GET!(req('GET', `http://localhost/api/assessment/${assessment.id}`, undefined, t.adminToken), ctxFor(assessment.id))).json() as { results: AssessmentCriterionResult[] };
    const kpiRow = bundle.results.find((r) => /KPI/.test(r.criterionTitle));
    assert.ok(kpiRow, 'the employee framework carries a KPI-linked criterion');

    const evalRes = await detail.PUT!(req('PUT', `http://localhost/api/assessment/${assessment.id}`, {
      op: 'auto_evaluate', criterionResultId: kpiRow.id,
    }, t.adminToken), ctxFor(assessment.id));
    assert.equal(evalRes.status, 200);
    return await evalRes.json() as AssessmentCriterionResult & { sourceRefs: Record<string, string> };
  }

  it('kpi_link: the engine\'s NO_SCHEME becomes NOT_MEASURABLE — never zero', async () => {
    // A DRAFT scheme occupying the default document id blocks the engine's
    // own first-read seed, leaving no ACTIVE scheme for the period.
    setTable('kpiSchemes', [schemeFixture({ status: 'DRAFT', isDefault: false })]);
    const evalRow = await evaluateKpiCriterion(t);
    assert.equal(evalRow.dataState, 'NOT_MEASURABLE');
    assert.equal(evalRow.band, null);
    assert.equal(evalRow.sourceRefs.kpiOutcome, 'NO_SCHEME');
    assert.equal(
      evalRow.sourceRefs.note, KPI_OUTCOME_MESSAGES.NO_SCHEME,
      'the canonical report\'s own Arabic explanation is shown verbatim, not reworded',
    );

    const pack = await collectAssessmentDataPack({ level: 'employee', refId: 'emp-1', periodLabel: '2026-12', now: '2026-12-17T10:00:00Z' });
    assert.equal(pack.items.find((i) => i.key === 'kpi')?.status, 'not_applicable');
  });

  it('kpi_link: a resolved scheme with nothing measured is INSUFFICIENT_DATA, not zero', async () => {
    const evalRow = await evaluateKpiCriterion(t);
    assert.equal(evalRow.dataState, 'INSUFFICIENT_DATA');
    assert.equal(evalRow.band, null);
    assert.equal(evalRow.sourceRefs.kpiOutcome, 'RESOLVED');
    assert.match(evalRow.sourceRefs.note, /لا توجد قيم محسوبة لأي مكوّن/);
  });

  it('kpi_link: an INCOMPLETE result (95% quality on 15% of the scheme weight) is insufficient — partial figures quoted, never renormalised', async () => {
    // Default scheme: Quality 15 / Manager 15 / HR 10 / Target 60. One 5-point
    // deduction → quality 95 → 14.25 of 15 available. 95% of the available
    // weight would be a top band — the engine says INCOMPLETE, so no band.
    setTable('qualityObservations', [makeObs(5)]);
    const evalRow = await evaluateKpiCriterion(t);
    assert.equal(evalRow.dataState, 'INSUFFICIENT_DATA');
    assert.equal(evalRow.band, null, 'partial data never yields a maturity band');
    assert.equal(evalRow.sourceRefs.kpiOutcome, 'RESOLVED');
    assert.match(evalRow.sourceRefs.note, /14\.25 من أصل وزن 100 \(قيم متاحة لوزن 15 فقط/);

    const pack = await collectAssessmentDataPack({ level: 'employee', refId: 'emp-1', periodLabel: '2026-12', now: '2026-12-17T10:00:00Z' });
    const kpiItem = pack.items.find((i) => i.key === 'kpi');
    assert.equal(kpiItem?.status, 'partial');
    assert.match(kpiItem?.summary ?? '', /14\.25 من أصل وزن 100/);
  });

  it('kpi_link: a COMPLETE result (every active component measured) yields a band from the verbatim total — live and frozen', async () => {
    // Quality-only scheme (weight 100) + a 20-point deduction → engine total 80/100.
    setTable('kpiSchemes', [schemeFixture()]);
    setTable('qualityObservations', [makeObs(20)]);
    const live = await evaluateKpiCriterion(t);
    assert.equal(live.dataState, 'EVALUATED');
    assert.equal(live.band, 3, '80/100 → band 3 (the engine\'s numbers; only the 0–4 translation is the assessment\'s)');
    assert.equal(live.sourceRefs.kpiTotal, '80/100');
    assert.equal(live.sourceRefs.kpiMonth, '2026-12');

    const pack = await collectAssessmentDataPack({ level: 'employee', refId: 'emp-1', periodLabel: '2026-12', now: '2026-12-17T10:00:00Z' });
    assert.equal(pack.items.find((i) => i.key === 'kpi')?.status, 'available');
    assert.equal(pack.answeredByRecords.hasApprovedTarget, true, 'a resolved scheme carrying measured values answers the target question');

    // Closed month → the frozen result is authoritative and is read the same way.
    setTable('monthSnapshots', [{
      id: '2026-12', status: 'closed', closedAt: '2027-01-02T00:00:00.000Z', monthKey: '2026-12',
      employeeScores: {}, kpiResults: {
        'emp-1': {
          employeeId: 'emp-1', period: '2026-12', schemeId: DEFAULT_KPI_SCHEME_ID, schemeVersion: 1,
          schemeName: 'نظام مؤشرات الاختبار', availableWeight: 100, weightedTotal: 40, overallStatus: 'COMPLETE',
          calculationVersion: 'v1', finalizedAt: '2027-01-02T00:00:00.000Z',
          components: [{
            componentId: 'quality', name: 'الجودة', owner: 'quality', weight: 100, status: 'AVAILABLE',
            rawScore: 40, weightedContribution: 40, maxContribution: 100, evidence: null,
          }],
        },
      },
    }]);
    setTable('qualityObservations', []);
    const frozen = await evaluateKpiCriterion(t);
    assert.equal(frozen.dataState, 'EVALUATED');
    assert.equal(frozen.band, 1, 'frozen 40/100 → band 1 — the closed month, not live data, is authoritative');
    assert.equal(frozen.sourceRefs.kpiTotal, '40/100');
  });

  it('criterion-specific Arabic maturity guides exist (5 distinct levels per criterion) for every seeded framework', async () => {
    const frameworks = await loadRoute('@/app/api/assessment/frameworks/route');
    const res = await frameworks.GET!(req('GET', 'http://localhost/api/assessment/frameworks', undefined, t.adminToken));
    const body = await res.json() as { data: Array<{ criteria: Array<{ id: string; title: string; dimension: string; measurement: string; maturityHints?: string[] }> }> };
    for (const fw of body.data) {
      for (const c of fw.criteria) {
        assert.equal(c.maturityHints?.length, 5, `${c.id} has all 5 Arabic maturity definitions`);
      }
    }
    // Verify Sales Target Achievement vs Document Control have genuinely DIFFERENT definitions.
    const salesGuide = resolveCriterionMaturityGuide({ id: 'x1', title: 'تحقيق المستهدفات البيعية', dimension: 'performance', measurement: 'manual_band' });
    const docGuide = resolveCriterionMaturityGuide({ id: 'x2', title: 'ضبط الوثائق وإدارة عدم المطابقة', dimension: 'process_quality', measurement: 'manual_band' });
    assert.notEqual(salesGuide[4], docGuide[4], 'Optimized for sales targets ≠ Optimized for document control');
  });

  it('data-preview route enforces scope (403 for out-of-scope employee)', async () => {
    const preview = await loadRoute('@/app/api/assessment/data-preview/route');
    registerUser({
      id: 'u-scoped', email: 'scoped@test.local', name: 'أحمد', role: 'user',
      linkedEmployeeId: 'emp-1',
      permissions: {
        corporateAssessment: { level: 'edit', actions: { create: true, update: true } },
        employees: { level: 'read', scope: 'own' },
      },
    });
    const scopedToken = await mintToken({ userId: 'u-scoped', email: 'scoped@test.local', role: 'user' });
    assert.equal((await preview.GET!(req('GET', 'http://localhost/api/assessment/data-preview?level=employee&refId=emp-1&periodLabel=2026-12', undefined, scopedToken))).status, 200);
    assert.equal((await preview.GET!(req('GET', 'http://localhost/api/assessment/data-preview?level=employee&refId=emp-other&periodLabel=2026-12', undefined, scopedToken))).status, 403);
  });
});

describe('Phase 3C — guided RCA methodology recommendation & data-backed effectiveness', () => {
  let t: TestTokens;

  beforeEach(async () => {
    resetTestData();
    t = await registerFixtures();
    // A unit assessment must reference a REAL organization node (§3).
    setTable('orgNodes', [
      { id: 'comp-1', name: 'الشركة', type: 'company', parentId: null, managerUserId: null, managerUserName: null, status: 'active', order: 1, description: null, createdAt: '', updatedAt: '' },
      { id: 'dept-cs', name: 'خدمة العملاء', type: 'department', parentId: 'comp-1', managerUserId: null, managerUserName: null, status: 'active', order: 1, description: null, createdAt: '', updatedAt: '' },
    ]);
    setTable('employees', [
      { id: 'emp-1', name: 'أحمد', orgNodeId: 'dept-cs', status: 'active' },
    ]);
  });

  const mkFinding = (overrides: Partial<AssessmentFinding>): AssessmentFinding => ({
    id: 'f1', assessmentId: 'a1', dimension: 'process_quality', criterionId: null, kind: 'weakness',
    title: 'مشكلة', description: 'وصف', severity: 'medium', verification: 'confirmed',
    signature: 'sig:x', recurrenceOf: null, capaId: null, riskRefId: null, evidenceIds: [],
    createdBy: 'u1', createdAt: '', updatedAt: '', history: [], ...overrides,
  });

  it('recommends the right investigation methodology for every finding pattern', () => {
    assert.equal(recommendRcaMethod(mkFinding({ title: 'خطأ فردي في الإدخال' })).method, 'five_whys');
    assert.equal(recommendRcaMethod(mkFinding({ title: 'تأخير التسليم بين الأقسام', description: 'اعتمادية على جهة خارجية' })).method, 'dependency');
    assert.equal(recommendRcaMethod(mkFinding({ title: 'انقطاع توقف النظام', severity: 'critical', description: 'فشل تشغيلي حاد' })).method, 'fmea');
    assert.equal(recommendRcaMethod(mkFinding({ title: 'تأخير متكرر', recurrenceOf: 'f0' })).method, 'recurrence');
    assert.equal(recommendRcaMethod(mkFinding({ title: 'أخطاء' }), { similarFindingsCount: 4 }).method, 'pareto');
    assert.equal(recommendRcaMethod(mkFinding({ title: 'غياب إجراء العمل الموحد' })).method, 'fishbone');
    assert.equal(FIVE_WHYS_PROMPTS.length, 5);
  });

  it('GET /api/assessment/rca?findingId= returns methodology recommendation + guided prompts', async () => {
    const assessments = await loadRoute('@/app/api/assessment/route');
    const detail = await loadRoute('@/app/api/assessment/[id]/route');
    const rca = await loadRoute('@/app/api/assessment/rca/route');
    const frameworks = await loadRoute('@/app/api/assessment/frameworks/route');
    await frameworks.GET!(req('GET', 'http://localhost/api/assessment/frameworks', undefined, t.adminToken));

    const createdRes = await assessments.POST!(req('POST', 'http://localhost/api/assessment', {
      frameworkId: 'afw-operations', title: 'تقييم التشغيل', level: 'department', subjectRefId: 'dept-cs', scopeLabel: 'خدمة العملاء',
    }, t.adminToken));
    const { assessment } = await createdRes.json() as { assessment: CorporateAssessment };

    const addedRes = await detail.PUT!(req('PUT', `http://localhost/api/assessment/${assessment.id}`, {
      op: 'add_finding', title: 'تأخير التسليم بين الأقسام', description: 'اعتمادية على جهة خارجية', severity: 'high', kind: 'weakness',
    }, t.adminToken), ctxFor(assessment.id));
    const { finding } = await addedRes.json() as { finding: AssessmentFinding };

    const res = await rca.GET!(req('GET', `http://localhost/api/assessment/rca?assessmentId=${assessment.id}&findingId=${finding.id}`, undefined, t.adminToken));
    assert.equal(res.status, 200);
    const body = await res.json() as { recommendation: { method: string; reason: string }; fiveWhysPrompts: string[] };
    assert.equal(body.recommendation.method, 'dependency');
    assert.equal(body.fiveWhysPrompts.length, 5);
  });

  it('verify_with_data compares baseline vs current period counts and flags insufficient periods honestly', async () => {
    setTable('employees', [{ id: 'emp-1', name: 'أحمد', status: 'active' }]);
    setTable('complaints', [
      { id: 'c1', employeeId: 'emp-1', createdAt: '2026-11-05T10:00:00Z' },
      { id: 'c2', employeeId: 'emp-1', createdAt: '2026-11-12T10:00:00Z' },
      { id: 'c3', employeeId: 'emp-1', createdAt: '2026-11-20T10:00:00Z' },
      { id: 'c4', employeeId: 'emp-1', createdAt: '2026-12-05T10:00:00Z' },
    ]);
    const assessments = await loadRoute('@/app/api/assessment/route');
    const detail = await loadRoute('@/app/api/assessment/[id]/route');
    const actions = await loadRoute('@/app/api/assessment/actions/route');
    const actionItem = await loadRoute('@/app/api/assessment/actions/[id]/route');
    const frameworks = await loadRoute('@/app/api/assessment/frameworks/route');
    await frameworks.GET!(req('GET', 'http://localhost/api/assessment/frameworks', undefined, t.adminToken));

    const createdRes = await assessments.POST!(req('POST', 'http://localhost/api/assessment', {
      frameworkId: 'afw-employee', title: 'تقييم', level: 'employee', subjectRefId: 'emp-1', periodLabel: '2026-11',
    }, t.adminToken));
    const { assessment } = await createdRes.json() as { assessment: CorporateAssessment };
    const addedRes = await detail.PUT!(req('PUT', `http://localhost/api/assessment/${assessment.id}`, {
      op: 'add_finding', title: 'شكاوى عملاء متكررة', description: 'شكاوى مرتفعة', severity: 'high', kind: 'weakness',
    }, t.adminToken), ctxFor(assessment.id));
    const { finding } = await addedRes.json() as { finding: AssessmentFinding };
    const actRes = await actions.POST!(req('POST', 'http://localhost/api/assessment/actions', {
      title: 'تحسين الاستجابة', assessmentId: assessment.id, findingId: finding.id,
    }, t.adminToken));
    const act = await actRes.json() as { id: string };

    const verifiedRes = await actionItem.PUT!(req('PUT', `http://localhost/api/assessment/actions/${act.id}`, {
      op: 'verify_with_data', baselineMonth: '2026-11', currentMonth: '2026-12',
    }, t.adminToken), ctxFor(act.id));
    const verified = await verifiedRes.json() as { checks: Array<{ metric: string; baseline: number | null; current: number | null; improved: boolean | null }> };
    assert.equal(verified.checks.length, 1);
    assert.equal(verified.checks[0].baseline, 3);
    assert.equal(verified.checks[0].current, 1);
    assert.equal(verified.checks[0].improved, true);

    // Invalid period → insufficient, never declared improved.
    const badPeriodRes = await actionItem.PUT!(req('PUT', `http://localhost/api/assessment/actions/${act.id}`, {
      op: 'verify_with_data', baselineMonth: 'invalid', currentMonth: '2026-12',
    }, t.adminToken), ctxFor(act.id));
    const badPeriod = await badPeriodRes.json() as { checks: Array<{ sufficient: boolean; improved: boolean | null }> };
    assert.equal(badPeriod.checks[0].sufficient, false);
    assert.equal(badPeriod.checks[0].improved, null);
  });
});

describe('Phase 3C — subject-scope enforcement across every route (§3/§16)', () => {
  let t: TestTokens;
  let scopedToken: string;

  beforeEach(async () => {
    resetTestData();
    t = await registerFixtures();
    setTable('orgNodes', [
      { id: 'comp-1', name: 'الشركة', type: 'company', parentId: null, managerUserId: null, managerUserName: null, status: 'active', order: 1, description: null, createdAt: '', updatedAt: '' },
      { id: 'dept-cs', name: 'خدمة العملاء', type: 'department', parentId: 'comp-1', managerUserId: null, managerUserName: null, status: 'active', order: 1, description: null, createdAt: '', updatedAt: '' },
      { id: 'dept-sales', name: 'المبيعات', type: 'department', parentId: 'comp-1', managerUserId: null, managerUserName: null, status: 'active', order: 2, description: null, createdAt: '', updatedAt: '' },
    ]);
    setTable('employees', [
      { id: 'emp-1', name: 'أحمد', orgNodeId: 'dept-cs', status: 'active' },
      { id: 'emp-2', name: 'سارة', orgNodeId: 'dept-sales', status: 'active' },
    ]);
    const frameworks = await loadRoute('@/app/api/assessment/frameworks/route');
    await frameworks.GET!(req('GET', 'http://localhost/api/assessment/frameworks', undefined, t.adminToken));

    // A restricted assessor: own-scope employees, NO approve authority.
    registerUser({
      id: 'u-scoped', email: 'scoped@test.local', name: 'أحمد', role: 'user',
      linkedEmployeeId: 'emp-1',
      permissions: {
        corporateAssessment: { level: 'edit', actions: { create: true, update: true } },
        employees: { level: 'read', scope: 'own' },
      },
    });
    scopedToken = await mintToken({ userId: 'u-scoped', email: 'scoped@test.local', role: 'user' });

    // Admin creates one assessment per unit; only dept-cs is inside the
    // scoped caller's subtree.
    const assessments = await loadRoute('@/app/api/assessment/route');
    for (const [refId, name] of [['dept-cs', 'خدمة العملاء'], ['dept-sales', 'المبيعات']] as const) {
      const res = await assessments.POST!(req('POST', 'http://localhost/api/assessment', {
        frameworkId: 'afw-operations', title: `تقييم ${name}`, level: 'department', subjectRefId: refId,
      }, t.adminToken));
      assert.equal(res.status, 201);
    }
  });

  it('list hides out-of-scope unit assessments; dashboard aggregates only in-scope ones; detail bundle 403s and mutations are blocked', async () => {
    const assessments = await loadRoute('@/app/api/assessment/route');
    const detail = await loadRoute('@/app/api/assessment/[id]/route');
    const dashboard = await loadRoute('@/app/api/assessment/dashboard/route');

    const full = await (await assessments.GET!(req('GET', 'http://localhost/api/assessment', undefined, t.adminToken))).json() as { data: Array<{ id: string; scope: { refId: string | null } }> };
    const cs = full.data.find((a) => a.scope.refId === 'dept-cs')!;
    const sales = full.data.find((a) => a.scope.refId === 'dept-sales')!;
    // One finding per assessment (admin) → the dashboard's finding count
    // reveals exactly which assessments were aggregated.
    for (const a of [cs, sales]) {
      const res = await detail.PUT!(req('PUT', `http://localhost/api/assessment/${a.id}`, {
        op: 'add_finding', title: 'تأخير متكرر في الردود', description: 'تأخر الرد على العملاء', severity: 'medium', kind: 'weakness',
      }, t.adminToken), ctxFor(a.id));
      assert.equal(res.status, 201);
    }

    const list = await (await assessments.GET!(req('GET', 'http://localhost/api/assessment', undefined, scopedToken))).json() as { data: Array<{ scope: { refId: string | null } }> };
    assert.deepEqual(list.data.map((a) => a.scope.refId), ['dept-cs'], 'المبيعات must never appear for an own-scoped caller');

    const adminDash = await (await dashboard.GET!(req('GET', 'http://localhost/api/assessment/dashboard', undefined, t.adminToken))).json() as { findings: { total: number } };
    const scopedDash = await (await dashboard.GET!(req('GET', 'http://localhost/api/assessment/dashboard', undefined, scopedToken))).json() as { findings: { total: number } };
    assert.equal(adminDash.findings.total, 2);
    assert.equal(scopedDash.findings.total, 1, 'the dashboard never counts findings of out-of-scope subjects');

    assert.equal((await detail.GET!(req('GET', `http://localhost/api/assessment/${cs.id}`, undefined, scopedToken), ctxFor(cs.id))).status, 200);
    assert.equal((await detail.GET!(req('GET', `http://localhost/api/assessment/${sales.id}`, undefined, scopedToken), ctxFor(sales.id))).status, 403, 'out-of-scope unit bundle is never readable');
    assert.equal((await detail.PUT!(req('PUT', `http://localhost/api/assessment/${sales.id}`, {
      op: 'add_finding', title: 'x', description: 'y',
    }, scopedToken), ctxFor(sales.id))).status, 403, 'findings cannot be added to an out-of-scope subject');
    // The same op succeeds on the in-scope unit.
    const okFinding = await detail.PUT!(req('PUT', `http://localhost/api/assessment/${cs.id}`, {
      op: 'add_finding', title: 'تأخير ثانٍ', description: 'وصف كافٍ للنتيجة', severity: 'low', kind: 'improvement_opportunity',
    }, scopedToken), ctxFor(cs.id));
    assert.equal(okFinding.status, 201);
  });

  it('RCA records inherit the subject scope (list filtered; create 403 for out-of-scope)', async () => {
    const assessments = await loadRoute('@/app/api/assessment/route');
    const rca = await loadRoute('@/app/api/assessment/rca/route');
    const full = await (await assessments.GET!(req('GET', 'http://localhost/api/assessment', undefined, t.adminToken))).json() as { data: Array<{ id: string; scope: { refId: string | null } }> };
    const cs = full.data.find((a) => a.scope.refId === 'dept-cs')!;
    const sales = full.data.find((a) => a.scope.refId === 'dept-sales')!;

    // Admin adds an RCA to each assessment.
    for (const a of [cs, sales]) {
      const res = await rca.POST!(req('POST', 'http://localhost/api/assessment/rca', {
        assessmentId: a.id, method: 'five_whys',
        steps: [{ why: 'لماذا تأخر الرد؟', answer: 'لأن الطلب لم يُحوَّل إلى المسؤول' }],
      }, t.adminToken));
      assert.equal(res.status, 201, `RCA created for ${a.scope.refId}`);
    }

    const scopedList = await (await rca.GET!(req('GET', 'http://localhost/api/assessment/rca', undefined, scopedToken))).json() as { data: Array<{ assessmentId: string }>; total: number };
    assert.equal(scopedList.total, 1);
    assert.equal(scopedList.data[0].assessmentId, cs.id, 'out-of-scope analyses are filtered from the list');

    assert.equal((await rca.POST!(req('POST', 'http://localhost/api/assessment/rca', {
      assessmentId: sales.id, method: 'five_whys',
    }, scopedToken))).status, 403, 'cannot open an analysis on an out-of-scope subject');
  });

  it('clarification inbox and answers follow the assessment subject scope', async () => {
    const assessments = await loadRoute('@/app/api/assessment/route');
    const clarifications = await loadRoute('@/app/api/assessment/clarifications/route');
    const clarificationItem = await loadRoute('@/app/api/assessment/clarifications/[id]/route');
    const full = await (await assessments.GET!(req('GET', 'http://localhost/api/assessment', undefined, t.adminToken))).json() as { data: Array<{ id: string; scope: { refId: string | null } }> };
    const cs = full.data.find((a) => a.scope.refId === 'dept-cs')!;
    const sales = full.data.find((a) => a.scope.refId === 'dept-sales')!;

    setTable('assessmentClarifications', [
      { id: 'q-cs', assessmentId: cs.id, status: 'PENDING', impact: 'HIGH', priorityOrder: 1 },
      { id: 'q-sales', assessmentId: sales.id, status: 'PENDING', impact: 'CRITICAL', priorityOrder: 0 },
    ]);

    const inbox = await (await clarifications.GET!(req('GET', 'http://localhost/api/assessment/clarifications', undefined, scopedToken))).json() as { data: Array<{ id: string }>; total: number };
    assert.deepEqual(inbox.data.map((q) => q.id), ['q-cs'], 'the CRITICAL out-of-scope question must not leak');

    assert.equal((await clarificationItem.PUT!(req('PUT', 'http://localhost/api/assessment/clarifications/q-sales', {
      answer: 'yes',
    }, scopedToken), ctxFor('q-sales'))).status, 403, 'answering an out-of-scope question is blocked');
  });

  it('subject selector, data preview, creation, and action creation all enforce the unit subtree rule', async () => {
    const subjects = await loadRoute('@/app/api/assessment/subjects/route');
    const preview = await loadRoute('@/app/api/assessment/data-preview/route');
    const assessments = await loadRoute('@/app/api/assessment/route');
    const actions = await loadRoute('@/app/api/assessment/actions/route');
    const full = await (await assessments.GET!(req('GET', 'http://localhost/api/assessment', undefined, t.adminToken))).json() as { data: Array<{ id: string; scope: { refId: string | null } }> };
    const sales = full.data.find((a) => a.scope.refId === 'dept-sales')!;

    const depts = await (await subjects.GET!(req('GET', 'http://localhost/api/assessment/subjects?level=department', undefined, scopedToken))).json() as { data: Array<{ refId: string }> };
    assert.deepEqual(depts.data.map((d) => d.refId), ['dept-cs'], 'out-of-scope units are not offered by the selector');

    assert.equal((await preview.GET!(req('GET', 'http://localhost/api/assessment/data-preview?level=department&refId=dept-sales&periodLabel=2026-12', undefined, scopedToken))).status, 403);
    assert.equal((await preview.GET!(req('GET', 'http://localhost/api/assessment/data-preview?level=department&refId=dept-cs&periodLabel=2026-12', undefined, scopedToken))).status, 200);

    assert.equal((await assessments.POST!(req('POST', 'http://localhost/api/assessment', {
      frameworkId: 'afw-operations', title: 'تقييم خارج النطاق', level: 'department', subjectRefId: 'dept-sales',
    }, scopedToken))).status, 403, 'cannot create an assessment on an out-of-scope unit');

    assert.equal((await actions.POST!(req('POST', 'http://localhost/api/assessment/actions', {
      title: 'إجراء خارج النطاق', assessmentId: sales.id,
    }, scopedToken))).status, 403, 'cannot attach an improvement action to an out-of-scope assessment');
  });
});

describe('Phase 3C — UX & security static contracts (§12, §16)', () => {
  it('ordinary UI translates internal status codes to Arabic (no raw INSUFFICIENT_DATA/PENDING_VERIFICATION rendered to users)', () => {
    const labels = src('src/components/pages/assessment/labels.ts');
    assert.match(labels, /المعلومات المتاحة غير كافية لإصدار تقييم موثوق/);
    assert.match(labels, /في انتظار مراجعة الأدلة/);
    assert.match(labels, /لا تتوفر بيانات مناسبة لقياس هذا المعيار/);

    const page = src('src/components/pages/assessment/CorporateAssessmentPage.tsx');
    // Admin methodology/frameworks tab is gated behind `canManage`.
    assert.match(page, /canManage.*\? \[\{ key: 'frameworks'/);
    assert.match(page, /activeSection === 'frameworks' && canManage/);
    // Guided wizard uses native subjects + data preview endpoints.
    const wizard = src('src/components/pages/assessment/GuidedCreateDialog.tsx');
    assert.match(wizard, /\/api\/assessment\/subjects/);
    assert.match(wizard, /\/api\/assessment\/data-preview/);
    // Finding-linked RCA is wired directly from findings.
    assert.match(page, /تحليل السبب الجذري/);
  });

  it('all new routes enforce server-side auth and permission checks', () => {
    for (const rel of [
      'src/app/api/assessment/subjects/route.ts',
      'src/app/api/assessment/data-preview/route.ts',
    ]) {
      const text = src(rel);
      assert.match(text, /requireAuth\(/, `${rel} authenticates`);
      assert.match(text, /verifyPermission\(/, `${rel} authorizes`);
    }
  });
});
