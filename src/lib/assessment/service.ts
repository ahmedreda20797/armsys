// ══════════════════════════════════════════════════════════════
//  Phase 3B — Assessment service glue (IO + lifecycle).
//
//  Pure engines live in scoring/clarification/planning/rca/dashboard.
//  This layer reads/writes RTDB, feeds verified inputs to the pure
//  engines, and reuses canonical engines verbatim:
//    • risk: buildRiskFactors (risk-intelligence) — never re-scored
//    • compliance: Phase 3A requirementAssessments rows verbatim
//    • evidence validity: isEvidenceValidForCompliance (Phase 3A)
//    • notifications: createSmartNotification (central system)
//    • RTDB write safety: stripUndefined (Phase 3A doctrine)
// ══════════════════════════════════════════════════════════════

import { createRecordWithId, getAll, getAllBatch, getById, updateRecord } from '@/lib/db';
import { pushHistory, stripUndefined } from '@/lib/standards/service';
import { isEvidenceValidForCompliance } from '@/lib/standards/service';
import { createSmartNotification } from '@/lib/rules-engine';
import { buildRiskFactors, type IdentityKeyOf } from '@/lib/risk-intelligence/factors';
import type { RiskConsumerAuthority } from '@/lib/risk-assessment/consumer';
import { loadConsumerRiskAssessments } from '@/lib/risk-assessment/data/consumer';
import { monthKeyOfDate } from '@/lib/risk-assessment/frame';
import { CONFIG_FINGERPRINT, RISK_CONSUMER_AUTHORITY, RISK_METHODOLOGY_VERSION } from '@/lib/risk-assessment/methodology.v2';
import type {
  AssessmentFrame, AssessmentMode, AssessmentStatus, RiskClassification,
} from '@/lib/risk-assessment/types';
import {
  answerUnlocksCriterion, detectEvidenceGaps, detectGaps, followUpGaps, selectQuestionsForWave,
  validateAnswer, voidedGapKindsOnAnswer,
  type CriterionDataProbe,
} from './clarification';
import {
  collectKpiFactsForPeriod, describeKpiPeriodFacts, kpiIsNotMeasurable,
} from './data-collection';
import { collectEvidenceManifest } from './evidence';
import { classifyResponsibilityFromAnswers } from './responsibility';
import { normalizeAssessmentPeriod, type AssessmentPeriod } from './period';
import { ensureAssessmentFrameworksSeed, FRAMEWORK_TABLE, getFramework } from './frameworks';
import {
  recomputeAssessment, findingSignature, bandFromComplianceRows, bandFromRiskLevels,
  bandFromKpiRatio, resolveRiskLinkLevels,
} from './scoring';
import {
  AssessmentRuleError, detectRecurrence, flagActionsQuestionable,
  generatePlanProposals, suggestedDueDate,
} from './planning';
import type {
  AssessmentCriterionResult, AssessmentFinding, AssessmentFramework,
  AssessmentLevel, AssessmentRootCause, AssessmentSubjectSnapshot, ClarificationQuestion, CorporateAssessment,
  CriterionDataState, GapKind, ImprovementAction, PlanCadence,
} from './types';
import type { ComplianceEvidence, RequirementAssessment, StandardRecord } from '@/lib/standards/types';
import { authScopeViewer, employeeInScope, resolveEmployeeScopeFromDb, type AuthCallerLike } from '@/lib/scope/server';
import { unitEmployeeIds, unitEmployeeIdsByNode, unitWithinScope } from './subjects';

export {
  AssessmentRuleError,
};

export const TABLES = {
  assessments: 'corporateAssessments',
  results: 'assessmentCriterionResults',
  findings: 'assessmentFindings',
  questions: 'assessmentClarifications',
  rootCauses: 'assessmentRootCauses',
  actions: 'assessmentImprovementActions',
  advisory: 'assessmentAdvisory',
} as const;

// ── RTDB read normalization (Phase 3A doctrine) ────────────────
// Firebase drops empty-array keys on round-trip; the in-memory test
// stub does not. Arrays are ALWAYS served back as arrays.

export function normalizeAssessment(a: CorporateAssessment): CorporateAssessment {
  const scope = a.scope
    ? { type: a.scope.type ?? a.level, refId: a.scope.refId ?? null, label: a.scope.label ?? '' }
    : { type: a.level, refId: null, label: '' };
  return {
    ...a,
    scope,
    // §3 — legacy runs normalize to a single-month period from their
    // stored periodLabel; newer runs keep the persisted period verbatim.
    period: normalizeAssessmentPeriod(a.period, a.periodLabel),
    dimensionResults: a.dimensionResults ?? [],
    limitations: a.limitations ?? [],
    frameworkCriteriaSnapshot: a.frameworkCriteriaSnapshot ?? [],
    history: a.history ?? [],
  };
}

export function normalizeResultRow(r: AssessmentCriterionResult): AssessmentCriterionResult {
  return { ...r, evidenceIds: r.evidenceIds ?? [], clarificationIds: r.clarificationIds ?? [], history: r.history ?? [] };
}

export function normalizeFinding(f: AssessmentFinding): AssessmentFinding {
  return { ...f, evidenceIds: f.evidenceIds ?? [], history: f.history ?? [] };
}

export function normalizeQuestion(q: ClarificationQuestion): ClarificationQuestion {
  return { ...q, evidenceRefs: q.evidenceRefs ?? [], conclusionImpact: q.conclusionImpact ?? [], history: q.history ?? [] };
}

const PENDING_EFFECTIVENESS: ImprovementAction['effectiveness'] = {
  verdict: 'pending', evaluatedAt: null, evaluatedBy: null, measuredResult: null, note: null, recurrenceDetected: false,
};

export function normalizeAction(a: ImprovementAction): ImprovementAction {
  return {
    ...a,
    history: a.history ?? [],
    effectiveness: { ...PENDING_EFFECTIVENESS, ...(a.effectiveness ?? {}) },
  };
}

/** RTDB drops empty objects/arrays — an RCA with empty entries/recurring
 *  loses `payload`, and empty cause lists come back undefined. */
export function normalizeRootCause(r: AssessmentRootCause): AssessmentRootCause {
  return {
    ...r,
    payload: r.payload && typeof r.payload === 'object' ? r.payload : {},
    suggestedCauses: Array.isArray(r.suggestedCauses) ? r.suggestedCauses : [],
    confirmedCauses: Array.isArray(r.confirmedCauses) ? r.confirmedCauses : [],
  };
}

export async function getAssessment(id: string): Promise<CorporateAssessment | null> {
  const a = await getById<CorporateAssessment>(TABLES.assessments, id);
  return a ? normalizeAssessment(a) : null;
}

// ── Subject-scope authorization (§3/§16) — ONE shared decision ──
//
// 3C links every assessment to a REAL subject (employee or org unit),
// so access follows the canonical employee-scope engine:
//   • employee level  → employeeInScope (the canonical M0.4 check);
//   • unit levels     → the unit aggregates its subtree employees'
//     operational data, so it is assessable/readable only when EVERY
//     subtree employee is inside the caller's scope — a partially
//     visible unit is never aggregated (fail-closed; a dataless unit
//     passes vacuously — there is nothing to aggregate);
//   • organization    → organizational content, permission-gated.
// The approve authority (quality/admin doctrine from 3B) and the
// assessment owner (their own run) pass — identical to the detail
// route's existing employee-level carve-out.

