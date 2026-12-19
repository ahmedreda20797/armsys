// ══════════════════════════════════════════════════════════════
//  GET /api/assessment/reports/[id]?type=employee|process — the
//  structured Employee / Process assessment report (§11).
//  Employee reports carry sensitive data — owner, in-scope employee,
//  or approve authority only (§13).
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import {
  assessmentSubjectInScope, getAssessment, loadActions, loadCriterionResults, loadFindings, loadQuestions,
} from '@/lib/assessment/service';
import { buildEmployeeReport, buildProcessReport } from '@/lib/assessment/dashboard';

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
    const { searchParams } = new URL(request.url);
    const type = searchParams.get('type') === 'process' ? 'process' : 'employee';

    const assessment = await getAssessment(id);
    if (!assessment) return NextResponse.json({ error: 'التقييم غير موجود' }, { status: 404 });

    // §3/§16 — the subject must be inside the caller's scope (central guard).
    const approveGate = await verifyPermission(request, 'corporateAssessment', 'approve');
    const allowed = await assessmentSubjectInScope({ auth, assessment, approveAllowed: approveGate.allowed });
    if (!allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const [results, findings, questions, actions] = await Promise.all([
      loadCriterionResults(id),
      loadFindings(id),
      loadQuestions(id),
      loadActions(id),
    ]);
    const reportRows = results.map((r) => ({
      criterionTitle: r.criterionTitle,
      dimension: r.dimension,
      band: r.band,
      dataState: r.dataState,
      justification: r.justification,
    }));

    const report = type === 'process'
      ? buildProcessReport({ assessment, results: reportRows, findings, questions, actions, ownerName: assessment.ownerId })
      : buildEmployeeReport({ assessment, results: reportRows, findings, questions, actions });
    return NextResponse.json(report);
  } catch (error) {
    console.error('[GET /api/assessment/reports/[id]] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
