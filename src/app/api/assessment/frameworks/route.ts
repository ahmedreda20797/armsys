// ══════════════════════════════════════════════════════════════
//  GET  /api/assessment/frameworks — list (seeds idempotently)
//  POST /api/assessment/frameworks — create a custom framework
//       (manage authority) with VALIDATED weights (§5, §7.3).
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { createRecordWithId, getAll } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { stripUndefined } from '@/lib/standards/service';
import {
  ensureAssessmentFrameworksSeed, FRAMEWORK_TABLE, resolveCriterionMaturityGuide, validateFrameworkCriteria,
} from '@/lib/assessment/frameworks';
import type { AssessmentDimension, AssessmentFramework, AssessmentLevel, FrameworkCriterion } from '@/lib/assessment/types';

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'corporateAssessment', 'view');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    await ensureAssessmentFrameworksSeed();
    const frameworks = await getAll<AssessmentFramework>(FRAMEWORK_TABLE);
    const active = frameworks
      .filter((f) => f.status === 'active')
      .map((f) => ({
        ...f,
        criteria: (Array.isArray(f.criteria) ? f.criteria : []).map((c) => ({
          ...c,
          maturityHints: resolveCriterionMaturityGuide(c),
        })),
        history: Array.isArray(f.history) ? f.history : [],
      }))
      .sort((a, b) => a.departmentKey.localeCompare(b.departmentKey));
    return NextResponse.json({ data: active, total: active.length });
  } catch (error) {
    console.error('[GET /api/assessment/frameworks] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'corporateAssessment', 'manage');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const body = await request.json();
    const { departmentKey, departmentLabel, title, criteria } = body as {
      departmentKey?: string; departmentLabel?: string; title?: string;
      criteria?: Array<Partial<FrameworkCriterion>>;
    };
    if (!departmentKey || !departmentLabel || !title || !Array.isArray(criteria)) {
      return NextResponse.json({ error: 'departmentKey و departmentLabel و title و criteria إلزامية' }, { status: 400 });
    }

    const normalized: FrameworkCriterion[] = criteria.map((c, i) => ({
      id: c.id ?? `c-${String(departmentKey)}-${i + 1}`,
      dimension: (c.dimension ?? 'process_quality') as AssessmentDimension,
      title: String(c.title ?? '').trim(),
      description: c.description ? String(c.description) : undefined,
      measurement: c.measurement ?? 'manual_band',
      weight: Number(c.weight ?? 1),
      levels: (c.levels?.length ? c.levels : ['organization']) as AssessmentLevel[],
      standardCode: c.standardCode,
      answerBandMap: c.answerBandMap,
      questionTemplate: c.questionTemplate,
      evidenceRequired: !!c.evidenceRequired,
      status: 'active',
    }));
    const validation = validateFrameworkCriteria(normalized);
    if (!validation.valid) {
      return NextResponse.json({ error: validation.errors.join(' '), warnings: validation.warnings }, { status: 400 });
    }

    const now = new Date().toISOString();
    const id = `afw-${String(departmentKey).replace(/\s+/g, '-')}-${Date.now().toString(36)}`;
    const record: AssessmentFramework = {
      id,
      departmentKey: String(departmentKey),
      departmentLabel: String(departmentLabel).trim(),
      title: String(title).trim(),
      version: 1,
      criteria: normalized,
      status: 'active',
      createdBy: auth.userId,
      createdAt: now,
      updatedAt: now,
      history: [{ at: now, actorId: auth.userId, field: 'framework', from: null, to: 'created', note: 'إطار مخصص' }],
    };
    await createRecordWithId(FRAMEWORK_TABLE, id, stripUndefined(record) as unknown as Record<string, unknown>);
    return NextResponse.json({ framework: record, warnings: validation.warnings }, { status: 201 });
  } catch (error) {
    console.error('[POST /api/assessment/frameworks] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
