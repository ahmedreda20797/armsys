// ══════════════════════════════════════════════════════════════
//  Standards & Compliance — service layer (Phase 3A)
//
//  ALL workflow rules live here (routes stay thin):
//    • Assessment rules — COMPLIANT requires VERIFIED evidence AND a
//      reviewer endorsement; NOT_APPLICABLE requires a documented
//      justification AND approval; missing data is never compliance;
//      a completed implementation task never auto-complies a
//      requirement.
//    • Evidence lifecycle — DRAFT → SUBMITTED → UNDER_REVIEW →
//      VERIFIED/REJECTED, plus EXPIRED/SUPERSEDED; verified evidence
//      must not silently deprecate: expiry/supersede flags the owning
//      requirement assessments back to PENDING_VERIFICATION.
//    • Implementation actions — status transitions; completion does NOT
//      touch the assessment result (verification happens through
//      evidence + review).
//    • Dashboard — separated counts per state with explicit basis and
//      disclaimers (no single percentage implying certification).
//
//  §AUDIT — every mutation appends an immutable history entry on the
//  record (actor, field, from→to, note) — historical reproducibility.
//
//  §SCOPE — visibility filtering for employee-linked rows (actions'
//  assignedTo) uses the canonical scope engine; standards/requirements
//  are organizational content (readable by viewers of the page).
// ══════════════════════════════════════════════════════════════

import { getAll, getById, getEmployeeMap } from '@/lib/db';
import type { EmployeeScopeContext } from '@/lib/scope';

import { createSmartNotification } from '@/lib/rules-engine';
import type {
  AssessmentResult,
  ComplianceAction,
  ComplianceAssessment,
  ComplianceDashboard,
  ComplianceEvidence,
  EvidenceStatus,
  ImplementationActionStatus,
  InternalAudit,
  RequirementAssessment,
  StandardRequirement,
} from './types';

const HISTORY_LIMIT = 200;

export class StandardsRuleError extends Error {
  constructor(message: string, public readonly errorKey: string) {
    super(message);
  }
}

/**
 * Firebase RTDB throws on ANY `undefined` inside the written graph
 * (in-memory test stubs tolerate it — the real DB does not) and drops
 * empty-array keys on round-trip. Every standards write boundary runs
 * its payload through this before touching the DB.
 */
export function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => stripUndefined(v)) as unknown as T;
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) out[k] = stripUndefined(v);
    }
    return out as unknown as T;
  }
  return value;
}

/** Append an immutable history entry (bounded). `note` is omitted when
 *  absent — a raw `note: undefined` would fail the RTDB write. */
export function pushHistory<T extends { history?: Array<{ at: string; actorId: string; field: string; from: string | null; to: string | null; note?: string }> }>(
  record: T,
  entry: { at: string; actorId: string; field: string; from: string | null; to: string | null; note?: string },
): T {
  const note = entry.note !== undefined && entry.note !== null && String(entry.note).trim() !== ''
    ? String(entry.note).trim()
    : undefined;
  const clean: { at: string; actorId: string; field: string; from: string | null; to: string | null; note?: string } =
    note === undefined
      ? { at: entry.at, actorId: entry.actorId, field: entry.field, from: entry.from, to: entry.to }
      : { at: entry.at, actorId: entry.actorId, field: entry.field, from: entry.from, to: entry.to, note };
  const history = [...(record.history ?? []), clean];
  return { ...record, history: history.slice(-HISTORY_LIMIT) };
}

/** RTDB drops empty-array keys — arrays are ALWAYS served back as arrays. */
export function normalizeRequirementRow(r: RequirementAssessment): RequirementAssessment {
  return {
    ...r,
    evidenceIds: Array.isArray(r.evidenceIds) ? r.evidenceIds : [],
    requiredActions: Array.isArray(r.requiredActions) ? r.requiredActions : [],
    approvalHistory: Array.isArray(r.approvalHistory) ? r.approvalHistory : [],
    history: Array.isArray(r.history) ? r.history : [],
  };
}

