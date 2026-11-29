// ══════════════════════════════════════════════════════════════
//  GET  /api/standards          — library list (seeds idempotently)
//  POST /api/standards          — create a standard (manage authority)
//
//  §PERMISSION — page gate 'standards' + action gates per operation.
//  §SEEDING — the first library read seeds ISO 9001 + ISO 27001
//  (original QNALYS summaries; additive-only, never rewrites).
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { getAll, createRecordWithId } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { ensureStandardsSeed } from '@/lib/standards/seed';
import { stripUndefined } from '@/lib/standards/service';
import type { StandardRecord } from '@/lib/standards/types';

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'standards', 'view');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    await ensureStandardsSeed();
    const standards = await getAll<StandardRecord>('standards');
    const active = standards
      .filter((s) => s.status !== 'archived')
      .sort((a, b) => a.code.localeCompare(b.code));
    return NextResponse.json({ data: active, total: active.length });
  } catch (error) {
    console.error('[GET /api/standards] Error:', error);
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
    const { code, name, nameEn, version, issuer, description, scope, sourceReference } = body;
    if (!code || !name || !version) {
      return NextResponse.json({ error: 'code و name و version إلزامية' }, { status: 400 });
    }
    const existing = await getAll<StandardRecord>('standards');
    if (existing.some((s) => s.code === String(code).trim() && s.version === String(version).trim())) {
      return NextResponse.json({ error: 'معيار بنفس الرمز والإصدار مسجل بالفعل' }, { status: 409 });
    }

    const now = new Date().toISOString();
    const id = `std-${Date.now().toString(36)}`;
    const record = await createRecordWithId('standards', id, stripUndefined({
      id,
      code: String(code).trim(),
      name: String(name).trim(),
      nameEn: nameEn ? String(nameEn).trim() : null,
      version: String(version).trim(),
      issuer: issuer ? String(issuer).trim() : 'Qnalys',
      publishedAt: body.publishedAt ?? null,
      effectiveAt: body.effectiveAt ?? null,
      description: description ? String(description) : '',
      scope: scope ? String(scope) : '',
      status: body.status === 'draft' ? 'draft' : 'active',
      sourceReference: sourceReference ? String(sourceReference) : '',
      license: {
        contentBasis: 'original_summary',
        attribution: body.licenseAttribution ? String(body.licenseAttribution) : 'أداء أصلي من Qnalys — لا يمثل النص الرسمي للمعيار.',
        restrictions: body.licenseRestrictions ? String(body.licenseRestrictions) : 'لا يجوز إعادة نشر النص الرسمي للمعيار.',
      },
      versionHistory: [{ version: String(version).trim(), changedAt: now, note: 'إنشاء أولي' }],
      createdAt: now,
      updatedAt: now,
    }) as unknown as Record<string, unknown>);

    return NextResponse.json(record, { status: 201 });
  } catch (error) {
    console.error('[POST /api/standards] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
