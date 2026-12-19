// ══════════════════════════════════════════════════════════════
//  GET /api/assessment/clarifications — the clarification inbox.
//      ?assessmentId=<id> · ?status=<PENDING|ANSWERED|SKIPPED|VOIDED|CONFIRMED>
//      Sorted by impact (CRITICAL first), then generation order.
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { getAll } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { assessmentIdsInSubjectScope, normalizeQuestion, TABLES } from '@/lib/assessment/service';
import type { ClarificationQuestion } from '@/lib/assessment/types';

const IMPACT_RANK: Record<ClarificationQuestion['impact'], number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'corporateAssessment', 'view');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const { searchParams } = new URL(request.url);
    const assessmentId = searchParams.get('assessmentId');
    const status = searchParams.get('status');
    const all = await getAll<ClarificationQuestion>(TABLES.questions);
    let questions = all.map(normalizeQuestion);
    if (assessmentId) questions = questions.filter((q) => q.assessmentId === assessmentId);
    if (status) questions = questions.filter((q) => q.status === status);

    // §3/§16 — the inbox never exposes questions of assessments whose
    // subject is outside the caller's scope (central guard).
    const approveGate = await verifyPermission(request, 'corporateAssessment', 'approve');
    const allowedIds = await assessmentIdsInSubjectScope(
      [...new Set(questions.map((q) => q.assessmentId))], auth, approveGate.allowed,
    );
    questions = questions.filter((q) => allowedIds.has(q.assessmentId));

    const sorted = [...questions].sort((a, b) =>
      (IMPACT_RANK[a.impact] ?? 9) - (IMPACT_RANK[b.impact] ?? 9) || a.priorityOrder - b.priorityOrder);
    return NextResponse.json({ data: sorted, total: sorted.length });
  } catch (error) {
    console.error('[GET /api/assessment/clarifications] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
