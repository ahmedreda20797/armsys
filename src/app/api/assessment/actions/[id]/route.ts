// ══════════════════════════════════════════════════════════════
//  GET /api/assessment/actions/[id] — detail
//  PUT /api/assessment/actions/[id] — lifecycle decisions:
//       assign · start · complete · submit_evidence · verify_evidence
//       evaluate_effectiveness · confirm · reject · defer · cancel
//       Every significant decision is authorized + audited; completion
//       alone never reaches "confirmed".
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { getById, updateRecord } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { stripUndefined } from '@/lib/standards/service';
import {
  assessmentIdsInSubjectScope, evidenceStatusMap, getAssessment, loadFindings,
  normalizeAction, TABLES,
} from '@/lib/assessment/service';
import { verifyEffectivenessWithData } from '@/lib/assessment/effectiveness';
import {
  AssessmentRuleError, evaluateEffectiveness, transitionAction,
} from '@/lib/assessment/planning';
import type { EffectivenessVerdict, ImprovementAction } from '@/lib/assessment/types';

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
    const rawAction = await getById<ImprovementAction>(TABLES.actions, id);
    if (!rawAction) return NextResponse.json({ error: 'الإجراء غير موجود' }, { status: 404 });
    const action = normalizeAction(rawAction);
    // §3/§16 — the action's subject must be inside the caller's scope.
    const approveGate = await verifyPermission(request, 'corporateAssessment', 'approve');
    const allowedIds = await assessmentIdsInSubjectScope([action.assessmentId], auth, approveGate.allowed);
    if (!allowedIds.has(action.assessmentId)) {
      return NextResponse.json({ error: gate.error }, { status: 403 });
    }
    return NextResponse.json(action);
  } catch (error) {
    console.error('[GET /api/assessment/actions/[id]] Error:', error);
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
    const rawAction = await getById<ImprovementAction>(TABLES.actions, id);
    if (!rawAction) return NextResponse.json({ error: 'الإجراء غير موجود' }, { status: 404 });
    const action = normalizeAction(rawAction);
    const now = new Date().toISOString();
    const op = String(body.op ?? '');

    // §3/§16 — every decision happens on the assessment's subject; the
    // subject must be inside the caller's scope (central guard).
    const subjectGate = await verifyPermission(request, 'corporateAssessment', 'approve');
    const subjectAllowedIds = await assessmentIdsInSubjectScope([action.assessmentId], auth, subjectGate.allowed);
    if (!subjectAllowedIds.has(action.assessmentId)) {
      return NextResponse.json({ error: 'الإجراء يخص تقييماً خارج نطاق صلاحياتك' }, { status: 403 });
    }

    // ── Evidence state — VERIFIED evidence gates effectiveness (§10) ──
    const evidenceStatusById = await evidenceStatusMap();
    const actionEvidenceVerified = action.history.some(
      (h) => h.field === 'status' && h.to === 'EVIDENCE_VERIFIED',
    );

    // ── op: assign — manager decision + scope check ──
    if (op === 'assign') {
      const gate = await verifyPermission(request, 'corporateAssessment', 'approve');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      const responsibleId = String(body.responsibleId ?? '');
      if (!responsibleId) return NextResponse.json({ error: 'responsibleId إلزامي' }, { status: 400 });
      const { authScopeViewer, employeeInScope } = await import('@/lib/scope/server');
      const inScope = await employeeInScope(authScopeViewer(auth), auth.permissions, responsibleId);
      if (!inScope) return NextResponse.json({ error: 'الموظف المسند خارج نطاق صلاحياتك' }, { status: 403 });
      const next = transitionAction(action, 'ASSIGNED', { actorId: auth.userId, note: body.note ? String(body.note) : `إسناد إلى ${responsibleId}`, now });
      const saved = { ...next, responsibleId, decidedBy: auth.userId };
      await updateRecord(TABLES.actions, id, stripUndefined(saved) as unknown as Record<string, unknown>);
      return NextResponse.json(saved);
    }

    // ── op: evaluate_effectiveness — approve authority only (§10) ──
    if (op === 'evaluate_effectiveness') {
      const gate = await verifyPermission(request, 'corporateAssessment', 'approve');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      if (!actionEvidenceVerified) {
        return NextResponse.json({ error: 'تقييم الفاعلية يتطلب أدلة بحالة VERIFIED — الاكتمال وحده لا يكفي.', errorKey: 'VERIFIED_EVIDENCE_REQUIRED' }, { status: 409 });
      }
      const verdicts: EffectivenessVerdict[] = ['confirmed', 'partially_effective', 'questionable', 'not_effective'];
      if (!verdicts.includes(body.verdict)) {
        return NextResponse.json({ error: 'حكم فاعلية غير صالح' }, { status: 400 });
      }
      const next = evaluateEffectiveness(action, {
        verdict: body.verdict,
        measuredResult: String(body.measuredResult ?? ''),
        note: body.note ? String(body.note) : undefined,
        actorId: auth.userId,
        now,
      });
      await updateRecord(TABLES.actions, id, stripUndefined(next) as unknown as Record<string, unknown>);
      return NextResponse.json(next);
    }

    // ── Manager decisions: reject / defer / confirm ──
    if (op === 'reject' || op === 'defer' || op === 'confirm') {
      const gate = await verifyPermission(request, 'corporateAssessment', 'approve');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      const to = op === 'reject' ? 'REJECTED' : op === 'defer' ? 'DEFERRED' : 'IMPROVEMENT_CONFIRMED';
      const next = transitionAction(action, to, {
        actorId: auth.userId,
        note: body.note ? String(body.note) : undefined,
        now,
      });
      const saved = { ...next, decidedBy: auth.userId, decisionNote: body.note ? String(body.note) : action.decisionNote };
      await updateRecord(TABLES.actions, id, stripUndefined(saved) as unknown as Record<string, unknown>);
      return NextResponse.json(saved);
    }

    // ── CAPA link (canonical CAPA module — linked, never duplicated) ──
    if (op === 'link_capa') {
      const gate = await verifyPermission(request, 'corporateAssessment', 'update');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      const capaId = body.capaId ? String(body.capaId).trim() : null;
      const next = {
        ...action,
        capaId,
        history: [
          ...(action.history ?? []),
          { at: now, actorId: auth.userId, field: 'capaId', from: action.capaId ?? null, to: capaId, note: capaId ? 'ربط حالة CAPA' : 'فك ربط CAPA' },
        ],
        updatedAt: now,
      };
      await updateRecord(TABLES.actions, id, stripUndefined(next) as unknown as Record<string, unknown>);
      return NextResponse.json(next);
    }

    // ── Evidence submission — upload authority ──
    if (op === 'submit_evidence') {
      const gate = await verifyPermission(request, 'corporateAssessment', 'upload');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      const documentRef = String(body.documentRef ?? '').trim();
      if (!documentRef) return NextResponse.json({ error: 'مرجع المستند إلزامي' }, { status: 400 });
      const next = transitionAction(action, 'EVIDENCE_SUBMITTED', { actorId: auth.userId, note: `مرجع دليل التنفيذ: ${documentRef}`, now });
      await updateRecord(TABLES.actions, id, stripUndefined(next) as unknown as Record<string, unknown>);
      return NextResponse.json(next);
    }

    // ── §11 Data-based effectiveness comparison (baseline vs current period) ──
    if (op === 'verify_with_data') {
      const gate = await verifyPermission(request, 'corporateAssessment', 'view');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      const finding = action.findingId
        ? (await loadFindings(action.assessmentId)).find((f) => f.id === action.findingId) ?? null
        : null;
      if (!finding) {
        return NextResponse.json({ checks: [], note: 'الإجراء غير مرتبط بنتيجة تقييم محددة.' });
      }
      const assessment = await getAssessment(action.assessmentId);
      const employeeIds = assessment?.level === 'employee' && assessment.scope.refId
        ? [assessment.scope.refId]
        : [];
      const checks = await verifyEffectivenessWithData({
        finding,
        employeeIds,
        baselineMonth: body.baselineMonth ? String(body.baselineMonth) : null,
        currentMonth: body.currentMonth ? String(body.currentMonth) : null,
      });
      return NextResponse.json({ checks });
    }

    // ── Evidence verification — approve authority (submission ≠ verification) ──
    if (op === 'verify_evidence') {
      const gate = await verifyPermission(request, 'corporateAssessment', 'approve');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      if (!actionEvidenceVerified) {
        const next = transitionAction(action, 'EVIDENCE_VERIFIED', { actorId: auth.userId, note: 'تحقق من دليل التنفيذ', now, hasVerifiedEvidence: true });
        await updateRecord(TABLES.actions, id, stripUndefined(next) as unknown as Record<string, unknown>);
        return NextResponse.json(next);
      }
      return NextResponse.json(action);
    }

    // ── Plain status transitions (start / complete / cancel / resume) ──
    if (body.status !== undefined) {
      const to = String(body.status) as ImprovementAction['status'];
      const needsApprove = to === 'IMPROVEMENT_CONFIRMED';
      const gate = needsApprove
        ? await verifyPermission(request, 'corporateAssessment', 'approve')
        : await verifyPermission(request, 'corporateAssessment', 'update');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      const next = transitionAction(action, to, {
        actorId: auth.userId,
        note: body.note ? String(body.note) : undefined,
        now,
        hasVerifiedEvidence: actionEvidenceVerified || to === 'EVIDENCE_VERIFIED',
      });
      await updateRecord(TABLES.actions, id, stripUndefined(next) as unknown as Record<string, unknown>);
      return NextResponse.json(next);
    }

    return NextResponse.json({ error: 'عملية غير معروفة' }, { status: 400 });
  } catch (error) {
    if (error instanceof AssessmentRuleError) {
      return NextResponse.json({ error: error.message, errorKey: error.errorKey }, { status: 409 });
    }
    console.error('[PUT /api/assessment/actions/[id]] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