/** May this caller read/operate on an assessment with this subject? */
export async function assessmentSubjectInScope(args: {
  auth: AuthCallerLike;
  assessment: Pick<CorporateAssessment, 'level' | 'ownerId' | 'scope'>;
  approveAllowed: boolean;
}): Promise<boolean> {
  const { auth, assessment, approveAllowed } = args;
  if (approveAllowed || (assessment.level === 'employee' && assessment.ownerId === auth.userId)) {
    return true;
  }
  const refId = assessment.scope?.refId ?? null;
  if (assessment.level === 'organization' || !refId) return true;
  if (assessment.level === 'employee') {
    return employeeInScope(authScopeViewer(auth), auth.permissions, refId);
  }
  const scopeCtx = await resolveEmployeeScopeFromDb(authScopeViewer(auth), undefined, auth.permissions);
  if (scopeCtx.isUnrestricted) return true;
  return unitWithinScope(await unitEmployeeIds(refId), scopeCtx);
}

/** List-side filter: one subtree resolution per distinct unit (no N+1). */
export async function filterAssessmentsBySubjectScope(
  rows: CorporateAssessment[],
  auth: AuthCallerLike,
  approveAllowed: boolean,
): Promise<CorporateAssessment[]> {
  if (approveAllowed) return rows;
  const scopeCtx = await resolveEmployeeScopeFromDb(authScopeViewer(auth), undefined, auth.permissions);
  if (scopeCtx.isUnrestricted) return rows;
  const unitRefIds = [...new Set(
    rows.filter((a) => a.level !== 'employee' && a.level !== 'organization' && a.scope?.refId).map((a) => a.scope.refId as string),
  )];
  const subtrees = await unitEmployeeIdsByNode(unitRefIds);
  const out: CorporateAssessment[] = [];
  for (const a of rows) {
    const refId = a.scope?.refId ?? null;
    if (!refId || a.level === 'organization') { out.push(a); continue; }
    if (a.level === 'employee') {
      if (a.ownerId === auth.userId || scopeCtx.includes(refId)) out.push(a);
      continue;
    }
    if (unitWithinScope(subtrees.get(refId) ?? [], scopeCtx)) out.push(a);
  }
  return out;
}

/** Which of these assessment ids may the caller see child records of? */
export async function assessmentIdsInSubjectScope(
  ids: ReadonlyArray<string>,
  auth: AuthCallerLike,
  approveAllowed: boolean,
): Promise<Set<string>> {
  const out = new Set<string>();
  if (approveAllowed) {
    for (const id of ids) out.add(id);
    return out;
  }
  const scopeCtx = await resolveEmployeeScopeFromDb(authScopeViewer(auth), undefined, auth.permissions);
  if (scopeCtx.isUnrestricted) {
    for (const id of ids) out.add(id);
    return out;
  }
  const loaded = new Map<string, CorporateAssessment | null>();
  for (const id of new Set(ids)) loaded.set(id, await getAssessment(id));
  const unitRefIds = [...new Set(
    [...loaded.values()]
      .filter((a): a is CorporateAssessment => !!a && a.level !== 'employee' && a.level !== 'organization')
      .map((a) => a.scope?.refId)
      .filter((r): r is string => !!r),
  )];
  const subtrees = await unitEmployeeIdsByNode(unitRefIds);
  for (const [id, a] of loaded) {
    if (!a) continue;
    const refId = a.scope?.refId ?? null;
    if (!refId || a.level === 'organization') { out.add(id); continue; }
    if (a.level === 'employee') {
      if (a.ownerId === auth.userId || scopeCtx.includes(refId)) out.add(id);
      continue;
    }
    if (unitWithinScope(subtrees.get(refId) ?? [], scopeCtx)) out.add(id);
  }
  return out;
}

// ── Create assessment from a framework (§4) ────────────────────

export interface CreateAssessmentArgs {
  frameworkId: string;
  title: string;
  level: AssessmentLevel;
  scopeRefId: string | null;
  scopeLabel: string;
  /** legacy single-month label — overridden by `period.label` when a period is supplied. */
  periodLabel: string;
  /** §3 — the explicit, resolved assessment period (persisted verbatim). */
  period?: AssessmentPeriod | null;
  ownerId: string;
  /** §3 — canonical subject resolution: a REAL record id, never a typed name */
  subjectRefId?: string | null;
  purpose?: string | null;
  now: string;
}

export async function createAssessment(args: CreateAssessmentArgs): Promise<{
  assessment: CorporateAssessment; rows: AssessmentCriterionResult[];
}> {
  // Frameworks seed idempotently — an assessment can be initiated right
  // after deployment without a prior library read.
  await ensureAssessmentFrameworksSeed();
  const framework = await getFramework(args.frameworkId);
  if (!framework) throw new AssessmentRuleError('الإطار غير موجود.', 'FRAMEWORK_NOT_FOUND');
  if (framework.status !== 'active') {
    throw new AssessmentRuleError('لا يمكن إنشاء تقييم على إطار غير نشط.', 'FRAMEWORK_INACTIVE');
  }
  const applicable = framework.criteria.filter((c) => c.status === 'active' && c.levels.includes(args.level));
  if (applicable.length === 0) {
    throw new AssessmentRuleError('الإطار لا يحتوي معايير نشطة تنطبق على هذا المستوى.', 'NO_APPLICABLE_CRITERIA');
  }

  const id = `asm-${Date.now().toString(36)}`;
  const snapshot = applicable.map((c) => ({
    id: c.id, dimension: c.dimension, title: c.title, weight: c.weight, measurement: c.measurement,
    standardCode: c.standardCode,
  }));
  // §3 — the explicit period is persisted verbatim; the legacy label
  // follows the period's machine label (single month stays 'YYYY-MM').
  const period = args.period ?? null;
  const periodLabel = period ? period.label : args.periodLabel.trim();
  // §3 — resolve the CANONICAL subject (real record id → verified snapshot).
  const subjectRefId = args.subjectRefId ?? args.scopeRefId ?? null;
  const subjectSnapshot = await (async (): Promise<AssessmentSubjectSnapshot | null> => {
    if (!subjectRefId || args.level === 'organization') return null;
    try {
      const { resolveSubjectSnapshot } = await import('./subjects');
      return await resolveSubjectSnapshot(args.level, subjectRefId);
    } catch (error) {
      console.error('[assessment] subject resolution failed:', error);
      return null;
    }
  })();
  const assessment: CorporateAssessment = {
    id,
    frameworkId: framework.id,
    frameworkVersion: framework.version,
    frameworkCriteriaSnapshot: snapshot,
    title: args.title.trim(),
    level: args.level,
    scope: { type: args.level, refId: subjectRefId ?? args.scopeRefId ?? null, label: args.scopeLabel.trim() },
    subjectSnapshot,
    purpose: args.purpose ? String(args.purpose).trim() : null,
    periodLabel,
    period,
    ownerId: args.ownerId,
    status: 'draft',
    completeness: 'INSUFFICIENT_DATA',
    confidence: null,
    dimensionResults: [],
    criticalFindingsCount: 0,
    provisionalFindingsCount: 0,
    limitations: [],
    approvedById: null,
    approvedAt: null,
    createdAt: args.now,
    updatedAt: args.now,
    history: [{ at: args.now, actorId: args.ownerId, field: 'assessment', from: null, to: 'created', note: `إطار v${framework.version}` }],
  };
  await createRecordWithId(TABLES.assessments, id, stripUndefined(assessment) as unknown as Record<string, unknown>);

  const rows: AssessmentCriterionResult[] = [];
  for (const c of applicable) {
    const rowId = `acr-${id}-${c.id}`;
    const row: AssessmentCriterionResult = {
      id: rowId,
      assessmentId: id,
      criterionId: c.id,
      criterionTitle: c.title,
      dimension: c.dimension,
      weight: c.weight,
      dataState: 'INSUFFICIENT_DATA',
      band: null,
      justification: '',
      evidenceIds: [],
      clarificationIds: [],
      sourceRefs: {},
      assessedBy: null,
      assessedAt: null,
      naJustification: null,
      naApprovedBy: null,
      history: [{ at: args.now, actorId: args.ownerId, field: 'dataState', from: null, to: 'INSUFFICIENT_DATA', note: 'بداية التقييم — بيانات غير كافية بعد' }],
      createdAt: args.now,
      updatedAt: args.now,
    };
    rows.push(row);
    await createRecordWithId(TABLES.results, rowId, stripUndefined(row) as unknown as Record<string, unknown>);
  }
  return { assessment, rows };
}

