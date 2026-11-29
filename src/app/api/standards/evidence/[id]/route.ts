// ══════════════════════════════════════════════════════════════
//  GET /api/standards/evidence/[id] — detail
//  PUT /api/standards/evidence/[id] — lifecycle transitions through the
//      service rules; verification is its own authority (approve).
//      Expired/rejected/superseded evidence never counts as valid
//      compliance support (service rule) and devalues owning
//      COMPLIANT/PENDING_VERIFICATION assessments back to
//      PENDING_VERIFICATION.
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { getById, getAll, updateRecord } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { transitionEvidence, assessmentLosesEvidence, stripUndefined } from '@/lib/standards/service';
import type { ComplianceEvidence, RequirementAssessment } from '@/lib/standards/types';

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
    const evidence = await getById<ComplianceEvidence>('complianceEvidence', id);
    if (!evidence) return NextResponse.json({ error: 'الدليل غير موجود' }, { status: 404 });
    return NextResponse.json(evidence);
  } catch (error) {
    console.error('[GET /api/standards/evidence/[id]] Error:', error);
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
    const action = String(body.action ?? '');
    const now = new Date().toISOString();

    const evidence = await getById<ComplianceEvidence>('complianceEvidence', id);
    if (!evidence) return NextResponse.json({ error: 'الدليل غير موجود' }, { status: 404 });

    // Authority map per transition — submission ≠ verification.
    const authorityFor: Record<string, 'upload' | 'update' | 'approve'> = {
      submit: 'upload',
      start_review: 'update',
      verify: 'approve',
      reject: 'approve',
      expire: 'approve',
      supersede: 'approve',
      back_to_draft: 'update',
    };
    const requiredAction = authorityFor[action];
    if (!requiredAction) {
      return NextResponse.json({ error: 'إجراء غير معروف' }, { status: 400 });
    }
    const gate = await verifyPermission(request, 'standards', requiredAction);
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const { next, notify } = transitionEvidence(evidence, {
      action: action as 'submit' | 'start_review' | 'verify' | 'reject' | 'expire' | 'supersede' | 'back_to_draft',
      actorId: auth.userId,
      actorName: auth.userId,
      comment: body.comment ? String(body.comment) : undefined,
      now,
    });
    const saved = await updateRecord('complianceEvidence', id, stripUndefined(next) as unknown as Record<string, unknown>);

    // An expired/rejected/superseded evidence devalues COMPLIANT results
    // that relied on it — honest dashboards, no silent compliance.
    let affectedAssessments = 0;
    if (action === 'expire' || action === 'reject' || action === 'supersede') {
      const rows = (await getAll<RequirementAssessment>('requirementAssessments'))
        .filter((r) => r.assessmentId === evidence.assessmentId && assessmentLosesEvidence(r, id));
      for (const row of rows) {
        await updateRecord('requirementAssessments', row.id, stripUndefined({
          result: 'PENDING_VERIFICATION',
          updatedAt: now,
          history: [
            ...(row.history ?? []),
            { at: now, actorId: auth.userId, field: 'result', from: row.result, to: 'PENDING_VERIFICATION', note: `الدليل ${id} لم يعد صالحاً (${action})` },
          ],
        }) as unknown as Record<string, unknown>);
        affectedAssessments += 1;
      }
    }

    if (notify) {
      // Fire-and-forget — notifications never block the workflow.
      void import('@/lib/standards/service').then((svc) =>
        svc.notifyEvidenceEvent({ title: notify!.title, description: notify!.description, toEmployeeId: notify!.employeeId }),
      ).catch((err) => console.error('[standards] evidence notification failed:', err));
    }

    return NextResponse.json({ evidence: saved, affectedAssessments });
  } catch (error) {
    console.error('[PUT /api/standards/evidence/[id]] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
