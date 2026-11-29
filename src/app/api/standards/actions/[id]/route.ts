// ══════════════════════════════════════════════════════════════
//  GET /api/standards/actions/[id] — detail
//  PUT /api/standards/actions/[id] — status transitions (service rules),
//      CAPA link, completion evidence. A completed action NEVER changes
//      the requirement assessment result (compliance requires verified
//      evidence + review through the assessment flow).
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { getById, updateRecord } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { transitionAction, stripUndefined, StandardsRuleError } from '@/lib/standards/service';
import type { ComplianceAction, ImplementationActionStatus } from '@/lib/standards/types';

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
    const action = await getById<ComplianceAction>('complianceActions', id);
    if (!action) return NextResponse.json({ error: 'الإجراء غير موجود' }, { status: 404 });
    return NextResponse.json(action);
  } catch (error) {
    console.error('[GET /api/standards/actions/[id]] Error:', error);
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
    const action = await getById<ComplianceAction>('complianceActions', id);
    if (!action) return NextResponse.json({ error: 'الإجراء غير موجود' }, { status: 404 });

    const now = new Date().toISOString();
    const patch: Record<string, unknown> = { updatedAt: now };

    // CAPA link — reuses the existing CAPA module (no duplicate engine).
    if (body.capaId !== undefined) {
      const gate = await verifyPermission(request, 'standards', 'update');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      patch.capaId = body.capaId ? String(body.capaId) : null;
    }
    if (body.completionEvidenceIds !== undefined) {
      const gate = await verifyPermission(request, 'standards', 'update');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      patch.completionEvidenceIds = Array.isArray(body.completionEvidenceIds)
        ? body.completionEvidenceIds.map(String)
        : [];
    }
    if (body.dueDate !== undefined) patch.dueDate = body.dueDate;
    if (body.priority !== undefined) {
      if (!['low', 'medium', 'high', 'critical'].includes(body.priority)) {
        return NextResponse.json({ error: 'أولوية غير صالحة' }, { status: 400 });
      }
      patch.priority = body.priority;
    }

    if (body.status !== undefined) {
      // Transitions through the service rules; VERIFIED requires the
      // approve authority (verification is an authorization decision).
      const to = body.status as ImplementationActionStatus;
      if (to === 'VERIFIED') {
        const gate = await verifyPermission(request, 'standards', 'approve');
        if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      } else {
        const gate = await verifyPermission(request, 'standards', 'update');
        if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      }
      const next = transitionAction(action, to, {
        actorId: auth.userId,
        note: body.note ? String(body.note) : undefined,
        now,
      });
      patch.status = next.status;
      patch.history = next.history;
    }

    const updated = await updateRecord('complianceActions', id, stripUndefined(patch));
    return NextResponse.json(updated);
  } catch (error) {
    if (error instanceof StandardsRuleError) {
      return NextResponse.json({ error: error.message, errorKey: error.errorKey }, { status: 409 });
    }
    console.error('[PUT /api/standards/actions/[id]] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
