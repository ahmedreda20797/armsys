// ══════════════════════════════════════════════════════════════
//  GET  /api/standards/evidence         — list (optional filters)
//  POST /api/standards/evidence         — create (upload authority)
//  PUT  /api/standards/evidence (op=…)  — lifecycle transitions via
//        /api/standards/evidence/[id] with the service rules.
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { createRecordWithId, getAll } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { stripUndefined } from '@/lib/standards/service';
import type { ComplianceEvidence } from '@/lib/standards/types';

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'standards', 'view');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const { searchParams } = new URL(request.url);
    const standardId = searchParams.get('standardId');
    const requirementId = searchParams.get('requirementId');
    const status = searchParams.get('status');

    let evidence = await getAll<ComplianceEvidence>('complianceEvidence');
    if (standardId) evidence = evidence.filter((e) => e.standardId === standardId);
    if (requirementId) evidence = evidence.filter((e) => e.requirementId === requirementId);
    if (status) evidence = evidence.filter((e) => e.status === status);
    const sorted = [...evidence].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

    return NextResponse.json({ data: sorted, total: sorted.length });
  } catch (error) {
    console.error('[GET /api/standards/evidence] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    // Evidence submission is its OWN authority (upload), separate from
    // assessment editing — submission ≠ verification.
    const gate = await verifyPermission(request, 'standards', 'upload');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const body = await request.json();
    const { title, standardId, requirementId, documentRef } = body;
    if (!title || !standardId || !documentRef) {
      return NextResponse.json({ error: 'title و standardId و documentRef إلزامية' }, { status: 400 });
    }

    const now = new Date().toISOString();
    const id = `evd-${Date.now().toString(36)}`;
    const record = await createRecordWithId('complianceEvidence', id, stripUndefined({
      id,
      title: String(title).trim(),
      description: body.description ? String(body.description) : '',
      type: body.type ? String(body.type) : 'document',
      standardId: String(standardId),
      requirementId: requirementId ? String(requirementId) : null,
      assessmentId: body.assessmentId ? String(body.assessmentId) : null,
      departmentId: body.departmentId ? String(body.departmentId) : null,
      // Reference into the EXISTING document/attachment architecture —
      // no Base64, no new storage dependency.
      documentRef: String(documentRef),
      source: body.source ? String(body.source) : '',
      effectiveDate: body.effectiveDate ?? null,
      expiryDate: body.expiryDate ?? null,
      submittedById: auth.userId,
      submittedByName: auth.userId,
      status: body.assessmentId ? 'SUBMITTED' : 'DRAFT',
      reviewerId: null,
      reviewerName: null,
      reviewComments: null,
      reviewedAt: null,
      version: 1,
      supersededById: null,
      history: [{ at: now, actorId: auth.userId, field: 'status', from: null, to: body.assessmentId ? 'SUBMITTED' : 'DRAFT', note: 'إنشاء الدليل' }],
      createdAt: now,
      updatedAt: now,
    }) as unknown as Record<string, unknown>);

    return NextResponse.json(record, { status: 201 });
  } catch (error) {
    console.error('[POST /api/standards/evidence] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