// ── Bundle loaders ─────────────────────────────────────────────

export async function loadCriterionResults(assessmentId: string): Promise<AssessmentCriterionResult[]> {
  const all = await getAll<AssessmentCriterionResult>(TABLES.results);
  return all.filter((r) => r.assessmentId === assessmentId).map(normalizeResultRow);
}

export async function loadFindings(assessmentId: string): Promise<AssessmentFinding[]> {
  const all = await getAll<AssessmentFinding>(TABLES.findings);
  return all.filter((f) => f.assessmentId === assessmentId).map(normalizeFinding);
}

export async function loadQuestions(assessmentId: string): Promise<ClarificationQuestion[]> {
  const all = await getAll<ClarificationQuestion>(TABLES.questions);
  return all.filter((q) => q.assessmentId === assessmentId).map(normalizeQuestion);
}

export async function loadActions(assessmentId: string): Promise<ImprovementAction[]> {
  const all = await getAll<ImprovementAction>(TABLES.actions);
  return all.filter((a) => a.assessmentId === assessmentId).map(normalizeAction);
}

export async function evidenceStatusMap(): Promise<Map<string, 'VERIFIED' | string>> {
  const evidence = await getAll<ComplianceEvidence>('complianceEvidence');
  return new Map(evidence.map((e) => [e.id, e.status]));
}

// ── Recompute + persist (every mutation funnels through here) ──

export async function recomputeAndPersist(assessmentId: string, now: string): Promise<CorporateAssessment> {
  const assessment = await getAssessment(assessmentId);
  if (!assessment) throw new AssessmentRuleError('التقييم غير موجود.', 'ASSESSMENT_NOT_FOUND');
  const [results, questions, findings] = await Promise.all([
    loadCriterionResults(assessmentId),
    loadQuestions(assessmentId),
    loadFindings(assessmentId),
  ]);
  const evidenceStatusById = await evidenceStatusMap();
  const recomputed = recomputeAssessment({ results, clarifications: questions, findings, evidenceStatusById, now });
  const completenessChanged = assessment.completeness !== recomputed.completeness;
  const nextBase: CorporateAssessment = {
    ...assessment,
    dimensionResults: recomputed.dimensionResults,
    completeness: recomputed.completeness,
    confidence: recomputed.confidence,
    criticalFindingsCount: recomputed.criticalFindingsCount,
    provisionalFindingsCount: recomputed.provisionalFindingsCount,
    limitations: recomputed.limitations,
    updatedAt: now,
  };
  const next: CorporateAssessment = completenessChanged
    ? pushHistory(
      nextBase,
      { at: now, actorId: 'assessment_engine', field: 'completeness', from: assessment.completeness, to: recomputed.completeness, note: 'إعادة حساب محرك التقييم' },
    )
    : nextBase;
  await updateRecord(TABLES.assessments, assessmentId, stripUndefined(next) as unknown as Record<string, unknown>);
  return next;
}

// ── Clarification engine IO (§6) ───────────────────────────────

/** Probes built from verified DB facts AND the §4 evidence manifest —
 *  records answer what they can; questions fire only on the genuinely
 *  unknown. `sourceAuthorized` is the server-derived per-source page
 *  authorization (§11) — FAIL-CLOSED when a route omits it. */
export async function buildProbes(
  assessment: CorporateAssessment,
  opts?: { sourceAuthorized?: (pageId: string) => boolean },
): Promise<CriterionDataProbe[]> {
  const results = await loadCriterionResults(assessment.id);
  const findings = await loadFindings(assessment.id);
  const actions = await loadActions(assessment.id);
  const snapshotById = new Map(assessment.frameworkCriteriaSnapshot.map((c) => [c.id, c]));

  // §4 — the evidence manifest answers what reliable records answer:
  // a RESOLVED KPI value with applicable weight IS the approved-target
  // fact (no question); absence stays unknown (a question is allowed).
  const dataPack = await collectEvidenceManifest({
    level: assessment.level,
    refId: assessment.scope.refId,
    period: normalizeAssessmentPeriod(assessment.period, assessment.periodLabel),
    sourceAuthorized: opts?.sourceAuthorized ?? (() => false),
    now: new Date(),
  }).catch(() => null);

  // Phase 3A compliance rows per linked standard (compliance_link criteria).
  const pendingByStandard = new Map<string, number>();
  const complianceCriteria = results.filter((r) => r.dimension === 'compliance'
    && snapshotById.get(r.criterionId)?.measurement === 'compliance_link');
  if (complianceCriteria.length > 0) {
    const standards = await getAll<StandardRecord>('standards');
    for (const c of complianceCriteria) {
      const code = snapshotById.get(c.criterionId)?.standardCode;
      const std = standards.find((s) => s.code === code);
      if (!std) continue;
      const pending = (await requirementRowsForStandard(std.id))
        .filter((row) => row.result === 'PENDING_VERIFICATION').length;
      pendingByStandard.set(c.criterionId, pending);
    }
  }

  const delayFindings = findings.filter((f) => /تأخير|تأخر|delay/.test(`${f.title} ${f.description}`));
  const errorFindings = findings.filter((f) => /خطأ|أخطاء|error/.test(`${f.title} ${f.description}`));

  // Adaptive memory: an ANSWERED question is a verified fact for its
  // criterion — the probe never re-asks what has already been answered.
  const questions = await loadQuestions(assessment.id);
  const answeredKind = (criterionId: string, kind: GapKind) =>
    questions.find((q) => q.criterionId === criterionId && q.gapKind === kind && (q.status === 'ANSWERED' || q.status === 'CONFIRMED'));
  const yesNo = (q: { answer: unknown } | undefined): boolean | null | undefined =>
    q === undefined ? undefined : q.answer === 'yes' ? true : q.answer === 'no' ? false : null;

  const probes: CriterionDataProbe[] = results.map((r) => {
    const target = yesNo(answeredKind(r.criterionId, 'missing_approved_target'));
    const jobDesc = yesNo(answeredKind(r.criterionId, 'missing_job_description'));
    const procedure = yesNo(answeredKind(r.criterionId, 'missing_procedure'));
    // Records answer the target question for the FIRST performance
    // criterion they apply to (the fact is subject-level, not per-criterion).
    const recordTarget = dataPack?.answeredByRecords.hasApprovedTarget === true
      && r.dimension === 'performance' ? true : undefined;
    return {
      criterionId: r.criterionId,
      dimension: r.dimension,
      assessmentLevel: assessment.level,
      hasApprovedTarget: r.dimension === 'performance' ? (target ?? recordTarget ?? null) : undefined,
      hasJobDescription: assessment.level === 'employee' && r.dimension === 'performance' ? (jobDesc ?? null) : undefined,
      hasProcedure: r.dimension === 'process_quality' ? (procedure === undefined ? null : procedure) : undefined,
      recurringErrorsObserved: r.dimension === 'process_quality' && errorFindings.length >= 2,
      externalDependencySuspected: delayFindings.length > 0 && r.dimension === 'performance',
      correctiveEvidenceMissing: actions.some((a) => a.status === 'COMPLETED') && r.dimension === 'improvement_effectiveness',
      pendingComplianceRowCount: pendingByStandard.get(r.criterionId) ?? 0,
      managerConfirmed: !!questions.some(
        (q) => q.criterionId === r.criterionId && q.gapKind === 'manager_confirmation' && q.status === 'CONFIRMED',
      ),
    };
  });
  return probes;
}

