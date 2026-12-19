// ══════════════════════════════════════════════════════════════
//  GET /api/assessment/dashboard — separated executive/department
//  metrics with explicit basis + disclaimers (§11). Optional filters:
//  ?department=<label substring> · ?level=<level>
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { getAll } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import {
  evidenceStatusMap, filterAssessmentsBySubjectScope, normalizeAssessment, TABLES,
} from '@/lib/assessment/service';
import { buildAssessmentDashboard } from '@/lib/assessment/dashboard';
import type {
  AssessmentFinding, ClarificationQuestion, CorporateAssessment, ImprovementAction,
} from '@/lib/assessment/types';

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'corporateAssessment', 'view');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const { searchParams } = new URL(request.url);
    const department = searchParams.get('department');
    const level = searchParams.get('level');

    // §3/§16 — subjects follow the caller's scope (central guard; the
    // dashboard aggregates only what the caller may aggregate).
    const approveGate = await verifyPermission(request, 'corporateAssessment', 'approve');
    const all = await getAll<CorporateAssessment>(TABLES.assessments);
    let assessments = await filterAssessmentsBySubjectScope(all.map(normalizeAssessment), auth, approveGate.allowed);
    if (department) assessments = assessments.filter((a) => a.scope.label.includes(department));
    if (level) assessments = assessments.filter((a) => a.level === level);

    const [findings, questions, actions] = await Promise.all([
      getAll<AssessmentFinding>(TABLES.findings),
      getAll<ClarificationQuestion>(TABLES.questions),
      getAll<ImprovementAction>(TABLES.actions),
    ]);

    const scopeLabel = department
      ? `لوحة ${department}`
      : level ? `لوحة مستوى ${level}` : 'لوحة التقييم المؤسسي الشامل';

    const dashboard = buildAssessmentDashboard({
      assessments,
      findings,
      questions,
      actions,
      scopeLabel,
      todayISO: new Date().toISOString().slice(0, 10),
    });
    return NextResponse.json(dashboard);
  } catch (error) {
    console.error('[GET /api/assessment/dashboard] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
