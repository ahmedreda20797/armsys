// ══════════════════════════════════════════════════════════════
//  GET  /api/standards/audits — list
//  POST /api/standards/audits — create an internal audit (manage
//       authority) — findings and CAPA links flow through [id] PUT.
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { createRecordWithId, getAll } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { normalizeAudit, stripUndefined } from '@/lib/standards/service';
import type { InternalAudit } from '@/lib/standards/types';

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'standards', 'view');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const { searchParams } = new URL(request.url);
    const standardId = searchParams.get('standardId');
    const status = searchParams.get('status');

    let audits = await getAll<InternalAudit>('complianceAudits');
    if (standardId) audits = audits.filter((a) => a.standardId === standardId);
    if (status) audits = audits.filter((a) => a.status === status);
    // RTDB drops empty-array keys — findings/id lists are always arrays.
    const sorted = [...audits].map(normalizeAudit).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

    return NextResponse.json({ data: sorted, total: sorted.length });
  } catch (error) {
    console.error('[GET /api/standards/audits] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'standards', 'manage');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const body = await request.json();
    const { title, standardId } = body;
    if (!title || !standardId) {
      return NextResponse.json({ error: 'title و standardId إلزاميان' }, { status: 400 });
    }

    const now = new Date().toISOString();
    const id = `aud-${Date.now().toString(36)}`;
    const record = await createRecordWithId('complianceAudits', id, stripUndefined({
      id,
      title: String(title).trim(),
      programName: body.programName ? String(body.programName) : 'برنامج التدقيق الداخلي',
      scheduledAt: body.scheduledAt ?? null,
      scope: body.scope ? String(body.scope) : '',
      criteria: body.criteria ? String(body.criteria) : '',
      standardId: String(standardId),
      auditorIds: Array.isArray(body.auditorIds) ? body.auditorIds.map(String) : [],
      auditorNames: [],
      departmentIds: Array.isArray(body.departmentIds) ? body.departmentIds.map(String) : [],
      checklistRequirementIds: Array.isArray(body.checklistRequirementIds) ? body.checklistRequirementIds.map(String) : [],
      status: 'planned',
      findings: [],
      conclusions: '',
      createdAt: now,
      updatedAt: now,
    }) as unknown as Record<string, unknown>);

    return NextResponse.json(record, { status: 201 });
  } catch (error) {
    console.error('[POST /api/standards/audits] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