/** Same contract for internal audits (findings + id lists). */
export function normalizeAudit(a: InternalAudit): InternalAudit {
  return {
    ...a,
    findings: Array.isArray(a.findings) ? a.findings : [],
    auditorIds: Array.isArray(a.auditorIds) ? a.auditorIds : [],
    auditorNames: Array.isArray(a.auditorNames) ? a.auditorNames : [],
    departmentIds: Array.isArray(a.departmentIds) ? a.departmentIds : [],
    checklistRequirementIds: Array.isArray(a.checklistRequirementIds) ? a.checklistRequirementIds : [],
  };
}

// ─────────────────────────────────────────────────────────────
//  Evidence lifecycle
// ─────────────────────────────────────────────────────────────

const EVIDENCE_TRANSITIONS: Record<EvidenceStatus, EvidenceStatus[]> = {
  DRAFT: ['SUBMITTED'],
  SUBMITTED: ['UNDER_REVIEW', 'REJECTED'],
  UNDER_REVIEW: ['VERIFIED', 'REJECTED'],
  VERIFIED: ['EXPIRED', 'SUPERSEDED'],
  REJECTED: ['DRAFT', 'SUPERSEDED'],
  EXPIRED: ['SUPERSEDED'],
  SUPERSEDED: [],
};

/** Is this evidence status acceptable as compliance support? */
export function isEvidenceValidForCompliance(e: ComplianceEvidence, now: Date = new Date()): boolean {
  if (e.status !== 'VERIFIED') return false;
  if (e.expiryDate) {
    const exp = new Date(e.expiryDate).getTime();
    if (Number.isFinite(exp) && exp < now.getTime()) return false;
  }
  return true;
}

export interface EvidenceTransitionInput {
  action: 'submit' | 'start_review' | 'verify' | 'reject' | 'expire' | 'supersede' | 'back_to_draft';
  actorId: string;
  actorName: string;
  comment?: string;
  now: string;
}

/** Apply an evidence transition with full rule validation. */
export function transitionEvidence(
  evidence: ComplianceEvidence,
  input: EvidenceTransitionInput,
): { next: ComplianceEvidence; notify?: { title: string; description: string; employeeId: string | null } } {
  const target: Record<EvidenceTransitionInput['action'], EvidenceStatus> = {
    submit: 'SUBMITTED',
    start_review: 'UNDER_REVIEW',
    verify: 'VERIFIED',
    reject: 'REJECTED',
    expire: 'EXPIRED',
    supersede: 'SUPERSEDED',
    back_to_draft: 'DRAFT',
  };
  const to = target[input.action];
  if (!EVIDENCE_TRANSITIONS[evidence.status].includes(to)) {
    throw new StandardsRuleError(
      `لا يمكن الانتقال من ${evidence.status} إلى ${to} — تسلسل الحالات غير صحيح.`,
      'INVALID_TRANSITION',
    );
  }

  const next: ComplianceEvidence = pushHistory(
    { ...evidence, status: to, updatedAt: input.now },
    { at: input.now, actorId: input.actorId, field: 'status', from: evidence.status, to, note: input.comment },
  );

  let notify: { title: string; description: string; employeeId: string | null } | undefined;

  switch (input.action) {
    case 'submit':
      next.submittedById = input.actorId;
      next.submittedByName = input.actorName;
      notify = {
        title: 'دليل امتثال بانتظار المراجعة',
        description: `تم تقديم الدليل «${evidence.title}» للمراجعة والتحقق.`,
        employeeId: null,
      };
      break;
    case 'start_review':
      next.reviewerId = input.actorId;
      next.reviewerName = input.actorName;
      next.reviewedAt = input.now;
      break;
    case 'verify':
      // Verification is a separate authority — enforced at the route by
      // the page permission; the transition itself records the reviewer.
      next.reviewerId = input.actorId;
      next.reviewerName = input.actorName;
      next.reviewComments = input.comment ?? next.reviewComments;
      next.reviewedAt = input.now;
      notify = {
        title: 'تم التحقق من دليل امتثال',
        description: `دليل «${evidence.title}» أصبح VERIFIED ويمكنه دعم نتائج التقييم.`,
        employeeId: evidence.submittedById,
      };
      break;
    case 'reject':
      next.reviewerId = input.actorId;
      next.reviewerName = input.actorName;
      next.reviewComments = input.comment ?? '';
      next.reviewedAt = input.now;
      notify = {
        title: 'تم رفض دليل امتثال',
        description: `دليل «${evidence.title}» مرفوض${input.comment ? ` — ${input.comment}` : '.'} يمكن تعديله وإعادة تقديمه.`,
        employeeId: evidence.submittedById,
      };
      break;
    case 'supersede':
      next.supersededById = input.actorId;
      break;
    default:
      break;
  }
  return { next, notify };
}