/** Generate the next wave of clarification questions (adaptive).
 *  §5 — gaps come from BOTH the criterion probes and the collected
 *  evidence manifest; waves continue while material gaps remain
 *  (bounded by the per-wave usability cap and the anti-runaway total). */
export async function generateClarificationWave(
  assessmentId: string,
  actorId: string,
  now: string,
  opts?: { sourceAuthorized?: (pageId: string) => boolean },
): Promise<ClarificationQuestion[]> {
  const assessment = await getAssessment(assessmentId);
  if (!assessment) throw new AssessmentRuleError('التقييم غير موجود.', 'ASSESSMENT_NOT_FOUND');
  const sourceAuthorized = opts?.sourceAuthorized ?? (() => false);
  const probes = await buildProbes(assessment, { sourceAuthorized });
  const probeGaps = detectGaps(probes, assessment.level);
  // §5.A — evidence-driven gaps from the collected manifest.
  const manifest = await collectEvidenceManifest({
    level: assessment.level,
    refId: assessment.scope.refId,
    period: normalizeAssessmentPeriod(assessment.period, assessment.periodLabel),
    sourceAuthorized,
    now: new Date(now),
  }).catch(() => null);
  const criteria = assessment.frameworkCriteriaSnapshot.map((c) => ({ id: c.id, dimension: c.dimension }));
  const evidenceGaps = manifest ? detectEvidenceGaps(manifest, criteria) : [];
  const gaps = [...probeGaps, ...evidenceGaps];
  const existing = await loadQuestions(assessmentId);
  const wave = selectQuestionsForWave(gaps, existing);
  const created: ClarificationQuestion[] = [];
  for (const [i, gap] of wave.entries()) {
    const q: ClarificationQuestion = {
      id: `clq-${Date.now().toString(36)}-${i}`,
      assessmentId,
      gapKey: gap.gapKey,
      gapKind: gap.gapKind,
      impact: gap.impact,
      criterionId: gap.criterionId,
      dimension: gap.dimension,
      generationReason: gap.generationReason,
      evidenceSummary: gap.evidenceSummary ?? null,
      evidenceBasis: gap.evidenceBasis ?? [],
      question: gap.question,
      answerType: gap.answerType,
      options: gap.options,
      validation: gap.validation,
      conditionedOn: null,
      priorityOrder: i,
      status: 'PENDING',
      answer: null,
      answerLabel: null,
      answeredAt: null,
      respondentId: null,
      evidenceRefs: [],
      verification: 'UNVERIFIED',
      conclusionImpact: [],
      createdBy: actorId,
      createdAt: now,
      updatedAt: now,
      history: [{ at: now, actorId: actorId, field: 'question', from: null, to: 'PENDING', note: 'سؤال توضيحي — سبب مولد موثق' }],
    };
    created.push(q);
    await createRecordWithId(TABLES.questions, q.id, stripUndefined(q) as unknown as Record<string, unknown>);
  }
  return created;
}

// §11 — duplicate-submission guard. The PENDING→ANSWERED status check
// below already rejects a sequential second answer; this in-process
// registry closes the CONCURRENT window inside one server instance
// (two requests both reading PENDING before either writes). Scope: one
// Node process — separate deployment instances are not coordinated here
// (documented limitation; the stored status remains the durable rule).
const answersInFlight = new Set<string>();

/** Answer a clarification question — validated, adaptive, audited. */
export async function answerClarification(args: {
  questionId: string;
  answer: unknown;
  documentRef?: string;
  respondentId: string;
  managerConfirmed: boolean;
  now: string;
}): Promise<{
  question: ClarificationQuestion;
  followUps: ClarificationQuestion[];
  voidedIds: string[];
  /** §6 — advisory attribution classification when the answer carries one. */
  responsibility: import('./types').ResponsibilityAssessment | null;
  /** §5.F — criteria whose deterministic result the answer changed. */
  criteriaChanged: Array<{ criterionId: string; criterionTitle: string; from: string; to: string }>;
}> {
  if (answersInFlight.has(args.questionId)) {
    throw new AssessmentRuleError(
      'هذه الإجابة قيد الحفظ بالفعل — لا تُرسلها مرتين.',
      'ANSWER_ALREADY_IN_PROGRESS',
    );
  }
  answersInFlight.add(args.questionId);
  try {
    return await answerClarificationOnce(args);
  } finally {
    answersInFlight.delete(args.questionId);
  }
}

