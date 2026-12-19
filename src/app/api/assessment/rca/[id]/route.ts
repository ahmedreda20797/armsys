// ══════════════════════════════════════════════════════════════
//  PUT /api/assessment/rca/[id] — validate suggested causes (human
//      confirmation turns a suggestion into a confirmed root cause)
//      and link the CAPA case / audit finding.
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { getById, updateRecord } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { stripUndefined } from '@/lib/standards/service';
import { assessmentIdsInSubjectScope, normalizeRootCause, TABLES } from '@/lib/assessment/service';
import type { AssessmentRootCause } from '@/lib/assessment/types';

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'corporateAssessment', 'update');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const { id } = await params;
    const body = await request.json();
    const rawRecord = await getById<AssessmentRootCause>(TABLES.rootCauses, id);
    if (!rawRecord) return NextResponse.json({ error: 'سجل التحليل غير موجود' }, { status: 404 });
    const record = normalizeRootCause(rawRecord);
    // §3/§16 — the analysis belongs to an assessment subject; that subject
    // must be inside the caller's scope (central guard).
    const approveGate = await verifyPermission(request, 'corporateAssessment', 'approve');
    const allowedIds = await assessmentIdsInSubjectScope([record.assessmentId], auth, approveGate.allowed);
    if (!allowedIds.has(record.assessmentId)) {
      return NextResponse.json({ error: 'سجل التحليل يخص تقييماً خارج نطاق صلاحياتك' }, { status: 403 });
    }
    const now = new Date().toISOString();
    let next = { ...record, updatedAt: now };

    // Validate a suggested cause — human confirmation REQUIRED (§8).
    if (body.op === 'validate_cause') {
      const index = Number(body.index ?? -1);
      const suggestion = record.suggestedCauses[index];
      if (!suggestion) return NextResponse.json({ error: 'السبب المقترح غير موجود' }, { status: 404 });
      next = {
        ...next,
        confirmedCauses: [
          ...record.confirmedCauses,
          { category: suggestion.category, description: suggestion.description, validatedBy: auth.userId, validatedAt: now },
        ],
        suggestedCauses: record.suggestedCauses.filter((_, i) => i !== index),
      };
    }

    // Add a human root cause directly (bypasses suggestions — validated by definition).
    if (body.op === 'add_confirmed_cause') {
      const { category, description } = body as { category?: string; description?: string };
      if (!category || !description) {
        return NextResponse.json({ error: 'category و description إلزاميان' }, { status: 400 });
      }
      next = {
        ...next,
        confirmedCauses: [
          ...record.confirmedCauses,
          { category: String(category), description: String(description), validatedBy: auth.userId, validatedAt: now },
        ],
      };
    }

    if (body.capaId !== undefined) next.capaId = body.capaId ? String(body.capaId) : null;
    if (body.auditFindingId !== undefined) next.auditFindingId = body.auditFindingId ? String(body.auditFindingId) : null;

    await updateRecord(TABLES.rootCauses, id, stripUndefined(next) as unknown as Record<string, unknown>);
    return NextResponse.json(next);
  } catch (error) {
    console.error('[PUT /api/assessment/rca/[id]] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