/** An evidence transition must flag owning requirement assessments whose
    compliance depended on it (expiry/rejection/supersede devalues it). */
export function assessmentLosesEvidence(
  assessment: RequirementAssessment,
  evidenceId: string,
): boolean {
  return assessment.evidenceIds.includes(evidenceId)
    && (assessment.result === 'COMPLIANT' || assessment.result === 'PENDING_VERIFICATION');
}

// ─────────────────────────────────────────────────────────────
//  Assessment rules
// ─────────────────────────────────────────────────────────────

const COMPLIANT_REQUIRED_STATES = ['COMPLIANT'] as const;

/** The verified evidence ids behind one requirement assessment. */
export async function verifiedEvidenceIdsFor(
  assessmentId: string,
  requirementId: string,
): Promise<Set<string>> {
  const all = await getAll<ComplianceEvidence>('complianceEvidence');
  const now = new Date();
  const ids = new Set<string>();
  for (const e of all) {
    if (e.assessmentId !== assessmentId) continue;
    if (e.requirementId && e.requirementId !== requirementId) continue;
    if (isEvidenceValidForCompliance(e, now)) ids.add(e.id);
  }
  return ids;
}

export interface AssessInput {
  result: AssessmentResult;
  actorId: string;
  actorName: string;
  explanation: string;
  evidenceIds: string[];
  gaps: string;
  riskLevel: RequirementAssessment['riskLevel'];
  requiredActions: string[];
  justification?: string;
  now: string;
}

/**
 * Apply an assessment result with ALL workflow rules enforced:
 *   • COMPLIANT ⇒ ≥1 VERIFIED evidence (from the submitted evidenceIds,
 *     actually VERIFIED + unexpired) AND a non-empty explanation.
 *   • NOT_APPLICABLE ⇒ documented justification (≥10 chars).
 *   • The assessor cannot grant COMPLIANT alone: the result lands as
 *     PENDING_VERIFICATION until a reviewer endorses it (approval is the
 *     separate authority). NON_COMPLIANT/PARTIALLY are direct.
 */
