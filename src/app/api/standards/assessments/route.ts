// ══════════════════════════════════════════════════════════════
//  GET  /api/standards/assessments          — list (scoped)
//  POST /api/standards/assessments          — create an assessment run
//        (clones the standard's requirement snapshot per requirement —
//        historical integrity: later standard edits never rewrite it)
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { createRecordWithId, getAll, getById } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { ensureStandardsSeed } from '@/lib/standards/seed';
import { stripUndefined } from '@/lib/standards/service';
import type {
  ComplianceAssessment,
  RequirementAssessment,
  StandardRecord,
  StandardRequirement,
} from '@/lib/standards/types';

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'standards', 'view');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    await ensureStandardsSeed();
    const assessments = await getAll<ComplianceAssessment>('complianceAssessments');
    const assessmentsSorted = [...assessments].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return NextResponse.json({ data: assessmentsSorted, total: assessmentsSorted.length });
  } catch (error) {
    console.error('[GET /api/standards/assessments] Error:', error);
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
    const { standardId, title, scopeType, scopeRefId, scopeLabel, periodLabel, reviewers } = body;
    if (!standardId || !title || !scopeType || !scopeLabel) {
      return NextResponse.json({ error: 'standardId و title و scopeType و scopeLabel إلزامية' }, { status: 400 });
    }

    await ensureStandardsSeed();
    const standard = await getById<StandardRecord>('standards', String(standardId));
    if (!standard) return NextResponse.json({ error: 'المعيار غير موجود' }, { status: 404 });
    if (standard.status !== 'active') {
      return NextResponse.json({ error: 'لا يمكن إنشاء تقييم على معيار غير نشط' }, { status: 409 });
    }

    const requirements = (await getAll<StandardRequirement>('standardRequirements'))
      .filter((r) => r.standardId === standard.id && r.status === 'active');
    if (requirements.length === 0) {
      return NextResponse.json({ error: 'المعيار لا يحتوي متطلبات نشطة' }, { status: 409 });
    }

    const now = new Date().toISOString();
    const assessmentId = `asm-${Date.now().toString(36)}`;
    const assessment: Omit<ComplianceAssessment, 'createdAt' | 'updatedAt'> & Record<string, unknown> = {
      id: assessmentId,
      standardId: standard.id,
      standardVersion: standard.version,
      title: String(title).trim(),
      scope: {
        type: ['organization', 'department', 'team', 'process', 'activity'].includes(scopeType) ? scopeType : 'organization',
        refId: scopeRefId ? String(scopeRefId) : null,
        label: String(scopeLabel).trim(),
      },
      periodLabel: periodLabel ? String(periodLabel).trim() : now.slice(0, 7),
      ownerId: auth.userId,
      ownerName: auth.userId,
      reviewers: Array.isArray(reviewers) ? reviewers.map(String) : [],
      approvalAuthority: null,
      status: 'draft',
      createdAt: now,
      updatedAt: now,
    };

    await createRecordWithId('complianceAssessments', assessmentId, stripUndefined(assessment) as unknown as Record<string, unknown>);

    // One NOT_ASSESSED row per active requirement — snapshot the identity.
    let seq = 0;
    for (const req of requirements) {
      const rowId = `ra-${Date.now().toString(36)}-${(seq++).toString(36)}`;
      const row: Omit<RequirementAssessment, 'createdAt' | 'updatedAt'> & Record<string, unknown> = {
        id: rowId,
        assessmentId,
        requirementId: req.id,
        requirementSnapshot: {
          reqIdentifier: req.reqIdentifier,
          title: req.title,
          clauseCode: req.clauseCode,
          version: req.version,
        },
        result: 'NOT_ASSESSED',
        assessorId: null,
        assessorName: null,
        assessedAt: null,
        explanation: '',
        evidenceIds: [],
        gaps: '',
        riskLevel: null,
        requiredActions: [],
        reviewerId: null,
        reviewerName: null,
        reviewDecision: null,
        reviewComments: null,
        reviewAt: null,
        approvalHistory: [],
        history: [],
        createdAt: now,
        updatedAt: now,
      };
      await createRecordWithId('requirementAssessments', rowId, stripUndefined(row) as unknown as Record<string, unknown>);
    }

    return NextResponse.json({ assessment, requirementRows: requirements.length }, { status: 201 });
  } catch (error) {
    console.error('[POST /api/standards/assessments] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
