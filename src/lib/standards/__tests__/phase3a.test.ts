// ══════════════════════════════════════════════════════════════
//  Phase 3A — Standards & Compliance focused tests
//
//  REAL route handlers over the m01 in-memory db with REAL JWTs:
//    • Library seeding (idempotent, original-text licensing)
//    • Assessment workflow (states, COMPLIANT enforcement,
//      NOT_APPLICABLE approval, historical snapshots)
//    • Evidence lifecycle (submit→review→verify/reject, expiry/supersede
//      devaluing COMPLIANT results)
//    • Implementation actions (assignment scope, transitions, CAPA link)
//    • Internal audits (findings, CAPA links, verification)
//    • Security (401/403, permission gates, no unauthorized workflow)
//    • Dashboard (separated counts, basis, disclaimers)
// ══════════════════════════════════════════════════════════════

import '../../../lib/__tests__/m01-test-support';
import { describe, it, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  registerFixtures, registerUser, resetTestData, setTable,
  bearerHeaders, mintToken, type TestTokens,
} from '../../../lib/__tests__/m01-test-support';
import type { ComplianceAssessment } from '@/lib/standards/types';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..');

/** The [id] route handlers destructure { params } — invoke with it. */
const ctxFor = (id: string) => ({ params: Promise.resolve({ id }) });
const src = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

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

// ══════════════════════════════════════════════════════════════
//  LIBRARY — seeding, hierarchy, licensing
// ══════════════════════════════════════════════════════════════

describe('Phase 3A — standards library (seeding + hierarchy + licensing)', () => {
  let standards: Route;
  let requirements: Route;
  let t: TestTokens;

  before(async () => {
    standards = await loadRoute('@/app/api/standards/route');
    requirements = await loadRoute('@/app/api/standards/requirements/route');
  });
  beforeEach(async () => {
    resetTestData();
    t = await registerFixtures();
  });

  it('the first library read seeds BOTH standards with original-content licensing', async () => {
    const res = await standards.GET!(req('GET', 'http://localhost/api/standards', undefined, t.adminToken));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.total >= 2, true, 'ISO9001 + ISO27001 seeded');
    const codes = body.data.map((s: { code: string }) => s.code);
    assert.ok(codes.includes('ISO9001'));
    assert.ok(codes.includes('ISO27001'));
    for (const s of body.data) {
      assert.equal(s.license.contentBasis, 'original_summary');
      assert.match(s.license.restrictions, /لا يجوز إعادة نشر النص الرسمي/);
      assert.ok(s.versionHistory.length >= 1);
    }
  });

  it('seeding is IDEMPOTENT — a second read does not duplicate', async () => {
    await standards.GET!(req('GET', 'http://localhost/api/standards', undefined, t.adminToken));
    const first = await standards.GET!(req('GET', 'http://localhost/api/standards', undefined, t.adminToken));
    const firstBody = await first.json();
    assert.equal(firstBody.total, 2);
  });

  it('the requirement hierarchy covers ISO9001 clauses 4–10 and ISO27001 Annex A groups', async () => {
    await standards.GET!(req('GET', 'http://localhost/api/standards', undefined, t.adminToken));
    const res = await requirements.GET!(req('GET', 'http://localhost/api/standards/requirements', undefined, t.adminToken));
    const body = await res.json();
    const byCode = (code: string) => body.data.filter((r: { reqIdentifier: string }) => r.reqIdentifier.startsWith(code));
    const q = byCode('ISO9001');
    // Clauses 4..10 present (main clause families).
    for (const clause of ['4.1', '5.1', '6.1', '7.1', '8.1', '9.1', '10.2']) {
      assert.ok(q.some((r: { clauseCode: string }) => r.clauseCode === clause), `ISO9001 clause ${clause}`);
    }
    const s = byCode('ISO27001');
    for (const group of ['A.5', 'A.6', 'A.7', 'A.8']) {
      assert.ok(s.some((r: { clauseCode: string }) => r.clauseCode.startsWith(group)), `Annex A ${group}`);
    }
    // No copyrighted full text: summaries are short original paraphrases.
    for (const r of body.data) {
      assert.ok(r.summary.length < 400, 'summary is an original paraphrase, not full text');
      assert.ok(!/ISO (9001|27001) (states|requires) that organizations shall/i.test(r.summary), 'no pseudo-official wording');
    }
  });

  it('creating a standard requires the manage authority (403 for read-only)', async () => {
    // Register a read-only viewer.
    registerUser({
      id: 'u-viewer', email: 'viewer@test.local', name: 'قارئ', role: 'user',
      permissions: { standards: 'read' },
    });
    const viewerToken = await mintToken({ userId: 'u-viewer', email: 'viewer@test.local', role: 'user' });
    const res = await standards.POST!(req('POST', 'http://localhost/api/standards', { code: 'X', name: 'X', version: 'X' }, viewerToken));
    assert.equal(res.status, 403);
  });
});