export function applyAssessment(
  current: RequirementAssessment,
  evidence: ComplianceEvidence[],
  input: AssessInput,
  opts: { reviewerEndorsed: boolean },
): RequirementAssessment {
  let result = input.result;

  const providedValid = input.evidenceIds.filter((id) =>
    evidence.some((e) => e.id === id && isEvidenceValidForCompliance(e, new Date(input.now))),
  );

  if (result === 'COMPLIANT') {
    if (providedValid.length === 0) {
      throw new StandardsRuleError(
        'لا يمكن اعتماد COMPLIANT بدون دليل واحد على الأقل بحالة VERIFIED وغير منتهي الصلاحية.',
        'COMPLIANT_REQUIRES_VERIFIED_EVIDENCE',
      );
    }
    if (!input.explanation || input.explanation.trim().length < 10) {
      throw new StandardsRuleError('التقييم COMPLIANT يتطلب شرحاً موجباً لا يقل عن 10 أحرف.', 'EXPLANATION_REQUIRED');
    }
    if (!opts.reviewerEndorsed) {
      // Assessor submits — reviewer endorsement completes COMPLIANT.
      result = 'PENDING_VERIFICATION';
    }
  }

  if (result === 'NOT_APPLICABLE') {
    const justification = input.justification ?? input.explanation;
    if (!justification || justification.trim().length < 10) {
      throw new StandardsRuleError(
        'قرار NOT_APPLICABLE يتطلب مبرراً موثقاً لا يقل عن 10 أحرف واعتماداً من صاحب الصلاحية.',
        'NA_REQUIRES_JUSTIFICATION',
      );
    }
  }

  const changed = current.result !== result
    || JSON.stringify(current.evidenceIds) !== JSON.stringify(input.evidenceIds)
    || current.explanation !== input.explanation;
  if (!changed && current.result === result) {
    // Still allow assessor metadata refresh — no history spam.
  }

  const next: RequirementAssessment = pushHistory(
    {
      ...current,
      result,
      assessorId: input.actorId,
      assessorName: input.actorName,
      assessedAt: input.now,
      explanation: input.explanation,
      evidenceIds: input.evidenceIds,
      gaps: input.gaps,
      riskLevel: input.riskLevel,
      requiredActions: input.requiredActions,
      // COMPLIANT via reviewer endorsement is recorded in approval history.
      approvalHistory: opts.reviewerEndorsed && input.result === 'COMPLIANT'
        ? [...(current.approvalHistory ?? []), { actorId: input.actorId, action: 'assess_endorsed_compliant', at: input.now, note: input.justification }]
        : current.approvalHistory ?? [],
      updatedAt: input.now,
    },
    {
      at: input.now,
      actorId: input.actorId,
      field: 'result',
      from: current.result,
      to: result,
      note: input.explanation.slice(0, 120),
    },
  );

  // Evidence list must reference submitted evidence ids exactly.
  next.evidenceIds = input.evidenceIds;
  return next;
}

/** Reviewer endorsement: PENDING_VERIFICATION → COMPLIANT (or rejection
    back to PARTIALLY/NON for correction). Requires the approve authority
    (enforced at the route) and the evidence still verified. */
export function endorseAssessment(
  current: RequirementAssessment,
  evidence: ComplianceEvidence[],
  input: { actorId: string; actorName: string; decision: 'endorsed' | 'rejected'; comments: string; now: string },
): RequirementAssessment {
  if (current.result !== 'PENDING_VERIFICATION') {
    throw new StandardsRuleError('المراجعة تنطبق على النتائج بحالة PENDING_VERIFICATION فقط.', 'NOT_PENDING');
  }
  if (input.decision === 'endorsed') {
    const stillValid = current.evidenceIds.filter((id) =>
      evidence.some((e) => e.id === id && isEvidenceValidForCompliance(e, new Date(input.now))),
    );
    if (stillValid.length === 0) {
      throw new StandardsRuleError(
        'لا يمكن اعتماد COMPLIANT — الأدلة المرجعية لم تعد VERIFIED صالحة.',
        'EVIDENCE_NO_LONGER_VALID',
      );
    }
  }
  const to: AssessmentResult = input.decision === 'endorsed' ? 'COMPLIANT' : 'PARTIALLY_COMPLIANT';
  return pushHistory(
    {
      ...current,
      result: to,
      reviewerId: input.actorId,
      reviewerName: input.actorName,
      reviewDecision: input.decision,
      reviewComments: input.comments,
      reviewAt: input.now,
      approvalHistory: [
        ...(current.approvalHistory ?? []),
        { actorId: input.actorId, action: input.decision, at: input.now, note: input.comments },
      ],
      updatedAt: input.now,
    },
    {
      at: input.now,
      actorId: input.actorId,
      field: 'review_decision',
      from: current.result,
      to,
      note: input.comments.slice(0, 120),
    },
  );
}

