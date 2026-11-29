// ══════════════════════════════════════════════════════════════
//  GET  /api/standards/assessments/[id]  — full detail + rows
//  PUT  /api/standards/assessments/[id]  — meta, applicability,
//        per-requirement assessment (assess), reviewer endorsement,
//        approval — ALL through the service rules.
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { getById, getAll, updateRecord } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import {
  applyAssessment, endorseAssessment, normalizeRequirementRow,
  stripUndefined, StandardsRuleError,
  type AssessInput,
} from '@/lib/standards/service';
import type {
  ComplianceAssessment, ComplianceEvidence, RequirementAssessment,
} from '@/lib/standards/types';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'standards', 'view');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const { id } = await params;
    const assessment = await getById<ComplianceAssessment>('complianceAssessments', id);
    if (!assessment) return NextResponse.json({ error: 'التقييم غير موجود' }, { status: 404 });

    const rows = (await getAll<RequirementAssessment>('requirementAssessments'))
      .filter((r) => r.assessmentId === id)
      .map(normalizeRequirementRow)
      .sort((a, b) => a.requirementSnapshot.clauseCode.localeCompare(b.requirementSnapshot.clauseCode, 'en', { numeric: true }));

    return NextResponse.json({ assessment, requirementAssessments: rows });
  } catch (error) {
    console.error('[GET /api/standards/assessments/[id]] Error:', error);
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
    const { op } = body as { op?: string };
    const now = new Date().toISOString();

    // ── op: assess — per-requirement assessment (create/update authority) ──
    if (op === 'assess') {
      const gate = await verifyPermission(request, 'standards', 'update');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

      const row = await getById<RequirementAssessment>('requirementAssessments', String(body.requirementAssessmentId ?? ''));
      if (!row || row.assessmentId !== id) return NextResponse.json({ error: 'سجل التقييم غير موجود' }, { status: 404 });

      const allEvidence = await getAll<ComplianceEvidence>('complianceEvidence');
      const input: AssessInput = {
        result: body.result,
        actorId: auth.userId,
        actorName: auth.userId,
        explanation: String(body.explanation ?? ''),
        evidenceIds: Array.isArray(body.evidenceIds) ? body.evidenceIds.map(String) : [],
        gaps: String(body.gaps ?? ''),
        riskLevel: body.riskLevel ?? null,
        requiredActions: Array.isArray(body.requiredActions) ? body.requiredActions.map(String) : [],
        justification: body.justification ? String(body.justification) : undefined,
        now,
      };
      // Reviewer endorsement arrives only through op 'endorse'.
      const next = applyAssessment(row, allEvidence, input, { reviewerEndorsed: false });
      await updateRecord('requirementAssessments', row.id, stripUndefined(next) as unknown as Record<string, unknown>);
      return NextResponse.json(normalizeRequirementRow(next));
    }

    // ── op: endorse — reviewer endorsement (approve authority) ──
    if (op === 'endorse') {
      const gate = await verifyPermission(request, 'standards', 'approve');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

      const row = await getById<RequirementAssessment>('requirementAssessments', String(body.requirementAssessmentId ?? ''));
      if (!row || row.assessmentId !== id) return NextResponse.json({ error: 'سجل التقييم غير موجود' }, { status: 404 });

      const allEvidence = await getAll<ComplianceEvidence>('complianceEvidence');
      const next = endorseAssessment(row, allEvidence, {
        actorId: auth.userId,
        actorName: auth.userId,
        decision: body.decision === 'rejected' ? 'rejected' : 'endorsed',
        comments: String(body.comments ?? ''),
        now,
      });
      await updateRecord('requirementAssessments', row.id, stripUndefined(next) as unknown as Record<string, unknown>);
      return NextResponse.json(normalizeRequirementRow(next));
    }

    // ── op: approve_na — approval authority for NOT_APPLICABLE decisions ──
    if (op === 'approve_na') {
      const gate = await verifyPermission(request, 'standards', 'approve');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

      const row = await getById<RequirementAssessment>('requirementAssessments', String(body.requirementAssessmentId ?? ''));
      if (!row || row.assessmentId !== id) return NextResponse.json({ error: 'سجل التقييم غير موجود' }, { status: 404 });
      if (row.result !== 'NOT_APPLICABLE') {
        return NextResponse.json({ error: 'الاعتماد ينطبق على قرارات NOT_APPLICABLE فقط' }, { status: 409 });
      }
      if (!row.explanation || row.explanation.trim().length < 10) {
        return NextResponse.json({ error: 'قرار NOT_APPLICABLE بدون مبرر موثق لا يمكن اعتماده' }, { status: 409 });
      }
      const next = {
        ...row,
        approvalHistory: [
          ...(row.approvalHistory ?? []),
          { actorId: auth.userId, action: 'approved_na', at: now, note: String(body.note ?? '') },
        ],
        updatedAt: now,
      };
      await updateRecord('requirementAssessments', row.id, stripUndefined(next) as unknown as Record<string, unknown>);
      return NextResponse.json(normalizeRequirementRow(next));
    }

    // ── default: meta update (owner/title/status transitions) ──
    const gate = await verifyPermission(request, 'standards', 'configure');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const assessment = await getById<ComplianceAssessment>('complianceAssessments', id);
    if (!assessment) return NextResponse.json({ error: 'التقييم غير موجود' }, { status: 404 });

    const patch: Record<string, unknown> = { updatedAt: now };
    if (body.title) patch.title = String(body.title).trim();
    if (body.periodLabel) patch.periodLabel = String(body.periodLabel).trim();
    if (body.approvalAuthority !== undefined) patch.approvalAuthority = String(body.approvalAuthority);
    if (body.status) {
      const allowed: Record<string, string[]> = {
        draft: ['in_review'],
        in_review: ['approved', 'draft'],
        approved: [],
      };
      const to = String(body.status);
      if (!allowed[assessment.status]?.includes(to)) {
        return NextResponse.json({ error: `لا يمكن الانتقال من ${assessment.status} إلى ${to}` }, { status: 409 });
      }
      patch.status = to;
    }
    const updated = await updateRecord('complianceAssessments', id, stripUndefined(patch));
    return NextResponse.json(updated);
  } catch (error) {
    if (error instanceof StandardsRuleError) {
      return NextResponse.json({ error: error.message, errorKey: error.errorKey }, { status: 409 });
    }
    console.error('[PUT /api/standards/assessments/[id]] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
