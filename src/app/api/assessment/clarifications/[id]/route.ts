// ══════════════════════════════════════════════════════════════
//  PUT /api/assessment/clarifications/[id] — answer a clarification
//      question (per-type validation; manager_confirmation requires
//      the approve authority; answers are audited and never deleted
//      or overwritten — a pending question is answered exactly once).
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { getById } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import {
  assessmentIdsInSubjectScope, answerClarification, getAssessment, TABLES,
} from '@/lib/assessment/service';
import { AssessmentRuleError } from '@/lib/assessment/planning';
import type { ClarificationQuestion } from '@/lib/assessment/types';

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { id } = await params;
    const body = await request.json();

    const approveGate = await verifyPermission(request, 'corporateAssessment', 'approve');
    const updateGate = await verifyPermission(request, 'corporateAssessment', 'update');
    if (!updateGate.allowed && !approveGate.allowed) {
      return NextResponse.json({ error: updateGate.error }, { status: 403 });
    }

    // §3/§16 — answering IS operating on the assessment's subject; the
    // subject must be inside the caller's scope (central guard).
    const question = await getById<ClarificationQuestion>(TABLES.questions, id);
    if (question) {
      const allowedIds = await assessmentIdsInSubjectScope([question.assessmentId], auth, approveGate.allowed);
      if (!allowedIds.has(question.assessmentId)) {
        return NextResponse.json({ error: 'السؤال يخص تقييماً خارج نطاق صلاحياتك' }, { status: 403 });
      }
      // §11 — an approved (finalized) assessment no longer accepts
      // answers: an answer would recalculate its criteria.
      const assessment = await getAssessment(question.assessmentId);
      if (assessment?.status === 'approved') {
        return NextResponse.json({
          error: 'التقييم معتمد ولا يقبل إجابات جديدة — الأسئلة المعلقة تبقى معلقة كما كانت.',
          errorKey: 'ASSESSMENT_FINALIZED',
        }, { status: 409 });
      }
    }

    // Responding to a clarification IS an update action on the assessment;
    // an explicit manager confirmation additionally needs the approve
    // authority (enforced again inside the service — defense in depth).
    const result = await answerClarification({
      questionId: id,
      answer: body.answer,
      documentRef: body.documentRef ? String(body.documentRef) : undefined,
      respondentId: auth.userId,
      managerConfirmed: approveGate.allowed && body.answer === 'confirmed',
      now: new Date().toISOString(),
    });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof AssessmentRuleError) {
      return NextResponse.json({ error: error.message, errorKey: error.errorKey }, { status: 409 });
    }
    console.error('[PUT /api/assessment/clarifications/[id]] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