// ─────────────────────────────────────────────────────────────
//  Implementation actions
// ─────────────────────────────────────────────────────────────

const ACTION_TRANSITIONS: Record<ImplementationActionStatus, ImplementationActionStatus[]> = {
  NOT_STARTED: ['PLANNED', 'IN_PROGRESS', 'CANCELLED'],
  PLANNED: ['IN_PROGRESS', 'BLOCKED', 'CANCELLED'],
  IN_PROGRESS: ['BLOCKED', 'SUBMITTED_FOR_REVIEW', 'CANCELLED'],
  BLOCKED: ['IN_PROGRESS', 'CANCELLED'],
  SUBMITTED_FOR_REVIEW: ['VERIFIED', 'IN_PROGRESS'],
  VERIFIED: [],
  CANCELLED: ['PLANNED'],
};

export function transitionAction(
  action: ComplianceAction,
  to: ImplementationActionStatus,
  input: { actorId: string; note?: string; now: string },
): ComplianceAction {
  if (!ACTION_TRANSITIONS[action.status].includes(to)) {
    throw new StandardsRuleError(
      `لا يمكن الانتقال من ${action.status} إلى ${to}.`,
      'INVALID_ACTION_TRANSITION',
    );
  }
  return pushHistory(
    { ...action, status: to, updatedAt: input.now },
    { at: input.now, actorId: input.actorId, field: 'status', from: action.status, to, note: input.note },
  );
}

// ─────────────────────────────────────────────────────────────
//  Scope — actions assigned to employees follow the employee scope
// ─────────────────────────────────────────────────────────────

/** Filter actions by the caller's employee scope (assignedTo). */
export function filterActionsByScope(
  actions: ComplianceAction[],
  scopeCtx: EmployeeScopeContext,
): ComplianceAction[] {
  if (scopeCtx.isUnrestricted) return actions;
  return actions.filter((a) => !a.assignedTo || scopeCtx.includes(a.assignedTo));
}

// ─────────────────────────────────────────────────────────────
//  Dashboard — separated counts, explicit basis, no certification claim
// ─────────────────────────────────────────────────────────────

