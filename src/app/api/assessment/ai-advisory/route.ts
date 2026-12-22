// ══════════════════════════════════════════════════════════════
//  POST /api/assessment/ai-advisory — §9 advisory interpretation of
//  one assessment through the EXISTING AI provider gateway.
//
//  Security: requireAuth + page permission + the SUBJECT-SCOPE guard
//  (the payload is built only from data the caller may already read —
//  every evidence source is gated by its own page permission).
//  Rate limit: gateway sliding window per user + feature.
//  Fallback: when AI is unavailable the DETERMINISTIC advisory drafts
//  (advisory.ts) are returned with source 'clarification_engine' —
//  the assessment stays fully functional without AI (§9 contract).
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { getAIProviderSettings } from '@/lib/ai/gateway/provider-settings';
import {
  assessmentSubjectInScope, getAssessment, loadCriterionResults, loadFindings, loadQuestions, TABLES,
} from '@/lib/assessment/service';
import { getAll } from '@/lib/db';
import { collectEvidenceManifest, sourceAuthorizerFor } from '@/lib/assessment/evidence';
import { normalizeAssessmentPeriod } from '@/lib/assessment/period';
import { classifyResponsibilityFromAnswers } from '@/lib/assessment/responsibility';
import {
  buildAssessmentAIPayload, runAssessmentAIAdvisory,
} from '@/lib/assessment/ai-advisory';
import {
  draftPlanAdvisory, suggestCausesAdvisory, suggestQuestionsAdvisory, summarizeAssessment,
} from '@/lib/assessment/advisory';
import type { CorporateAssessment } from '@/lib/assessment/types';

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'corporateAssessment', 'view');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const body = await request.json();
    const assessmentId = String(body.assessmentId ?? '');
    if (!assessmentId) return NextResponse.json({ error: 'assessmentId إلزامي' }, { status: 400 });

    const assessment = await getAssessment(assessmentId);
    if (!assessment) return NextResponse.json({ error: 'التقييم غير موجود' }, { status: 404 });

    // §16 — the subject must be inside the caller's scope (central guard)
    // BEFORE any payload is built.
    const approveGate = await verifyPermission(request, 'corporateAssessment', 'approve');
    const allowed = await assessmentSubjectInScope({ auth, assessment, approveAllowed: approveGate.allowed });
    if (!allowed) return NextResponse.json({ error: 'التقييم خارج نطاق صلاحياتك' }, { status: 403 });

    const [results, findings, questions, actions] = await Promise.all([
      loadCriterionResults(assessmentId),
      loadFindings(assessmentId),
      loadQuestions(assessmentId),
      (async () => (await getAll<import('@/lib/assessment/types').ImprovementAction>(TABLES.actions))
        .filter((a) => a.assessmentId === assessmentId))(),
    ]);

    // §4/§11 — coverage facts, each source gated by its own page permission.
    const manifest = await collectEvidenceManifest({
      level: assessment.level,
      refId: assessment.scope?.refId ?? null,
      period: normalizeAssessmentPeriod(assessment.period, assessment.periodLabel),
      sourceAuthorized: sourceAuthorizerFor(auth),
    }).catch(() => null);

    const responsibility = classifyResponsibilityFromAnswers(questions);
    const payload = buildAssessmentAIPayload({ assessment, results, findings, questions, manifest, responsibility });

    const settings = await getAIProviderSettings().catch(() => null);
    const ai = await runAssessmentAIAdvisory({
      payload,
      userId: auth.userId,
      userName: auth.userId,
      settings,
    });

    // Deterministic fallback — always present, never blocked by AI.
    const deterministic = [
      summarizeAssessment(assessment, results, findings),
      suggestQuestionsAdvisory(questions, assessment.dimensionResults ?? []),
      suggestCausesAdvisory(findings),
      draftPlanAdvisory(actions, assessmentId),
    ].filter((d): d is NonNullable<typeof d> => d !== null);

    if (ai.status !== 'OK') {
      return NextResponse.json({
        status: ai.status,
        message: 'message' in ai ? ai.message : null,
        advisory: {
          source: 'clarification_engine' as const,
          drafts: deterministic.map((d) => ({ kind: d.kind, text: d.text, basedOn: d.basedOn, requiresValidation: d.requiresValidation })),
        },
      });
    }
    return NextResponse.json({
      status: 'OK',
      result: ai.result,
      advisory: {
        source: 'ai_advisory' as const,
        drafts: deterministic.map((d) => ({ kind: d.kind, text: d.text, basedOn: d.basedOn, requiresValidation: d.requiresValidation })),
      },
    });
  } catch (error) {
    console.error('[POST /api/assessment/ai-advisory] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
