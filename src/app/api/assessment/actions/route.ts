// ══════════════════════════════════════════════════════════════
//  GET  /api/assessment/actions — improvement actions (employee-scoped)
//  POST /api/assessment/actions — create from a proposal or directly
//       (create authority; assignedTo must be inside the CALLER's
//       employee scope — client ids never widen access).
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { createRecordWithId, getAll } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { authScopeViewer, employeeInScope, resolveEmployeeScopeFromDb } from '@/lib/scope/server';
import {
  assessmentIdsInSubjectScope, filterImprovementActionsByScope, normalizeAction, TABLES,
} from '@/lib/assessment/service';
import { stripUndefined } from '@/lib/standards/service';
import { suggestedDueDate } from '@/lib/assessment/planning';
import type { ImprovementAction, PlanCadence } from '@/lib/assessment/types';

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'corporateAssessment', 'view');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const { searchParams } = new URL(request.url);
    const assessmentId = searchParams.get('assessmentId');
    const cadence = searchParams.get('cadence');
    let actions = (await getAll<ImprovementAction>(TABLES.actions)).map(normalizeAction);
    if (assessmentId) actions = actions.filter((a) => a.assessmentId === assessmentId);
    if (cadence) actions = actions.filter((a) => a.planCadence === cadence);

    // §3/§16 — an action inherits the visibility of its assessment's
    // subject (central guard) AND stays inside the caller's employee
    // scope when assigned.
    const approveGate = await verifyPermission(request, 'corporateAssessment', 'approve');
    const allowedIds = await assessmentIdsInSubjectScope(
      [...new Set(actions.map((a) => a.assessmentId))], auth, approveGate.allowed,
    );
    actions = actions.filter((a) => allowedIds.has(a.assessmentId));
    const scopeCtx = await resolveEmployeeScopeFromDb(authScopeViewer(auth), undefined, auth.permissions);
    const scoped = filterImprovementActionsByScope(actions, scopeCtx);
    const sorted = [...scoped].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return NextResponse.json({ data: sorted, total: sorted.length });
  } catch (error) {
    console.error('[GET /api/assessment/actions] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'corporateAssessment', 'create');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const body = await request.json();
    const { title, assessmentId } = body as { title?: string; assessmentId?: string };
    if (!title || !assessmentId) {
      return NextResponse.json({ error: 'title و assessmentId إلزاميان' }, { status: 400 });
    }

    // §3/§16 — the action's assessment subject must be inside the
    // caller's scope (client ids never widen access).
    const subjectGate = await verifyPermission(request, 'corporateAssessment', 'approve');
    const allowedIds = await assessmentIdsInSubjectScope([String(assessmentId)], auth, subjectGate.allowed);
    if (!allowedIds.has(String(assessmentId))) {
      return NextResponse.json({ error: 'التقييم المحدد خارج نطاق صلاحياتك' }, { status: 403 });
    }

    // Assigned owner must be inside the CALLER's employee scope.
    const assignedTo = body.responsibleId ? String(body.responsibleId) : null;
    if (assignedTo) {
      const { employeeInScope } = await import('@/lib/scope/server');
      const inScope = await employeeInScope(authScopeViewer(auth), auth.permissions, assignedTo);
      if (!inScope) return NextResponse.json({ error: 'الموظف المسند خارج نطاق صلاحياتك' }, { status: 403 });
    }

    const now = new Date().toISOString();
    const cadence = (body.planCadence === 'monthly' ? 'monthly' : 'weekly') as PlanCadence;
    const priority = (['critical', 'high', 'medium', 'low'].includes(body.priority) ? body.priority : 'medium') as 'critical' | 'high' | 'medium' | 'low';
    const id = `aim-${Date.now().toString(36)}`;
    const record: ImprovementAction = {
      id,
      assessmentId: String(assessmentId),
      findingId: body.findingId ? String(body.findingId) : null,
      rootCauseId: body.rootCauseId ? String(body.rootCauseId) : null,
      planCadence: cadence,
      planBucket: body.planBucket ? String(body.planBucket) : (cadence === 'weekly' ? '' : now.slice(0, 7)),
      title: String(title).trim(),
      description: String(body.description ?? '').trim(),
      priority,
      expectedResult: String(body.expectedResult ?? ''),
      responsibleId: assignedTo,
      supportingDepartment: body.supportingDepartment ? String(body.supportingDepartment) : null,
      startDate: body.startDate ? String(body.startDate) : now.slice(0, 10),
      dueDate: body.dueDate ? String(body.dueDate) : suggestedDueDate(new Date(), priority),
      requiredResources: String(body.requiredResources ?? ''),
      successIndicator: String(body.successIndicator ?? ''),
      baselineValue: body.baselineValue ? String(body.baselineValue) : null,
      targetValue: body.targetValue ? String(body.targetValue) : null,
      verificationMethod: String(body.verificationMethod ?? 'مراجعة دليل التنفيذ'),
      evidenceRequirements: String(body.evidenceRequirements ?? ''),
      status: assignedTo ? 'ASSIGNED' : 'CREATED',
      capaId: body.capaId ? String(body.capaId) : null,
      proposedBy: auth.userId,
      decidedBy: null,
      decisionNote: null,
      effectiveness: { verdict: 'pending', evaluatedAt: null, evaluatedBy: null, measuredResult: null, note: null, recurrenceDetected: false },
      history: [{ at: now, actorId: auth.userId, field: 'status', from: null, to: assignedTo ? 'ASSIGNED' : 'CREATED', note: 'إنشاء إجراء تحسين' }],
      createdAt: now,
      updatedAt: now,
    };
    await createRecordWithId(TABLES.actions, id, stripUndefined(record) as unknown as Record<string, unknown>);
    return NextResponse.json(record, { status: 201 });
  } catch (error) {
    console.error('[POST /api/assessment/actions] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