export async function buildDashboard(
  assessments: ComplianceAssessment[],
  requirementAssessments: RequirementAssessment[],
  actions: ComplianceAction[],
  evidence: ComplianceEvidence[],
  audits: InternalAudit[],
  scopeLabel: string,
  now: Date = new Date(),
): Promise<ComplianceDashboard> {
  const applicable = requirementAssessments.filter((r) => r.result !== 'NOT_APPLICABLE');
  const count = (result: AssessmentResult) => applicable.filter((r) => r.result === result).length;

  const openActions = actions.filter(
    (a) => a.status !== 'VERIFIED' && a.status !== 'CANCELLED',
  );
  const overdueActions = openActions.filter((a) => {
    if (!a.dueDate) return false;
    const due = new Date(a.dueDate).getTime();
    return Number.isFinite(due) && due < now.getTime();
  });

  const evidenceInvalid = evidence.filter((e) => !isEvidenceValidForCompliance(e, now) && e.status !== 'DRAFT');

  const upcoming = audits
    .filter((a) => a.status === 'planned' || a.status === 'in_progress')
    .filter((a) => a.scheduledAt)
    .sort((a, b) => String(a.scheduledAt).localeCompare(String(b.scheduledAt)))
    .slice(0, 5)
    .map((a) => ({ id: a.id, title: a.title, scheduledAt: a.scheduledAt }));

  const criticalGaps = requirementAssessments.filter(
    (r) => r.riskLevel === 'critical' && (r.result === 'NON_COMPLIANT' || r.result === 'NOT_ASSESSED'),
  ).length;

  return {
    scope: { assessmentId: null, label: scopeLabel },
    basis: 'الأرقام تصف حالات التقييم المسجلة فقط: التنفيذ (إجراءات) منفصل عن التحقق من الأدلة ومنفصل عن نتيجة الامتثال. النِسب لا تعني اعتماداً أو شهادة.',
    requirements: {
      total: requirementAssessments.length,
      applicable: applicable.length,
      notApplicable: requirementAssessments.length - applicable.length,
      assessed: applicable.filter((r) => r.result !== 'NOT_ASSESSED').length,
      compliant: count('COMPLIANT'),
      partiallyCompliant: count('PARTIALLY_COMPLIANT'),
      nonCompliant: count('NON_COMPLIANT'),
      notAssessed: count('NOT_ASSESSED'),
      pendingVerification: count('PENDING_VERIFICATION'),
      criticalGaps,
    },
    implementation: {
      actionsTotal: actions.length,
      open: openActions.length,
      overdue: overdueActions.length,
      completed: actions.filter((a) => a.status === 'VERIFIED').length,
      verified: actions.filter((a) => a.status === 'VERIFIED').length,
    },
    evidence: {
      total: evidence.length,
      verified: evidence.filter((e) => e.status === 'VERIFIED').length,
      pendingReview: evidence.filter((e) => e.status === 'SUBMITTED' || e.status === 'UNDER_REVIEW').length,
      rejected: evidence.filter((e) => e.status === 'REJECTED').length,
      expiredOrSuperseded: evidenceInvalid.filter((e) => e.status === 'EXPIRED' || e.status === 'SUPERSEDED').length,
    },
    audits: {
      upcoming,
      openFindings: audits.reduce(
        (s, a) => s + a.findings.filter((f) => f.status !== 'closed').length,
        0,
      ),
    },
    disclaimers: [
      'إكمال خطة التنفيذ لا يعني امتثال المتطلب — الامتثال يتطلب أدلة VERIFIED ومراجعة معتمدة.',
      'لا تعني أي نسبة هنا حصول المنظمة على شهادة أو اعتماد رسمي.',
    ],
  };
}

// ─────────────────────────────────────────────────────────────
//  Notifications — reuse createSmartNotification (no duplicates)
// ─────────────────────────────────────────────────────────────

export async function notifyAssignment(input: {
  actionTitle: string;
  assignedTo: string | null;
  assignedToName: string | null;
  dueDate: string | null;
  actorId: string;
}): Promise<void> {
  if (!input.assignedTo) return;
  await createSmartNotification({
    title: 'مهمة امتثال مسندة إليك',
    description: `تم إسناد إجراء «${input.actionTitle}»${input.dueDate ? ` — تاريخ الاستحقاق ${input.dueDate}` : ''}.`,
    priority: 'medium',
    category: 'system',
    sourceModule: 'standards',
    targetPage: 'standards',
    employeeId: input.assignedTo,
    assignedTo: input.assignedTo,
    assignedToName: input.assignedToName,
    sourceType: 'manual',
  });
}

export async function notifyEvidenceEvent(input: {
  title: string;
  description: string;
  toEmployeeId: string | null;
}): Promise<void> {
  await createSmartNotification({
    title: input.title,
    description: input.description,
    priority: 'medium',
    category: 'system',
    sourceModule: 'standards',
    targetPage: 'standards',
    employeeId: input.toEmployeeId,
    sourceType: 'automation',
  });
}

/** Resolve employee names in one cached map read (avoid N+1 per row). */
export async function employeeNameMap(): Promise<Map<string, string>> {
  const employees = await getEmployeeMap();
  const map = new Map<string, string>();
  for (const [id, e] of employees) map.set(id, (e as { name?: string })?.name ?? 'غير معروف');
  return map;
}

/** Requirement ids → assessments coverage check for an assessment. */
export async function requirementMap(): Promise<Map<string, StandardRequirement>> {
  const reqs = await getAll<StandardRequirement>('standardRequirements');
  return new Map(reqs.map((r) => [r.id, r]));
}

export { getById };