async function answerClarificationOnce(args: {
  questionId: string;
  answer: unknown;
  documentRef?: string;
  respondentId: string;
  managerConfirmed: boolean;
  now: string;
}): Promise<{
  question: ClarificationQuestion;
  followUps: ClarificationQuestion[];
  voidedIds: string[];
  /** §6 — advisory attribution classification when the answer carries one. */
  responsibility: import('./types').ResponsibilityAssessment | null;
  /** §5.F — criteria whose deterministic result the answer changed. */
  criteriaChanged: Array<{ criterionId: string; criterionTitle: string; from: string; to: string }>;
}> {
  const rawQuestion = await getById<ClarificationQuestion>(TABLES.questions, args.questionId);
  if (!rawQuestion) throw new AssessmentRuleError('السؤال غير موجود.', 'QUESTION_NOT_FOUND');
  const q = normalizeQuestion(rawQuestion);
  if (q.status !== 'PENDING') {
    throw new AssessmentRuleError('السؤال تمت الإجابة عليه أو أُلغي مسبقاً — السجل محفوظ ولا يُعاد.', 'QUESTION_NOT_PENDING');
  }
  const check = validateAnswer(q, args.answer);
  if (!check.ok) throw new AssessmentRuleError(check.error ?? 'إجابة غير صالحة.', 'INVALID_ANSWER');
  if (q.answerType === 'manager_confirmation' && !args.managerConfirmed) {
    throw new AssessmentRuleError('التأكيد الإداري يتطلب صلاحية الاعتماد (approve).', 'MANAGER_CONFIRMATION_REQUIRES_APPROVE');
  }

  const answered: ClarificationQuestion = {
    ...q,
    status: q.answerType === 'manager_confirmation' ? 'CONFIRMED' : 'ANSWERED',
    answer: q.answerType === 'evidence' ? { documentRef: args.documentRef ?? String((args.answer as { documentRef?: string })?.documentRef ?? '') } : args.answer,
    answerLabel: check.label,
    answeredAt: args.now,
    respondentId: args.respondentId,
    evidenceRefs: q.answerType === 'evidence' ? [args.documentRef ?? String((args.answer as { documentRef?: string })?.documentRef ?? '')] : q.evidenceRefs,
    verification: q.answerType === 'manager_confirmation' || args.managerConfirmed ? 'CONFIRMED' : 'UNVERIFIED',
    updatedAt: args.now,
    conclusionImpact: [
      ...(q.conclusionImpact ?? []),
      { at: args.now, note: `أجاب ${args.respondentId} — ${check.label}. إعادة تقييم المعايير المرتبطة.` },
    ],
  };
  // §6 — attribution answers carry an advisory responsibility trace
  // (documented mapping; conflicts stay UNDETERMINED; never a verdict).
  const responsibility = classifyResponsibilityFromAnswers([answered]);
  if (responsibility) {
    answered.conclusionImpact = [
      ...answered.conclusionImpact,
      { at: args.now, note: responsibility.rationale },
    ];
  }
  await updateRecord(TABLES.questions, q.id, stripUndefined(answered) as unknown as Record<string, unknown>);

  // Adaptive effects: void questions the answer made unnecessary.
  const voidKinds = voidedGapKindsOnAnswer(answered);
  const voidedIds: string[] = [];
  if (voidKinds.length > 0) {
    const all = await loadQuestions(q.assessmentId);
    for (const other of all) {
      if (other.id !== q.id && other.status === 'PENDING' && voidKinds.includes(other.gapKind)) {
        const voided: ClarificationQuestion = {
          ...other,
          status: 'VOIDED',
          updatedAt: args.now,
          history: [
            ...(other.history ?? []),
            { at: args.now, actorId: args.respondentId, field: 'status', from: 'PENDING', to: 'VOIDED', note: 'أصبح غير ضروري بعد إجابة مرتبطة' },
          ],
        };
        await updateRecord(TABLES.questions, other.id, stripUndefined(voided) as unknown as Record<string, unknown>);
        voidedIds.push(other.id);
      }
    }
  }

  // Follow-up questions generated from this answer (adaptive flow).
  const existing = await loadQuestions(q.assessmentId);
  const followUps = followUpGaps(answered);
  const wave = selectQuestionsForWave(followUps, existing);
  const createdFollowUps: ClarificationQuestion[] = [];
  for (const [i, gap] of wave.entries()) {
    const fq: ClarificationQuestion = {
      id: `clq-${Date.now().toString(36)}-f${i}`,
      assessmentId: q.assessmentId,
      gapKey: gap.gapKey,
      gapKind: gap.gapKind,
      impact: gap.impact,
      criterionId: gap.criterionId,
      dimension: gap.dimension,
      generationReason: gap.generationReason,
      question: gap.question,
      answerType: gap.answerType,
      options: gap.options,
      validation: gap.validation,
      conditionedOn: { questionId: q.id, answerIn: [String(q.answer)] },
      priorityOrder: i,
      status: 'PENDING',
      answer: null,
      answerLabel: null,
      answeredAt: null,
      respondentId: null,
      evidenceRefs: [],
      verification: 'UNVERIFIED',
      conclusionImpact: [],
      createdBy: 'clarification_engine',
      createdAt: args.now,
      updatedAt: args.now,
      history: [{ at: args.now, actorId: 'clarification_engine', field: 'question', from: null, to: 'PENDING', note: `سؤال متابعة شرطي بعد ${q.id}` }],
    };
    createdFollowUps.push(fq);
    await createRecordWithId(TABLES.questions, fq.id, stripUndefined(fq) as unknown as Record<string, unknown>);
  }

  // §5.F — answer impact: a VALIDATED answer that changes the evidence
  // of a clarification-measured criterion recalculates ONLY that
  // criterion (never a blanket rescore); the change is traced on the
  // question's audit trail. Evidence is not an automatic bonus — the
  // deterministic answerBandMap decides, and results may stay as they
  // were (recorded honestly as unchanged).
  const criteriaChanged: Array<{ criterionId: string; criterionTitle: string; from: string; to: string }> = [];
  if (answered.criterionId) {
    const assessment = await getAssessment(q.assessmentId);
    const snapEntry = assessment?.frameworkCriteriaSnapshot.find((c) => c.id === answered.criterionId);
    if (snapEntry?.measurement === 'clarification') {
      const rows = await loadCriterionResults(q.assessmentId);
      const row = rows.find((r) => r.criterionId === answered.criterionId);
      if (row) {
        const beforeState = row.dataState;
        const beforeBand = row.band;
        const next = await autoEvaluateCriterion({
          assessmentId: q.assessmentId,
          criterionResultId: row.id,
          actorId: 'clarification_engine',
          now: args.now,
        });
        if (next.dataState !== beforeState || next.band !== beforeBand) {
          criteriaChanged.push({
            criterionId: row.criterionId,
            criterionTitle: row.criterionTitle,
            from: beforeBand !== null ? String(beforeBand) : beforeState,
            to: next.band !== null ? String(next.band) : next.dataState,
          });
        }
      }
    }
  }
  if (responsibility || criteriaChanged.length > 0) {
    const notes: Array<{ at: string; note: string }> = [];
    if (criteriaChanged.length > 0) {
      notes.push({
        at: args.now,
        note: `أثر الإجابة على التقييم: ${criteriaChanged.map((c) => `«${c.criterionTitle}» من ${c.from} إلى ${c.to}`).join('؛ ')}.`,
      });
    }
    await updateRecord(TABLES.questions, q.id, stripUndefined({
      conclusionImpact: [...answered.conclusionImpact, ...notes],
      updatedAt: args.now,
    }) as unknown as Record<string, unknown>);
    answered.conclusionImpact = [...answered.conclusionImpact, ...notes];
  }

  await recomputeAndPersist(q.assessmentId, args.now);
  return { question: answered, followUps: createdFollowUps, voidedIds, responsibility, criteriaChanged };
}

/** Does this question's answer unlock deterministic scoring of its criterion? */
export function questionUnlocksCriterion(q: ClarificationQuestion): boolean {
  return answerUnlocksCriterion(q);
}

// ── Findings (confirmed vs provisional) + recurrence (§10) ─────

export async function createFinding(args: {
  assessmentId: string;
  dimension: AssessmentFinding['dimension'];
  criterionId: string | null;
  kind: AssessmentFinding['kind'];
  title: string;
  description: string;
  severity: AssessmentFinding['severity'];
  evidenceIds: string[];
  capaId: string | null;
  riskRefId: string | null;
  actorId: string;
  now: string;
}): Promise<{ finding: AssessmentFinding; recurrence: ReturnType<typeof detectRecurrence> }> {
  const assessment = await getAssessment(args.assessmentId);
  if (!assessment) throw new AssessmentRuleError('التقييم غير موجود.', 'ASSESSMENT_NOT_FOUND');

  const evidenceStatusById = await evidenceStatusMap();
  const hasVerifiedEvidence = args.evidenceIds.some((id) => evidenceStatusById.get(id) === 'VERIFIED');
  const verification: AssessmentFinding['verification'] = hasVerifiedEvidence
    ? 'confirmed'
    : (assessment.completeness === 'PARTIAL' || assessment.completeness === 'PENDING_CLARIFICATION' || assessment.completeness === 'INSUFFICIENT_DATA')
      ? 'provisional'
      : 'unverified';

  const priorFindings = await loadFindings(args.assessmentId);
  const actions = await loadActions(args.assessmentId);
  const id = `fnd-${Date.now().toString(36)}-${priorFindings.length}`;
  const finding: AssessmentFinding = {
    id,
    assessmentId: args.assessmentId,
    dimension: args.dimension,
    criterionId: args.criterionId,
    kind: args.kind,
    title: args.title.trim(),
    description: args.description.trim(),
    severity: args.severity,
    verification,
    signature: findingSignature(args.dimension, args.kind, args.title, args.description),
    recurrenceOf: null,
    capaId: args.capaId,
    riskRefId: args.riskRefId,
    evidenceIds: args.evidenceIds,
    createdBy: args.actorId,
    createdAt: args.now,
    updatedAt: args.now,
    history: [{ at: args.now, actorId: args.actorId, field: 'finding', from: null, to: verification, note: 'إنشاء النتيجة' }],
  };

  const recurrence = detectRecurrence(finding, priorFindings, actions);
  if (recurrence) {
    finding.recurrenceOf = recurrence.recurrentOfFindingId;
    finding.history = [
      ...finding.history,
      { at: args.now, actorId: 'assessment_engine', field: 'recurrence', from: null, to: recurrence.recurrentOfFindingId, note: recurrence.recommendation },
    ];
  }
  await createRecordWithId(TABLES.findings, id, stripUndefined(finding) as unknown as Record<string, unknown>);

  if (recurrence) {
    const flagged = flagActionsQuestionable(actions, recurrence.actionIds, 'assessment_engine', args.now);
    for (const a of flagged) {
      await updateRecord(TABLES.actions, a.id, stripUndefined(a) as unknown as Record<string, unknown>);
    }
  }

  // Critical/high findings alert the owner through the central system.
  if (finding.severity === 'critical' || finding.severity === 'high') {
    void createSmartNotification({
      title: finding.severity === 'critical' ? 'نتيجة تقييم حرجة' : 'نتيجة تقييم عالية الأهمية',
      description: `«${finding.title}» — ${finding.verification === 'confirmed' ? 'نتيجة مؤكدة' : 'نتيجة استرشادية/غير مؤكدة'} في تقييم ${assessment.title}.`,
      priority: 'high',
      category: 'system',
      sourceModule: 'corporateAssessment',
      targetPage: 'corporateAssessment',
      employeeId: null,
      sourceType: 'automation',
    }).catch((err) => console.error('[assessment] finding notification failed:', err));
  }

  await recomputeAndPersist(args.assessmentId, args.now);
  return { finding, recurrence };
}

