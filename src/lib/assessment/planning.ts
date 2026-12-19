// ══════════════════════════════════════════════════════════════
//  Phase 3B — Weekly & monthly improvement planning (§9),
//  continuous monitoring + effectiveness verification (§10),
//  and recurrence detection.
//
//  Doctrine:
//    • Completion alone is NEVER effectiveness — the 8-state lifecycle
//      separates assigned/started/completed/evidence-verified/
//      effectiveness-evaluated/confirmed.
//    • Findings that need formal corrective/preventive workflow are
//      LINKED to the canonical CAPA module (capaId) — never duplicated.
//    • If the same problem signature returns after a "confirmed"
//      improvement, the action is flagged questionable and a
//      reassessment is recommended.
//
//  Pure functions — routes do IO, service.ts glues lifecycle + scope.
// ══════════════════════════════════════════════════════════════

import type {
  AssessmentFinding, EffectivenessVerdict, FindingSeverity, ImprovementAction,
  ImprovementActionStatus, PlanCadence,
} from './types';

export class AssessmentRuleError extends Error {
  constructor(message: string, public readonly errorKey: string) {
    super(message);
  }
}

// ── Lifecycle (§10 — creation ≠ effectiveness) ─────────────────

export const ACTION_TRANSITIONS: Record<ImprovementActionStatus, ImprovementActionStatus[]> = {
  CREATED: ['ASSIGNED', 'REJECTED', 'DEFERRED', 'CANCELLED'],
  ASSIGNED: ['STARTED', 'DEFERRED', 'CANCELLED'],
  STARTED: ['COMPLETED', 'CANCELLED'],
  COMPLETED: ['EVIDENCE_SUBMITTED'],
  EVIDENCE_SUBMITTED: ['EVIDENCE_VERIFIED'],
  EVIDENCE_VERIFIED: ['EFFECTIVENESS_EVALUATED'],
  EFFECTIVENESS_EVALUATED: ['IMPROVEMENT_CONFIRMED'],
  IMPROVEMENT_CONFIRMED: [],
  REJECTED: [],
  DEFERRED: ['ASSIGNED'],
  CANCELLED: [],
};

export function canTransition(from: ImprovementActionStatus, to: ImprovementActionStatus): boolean {
  return ACTION_TRANSITIONS[from]?.includes(to) ?? false;
}

/** VERIFIED evidence is required before effectiveness can be evaluated. */
export function transitionAction(
  action: ImprovementAction,
  to: ImprovementActionStatus,
  input: { actorId: string; note?: string; now: string; hasVerifiedEvidence?: boolean },
): ImprovementAction {
  if (!canTransition(action.status, to)) {
    throw new AssessmentRuleError(
      `لا يمكن الانتقال من ${action.status} إلى ${to} — تسلسل الحالات غير صحيح.`,
      'INVALID_ACTION_TRANSITION',
    );
  }
  // Evidence submission carries its document reference through the route
  // (submit_evidence op) — the reference is mandatory there. Here the
  // gates that matter: verification needs VERIFIED evidence, and
  // confirmation needs a confirmed effectiveness verdict.
  if (to === 'EVIDENCE_VERIFIED' && !input.hasVerifiedEvidence) {
    throw new AssessmentRuleError(
      'التحقق من الأدلة يتطلب دليلاً بحالة VERIFIED — الاكتمال وحده لا يثبت الفاعلية.',
      'VERIFIED_EVIDENCE_REQUIRED',
    );
  }
  if (to === 'IMPROVEMENT_CONFIRMED') {
    if (action.effectiveness.verdict !== 'confirmed') {
      throw new AssessmentRuleError(
        'تأكيد التحسين يتطلب حكماً بفاعلية مؤكدة — النتائج المشكوك فيها تُعاد للتقييم.',
        'CONFIRMATION_REQUIRES_CONFIRMED_VERDICT',
      );
    }
  }
  return {
    ...action,
    status: to,
    effectiveness: to === 'EFFECTIVENESS_EVALUATED'
      ? { ...action.effectiveness, evaluatedAt: input.now, evaluatedBy: input.actorId }
      : action.effectiveness,
    updatedAt: input.now,
    history: [
      ...(action.history ?? []),
      {
        at: input.now, actorId: input.actorId, field: 'status',
        from: action.status, to, note: input.note,
      },
    ],
  };
}

