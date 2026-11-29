// ══════════════════════════════════════════════════════════════
//  GET /api/standards/dashboard — separated compliance/implementation/
//  evidence/audit counts with explicit basis + disclaimers.
//  Query: ?assessmentId=<id> (default: all assessments in scope).
//  Every metric states its calculation basis — no single percentage
//  implies certification.
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { getAll } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { buildDashboard } from '@/lib/standards/service';
import type {
  ComplianceAssessment, ComplianceAction, ComplianceEvidence,
  InternalAudit, RequirementAssessment,
} from '@/lib/standards/types';

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'standards', 'view');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const { searchParams } = new URL(request.url);
    const assessmentId = searchParams.get('assessmentId');

    let assessments = await getAll<ComplianceAssessment>('complianceAssessments');
    let requirementAssessments = await getAll<RequirementAssessment>('requirementAssessments');
    let actions = await getAll<ComplianceAction>('complianceActions');
    let evidence = await getAll<ComplianceEvidence>('complianceEvidence');
    const audits = await getAll<InternalAudit>('complianceAudits');

    if (assessmentId) {
      assessments = assessments.filter((a) => a.id === assessmentId);
      requirementAssessments = requirementAssessments.filter((r) => r.assessmentId === assessmentId);
      actions = actions.filter((a) => !a.assessmentId || a.assessmentId === assessmentId);
      evidence = evidence.filter((e) => !e.assessmentId || e.assessmentId === assessmentId);
    }

    const scopeLabel = assessments.length === 1
      ? `${assessments[0].title} — ${assessments[0].scope.label}`
      : 'جميع تقييمات المعايير ضمن نطاقك';

    const dashboard = await buildDashboard(
      assessments,
      requirementAssessments,
      actions,
      evidence,
      audits,
      scopeLabel,
    );

    return NextResponse.json(dashboard);
  } catch (error) {
    console.error('[GET /api/standards/dashboard] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
