// ══════════════════════════════════════════════════════════════
//  Follow-ups report — risk-v2 consumer contract (§11)
//
//  Pins the two consumer guarantees:
//    • the legacy follow-up-domain riskScore/riskLevel rows and the
//      pinned scope note stay byte-identical under the SHIPPED
//      risk-v1 authority — even when a canonical block is present;
//    • the canonical classification + pending-verification count ride
//      BESIDE them as an aggregate over PEOPLE (never per duplicate
//      record, never an average of the matrix index), and the scope
//      note is rewritten only under the risk-v2 authority.
// ══════════════════════════════════════════════════════════════

import '../../__tests__/m01-test-support';
import { setTable } from '../../__tests__/m01-test-support';
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildFollowUpsAnalytics,
  runFollowUpsReport,
  summarizeFollowUpsRiskAssessment,
  type FollowUpReportRow,
  type FollowUpsRiskAssessmentBlock,
} from '../runners/follow-ups';
import { FOLLOW_UPS_REPORT } from '../registry';
import { resolveReportRequest } from '../scope';
import { RISK_CONSUMER_AUTHORITY, CONFIG_FINGERPRINT } from '@/lib/risk-assessment/methodology.v2';
import type { ConsumerRiskResult } from '@/lib/risk-assessment/data/consumer';
import type { RiskAssessmentSummary } from '@/lib/risk-assessment/contract';
import type { AssessmentStatus, RiskClassification } from '@/lib/risk-assessment/types';

// ── Pure fixtures ──

const FRAME = { from: '2026-10', to: '2026-12', months: ['2026-10', '2026-11', '2026-12'] };

function summary(
  status: AssessmentStatus,
  classification: RiskClassification | null,
  index: number | null = null,
): RiskAssessmentSummary {
  return {
    methodologyVersion: 'risk-v2',
    configFingerprint: 'fp',
    assessmentMode: 'CURRENT',
    frame: FRAME,
    status,
    classification,
    index,
    breadthRaised: false,
    confidence: { level: 'MEDIUM', reasons: ['PARTIAL_SYSTEMATIC_COVERAGE'] },
    incidentCount: 0,
  };
}

/** e2 and e3 share ONE summary — the same person behind two records
 *  (exactly how the loader maps every record of a person to one result). */
const PENDING = summary('PENDING_VERIFICATION', null);
const LOADED: ConsumerRiskResult = {
  available: true,
  methodologyVersion: 'risk-v2',
  frame: FRAME,
  assessmentMode: 'CURRENT',
  byEmployeeId: new Map([
    ['e1', summary('ASSESSED', 'critical', 75)],
    ['e2', PENDING],
    ['e3', PENDING],
    ['e4', summary('INSUFFICIENT_DATA', null)],
  ]),
};

function row(employeeId: string, id: string): FollowUpReportRow {
  return {
    id,
    employeeId,
    employeeName: employeeId,
    department: null,
    team: null,
    date: '2026-09-05',
    typeKey: 'quality',
    type: 'جودة',
    subject: '',
    description: '',
    observations: '',
    positiveNotes: '',
    negativeNotes: '',
    priorityKey: 'medium',
    priority: 'متوسطة',
    statusKey: 'open',
    statusLabel: 'مفتوحة',
    resolutionMs: null,
    resolutionDays: null,
    resolutionLabel: 'لم تُحل',
    correctiveAction: '',
    rootCause: '',
    outcome: 'قيد المعالجة',
    evidenceItems: [],
    hasEvidence: false,
    evidence: null,
    riskScore: 5,
    riskLevel: 'منخفض',
  };
}

const ROWS = [row('e1', 'r1'), row('e2', 'r2'), row('e3', 'r3')];
const GROUPS = ROWS.map((r, i) => ({
  employeeId: r.employeeId,
  employeeName: r.employeeName,
  department: null,
  team: null,
  followUpCount: 1,
  mainCategories: '',
  repeatedIssues: 0,
  measurableResolutions: 0,
  avgResolutionDays: null,
  riskScore: 5,
  riskLevel: 'منخفض',
  ...{},
}));
const RESOLVED = (() => {
  const resolution = resolveReportRequest(FOLLOW_UPS_REPORT.definition, { reportId: 'follow-ups', monthKey: '2026-09' } as never, new Date('2026-09-14T12:00:00Z'));
  assert.ok(resolution.ok);
  return resolution.value;
})();

