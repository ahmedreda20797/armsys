// ══════════════════════════════════════════════════════════════
//  GET /api/standards/requirements — the requirement hierarchy of one
//  standard (or all) — the Library explorer's data source.
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { getAll } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { ensureStandardsSeed } from '@/lib/standards/seed';
import type { StandardRequirement } from '@/lib/standards/types';

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'standards', 'view');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    await ensureStandardsSeed();
    const { searchParams } = new URL(request.url);
    const standardId = searchParams.get('standardId');

    let requirements = await getAll<StandardRequirement>('standardRequirements');
    if (standardId) requirements = requirements.filter((r) => r.standardId === standardId);
    const sorted = [...requirements].sort((a, b) =>
      a.clauseCode.localeCompare(b.clauseCode, 'en', { numeric: true }));

    return NextResponse.json({ data: sorted, total: sorted.length });
  } catch (error) {
    console.error('[GET /api/standards/requirements] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