/** Effectiveness verdict — measured results, not completion. */
export function evaluateEffectiveness(
  action: ImprovementAction,
  input: { verdict: EffectivenessVerdict; measuredResult: string; note?: string; actorId: string; now: string },
): ImprovementAction {
  if (action.status !== 'EVIDENCE_VERIFIED') {
    throw new AssessmentRuleError(
      'تقييم الفاعلية يتم بعد التحقق من الأدلة فقط.',
      'EFFECTIVENESS_REQUIRES_VERIFIED_EVIDENCE',
    );
  }
  if (!input.measuredResult || input.measuredResult.trim().length < 3) {
    throw new AssessmentRuleError('وثّق النتيجة المقاسة لاتخاذ حكم الفاعلية.', 'MEASURED_RESULT_REQUIRED');
  }
  return {
    ...action,
    status: 'EFFECTIVENESS_EVALUATED',
    effectiveness: {
      verdict: input.verdict,
      evaluatedAt: input.now,
      evaluatedBy: input.actorId,
      measuredResult: input.measuredResult,
      note: input.note ?? null,
      recurrenceDetected: action.effectiveness.recurrenceDetected,
    },
    updatedAt: input.now,
    history: [
      ...(action.history ?? []),
      {
        at: input.now, actorId: input.actorId, field: 'effectiveness',
        from: action.effectiveness.verdict, to: input.verdict, note: input.note,
      },
    ],
  };
}

// ── Plan buckets ───────────────────────────────────────────────