const PINNED_NOTE = 'درجة المخاطر هنا = مخاطر المتابعات المحسوبة بالمحرك القانوني (computeRisk) من مدخلات المتابعات ضمن نطاق هذا التقرير فقط — وليست درجة المخاطر الإجمالية لمركز المخاطر.';

// ── summarizeFollowUpsRiskAssessment ──

describe('follow-ups — summarizeFollowUpsRiskAssessment (per PERSON)', () => {
  it('counts ASSESSED people by classification; pending people separately; duplicate records collapse', () => {
    const block = summarizeFollowUpsRiskAssessment(LOADED, ['e1', 'e2', 'e3', 'e4']);
    assert.ok(block);
    assert.deepEqual(block.byClassification, { low: 0, medium: 0, high: 0, critical: 1 });
    assert.equal(block.notAssessed, 2, 'pending ×1 person (two records) + insufficient data ×1');
    assert.equal(block.pendingVerification, 1, 'PENDING_VERIFICATION people, not records');
    assert.equal(block.methodologyVersion, 'risk-v2');
    assert.equal(block.configFingerprint, CONFIG_FINGERPRINT);
    assert.deepEqual(block.frame, FRAME);
  });

  it('every requested record id resolves to its person result', () => {
    const block = summarizeFollowUpsRiskAssessment(LOADED, ['e1', 'e2', 'e3']);
    assert.ok(block);
    assert.equal(block.byEmployeeId.e1.classification, 'critical');
    assert.equal(block.byEmployeeId.e1.index, 75);
    assert.equal(block.byEmployeeId.e2.status, 'PENDING_VERIFICATION');
    assert.equal(block.byEmployeeId.e3.status, 'PENDING_VERIFICATION');
    assert.deepEqual(block.byEmployeeId.e2, block.byEmployeeId.e3, 'one person, one result');
  });

  it('an unavailable engine → null (absent, never an empty claim)', () => {
    const unavailable: ConsumerRiskResult = { ...LOADED, available: false, byEmployeeId: new Map() };
    assert.equal(summarizeFollowUpsRiskAssessment(unavailable, ['e1']), null);
  });
});

// ── buildFollowUpsAnalytics — the authority contract ──

describe('follow-ups — the analytics note under the SHIPPED authority', () => {
  it("the shipped authority is 'risk-v1'", () => {
    assert.equal(RISK_CONSUMER_AUTHORITY, 'risk-v1');
  });

  it('the pinned note is byte-identical and the block still rides beside it', () => {
    const block = summarizeFollowUpsRiskAssessment(LOADED, ['e1', 'e2', 'e3', 'e4']);
    const analytics = buildFollowUpsAnalytics(ROWS, GROUPS, RESOLVED, block);
    assert.equal(analytics.scopeNote, PINNED_NOTE);
    assert.equal(analytics.riskAssessment, block);
  });

  it("an explicit 'risk-v1' with a canonical block changes nothing", () => {
    const block = summarizeFollowUpsRiskAssessment(LOADED, ['e1']);
    const analytics = buildFollowUpsAnalytics(ROWS, GROUPS, RESOLVED, block, 'risk-v1');
    assert.equal(analytics.scopeNote, PINNED_NOTE);
  });

  it('without a canonical block the analytics carry riskAssessment: null', () => {
    const analytics = buildFollowUpsAnalytics(ROWS, GROUPS, RESOLVED);
    assert.equal(analytics.scopeNote, PINNED_NOTE);
    assert.equal(analytics.riskAssessment, null);
  });
});