// ── Canonical-engine links (compliance_link / risk_link) ───────

/** Phase 3A rows for a standard — rows carry assessmentId only, so the
 *  standard is resolved through its compliance assessment runs. */
export async function requirementRowsForStandard(
  standardId: string,
): Promise<RequirementAssessment[]> {
  const runs = await getAll<ComplianceAssessmentLite>('complianceAssessments');
  const runIds = new Set(runs.filter((r) => r.standardId === standardId).map((r) => r.id));
  const rows = await getAll<RequirementAssessment>('requirementAssessments');
  return rows.filter((r) => runIds.has(r.assessmentId));
}

/** Minimal shape needed from Phase 3A compliance assessment runs. */
interface ComplianceAssessmentLite { id: string; standardId: string }

export async function complianceRowsForStandard(
  code: string,
): Promise<Array<{ result: string; requirementId: string }>> {
  const standards = await getAll<StandardRecord>('standards');
  const std = standards.find((s) => s.code === code);
  if (!std) return [];
  const rows = await requirementRowsForStandard(std.id);
  return rows.map((r) => ({ result: r.result, requirementId: r.requirementId }));
}

/** Canonical risk factor outputs for the scope's employees — read verbatim. */
export async function canonicalRiskLevelsForScope(
  employeeIds: string[],
): Promise<Array<'low' | 'medium' | 'high' | 'critical'>> {
  if (employeeIds.length === 0) return [];
  const batch = await getAllBatch([
    'attendance', 'qualityDeductions', 'hrDeductions', 'followUps', 'complaints', 'capaCases',
  ]);
  const now = new Date();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 86400000).toISOString().slice(0, 10);
  const identityOf: IdentityKeyOf = (id) => id ?? null;
  const factors = buildRiskFactors(
    {
      attendance: batch.get('attendance') ?? [],
      qualityDeductions: batch.get('qualityDeductions') ?? [],
      hrDeductions: batch.get('hrDeductions') ?? [],
      followUps: batch.get('followUps') ?? [],
      complaints: batch.get('complaints') ?? [],
      capaCases: batch.get('capaCases') ?? [],
    },
    identityOf,
    { monthKey: null, now, thirtyDaysAgoStr: thirtyDaysAgo },
  );
  const levels: Array<'low' | 'medium' | 'high' | 'critical'> = [];
  for (const empId of employeeIds) {
    const bundle = factors.get(empId);
    if (bundle?.result?.level) levels.push(bundle.result.level);
  }
  return levels;
}

/** Canonical risk-v2 frame result for a scope — see canonicalRiskClassificationsForScope. */
export interface CanonicalRiskClassifications {
  /** false → the canonical engine did not run; `levels` is empty. */
  available: boolean;
  /** ASSESSED people only — one classification per PERSON (duplicate records collapse). */
  levels: RiskClassification[];
  /** Employee records in scope. */
  employees: number;
  methodologyVersion: string;
  configFingerprint: string;
  frame: AssessmentFrame | null;
  assessmentMode: AssessmentMode | null;
  /** People per canonical status (assessee + non-assessed). */
  byStatus: Partial<Record<AssessmentStatus, number>>;
  /** Employee record id → its canonical status (every record of a person maps alike). */
  statusByEmployeeId: Map<string, AssessmentStatus>;
}

/**
 * Canonical risk-v2 classifications for the scope's employees
 * (docs/RISK-METHODOLOGY.md §11): the frame ending at `now`'s month,
 * ASSESSED people only — a non-assessed person has no classification
 * and is never read as "low". The SUBJECT's own employees bound the
 * evidence (the result belongs to the assessed subject, not to the
 * viewer), and the canonical pass never throws.
 */
export async function canonicalRiskClassificationsForScope(
  employeeIds: string[],
  now: Date = new Date(),
): Promise<CanonicalRiskClassifications> {
  const loaded = await loadConsumerRiskAssessments({
    endMonth: monthKeyOfDate(now),
    now,
    employeeIds,
    scope: { employeeRecordIds: new Set(employeeIds) },
    logTag: 'corporate-assessment risk_link',
  });
  const levels: RiskClassification[] = [];
  const byStatus: Partial<Record<AssessmentStatus, number>> = {};
  const statusByEmployeeId = new Map<string, AssessmentStatus>();
  const counted = new Set<unknown>();
  for (const employeeId of employeeIds) {
    const summary = loaded.byEmployeeId.get(employeeId);
    if (!summary) continue;
    statusByEmployeeId.set(employeeId, summary.status);
    if (counted.has(summary)) continue; // one unit per person
    counted.add(summary);
    byStatus[summary.status] = (byStatus[summary.status] ?? 0) + 1;
    if (summary.status === 'ASSESSED' && summary.classification) levels.push(summary.classification);
  }
  return {
    available: loaded.available,
    levels,
    employees: employeeIds.length,
    methodologyVersion: RISK_METHODOLOGY_VERSION,
    configFingerprint: CONFIG_FINGERPRINT,
    frame: loaded.frame,
    assessmentMode: loaded.assessmentMode,
    byStatus,
    statusByEmployeeId,
  };
}

/** The employee's current risk level for the data-collection probe — see currentRiskLevelForEmployee. */
export interface CurrentRiskLevel {
  basis: RiskConsumerAuthority;
  fellBack: boolean;
  /** null = no assessed classification (a non-assessed result, or no legacy result). */
  level: RiskClassification | null;
  /** The canonical status behind a non-assessed level (null under risk-v1 / when unavailable). */
  status: AssessmentStatus | null;
}

/**
 * The employee's CURRENT risk level, read through the consumer
 * authority: risk-v1 → the legacy level; risk-v2 → the canonical
 * classification of an ASSESSED result only, otherwise null with the
 * status (never read as "low"). Never throws.
 */
