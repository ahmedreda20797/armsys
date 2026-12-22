// ══════════════════════════════════════════════════════════════
//  GET /api/assessment/[id] — full bundle (assessment + criterion
//      results + findings + clarification questions + actions)
//  PUT /api/assessment/[id] — workflow ops (all server-authorized):
//        score_band · auto_evaluate · mark_na · approve_na
//        add_finding · generate_clarifications · finalize · approve
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { getAll, getById, updateRecord } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { pushHistory, stripUndefined } from '@/lib/standards/service';
import { classifyResponsibilityFromAnswers } from '@/lib/assessment/responsibility';
import { explainDifference, latestComparableAssessment } from '@/lib/assessment/comparison';
import { sourceAuthorizerFor } from '@/lib/assessment/evidence';
import {
  AssessmentRuleError, assessmentSubjectInScope, autoEvaluateCriterion, createFinding,
  evidenceStatusMap, generateClarificationWave, generatePlanFromFindings, getAssessment,
  loadActions, loadCriterionResults, loadFindings, loadQuestions, normalizeAssessment,
  recomputeAndPersist, TABLES,
} from '@/lib/assessment/service';
import type {
  AssessmentCriterionResult, AssessmentFinding, CorporateAssessment,
  CriterionDataState,
} from '@/lib/assessment/types';

/** Ops that rewrite an assessment's evaluation content — refused on an
 *  approved (finalized) run. `generate_plan` is deliberately absent. */