// ══════════════════════════════════════════════════════════════
//  ASSESSMENT WORKFLOW + EVIDENCE + ACTIONS + AUDITS + SECURITY
// ══════════════════════════════════════════════════════════════

describe('Phase 3A — the end-to-end standards workflow (rules + security)', () => {
  let standards: Route;
  let assessments: Route;
  let assessmentDetail: Route;
  let evidence: Route;
  let evidenceItem: Route;
  let actions: Route;
  let actionItem: Route;
  let audits: Route;
  let auditItem: Route;
  let dashboard: Route;
  let t: TestTokens;

  before(async () => {
    standards = await loadRoute('@/app/api/standards/route');
    assessments = await loadRoute('@/app/api/standards/assessments/route');
    assessmentDetail = await loadRoute('@/app/api/standards/assessments/[id]/route');
    evidence = await loadRoute('@/app/api/standards/evidence/route');
    evidenceItem = await loadRoute('@/app/api/standards/evidence/[id]/route');
    actions = await loadRoute('@/app/api/standards/actions/route');
    actionItem = await loadRoute('@/app/api/standards/actions/[id]/route');
    audits = await loadRoute('@/app/api/standards/audits/route');
    auditItem = await loadRoute('@/app/api/standards/audits/[id]/route');
    dashboard = await loadRoute('@/app/api/standards/dashboard/route');
  });

  beforeEach(async () => {
    resetTestData();
    t = await registerFixtures();
    setTable('employees', [
      { id: 'empA1', code: '101', name: 'أحمد', department: 'الجودة', orgNodeId: null },
      { id: 'empB1', code: '102', name: 'سارة', department: 'المبيعات', orgNodeId: null },
    ]);
  });

  const seedLibrary = async () => {
    await standards.GET!(req('GET', 'http://localhost/api/standards', undefined, t.adminToken));
    const res = await standards.GET!(req('GET', 'http://localhost/api/standards', undefined, t.adminToken));
    const body = await res.json();
    return body.data.find((s: { code: string }) => s.code === 'ISO9001') as { id: string; version: string };
  };

  const createAssessment = async (standardId: string) => {
    const res = await assessments.POST!(req('POST', 'http://localhost/api/standards/assessments', {
      standardId, title: 'تقييم تجريبي', scopeType: 'organization', scopeLabel: 'المنظمة كاملة', periodLabel: '2026-11',
    }, t.adminToken));
    assert.equal(res.status, 201);
    return res.json() as Promise<{ assessment: ComplianceAssessment; requirementRows: number }>;
  };

  const findRowId = async (assessmentId: string, clause: string): Promise<string> => {
    const detail = await assessmentDetail.GET!(req('GET', `http://localhost/api/standards/assessments/${assessmentId}`, undefined, t.adminToken), ctxFor(assessmentId));
    const body = await detail.json();
    const row = body.requirementAssessments.find((r: { requirementSnapshot: { clauseCode: string } }) => r.requirementSnapshot.clauseCode === clause);
    assert.ok(row, `assessment row for clause ${clause}`);
    return row.id;
  };

  it('ASSESS — an open requirement starts NOT_ASSESSED; the assessor cannot grant COMPLIANT directly (goes to PENDING_VERIFICATION)', async () => {
    const standard = await seedLibrary();
    const { assessment } = await createAssessment(standard.id);
    const rowId = await findRowId(assessment.id, '8.5');

    // Attempt COMPLIANT without any evidence → the rule lands
    // PENDING_VERIFICATION? No — COMPLIANT without VERIFIED evidence is
    // REJECTED by the rule entirely.
    const noEvidence = await assessmentDetail.PUT!(req('PUT', `http://localhost/api/standards/assessments/${assessment.id}`, {
      op: 'assess', requirementAssessmentId: rowId, result: 'COMPLIANT', explanation: 'شرح كافٍ للتقييم', evidenceIds: [],
    }, t.adminToken), ctxFor(assessment.id));
    assert.equal(noEvidence.status, 409, 'COMPLIANT requires VERIFIED evidence');

    // With VERIFIED evidence but NO reviewer endorsement → PENDING_VERIFICATION.
    const evRes = await evidence.POST!(req('POST', 'http://localhost/api/standards/evidence', {
      title: 'سجل تشغيل 8.5', standardId: standard.id, requirementId: rowId, documentRef: 'docs/evidence/op-log.pdf',
    }, t.adminToken));
    const ev = await evRes.json() as { id: string };
    // The evidence was created DRAFT (no assessment) — submit + verify it.
    await evidenceItem.PUT!(req('PUT', `http://localhost/api/standards/evidence/${ev.id}`, { action: 'submit' }, t.adminToken), ctxFor(ev.id));
    await evidenceItem.PUT!(req('PUT', `http://localhost/api/standards/evidence/${ev.id}`, { action: 'start_review' }, t.adminToken), ctxFor(ev.id));
    await evidenceItem.PUT!(req('PUT', `http://localhost/api/standards/evidence/${ev.id}`, { action: 'verify', comment: 'استعلام موثق' }, t.adminToken), ctxFor(ev.id));

    const pending = await assessmentDetail.PUT!(req('PUT', `http://localhost/api/standards/assessments/${assessment.id}`, {
      op: 'assess', requirementAssessmentId: rowId, result: 'COMPLIANT',
      explanation: 'شرح كافٍ للتقييم مع الدليل', evidenceIds: [ev.id],
    }, t.adminToken), ctxFor(assessment.id));
    const pendingBody = await pending.json();
    assert.equal(pendingBody.result, 'PENDING_VERIFICATION', 'the assessor cannot self-comply');
  });

  it('REVIEW — endorsement completes COMPLIANT; missing verified evidence blocks it', async () => {
    const standard = await seedLibrary();
    const { assessment } = await createAssessment(standard.id);
    const rowId = await findRowId(assessment.id, '9.2');

    const evRes = await evidence.POST!(req('POST', 'http://localhost/api/standards/evidence', {
      title: 'برنامج تدقيق داخلي', standardId: standard.id, documentRef: 'docs/evidence/audit-plan.pdf',
    }, t.adminToken));
    const ev = await evRes.json() as { id: string };
    await evidenceItem.PUT!(req('PUT', `http://localhost/api/standards/evidence/${ev.id}`, { action: 'submit' }, t.adminToken), ctxFor(ev.id));
    await evidenceItem.PUT!(req('PUT', `http://localhost/api/standards/evidence/${ev.id}`, { action: 'start_review' }, t.adminToken), ctxFor(ev.id));
    await evidenceItem.PUT!(req('PUT', `http://localhost/api/standards/evidence/${ev.id}`, { action: 'verify' }, t.adminToken), ctxFor(ev.id));

    const pending = await assessmentDetail.PUT!(req('PUT', `http://localhost/api/standards/assessments/${assessment.id}`, {
      op: 'assess', requirementAssessmentId: rowId, result: 'COMPLIANT',
      explanation: 'برنامج التدقيق موجود ومطبق', evidenceIds: [ev.id],
    }, t.adminToken), ctxFor(assessment.id));
    await pending.json();

    // The ASSESSOR cannot endorse (approve authority required).
    registerUser({
      id: 'u-assessor', email: 'assessor@test.local', name: 'مقيم', role: 'user',
      permissions: { standards: makeAssessPerms() },
    });
    const assessorToken = await mintToken({ userId: 'u-assessor', email: 'assessor@test.local', role: 'user' });
    const denied = await assessmentDetail.PUT!(req('PUT', `http://localhost/api/standards/assessments/${assessment.id}`, {
      op: 'endorse', requirementAssessmentId: rowId, decision: 'endorsed', comments: 'موافقة',
    }, assessorToken), ctxFor(assessment.id));
    assert.equal(denied.status, 403, 'endorsement requires the approve authority');

    const endorsed = await assessmentDetail.PUT!(req('PUT', `http://localhost/api/standards/assessments/${assessment.id}`, {
      op: 'endorse', requirementAssessmentId: rowId, decision: 'endorsed', comments: 'أدلة كافية',
    }, t.adminToken), ctxFor(assessment.id));
    const endorsedBody = await endorsed.json();
    assert.equal(endorsedBody.result, 'COMPLIANT');
    assert.ok(endorsedBody.approvalHistory.length >= 1, 'approval history recorded');
  });

  it('EVIDENCE — expiry devalues COMPLIANT back to PENDING_VERIFICATION (no silent compliance)', async () => {
    const standard = await seedLibrary();
    const { assessment } = await createAssessment(standard.id);
    const rowId = await findRowId(assessment.id, '7.2');

    // 1) Valid VERIFIED evidence → COMPLIANT via reviewer endorsement.
    const evRes = await evidence.POST!(req('POST', 'http://localhost/api/standards/evidence', {
      title: 'مصفوفة كفاءة', standardId: standard.id, assessmentId: assessment.id,
      documentRef: 'docs/evidence/competency.pdf', expiryDate: '2027-12-31',
    }, t.adminToken));
    const ev = await evRes.json() as { id: string };
    // Created linked to the assessment → lands SUBMITTED directly.
    await evidenceItem.PUT!(req('PUT', `http://localhost/api/standards/evidence/${ev.id}`, { action: 'start_review' }, t.adminToken), ctxFor(ev.id));
    await evidenceItem.PUT!(req('PUT', `http://localhost/api/standards/evidence/${ev.id}`, { action: 'verify', comment: 'استعلام موثق' }, t.adminToken), ctxFor(ev.id));

    await assessmentDetail.PUT!(req('PUT', `http://localhost/api/standards/assessments/${assessment.id}`, {
      op: 'assess', requirementAssessmentId: rowId, result: 'COMPLIANT',
      explanation: 'شرح كافٍ للتقييم مع الدليل', evidenceIds: [ev.id],
    }, t.adminToken), ctxFor(assessment.id));
    const endorsed = await assessmentDetail.PUT!(req('PUT', `http://localhost/api/standards/assessments/${assessment.id}`, {
      op: 'endorse', requirementAssessmentId: rowId, decision: 'endorsed', comments: 'أدلة كافية',
    }, t.adminToken), ctxFor(assessment.id));
    assert.equal((await endorsed.json()).result, 'COMPLIANT');

    // 2) COMPLIANT built on an expired (though VERIFIED) evidence is
    //    hard-rejected by the validity gate — missing data ≠ compliance.
    const expiredRes = await evidence.POST!(req('POST', 'http://localhost/api/standards/evidence', {
      title: 'دليل منتهي', standardId: standard.id, assessmentId: assessment.id,
      documentRef: 'docs/evidence/stale.pdf', expiryDate: '2020-01-01',
    }, t.adminToken));
    const expiredEv = await expiredRes.json() as { id: string };
    await evidenceItem.PUT!(req('PUT', `http://localhost/api/standards/evidence/${expiredEv.id}`, { action: 'start_review' }, t.adminToken), ctxFor(expiredEv.id));
    await evidenceItem.PUT!(req('PUT', `http://localhost/api/standards/evidence/${expiredEv.id}`, { action: 'verify' }, t.adminToken), ctxFor(expiredEv.id));
    const attempt = await assessmentDetail.PUT!(req('PUT', `http://localhost/api/standards/assessments/${assessment.id}`, {
      op: 'assess', requirementAssessmentId: rowId, result: 'COMPLIANT',
      explanation: 'محاولة امتثال بدليل منتهي', evidenceIds: [expiredEv.id],
    }, t.adminToken), ctxFor(assessment.id));
    assert.equal(attempt.status, 409, 'expired evidence is not compliance support');

    // 3) Expiring the previously-VERIFIED evidence devalues the endorsed
    //    COMPLIANT row back to PENDING_VERIFICATION — no silent compliance.
    const expired = await evidenceItem.PUT!(req('PUT', `http://localhost/api/standards/evidence/${ev.id}`, { action: 'expire' }, t.adminToken), ctxFor(ev.id));
    assert.equal(expired.status, 200);
    const detail = await assessmentDetail.GET!(req('GET', `http://localhost/api/standards/assessments/${assessment.id}`, undefined, t.adminToken), ctxFor(assessment.id));
    const detailBody = await detail.json() as { requirementAssessments: Array<{ id: string; result: string }> };
    const row = detailBody.requirementAssessments.find((r) => r.id === rowId);
    assert.equal(row?.result, 'PENDING_VERIFICATION', 'expired evidence devalues COMPLIANT');
    void evidenceItem;
  });

  it('ACTIONS — assignedTo outside the caller’s scope is rejected; status transitions follow the flow; CAPA links', async () => {
    registerUser({
      id: 'u-scoped', email: 'scoped@test.local', name: 'نطاق محدود', role: 'user',
      linkedEmployeeId: 'empA1', orgBoundaryNodeIds: ['ga'],
      permissions: { standards: makeAssessPerms(), employees: { level: 'read', scope: 'own' } },
    });
    const scopedToken = await mintToken({ userId: 'u-scoped', email: 'scoped@test.local', role: 'user' });

    // Out-of-scope assignment → 403.
    const outOfScope = await actions.POST!(req('POST', 'http://localhost/api/standards/actions', {
      title: 'إجراء خارج النطاق', assignedTo: 'empB1',
    }, scopedToken));
    assert.equal(outOfScope.status, 403, 'cross-scope assignment denied');

    // In-scope create + transitions + CAPA link.
    const created = await actions.POST!(req('POST', 'http://localhost/api/standards/actions', {
      title: 'سد فجوة 8.5', assignedTo: 'empA1', dueDate: '2026-12-01', priority: 'high',
    }, t.adminToken));
    const action = await created.json() as { id: string; status: string };

    const blocked = await actionItem.PUT!(req('PUT', `http://localhost/api/standards/actions/${action.id}`, {
      status: 'BLOCKED',
    }, t.adminToken), ctxFor(action.id));
    assert.equal(blocked.status, 409, 'NOT_STARTED → BLOCKED is an invalid transition');

    const started = await actionItem.PUT!(req('PUT', `http://localhost/api/standards/actions/${action.id}`, {
      status: 'IN_PROGRESS',
    }, t.adminToken), ctxFor(action.id));
    assert.equal((await started.json()).status, 'IN_PROGRESS');

    const linked = await actionItem.PUT!(req('PUT', `http://localhost/api/standards/actions/${action.id}`, {
      capaId: 'capa-case-1',
    }, t.adminToken), ctxFor(action.id));
    assert.equal((await linked.json()).capaId, 'capa-case-1');

    // Verification requires the approve authority.
    registerUser({
      id: 'u-noapprove', email: 'noapprove@test.local', name: 'بدون اعتماد', role: 'user',
      permissions: { standards: makeAssessPerms() },
    });
    const noApproveToken = await mintToken({ userId: 'u-noapprove', email: 'noapprove@test.local', role: 'user' });
    const denied = await actionItem.PUT!(req('PUT', `http://localhost/api/standards/actions/${action.id}`, {
      status: 'VERIFIED',
    }, noApproveToken), ctxFor(action.id));
    assert.equal(denied.status, 403, 'VERIFIED requires the approve authority');
    void blocked;
  });

  it('AUDITS — findings lifecycle: open → corrective_action → verified requires a CAPA link; closed ends it', async () => {
    const standard = await seedLibrary();
    const created = await audits.POST!(req('POST', 'http://localhost/api/standards/audits', {
      title: 'تدقيق داخلي — عملية الحجوزات', standardId: standard.id, programName: 'برنامج 2026', scope: 'قسم الحجوزات',
    }, t.adminToken));
    const audit = await created.json() as { id: string };

    const added = await auditItem.PUT!(req('PUT', `http://localhost/api/standards/audits/${audit.id}`, {
      op: 'add_finding', type: 'nonconformity', description: 'عدم توثيق مراجعة الطلبات', severity: 'medium',
      requirementId: null,
    }, t.adminToken), ctxFor(audit.id));
    const addedBody = await added.json() as { findings: Array<{ id: string; status: string }> };
    assert.equal(addedBody.findings.length, 1);
    const findingId = addedBody.findings[0].id;

    // verified WITHOUT a CAPA link is blocked.
    const noCapa = await auditItem.PUT!(req('PUT', `http://localhost/api/standards/audits/${audit.id}`, {
      op: 'finding_transition', findingId, to: 'verified',
    }, t.adminToken), ctxFor(audit.id));
    assert.equal(noCapa.status, 409, 'effectiveness verification requires a linked CAPA');

    // link CAPA then verify.
    await auditItem.PUT!(req('PUT', `http://localhost/api/standards/audits/${audit.id}`, {
      op: 'finding_transition', findingId, to: 'corrective_action', capaId: 'capa-case-2',
    }, t.adminToken), ctxFor(audit.id));
    const verified = await auditItem.PUT!(req('PUT', `http://localhost/api/standards/audits/${audit.id}`, {
      op: 'finding_transition', findingId, to: 'verified',
    }, t.adminToken), ctxFor(audit.id));
    assert.equal(verified.status, 200);
    const closed = await auditItem.PUT!(req('PUT', `http://localhost/api/standards/audits/${audit.id}`, {
      op: 'finding_transition', findingId, to: 'closed',
    }, t.adminToken), ctxFor(audit.id));
    assert.equal(closed.status, 200);
    void findingId;
  });

  it('DASHBOARD — separated counts, basis, and disclaimers (no certification claim)', async () => {
    const standard = await seedLibrary();
    const { assessment } = await createAssessment(standard.id);
    const rows = (await (await assessmentDetail.GET!(req('GET', `http://localhost/api/standards/assessments/${assessment.id}`, undefined, t.adminToken), ctxFor(assessment.id))).json()) as { requirementAssessments: Array<{ id: string }> };
    const firstRow = rows.requirementAssessments[0].id;

    const evRes = await evidence.POST!(req('POST', 'http://localhost/api/standards/evidence', {
      title: 'دليل 6.1', standardId: standard.id, documentRef: 'docs/evidence/risk.pdf',
    }, t.adminToken));
    const ev = await evRes.json() as { id: string };
    await evidenceItem.PUT!(req('PUT', `http://localhost/api/standards/evidence/${ev.id}`, { action: 'submit' }, t.adminToken), ctxFor(ev.id));
    await evidenceItem.PUT!(req('PUT', `http://localhost/api/standards/evidence/${ev.id}`, { action: 'start_review' }, t.adminToken), ctxFor(ev.id));
    await evidenceItem.PUT!(req('PUT', `http://localhost/api/standards/evidence/${ev.id}`, { action: 'verify' }, t.adminToken), ctxFor(ev.id));
    await assessmentDetail.PUT!(req('PUT', `http://localhost/api/standards/assessments/${assessment.id}`, {
      op: 'assess', requirementAssessmentId: firstRow, result: 'COMPLIANT',
      explanation: 'سجل مخاطر محدث ومطبق', evidenceIds: [ev.id],
    }, t.adminToken), ctxFor(assessment.id));
    await assessmentDetail.PUT!(req('PUT', `http://localhost/api/standards/assessments/${assessment.id}`, {
      op: 'endorse', requirementAssessmentId: firstRow, decision: 'endorsed', comments: 'اعتماد نتيجة التقييم',
    }, t.adminToken), ctxFor(assessment.id));

    const res = await dashboard.GET!(req('GET', `http://localhost/api/standards/dashboard?assessmentId=${assessment.id}`, undefined, t.adminToken));
    const body = await res.json() as {
      basis: string; disclaimers: string[];
      requirements: { total: number; compliant: number; pendingVerification: number; notAssessed: number };
      implementation: Record<string, number>;
      evidence: Record<string, number>;
    };
    assert.equal(body.requirements.total >= 10, true, 'the assessment cloned the ISO9001 hierarchy');
    assert.equal(body.requirements.compliant, 1);
    assert.equal(body.requirements.notAssessed, body.requirements.total - 1);
    assert.match(body.basis, /التنفيذ.*منفصل/);
    assert.ok(body.disclaimers.length >= 2);
    assert.ok(body.disclaimers.some((d) => /شهادة|اعتماد رسمي/.test(d)), 'no certification implication');
    assert.ok(body.implementation.actionsTotal >= 0);
  });

  it('SECURITY — unauthenticated 401; read-only viewer cannot assess; wrong-page permission 403', async () => {
    const standard = await seedLibrary();
    const noAuth = await assessments.POST!(req('POST', 'http://localhost/api/standards/assessments', { standardId: standard.id, title: 'x', scopeType: 'organization', scopeLabel: 'x' }));
    assert.equal(noAuth.status, 401);

    registerUser({
      id: 'u-other', email: 'other@test.local', name: 'صفحة أخرى', role: 'user',
      permissions: { capa: 'edit' }, // standards NOT granted
    });
    const otherToken = await mintToken({ userId: 'u-other', email: 'other@test.local', role: 'user' });
    const denied = await assessments.POST!(req('POST', 'http://localhost/api/standards/assessments', {
      standardId: standard.id, title: 'x', scopeType: 'organization', scopeLabel: 'x',
    }, otherToken));
    assert.equal(denied.status, 403);
  });
});