describe('follow-ups — the analytics note under the risk-v2 authority', () => {
  it('the note is REWRITTEN around the canonical counts — classification + pending + not-assessed', () => {
    const block = summarizeFollowUpsRiskAssessment(LOADED, ['e1', 'e2', 'e3', 'e4']);
    const analytics = buildFollowUpsAnalytics(ROWS, GROUPS, RESOLVED, block, 'risk-v2');
    assert.ok(analytics.scopeNote.includes('risk-v2'));
    assert.ok(analytics.scopeNote.includes('2026-10'), 'the frame starts');
    assert.ok(analytics.scopeNote.includes('2026-12'), 'the frame ends');
    assert.ok(analytics.scopeNote.includes('حرج 1'), 'the critical count');
    assert.ok(analytics.scopeNote.includes('بانتظار التحقق'), 'the pending count');
    assert.ok(analytics.scopeNote.includes('computeRisk'), 'the legacy scores stay disclosed');
  });

  it('an unavailable engine under risk-v2 → a disclosed fallback note, still naming computeRisk', () => {
    const analytics = buildFollowUpsAnalytics(ROWS, GROUPS, RESOLVED, null, 'risk-v2');
    assert.ok(analytics.scopeNote.includes('غير متاح'));
    assert.ok(analytics.scopeNote.includes('computeRisk'));
    assert.equal(analytics.riskAssessment, null);
  });
});

// ── Orchestrator over the in-memory store ──

describe('follow-ups — runFollowUpsReport carries the canonical block beside the legacy rows', () => {
  let result: Awaited<ReturnType<typeof runFollowUpsReport>> & { analytics: Record<string, unknown> };

  before(async () => {
    setTable('employees', [
      { id: 'e1', code: '101', name: 'أحمد', department: 'الجودة', orgNodeId: null },
      { id: 'e2', code: '102', name: 'سعيد', department: 'المبيعات', orgNodeId: null },
    ]);
    setTable('orgNodes', []);
    setTable('followUps', [
      { id: 'r1', employeeId: 'e1', date: '2026-09-05', followUpType: 'quality', subject: 'موضوع', status: 'open', priorityLevel: 'medium', createdAt: '2026-09-01T08:00:00.000Z' },
      { id: 'r2', employeeId: 'e2', date: '2026-09-06', followUpType: 'attendance', subject: 'موضوع', status: 'resolved', closedAt: '2026-09-08T08:00:00.000Z', priorityLevel: 'low', createdAt: '2026-09-02T08:00:00.000Z' },
    ]);
    const resolution = resolveReportRequest(FOLLOW_UPS_REPORT.definition, { reportId: 'follow-ups', monthKey: '2026-09' } as never, new Date('2026-09-14T12:00:00Z'));
    assert.ok(resolution.ok);
    result = (await runFollowUpsReport(resolution.value)) as never;
  });

  it('the legacy rows are unchanged (one per record, numeric follow-up-domain score)', () => {
    assert.equal(result.rows.length, 2);
    for (const r of result.rows) {
      assert.equal(typeof r.riskScore, 'number');
      assert.ok(r.riskLevel.length > 0);
    }
  });

  it('the canonical block is present with its versioned frame over the report population', () => {
    const block = (result.analytics as unknown as { riskAssessment: FollowUpsRiskAssessmentBlock | null }).riskAssessment;
    assert.ok(block, 'the engine ran over the stubbed store');
    assert.equal(block.methodologyVersion, 'risk-v2');
    assert.equal(block.configFingerprint, CONFIG_FINGERPRINT);
    assert.ok(block.frame, 'the frame is stated');
    assert.ok(block.frame!.months.length >= 1);
    // The stubbed store holds no evidence — nobody is assessed; the
    // block says so explicitly instead of reading anyone as "low".
    assert.deepEqual(block.byClassification, { low: 0, medium: 0, high: 0, critical: 0 });
    assert.equal(block.notAssessed, 2);
    for (const id of ['e1', 'e2']) {
      assert.ok(id in block.byEmployeeId, `${id} carries its result`);
      assert.notEqual(block.byEmployeeId[id].status, 'ASSESSED');
    }
  });
});