export async function currentRiskLevelForEmployee(
  employeeId: string,
  now: Date = new Date(),
): Promise<CurrentRiskLevel> {
  const [legacyLevels, canonical] = await Promise.all([
    canonicalRiskLevelsForScope([employeeId]),
    RISK_CONSUMER_AUTHORITY === 'risk-v2'
      ? canonicalRiskClassificationsForScope([employeeId], now)
      : Promise.resolve(null),
  ]);
  const resolved = resolveRiskLinkLevels({
    v1Levels: legacyLevels,
    v2: canonical && { available: canonical.available, levels: canonical.levels, employees: canonical.employees },
  });
  if (resolved.basis === 'risk-v2' && canonical) {
    return {
      basis: 'risk-v2',
      fellBack: false,
      level: resolved.levels[0] ?? null,
      status: canonical.statusByEmployeeId.get(employeeId) ?? null,
    };
  }
  return { basis: resolved.basis, fellBack: resolved.fellBack, level: resolved.levels[0] ?? null, status: null };
}

// ── Canonical-engine criterion evaluation (compliance/risk links) ──

/** Deterministic auto-evaluation of a criterion from canonical engine
 *  outputs (§7.1 measurement methods). Manual/clarification criteria
 *  keep their own paths. */
export async function autoEvaluateCriterion(args: {
  assessmentId: string;
  criterionResultId: string;
  actorId: string;
  now: string;
}): Promise<AssessmentCriterionResult> {
  const assessment = await getAssessment(args.assessmentId);
  if (!assessment) throw new AssessmentRuleError('التقييم غير موجود.', 'ASSESSMENT_NOT_FOUND');
  const rawRow = await getById<AssessmentCriterionResult>(TABLES.results, args.criterionResultId);
  if (!rawRow || rawRow.assessmentId !== args.assessmentId) {
    throw new AssessmentRuleError('سجل المعيار غير موجود.', 'CRITERION_NOT_FOUND');
  }
  const row = normalizeResultRow(rawRow);
  const framework = await getFramework(assessment.frameworkId);
  const config = framework?.criteria.find((c) => c.id === row.criterionId);
  const measurement = assessment.frameworkCriteriaSnapshot.find((c) => c.id === row.criterionId)?.measurement
    ?? config?.measurement ?? 'manual_band';

  let band: number | null = null;
  let forcedState: CriterionDataState | null = null;
  const sourceRefs: Record<string, string> = {};
  // Criterion-specific explanation for the audit trail (falls back to the generic note).
  let trailNote: string | null = null;

  if (measurement === 'compliance_link') {
    const code = config?.standardCode ?? 'ISO9001';
    const rows = await complianceRowsForStandard(code);
    const outcome = bandFromComplianceRows(rows);
    band = outcome.band;
    sourceRefs.standardCode = code;
  } else if (measurement === 'kpi_link') {
    if (assessment.level !== 'employee' || !assessment.scope.refId) {
      forcedState = 'NOT_MEASURABLE';
      trailNote = 'تقرير KPI الفردي ينطبق على تقييم الموظف فقط — لا يُفترض صفر';
      sourceRefs.kpiNote = trailNote;
    } else {
      // §3 — the period is the assessment's persisted window. A single
      // month keeps the EXACT legacy single-report branches; a bounded
      // window aggregates the per-month engine ratios VERBATIM (mean of
      // weightedTotal/availableWeight per month — no renormalization)
      // and discloses months without stored values.
      const period = normalizeAssessmentPeriod(assessment.period, assessment.periodLabel);
      const kpi = await collectKpiFactsForPeriod(assessment.scope.refId, period);
      trailNote = describeKpiPeriodFacts(kpi);
      sourceRefs.note = trailNote;
      if (period.months.length === 1) {
        if (kpiIsNotMeasurable(kpi)) {
          // The canonical engine itself states that no KPI applies — nothing to measure.
          forcedState = 'NOT_MEASURABLE';
          sourceRefs.kpiOutcome = String(kpi.outcomeStatus);
        } else if (kpi.hasResult && kpi.overallStatus === 'COMPLETE'
            && kpi.weightedTotal !== null && kpi.availableWeight !== null && kpi.availableWeight > 0) {
          // COMPLETE is the ENGINE's verdict (every active component carries a
          // value). The numbers are read verbatim; only the 0–4 translation
          // is the assessment's. An INCOMPLETE result is never renormalised
          // onto its available weight — it stays insufficient, with the
          // engine's partial figures quoted in the trail note.
          band = bandFromKpiRatio(kpi.weightedTotal / kpi.availableWeight);
          sourceRefs.kpiEngine = 'kpi-reporting/EMPLOYEE';
          sourceRefs.kpiMonth = kpi.monthKey;
          sourceRefs.kpiTotal = `${kpi.weightedTotal}/${kpi.availableWeight}`;
          if (kpi.schemeTitle) sourceRefs.scheme = kpi.schemeTitle;
        } else {
          forcedState = 'INSUFFICIENT_DATA';
          if (kpi.outcomeStatus) sourceRefs.kpiOutcome = kpi.outcomeStatus;
          if (kpi.monthKey !== assessment.periodLabel) sourceRefs.kpiMonth = kpi.monthKey;
        }
      } else {
        const valueMonths = (kpi.months ?? []).filter((m) => m.weightedTotal !== null && (m.availableWeight ?? 0) > 0);
        if (kpi.hasResult && kpi.meanRatio !== null && valueMonths.length > 0) {
          band = bandFromKpiRatio(kpi.meanRatio);
          sourceRefs.kpiEngine = 'kpi-reporting/EMPLOYEE + monthSnapshots (frozen-first)';
          sourceRefs.kpiMonths = valueMonths.map((m) => `${m.month}:${m.weightedTotal}/${m.availableWeight}`).join(',');
          sourceRefs.kpiMeanRatio = String(kpi.meanRatio);
          if (kpi.monthsMissing.length > 0) sourceRefs.kpiMissingMonths = kpi.monthsMissing.join(',');
          if (kpi.schemeTitle) sourceRefs.scheme = kpi.schemeTitle;
        } else {
          forcedState = 'INSUFFICIENT_DATA';
          if (kpi.outcomeStatus) sourceRefs.kpiOutcome = kpi.outcomeStatus;
          if (kpi.monthsMissing.length > 0) sourceRefs.kpiMissingMonths = kpi.monthsMissing.join(',');
        }
      }
    }
  } else if (measurement === 'risk_link') {
    const employeeIds = assessment.level === 'employee' && assessment.scope.refId
      ? [assessment.scope.refId]
      : (assessment.level !== 'organization' && assessment.scope.refId)
        ? await unitEmployeeIds(assessment.scope.refId)
        : (await getAll<{ id: string }>('employees')).map((e) => e.id);
    const levels = await canonicalRiskLevelsForScope(employeeIds);
    // Which engine's levels feed the band is the consumer authority's
    // call (docs/RISK-METHODOLOGY.md §11). The shipped risk-v1 keeps
    // today's refs byte-for-byte; risk-v2 reads ASSESSED employees
    // only and reports the rest. The canonical pass runs only when
    // its result can be used.
    const authority = RISK_CONSUMER_AUTHORITY;
    const canonical = authority === 'risk-v2'
      ? await canonicalRiskClassificationsForScope(employeeIds, new Date(args.now))
      : null;
    const riskLevels = resolveRiskLinkLevels({
      v1Levels: levels,
      v2: canonical && { available: canonical.available, levels: canonical.levels, employees: canonical.employees },
      authority,
    });
    band = bandFromRiskLevels(riskLevels.levels);
    if (riskLevels.basis === 'risk-v2' && canonical) {
      sourceRefs.riskEngine = `risk-assessment/assessEmployeeScope (${canonical.methodologyVersion})`;
      sourceRefs.scopedEmployees = String(employeeIds.length);
      sourceRefs.riskMethodologyVersion = canonical.methodologyVersion;
      sourceRefs.riskConfigFingerprint = canonical.configFingerprint;
      if (canonical.frame) sourceRefs.riskFrame = `${canonical.frame.from}..${canonical.frame.to}`;
      if (canonical.assessmentMode) sourceRefs.riskAssessmentMode = canonical.assessmentMode;
      sourceRefs.riskAssessed = String(canonical.levels.length);
      sourceRefs.riskNotAssessed = String(riskLevels.notAssessed);
      trailNote = canonical.levels.length === 0
        ? 'لا يوجد موظف مقيَّم ضمن النطاق في الإطار — لا يُقرّ بصفر'
        : `نطاق الخطر من تصنيف ${canonical.levels.length} موظفاً مقيَّماً (${riskLevels.notAssessed} بدون تقييم) — التقييم المنهجي risk-v2`;
    } else {
      sourceRefs.riskEngine = 'risk-intelligence/buildRiskFactors';
      sourceRefs.scopedEmployees = String(employeeIds.length);
      if (riskLevels.fellBack) {
        sourceRefs.riskFallback = 'risk-v2 unavailable — legacy levels read';
        trailNote = 'التقييم المنهجي risk-v2 غير متاح — قُرئت مستويات الخطر القديمة';
      }
    }
  } else if (measurement === 'clarification') {
    const questions = (await loadQuestions(args.assessmentId))
      .filter((q) => q.criterionId === row.criterionId && (q.status === 'ANSWERED' || q.status === 'CONFIRMED'));
    const map = config?.answerBandMap ?? { yes: 3, no: 1 };
    if (questions.length > 0) {
      const bands = questions.map((q) => map[String(q.answer)] ?? null).filter((b): b is number => b !== null);
      band = bands.length > 0 ? Math.round((bands.reduce((s, b) => s + b, 0) / bands.length) * 100) / 100 : null;
      sourceRefs.clarifications = questions.map((q) => q.id).join(',');
    }
  } else {
    throw new AssessmentRuleError(
      'المعيار يُقيَّم يدوياً — استخدم التقييم اليدوي بأشرطة الملاحظة.',
      'NOT_AUTO_EVALUABLE',
    );
  }

  const dataState: CriterionDataState = forcedState ?? (band === null ? 'INSUFFICIENT_DATA' : 'EVALUATED');
  const next: AssessmentCriterionResult = pushHistory(
    {
      ...row,
      dataState,
      band,
      sourceRefs,
      assessedBy: dataState === 'EVALUATED' ? args.actorId : row.assessedBy,
      assessedAt: dataState === 'EVALUATED' ? args.now : row.assessedAt,
      updatedAt: args.now,
    },
    {
      at: args.now, actorId: args.actorId, field: 'dataState',
      from: row.dataState, to: dataState,
      note: trailNote
        ? `${trailNote} — تقييم تلقائي (${measurement}) من مخرجات المحرك القانوني`
        : band === null ? 'لا توجد مخرجات كافية من المحرك القانوني — لا يُعتبر صفراً' : `تقييم تلقائي (${measurement}) — مخرجات المحرك القانوني حرفياً`,
    },
  );
  await updateRecord(TABLES.results, row.id, stripUndefined(next) as unknown as Record<string, unknown>);
  await recomputeAndPersist(args.assessmentId, args.now);
  return next;
}