const FINALIZED_READONLY_OPS: ReadonlySet<string> = new Set([
  'score_band', 'auto_evaluate', 'mark_na', 'approve_na',
  'add_finding', 'generate_clarifications', 'finalize',
]);

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'corporateAssessment', 'view');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const { id } = await params;
    const assessment = await getAssessment(id);
    if (!assessment) return NextResponse.json({ error: 'التقييم غير موجود' }, { status: 404 });

    // §3/§16 — the subject (employee or unit) must be inside the caller's
    // scope; approve authority and the owner pass (central guard).
    const approveGate = await verifyPermission(request, 'corporateAssessment', 'approve');
    const allowed = await assessmentSubjectInScope({ auth, assessment, approveAllowed: approveGate.allowed });
    if (!allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const [results, findings, questions, actions] = await Promise.all([
      loadCriterionResults(id),
      loadFindings(id),
      loadQuestions(id),
      loadActions(id),
    ]);
    // §6 — advisory responsibility attribution from the answered
    // attribution questions (pure, deterministic, requiresValidation).
    const responsibility = classifyResponsibilityFromAnswers(questions);
    // §10 — comparison ONLY with a compatible prior assessment (same
    // subject, same framework version); incompatible pairs explain the
    // limitation instead of comparing. Finalized runs are never modified.
    const all = await getAll<CorporateAssessment>(TABLES.assessments);
    const prior = latestComparableAssessment(assessment, all.map(normalizeAssessment));
    const comparisonNote = prior ? explainDifference(prior, assessment) : null;
    const comparison = prior
      ? {
        previousAssessmentId: prior.id,
        previousTitle: prior.title,
        previousPeriodLabel: prior.periodLabel,
        note: comparisonNote
          ? { kind: comparisonNote.kind, text: comparisonNote.text }
          : null,
      }
      : null;
    return NextResponse.json({ assessment, results, findings, questions, actions, responsibility, comparison });
  } catch (error) {
    console.error('[GET /api/assessment/[id]] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { id } = await params;
    const body = await request.json();
    const now = new Date().toISOString();
    const assessment = await getAssessment(id);
    if (!assessment) return NextResponse.json({ error: 'التقييم غير موجود' }, { status: 404 });

    // §3/§16 — every operation happens on the assessment's SUBJECT;
    // the subject must be inside the caller's scope (central guard).
    const subjectGate = await verifyPermission(request, 'corporateAssessment', 'approve');
    const subjectAllowed = await assessmentSubjectInScope({ auth, assessment, approveAllowed: subjectGate.allowed });
    if (!subjectAllowed) return NextResponse.json({ error: 'التقييم خارج نطاق صلاحياتك' }, { status: 403 });
    const op = String(body.op ?? '');

    // §11 — an APPROVED assessment is a FINALIZED snapshot: the ops that
    // alter its evaluation content are refused (historical comparison
    // reads it as it was). The improvement-plan lifecycle deliberately
    // continues after approval — plans execute afterwards — so
    // generate_plan stays available. Checked AFTER the scope guard so an
    // out-of-scope caller learns nothing about the run's state.
    if (assessment.status === 'approved' && FINALIZED_READONLY_OPS.has(op)) {
      return NextResponse.json({
        error: 'التقييم معتمد ولا تُعدَّل نتائجه — أنشئ تقييماً جديداً للمقارنة التاريخية.',
        errorKey: 'ASSESSMENT_FINALIZED',
      }, { status: 409 });
    }

    // ── op: score_band — manual band with justification (§7.1) ──
    if (op === 'score_band') {
      const gate = await verifyPermission(request, 'corporateAssessment', 'update');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      const row = await getById<AssessmentCriterionResult>(TABLES.results, String(body.criterionResultId ?? ''));
      if (!row || row.assessmentId !== id) return NextResponse.json({ error: 'سجل المعيار غير موجود' }, { status: 404 });
      const band = Number(body.band);
      if (!Number.isInteger(band) || band < 0 || band > 4) {
        return NextResponse.json({ error: 'الشريط يجب أن يكون رقماً صحيحاً من 0 إلى 4.' }, { status: 400 });
      }
      const justification = String(body.justification ?? '').trim();
      if (justification.length < 10) {
        return NextResponse.json({ error: 'التقييم اليدوي يتطلب مبرراً لا يقل عن 10 أحرف.' }, { status: 400 });
      }
      const evidenceIds = Array.isArray(body.evidenceIds) ? body.evidenceIds.map(String) : [];
      const evidenceStatusById = await evidenceStatusMap();
      const hasVerifiedEvidence = evidenceIds.some((e) => evidenceStatusById.get(e) === 'VERIFIED');
      const framework = await import('@/lib/assessment/frameworks').then((m) => m.getFramework(assessment.frameworkId));
      const evidenceRequired = framework?.criteria.find((c) => c.id === row.criterionId)?.evidenceRequired === true;
      // Evidence-required criteria are not EVALUATED on assertion alone —
      // they stay PENDING_VERIFICATION until evidence/confirmation lands.
      const dataState: CriterionDataState = evidenceRequired && !hasVerifiedEvidence
        ? 'PENDING_VERIFICATION'
        : 'EVALUATED';
      const next: AssessmentCriterionResult = pushHistory(
        {
          ...row,
          dataState,
          band: dataState === 'EVALUATED' ? band : null,
          justification,
          evidenceIds,
          assessedBy: auth.userId,
          assessedAt: now,
          updatedAt: now,
        },
        {
          at: now, actorId: auth.userId, field: 'dataState', from: row.dataState, to: dataState,
          note: dataState === 'PENDING_VERIFICATION'
            ? 'تقييم يدوي بانتظار دليل موثق — لا يُحتسب قبل التحقق'
            : 'تقييم يدوي موثق بالمبرر',
        },
      );
      await updateRecord(TABLES.results, row.id, stripUndefined(next) as unknown as Record<string, unknown>);
      await recomputeAndPersist(id, now);
      return NextResponse.json(next);
    }

    // ── op: auto_evaluate — compliance_link / risk_link / clarification ──
    if (op === 'auto_evaluate') {
      const gate = await verifyPermission(request, 'corporateAssessment', 'update');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      const next = await autoEvaluateCriterion({
        assessmentId: id,
        criterionResultId: String(body.criterionResultId ?? ''),
        actorId: auth.userId,
        now,
      });
      return NextResponse.json(next);
    }

    // ── op: mark_na — justification now; approval via approve_na (§7.6) ──
    if (op === 'mark_na') {
      const gate = await verifyPermission(request, 'corporateAssessment', 'update');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      const row = await getById<AssessmentCriterionResult>(TABLES.results, String(body.criterionResultId ?? ''));
      if (!row || row.assessmentId !== id) return NextResponse.json({ error: 'سجل المعيار غير موجود' }, { status: 404 });
      const justification = String(body.justification ?? '').trim();
      if (justification.length < 10) {
        return NextResponse.json({ error: 'استبعاد المعيار (غير منطبق) يتطلب مبرراً موثقاً لا يقل عن 10 أحرف.' }, { status: 400 });
      }
      const next: AssessmentCriterionResult = pushHistory(
        {
          ...row,
          dataState: 'NOT_APPLICABLE',
          naJustification: justification,
          naApprovedBy: null,
          updatedAt: now,
        },
        { at: now, actorId: auth.userId, field: 'dataState', from: row.dataState, to: 'NOT_APPLICABLE', note: 'مبرر الاستبعاد موثق — بانتظار الاعتماد' },
      );
      await updateRecord(TABLES.results, row.id, stripUndefined(next) as unknown as Record<string, unknown>);
      await recomputeAndPersist(id, now);
      return NextResponse.json(next);
    }

    // ── op: approve_na — approve authority validates the exclusion ──
    if (op === 'approve_na') {
      const gate = await verifyPermission(request, 'corporateAssessment', 'approve');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      const row = await getById<AssessmentCriterionResult>(TABLES.results, String(body.criterionResultId ?? ''));
      if (!row || row.assessmentId !== id) return NextResponse.json({ error: 'سجل المعيار غير موجود' }, { status: 404 });
      if (row.dataState !== 'NOT_APPLICABLE' || !row.naJustification) {
        return NextResponse.json({ error: 'الاعتماد ينطبق على معايير مُستبعدة بمبرر موثق فقط.' }, { status: 409 });
      }
      const next: AssessmentCriterionResult = pushHistory(
        { ...row, naApprovedBy: auth.userId, updatedAt: now },
        { at: now, actorId: auth.userId, field: 'naApprovedBy', from: null, to: auth.userId, note: 'اعتماد الاستبعاد' },
      );
      await updateRecord(TABLES.results, row.id, stripUndefined(next) as unknown as Record<string, unknown>);
      return NextResponse.json(next);
    }

    // ── op: add_finding ──
    if (op === 'add_finding') {
      const gate = await verifyPermission(request, 'corporateAssessment', 'update');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      const { title, description } = body as { title?: string; description?: string };
      if (!title || !description) {
        return NextResponse.json({ error: 'title و description إلزاميان' }, { status: 400 });
      }
      const result = await createFinding({
        assessmentId: id,
        dimension: (body.dimension ?? 'process_quality') as AssessmentFinding['dimension'],
        criterionId: body.criterionId ? String(body.criterionId) : null,
        kind: (body.kind ?? 'weakness') as AssessmentFinding['kind'],
        title: String(title),
        description: String(description),
        severity: (['critical', 'high', 'medium', 'low'].includes(body.severity) ? body.severity : 'medium') as AssessmentFinding['severity'],
        evidenceIds: Array.isArray(body.evidenceIds) ? body.evidenceIds.map(String) : [],
        capaId: body.capaId ? String(body.capaId) : null,
        riskRefId: body.riskRefId ? String(body.riskRefId) : null,
        actorId: auth.userId,
        now,
      });
      return NextResponse.json(result, { status: 201 });
    }

    // ── op: generate_clarifications — next adaptive wave ──
    if (op === 'generate_clarifications') {
      const gate = await verifyPermission(request, 'corporateAssessment', 'update');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      // §4/§11 — every evidence source follows its OWN page permission;
      // without it the manifest reports ACCESS_DENIED (never silent).
      const created = await generateClarificationWave(id, auth.userId, now, {
        sourceAuthorized: sourceAuthorizerFor(auth),
      });
      return NextResponse.json({ questions: created, created: created.length }, { status: 201 });
    }

    // ── op: generate_plan — findings → weekly/monthly proposals (§9) ──
    if (op === 'generate_plan') {
      const gate = await verifyPermission(request, 'corporateAssessment', 'create');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      const cadence = body.cadence === 'monthly' ? 'monthly' : 'weekly';
      const result = await generatePlanFromFindings({ assessmentId: id, cadence, actorId: auth.userId, now });
      return NextResponse.json({ created: result.created.length, proposals: result.created, skippedExisting: result.skippedExisting }, { status: 201 });
    }

    // ── op: finalize — recompute + move to review ──
    if (op === 'finalize') {
      const gate = await verifyPermission(request, 'corporateAssessment', 'update');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      const recomputed = await recomputeAndPersist(id, now);
      if (assessment.status !== 'draft') {
        return NextResponse.json(recomputed);
      }
      const next: CorporateAssessment = pushHistory(
        { ...recomputed, status: 'in_review', updatedAt: now },
        { at: now, actorId: auth.userId, field: 'status', from: 'draft', to: 'in_review', note: `اكتمال ${recomputed.completeness}` },
      );
      await updateRecord(TABLES.assessments, id, stripUndefined(next) as unknown as Record<string, unknown>);
      return NextResponse.json(next);
    }

    // ── op: approve — approve authority (does NOT override data gaps) ──
    if (op === 'approve') {
      const gate = await verifyPermission(request, 'corporateAssessment', 'approve');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      if (assessment.status !== 'in_review') {
        return NextResponse.json({ error: 'الاعتماد يتم على التقييمات في حالة المراجعة فقط.' }, { status: 409 });
      }
      // Approval is honest: it never hides incomplete data.
      const next: CorporateAssessment = pushHistory(
        {
          ...assessment,
          status: 'approved',
          approvedById: auth.userId,
          approvedAt: now,
          updatedAt: now,
        },
        { at: now, actorId: auth.userId, field: 'status', from: 'in_review', to: 'approved', note: `اعتماد بجودة ${assessment.completeness} — القيود محفوظة` },
      );
      await updateRecord(TABLES.assessments, id, stripUndefined(next) as unknown as Record<string, unknown>);
      return NextResponse.json(next);
    }

    return NextResponse.json({ error: 'عملية غير معروفة' }, { status: 400 });
  } catch (error) {
    if (error instanceof AssessmentRuleError) {
      return NextResponse.json({ error: error.message, errorKey: error.errorKey }, { status: 409 });
    }
    console.error('[PUT /api/assessment/[id]] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