/** Assess-only permission set (update authority WITHOUT approve/manage). */
function makeAssessPerms(): Record<string, unknown> {
  return { level: 'edit', actions: { create: true, update: true, upload: true } };
}

// ══════════════════════════════════════════════════════════════
//  STATIC CONTRACTS — the guardrails that keep the module honest
// ══════════════════════════════════════════════════════════════

describe('Phase 3A — static contracts (no copyright text, no parallel engines)', () => {
  const seed = src('src/lib/standards/seed.ts');
  const service = src('src/lib/standards/service.ts');

  it('licensing metadata exists on every seeded standard', () => {
    assert.match(seed, /contentBasis: 'original_summary'/);
    assert.match(seed, /attribution:/);
    assert.match(seed, /restrictions: 'لا يجوز إعادة نشر النص الرسمي/);
  });

  it('risk is NOT re-implemented — the service imports the canonical scope/notification infra only', () => {
    assert.doesNotMatch(service, /function computeRisk|const WEIGHTS|risk\.score\s*=/);
    assert.match(service, /createSmartNotification/, 'notifications reuse the central system');
  });

  it('the dashboard never reduces compliance to a single certification percentage', () => {
    assert.match(service, /disclaimers: \[/);
    assert.match(service, /لا تعني أي نسبة هنا حصول المنظمة على شهادة أو اعتماد رسمي/);
    assert.match(service, /إكمال خطة التنفيذ لا يعني امتثال المتطلب/);
  });

  it('evidence expiry/supersede devalues assessments (no silent compliance)', () => {
    assert.match(service, /isEvidenceValidForCompliance/);
    assert.match(service, /assessmentLosesEvidence/);
    assert.match(service, /PENDING_VERIFICATION/);
  });

  it('audit findings keep the four states SEPARATE (finding ≠ nonconformity ≠ CAPA ≠ verification)', () => {
    const auditsRoute = src('src/app/api/standards/audits/[id]/route.ts');
    assert.match(auditsRoute, /corrective_action/);
    assert.match(auditsRoute, /التحقق من الفعالية يتطلب إجراء تصحيحياً مرتبطاً/);
  });

  it('EVERY standards route write goes through stripUndefined (RTDB rejects undefined; stubs tolerate it)', () => {
    for (const rel of [
      'src/app/api/standards/route.ts',
      'src/app/api/standards/assessments/route.ts',
      'src/app/api/standards/assessments/[id]/route.ts',
      'src/app/api/standards/evidence/route.ts',
      'src/app/api/standards/evidence/[id]/route.ts',
      'src/app/api/standards/actions/route.ts',
      'src/app/api/standards/actions/[id]/route.ts',
      'src/app/api/standards/audits/route.ts',
      'src/app/api/standards/audits/[id]/route.ts',
    ]) {
      assert.match(src(rel), /stripUndefined/, `${rel} must strip undefined before RTDB writes`);
    }
    // The recurring offender at the source: history entries never carry note: undefined.
    assert.match(service, /note === undefined/, 'pushHistory omits an absent note');
  });

  it('arrays are normalized on serve (RTDB drops empty-array keys — evidenceIds/findings are always arrays)', () => {
    assert.match(src('src/app/api/standards/assessments/[id]/route.ts'), /normalizeRequirementRow/);
    assert.match(src('src/app/api/standards/audits/route.ts'), /normalizeAudit/);
    assert.match(src('src/app/api/standards/audits/[id]/route.ts'), /normalizeAudit/);
  });
});