// ── Improvement plan generation (§9) — findings → proposals ────

/**
 * Turn assessment findings into weekly/monthly PROPOSALS (status
 * CREATED). Every action is tied to a real finding — nothing generic.
 * Managers then assign (approve), modify, reject, or defer. Re-running
 * the same cadence in the same bucket never duplicates an action.
 */
export async function generatePlanFromFindings(args: {
  assessmentId: string;
  cadence: PlanCadence;
  actorId: string;
  now: string;
}): Promise<{ created: ImprovementAction[]; skippedExisting: number }> {
  const assessment = await getAssessment(args.assessmentId);
  if (!assessment) throw new AssessmentRuleError('التقييم غير موجود.', 'ASSESSMENT_NOT_FOUND');
  const findings = (await loadFindings(args.assessmentId))
    .filter((f) => f.verification === 'confirmed' || f.verification === 'provisional');
  const existing = await loadActions(args.assessmentId);
  const proposals = generatePlanProposals(findings, args.cadence, new Date(args.now));

  const created: ImprovementAction[] = [];
  let skippedExisting = 0;
  for (const p of proposals) {
    const duplicate = existing.some(
      (a) => a.findingId === p.findingId && a.planCadence === p.planCadence && a.planBucket === p.planBucket,
    );
    if (duplicate) { skippedExisting += 1; continue; }
    const id = `aim-${Date.now().toString(36)}-${created.length}`;
    const record: ImprovementAction = {
      id,
      assessmentId: args.assessmentId,
      findingId: p.findingId,
      rootCauseId: null,
      planCadence: p.planCadence,
      planBucket: p.planBucket,
      title: p.title,
      description: p.description,
      priority: p.priority,
      expectedResult: p.expectedResult,
      responsibleId: null,
      supportingDepartment: null,
      startDate: args.now.slice(0, 10),
      dueDate: suggestedDueDate(new Date(args.now), p.priority),
      requiredResources: '',
      successIndicator: p.successIndicator,
      baselineValue: null,
      targetValue: null,
      verificationMethod: p.verificationMethod,
      evidenceRequirements: p.requiresCapaRecommendation
        ? `${p.evidenceRequirements} — يوصى بفتح حالة CAPA وربطها (المحرك القانوني للإجراءات التصحيحية).`
        : p.evidenceRequirements,
      status: 'CREATED',
      capaId: null,
      proposedBy: args.actorId,
      decidedBy: null,
      decisionNote: null,
      effectiveness: { verdict: 'pending', evaluatedAt: null, evaluatedBy: null, measuredResult: null, note: null, recurrenceDetected: false },
      history: [{ at: args.now, actorId: args.actorId, field: 'status', from: null, to: 'CREATED', note: `مقترح من النتيجة ${p.findingId}` }],
      createdAt: args.now,
      updatedAt: args.now,
    };
    await createRecordWithId(TABLES.actions, id, stripUndefined(record) as unknown as Record<string, unknown>);
    created.push(record);
  }
  return { created, skippedExisting };
}

// ── Framework criteria helpers ─────────────────────────────────

/** Visibility filter for improvement actions by responsible employee —
 *  the scope CONTEXT comes from the canonical scope engine; only the
 *  field mapping (responsibleId) is assessment-specific. */
export function filterImprovementActionsByScope(
  actions: ImprovementAction[],
  scopeCtx: { isUnrestricted: boolean; includes: (employeeId: string) => boolean },
): ImprovementAction[] {
  if (scopeCtx.isUnrestricted) return actions;
  return actions.filter((a) => !a.responsibleId || scopeCtx.includes(a.responsibleId));
}

export async function listActiveFrameworks(): Promise<AssessmentFramework[]> {
  await ensureAssessmentFrameworksSeed();
  const all = await getAll<AssessmentFramework>(FRAMEWORK_TABLE);
  return all.filter((f) => f.status === 'active').sort((a, b) => a.departmentKey.localeCompare(b.departmentKey));
}
