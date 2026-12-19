// ══════════════════════════════════════════════════════════════
//  GET  /api/assessment/rca?assessmentId= — root cause records
//  POST /api/assessment/rca — create an RCA (five_whys / fishbone /
//       pareto / fmea / dependency). Suggested causes are stored
//       LABELED and unconfirmed; validation is a separate op.
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { createRecordWithId, getAll } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { stripUndefined } from '@/lib/standards/service';
import { assessmentIdsInSubjectScope, normalizeRootCause, TABLES } from '@/lib/assessment/service';
import { AssessmentRuleError } from '@/lib/assessment/planning';
import {
  buildFmeaPayload, buildFishbonePayload, buildFiveWhysPayload, buildParetoPayload, CORRELATION_NOTE,
  FIVE_WHYS_PROMPTS, recommendRcaMethod, suggestRootCauseCategories,
} from '@/lib/assessment/rca';
import { findingTopic } from '@/lib/assessment/scoring';
import type { AssessmentFinding, AssessmentRootCause, RCAMethod } from '@/lib/assessment/types';

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'corporateAssessment', 'view');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
    const { searchParams } = new URL(request.url);
    const assessmentId = searchParams.get('assessmentId');
    const findingId = searchParams.get('findingId');
    let records = (await getAll<AssessmentRootCause>(TABLES.rootCauses)).map(normalizeRootCause);
    if (assessmentId) records = records.filter((r) => r.assessmentId === assessmentId);

    // §3/§16 — analyses inherit the visibility of their assessment's
    // subject (central guard).
    const approveGate = await verifyPermission(request, 'corporateAssessment', 'approve');
    const allowedIds = await assessmentIdsInSubjectScope(
      [...new Set(records.map((r) => r.assessmentId))], auth, approveGate.allowed,
    );
    records = records.filter((r) => allowedIds.has(r.assessmentId));
    const sorted = records.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

    // §9.2 — when investigating a specific finding, recommend the most
    // suitable methodology + guided prompts from the finding's context.
    let recommendation: ReturnType<typeof recommendRcaMethod> | null = null;
    if (assessmentId && findingId) {
      const allFindings = await getAll<AssessmentFinding>(TABLES.findings);
      const target = allFindings.find((f) => f.id === findingId && f.assessmentId === assessmentId);
      if (target) {
        const similarCount = allFindings.filter(
          (f) => f.assessmentId === assessmentId && f.dimension === target.dimension && f.kind !== 'strength',
        ).length;
        recommendation = recommendRcaMethod(target, { similarFindingsCount: similarCount });
      }
    }

    return NextResponse.json({
      data: sorted,
      total: sorted.length,
      recommendation,
      fiveWhysPrompts: FIVE_WHYS_PROMPTS,
    });
  } catch (error) {
    console.error('[GET /api/assessment/rca] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'corporateAssessment', 'update');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const body = await request.json();
    const { assessmentId, method, findingId } = body as { assessmentId?: string; method?: string; findingId?: string };
    if (!assessmentId || !method) {
      return NextResponse.json({ error: 'assessmentId و method إلزاميان' }, { status: 400 });
    }
    const methods: RCAMethod[] = ['five_whys', 'fishbone', 'pareto', 'fmea', 'recurrence', 'dependency'];
    if (!methods.includes(method as RCAMethod)) {
      return NextResponse.json({ error: 'طريقة تحليل غير معروفة' }, { status: 400 });
    }

    // §3/§16 — the analysis target's subject must be inside the caller's
    // scope (central guard).
    const approveGate = await verifyPermission(request, 'corporateAssessment', 'approve');
    const allowedIds = await assessmentIdsInSubjectScope([String(assessmentId)], auth, approveGate.allowed);
    if (!allowedIds.has(String(assessmentId))) {
      return NextResponse.json({ error: 'التقييم خارج نطاق صلاحياتك' }, { status: 403 });
    }

    let payload: Record<string, unknown> = {};
    let suggestedCauses: AssessmentRootCause['suggestedCauses'] = [];

    const findings = await getAll<AssessmentFinding>(TABLES.findings);
    const finding = findingId ? findings.find((f) => f.id === String(findingId)) : undefined;

    if (method === 'five_whys') {
      const built = buildFiveWhysPayload(Array.isArray(body.steps) ? body.steps : []);
      if (!built.valid) return NextResponse.json({ error: built.error }, { status: 400 });
      payload = { steps: built.steps, rootCause: built.rootCause };
    } else if (method === 'fishbone') {
      const built = buildFishbonePayload(Array.isArray(body.causes) ? body.causes : []);
      if (!built.valid) return NextResponse.json({ error: built.error }, { status: 400 });
      payload = { categories: built.categories };
    } else if (method === 'pareto') {
      const scoped = assessmentId ? findings.filter((f) => f.assessmentId === assessmentId && f.kind !== 'strength') : [];
      payload = buildParetoPayload(scoped) as unknown as Record<string, unknown>;
    } else if (method === 'fmea') {
      const built = buildFmeaPayload(Array.isArray(body.items) ? body.items : []);
      if (!built.valid) return NextResponse.json({ error: built.error }, { status: 400 });
      payload = { items: built.items };
    } else if (method === 'recurrence') {
      const scoped = assessmentId ? findings.filter((f) => f.assessmentId === assessmentId && f.recurrenceOf) : [];
      payload = { recurring: scoped.map((f) => ({ id: f.id, title: f.title, recurrenceOf: f.recurrenceOf, topic: findingTopic(f.title, f.description) })) };
    } else if (method === 'dependency') {
      payload = {
        dependencies: Array.isArray(body.dependencies)
          ? body.dependencies.map((d: unknown) => String(d))
          : [],
        note: 'تحليل اعتماديات العملية — يدوي بالكامل، يوضح نقاط الاعتماد الخارجية قبل إسناد الأسباب للأفراد.',
      };
    }

    if (finding) {
      suggestedCauses = suggestRootCauseCategories(finding);
    }

    const now = new Date().toISOString();
    const id = `rca-${Date.now().toString(36)}`;
    const record: AssessmentRootCause = {
      id,
      assessmentId: String(assessmentId),
      findingId: findingId ? String(findingId) : null,
      method: method as RCAMethod,
      payload,
      suggestedCauses,
      confirmedCauses: [],
      correlationNote: CORRELATION_NOTE,
      capaId: body.capaId ? String(body.capaId) : null,
      auditFindingId: body.auditFindingId ? String(body.auditFindingId) : null,
      createdBy: auth.userId,
      createdAt: now,
      updatedAt: now,
    };
    await createRecordWithId(TABLES.rootCauses, id, stripUndefined(record) as unknown as Record<string, unknown>);
    return NextResponse.json(record, { status: 201 });
  } catch (error) {
    if (error instanceof AssessmentRuleError) {
      return NextResponse.json({ error: error.message, errorKey: error.errorKey }, { status: 409 });
    }
    console.error('[POST /api/assessment/rca] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
