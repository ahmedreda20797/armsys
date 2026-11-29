// ══════════════════════════════════════════════════════════════
//  GET  /api/standards/actions — list (employee-scoped visibility)
//  POST /api/standards/actions — create (create authority) + notify
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { createRecordWithId, getAll } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { resolveEmployeeScopeFromDb, authScopeViewer } from '@/lib/scope/server';
import { filterActionsByScope, notifyAssignment, stripUndefined } from '@/lib/standards/service';
import type { ComplianceAction } from '@/lib/standards/types';

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'standards', 'view');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const { searchParams } = new URL(request.url);
    const assessmentId = searchParams.get('assessmentId');
    const status = searchParams.get('status');

    let actions = await getAll<ComplianceAction>('complianceActions');
    if (assessmentId) actions = actions.filter((a) => a.assessmentId === assessmentId);
    if (status) actions = actions.filter((a) => a.status === status);

    // Assigned actions follow the caller's employee scope (server-side).
    const scopeCtx = await resolveEmployeeScopeFromDb(authScopeViewer(auth), undefined, auth.permissions);
    const scoped = filterActionsByScope(actions, scopeCtx);
    const sorted = [...scoped].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

    return NextResponse.json({ data: sorted, total: sorted.length });
  } catch (error) {
    console.error('[GET /api/standards/actions] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'standards', 'create');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const body = await request.json();
    const { title, assignedTo } = body;
    if (!title) return NextResponse.json({ error: 'title إلزامي' }, { status: 400 });

    // The assigned owner must be inside the CALLER's employee scope —
    // client-supplied ids never widen access (M0.4 parity).
    if (assignedTo) {
      const { asScopeViewer, employeeInScope } = await import('@/lib/scope/server');
      const inScope = await employeeInScope(asScopeViewer(gate.user!), gate.user!.permissions, String(assignedTo));
      if (!inScope) return NextResponse.json({ error: 'الموظف المسند خارج نطاق صلاحياتك' }, { status: 403 });
    }

    const now = new Date().toISOString();
    const id = `act-${Date.now().toString(36)}`;
    const record = await createRecordWithId('complianceActions', id, stripUndefined({
      id,
      title: String(title).trim(),
      description: body.description ? String(body.description) : '',
      assessmentId: body.assessmentId ? String(body.assessmentId) : null,
      requirementId: body.requirementId ? String(body.requirementId) : null,
      gapRef: body.gapRef ? String(body.gapRef) : null,
      departmentId: body.departmentId ? String(body.departmentId) : null,
      assignedTo: assignedTo ? String(assignedTo) : null,
      assignedToName: null,
      priority: ['low', 'medium', 'high', 'critical'].includes(body.priority) ? body.priority : 'medium',
      startDate: body.startDate ?? null,
      dueDate: body.dueDate ?? null,
      dependencies: Array.isArray(body.dependencies) ? body.dependencies.map(String) : [],
      expectedOutcome: body.expectedOutcome ? String(body.expectedOutcome) : '',
      resources: body.resources ? String(body.resources) : '',
      completionEvidenceIds: [],
      verificationRequirements: body.verificationRequirements ? String(body.verificationRequirements) : '',
      status: 'NOT_STARTED',
      capaId: null,
      history: [{ at: now, actorId: auth.userId, field: 'status', from: null, to: 'NOT_STARTED', note: 'إنشاء الإجراء' }],
      createdAt: now,
      updatedAt: now,
    }) as unknown as Record<string, unknown>);

    // Reuse the centralized notification system (no duplicate mechanism).
    void notifyAssignment({
      actionTitle: record.title as string,
      assignedTo: record.assignedTo as string | null,
      assignedToName: record.assignedToName as string | null,
      dueDate: record.dueDate as string | null,
      actorId: auth.userId,
    }).catch((err) => console.error('[standards] assignment notification failed:', err));

    return NextResponse.json(record, { status: 201 });
  } catch (error) {
    console.error('[POST /api/standards/actions] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
