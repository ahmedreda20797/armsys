// ══════════════════════════════════════════════════════════════
//  GET /api/assessment/frameworks/[id] — detail
//  PUT /api/assessment/frameworks/[id] — criteria modification
//      bumps `version` (history preserved — §5), activation changes.
//      Historical assessments keep their snapshots; never rewritten.
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { stripUndefined } from '@/lib/standards/service';
import { getFramework, resolveCriterionMaturityGuide, saveFramework, updateFrameworkCriteria } from '@/lib/assessment/frameworks';
import type { AssessmentFramework, AssessmentLevel, FrameworkCriterion } from '@/lib/assessment/types';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'corporateAssessment', 'view');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const { id } = await params;
    const framework = await getFramework(id);
    if (!framework) return NextResponse.json({ error: 'الإطار غير موجود' }, { status: 404 });
    // Same criterion-specific maturity wording as the list route (§6).
    return NextResponse.json({
      ...framework,
      criteria: framework.criteria.map((c) => ({ ...c, maturityHints: resolveCriterionMaturityGuide(c) })),
    });
  } catch (error) {
    console.error('[GET /api/assessment/frameworks/[id]] Error:', error);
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
    const framework = await getFramework(id);
    if (!framework) return NextResponse.json({ error: 'الإطار غير موجود' }, { status: 404 });

    const now = new Date().toISOString();

    // Criteria modification — versioned (§5 historical integrity).
    if (Array.isArray(body.criteria)) {
      const gate = await verifyPermission(request, 'corporateAssessment', 'manage');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      const nextCriteria = (body.criteria as Array<Partial<FrameworkCriterion>>).map((c, i) => ({
        id: c.id ?? framework.criteria[i]?.id ?? `c-${framework.departmentKey}-${i + 1}`,
        dimension: c.dimension ?? framework.criteria[i]?.dimension ?? 'process_quality',
        title: String(c.title ?? framework.criteria[i]?.title ?? '').trim(),
        description: c.description,
        measurement: c.measurement ?? framework.criteria[i]?.measurement ?? 'manual_band',
        weight: Number(c.weight ?? framework.criteria[i]?.weight ?? 1),
        levels: (c.levels?.length ? c.levels : framework.criteria[i]?.levels ?? ['organization']) as AssessmentLevel[],
        standardCode: c.standardCode ?? framework.criteria[i]?.standardCode,
        answerBandMap: c.answerBandMap ?? framework.criteria[i]?.answerBandMap,
        questionTemplate: c.questionTemplate ?? framework.criteria[i]?.questionTemplate,
        evidenceRequired: c.evidenceRequired ?? framework.criteria[i]?.evidenceRequired,
        // Criterion-specific maturity wording (§6) and the data-binding
        // declaration (§4) survive an edit — an omitted field means
        // "keep the existing one", never "drop it".
        maturityHints: c.maturityHints ?? framework.criteria[i]?.maturityHints,
        dataBinding: c.dataBinding ?? framework.criteria[i]?.dataBinding,
        status: c.status ?? framework.criteria[i]?.status ?? 'active',
      })) as FrameworkCriterion[];
      try {
        const next = await updateFrameworkCriteria(framework, nextCriteria, auth.userId, now);
        await saveFramework(next);
        return NextResponse.json({ framework: next, versionBumped: next.version > framework.version });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'معايير غير صالحة';
        return NextResponse.json({ error: message }, { status: 400 });
      }
    }

    // Activation / deactivation.
    if (body.status !== undefined) {
      const gate = await verifyPermission(request, 'corporateAssessment', 'manage');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      if (!['active', 'inactive'].includes(String(body.status))) {
        return NextResponse.json({ error: 'حالة غير صالحة' }, { status: 400 });
      }
      const next: AssessmentFramework = {
        ...framework,
        status: String(body.status) as AssessmentFramework['status'],
        updatedAt: now,
        history: [
          ...(framework.history ?? []),
          { at: now, actorId: auth.userId, field: 'status', from: framework.status, to: String(body.status), note: 'تغيير حالة الإطار' },
        ],
      };
      await saveFramework(next);
      return NextResponse.json(next);
    }

    return NextResponse.json({ error: 'لا يوجد تغيير مطلوب' }, { status: 400 });
  } catch (error) {
    console.error('[PUT /api/assessment/frameworks/[id]] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