export function isoWeekBucket(d: Date): string {
  const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((date.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export function monthBucket(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

// ── Deterministic plan generation (§9) ─────────────────────────

export interface ProposedAction {
  findingId: string;
  planCadence: PlanCadence;
  planBucket: string;
  title: string;
  description: string;
  priority: FindingSeverity;
  expectedResult: string;
  successIndicator: string;
  verificationMethod: string;
  evidenceRequirements: string;
  /** formal corrective/preventive workflow belongs to the CAPA module */
  requiresCapaRecommendation: boolean;
}

const SEVERITY_PRIORITY: Record<FindingSeverity, FindingSeverity> = {
  critical: 'critical', high: 'high', medium: 'medium', low: 'low',
};

const PRIORITY_DUE_DAYS: Record<FindingSeverity, number> = {
  critical: 7, high: 14, medium: 30, low: 60,
};

/** Which cadence owns a finding? Deterministic mapping (§9 doctrine):
 *  weekly = immediate operational problems + high-priority corrections;
 *  monthly = structural weaknesses, compliance improvements, recurrence. */
export function cadenceForFinding(f: AssessmentFinding): PlanCadence {
  if (f.severity === 'critical' || f.severity === 'high') return 'weekly';
  if (f.kind === 'compliance_gap') return 'monthly';
  if (f.dimension === 'process_quality' || f.dimension === 'management_maturity') return 'monthly';
  if (f.recurrenceOf) return 'monthly';
  return f.severity === 'medium' ? 'weekly' : 'monthly';
}

export function generatePlanProposals(
  findings: AssessmentFinding[],
  cadence: PlanCadence,
  now: Date,
): ProposedAction[] {
  const bucket = cadence === 'weekly' ? isoWeekBucket(now) : monthBucket(now);
  const proposals: ProposedAction[] = [];
  for (const f of findings) {
    if (f.kind === 'strength') continue;               // strengths are not problems to fix
    if (cadenceForFinding(f) !== cadence) continue;
    const structural = f.dimension === 'process_quality' || f.dimension === 'management_maturity';
    proposals.push({
      findingId: f.id,
      planCadence: cadence,
      planBucket: bucket,
      title: `معالجة: ${f.title}`,
      description: `ناتجة عن نتيجة ${f.verification === 'confirmed' ? 'مؤكدة' : 'استرشادية'} في بعد ${f.dimension}: ${f.description}`,
      priority: SEVERITY_PRIORITY[f.severity],
      expectedResult: structural
        ? 'تحسين هيكلي قابل للقياس في البعد المتأثر مع خفض التكرار.'
        : 'معالجة فورية للمشكلة التشغيلية مع دليل تنفيذ موثق.',
      successIndicator: structural
        ? 'عدم تكرار النتيجة بنفس التوقيع في الدورة التالية + تحسن قيمة المعيار.'
        : 'إقفال النتيجة بدليل تنفيذ موثق خلال فترة الخطة.',
      verificationMethod: structural
        ? 'إعادة تقييم المعيار المرتبط بعد فترة التنفيذ.'
        : 'مراجعة دليل التنفيذ والتحقق من النتيجة المقاسة.',
      evidenceRequirements: (f.evidenceIds ?? []).length > 0
        ? 'أدلة تنفيذ مرجعية مرتبطة بالنتيجة الأصلية.'
        : 'دليل تنفيذ موثق (مرجع مستند) قبل تقييم الفاعلية.',
      requiresCapaRecommendation: f.kind === 'compliance_gap' || f.severity === 'critical',
    });
  }
  return proposals;
}

/** Suggested due date from priority — deterministic. */
export function suggestedDueDate(startDate: Date, priority: FindingSeverity): string {
  const d = new Date(startDate.getTime());
  d.setDate(d.getDate() + PRIORITY_DUE_DAYS[priority]);
  return d.toISOString().slice(0, 10);
}

// ── Overdue + effectiveness roll-up (§10) ──────────────────────

const OPEN_STATUSES: ImprovementActionStatus[] = ['CREATED', 'ASSIGNED', 'STARTED', 'COMPLETED', 'EVIDENCE_SUBMITTED', 'EVIDENCE_VERIFIED', 'EFFECTIVENESS_EVALUATED', 'DEFERRED'];

export function isOverdue(action: ImprovementAction, todayISO: string): boolean {
  return OPEN_STATUSES.includes(action.status)
    && !!action.dueDate
    && String(action.dueDate) < todayISO;
}

// ── Recurrence detection (§10) — signature based ───────────────

export interface RecurrenceEvent {
  recurrentOfFindingId: string;
  actionIds: string[];
  recommendation: string;
}

/**
 * If the SAME problem signature returns after a previously-confirmed
 * improvement, the prior action is potentially ineffective.
 */
export function detectRecurrence(
  newFinding: AssessmentFinding,
  priorFindings: AssessmentFinding[],
  actions: ImprovementAction[],
): RecurrenceEvent | null {
  if (newFinding.recurrenceOf) return null; // already flagged
  const earlier = priorFindings.find(
    (f) => f.id !== newFinding.id
      && f.signature === newFinding.signature
      && (f.kind === 'weakness' || f.kind === 'risk' || f.kind === 'compliance_gap'),
  );
  if (!earlier) return null;
  const linkedActions = actions.filter((a) => a.findingId === earlier.id);
  const confirmed = linkedActions.filter(
    (a) => a.effectiveness.verdict === 'confirmed' || a.effectiveness.verdict === 'partially_effective',
  );
  if (confirmed.length === 0) return null;
  return {
    recurrentOfFindingId: earlier.id,
    actionIds: confirmed.map((a) => a.id),
    recommendation:
      'المشكلة نفسها عادت بعد إجراء سبق تأكيد فاعليته — الإجراء على الأرجح غير فعّال. يوصى بإعادة تقييم المعيار المرتبط ومراجعة تحليل السبب الجذري.',
  };
}

/** Flag recurrence on the affected actions (kept — history preserved). */
export function flagActionsQuestionable(
  actions: ImprovementAction[],
  actionIds: string[],
  actorId: string,
  now: string,
): ImprovementAction[] {
  return actions.map((a) => {
    if (!actionIds.includes(a.id)) return a;
    return {
      ...a,
      effectiveness: { ...a.effectiveness, verdict: 'questionable', recurrenceDetected: true, note: 'كشف تكرار بعد التأكيد — يلزم إعادة تقييم.' },
      updatedAt: now,
      history: [
        ...(a.history ?? []),
        { at: now, actorId, field: 'effectiveness', from: a.effectiveness.verdict, to: 'questionable', note: 'كشف تكرار — فاعلية مشكوكة' },
      ],
    };
  });
}
