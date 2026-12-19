// ══════════════════════════════════════════════════════════════
//  GET /api/assessment/subjects — native QNALYS entity selector (§3.2)
//
//  Query:
//    level:           'employee' | 'team' | 'department' | 'process' | 'workflow' | 'organization'
//    q?:              search substring (name / code / jobTitle / department)
//    page?:           1-based page (default 1)
//    limit?:          page size (default 25, max 50 — bounded server pagination)
//    includeInactive?: 'true' to include inactive/archived employees
//
//  Security:
//    • requireAuth + verifyPermission('corporateAssessment', 'view')
//    • employee options are filtered server-side by the canonical
//      employee-scope engine (never exposes out-of-scope records)
//    • sensitive fields (phone/salary/etc.) are never projected here
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { resolveEmployeeScopeFromDb, authScopeViewer } from '@/lib/scope/server';
import { listEmployeeSubjects, listOrgNodeSubjects, unitEmployeeIdsByNode, unitWithinScope, type SubjectOption } from '@/lib/assessment/subjects';
import type { AssessmentLevel } from '@/lib/assessment/types';

const MAX_LIMIT = 50;

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'corporateAssessment', 'view');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const { searchParams } = new URL(request.url);
    const level = (searchParams.get('level') ?? 'employee') as AssessmentLevel;
    const q = (searchParams.get('q') ?? '').trim().toLowerCase();
    const includeInactive = searchParams.get('includeInactive') === 'true';
    const page = Math.max(1, Number.parseInt(searchParams.get('page') ?? '1', 10) || 1);
    const limit = Math.min(MAX_LIMIT, Math.max(1, Number.parseInt(searchParams.get('limit') ?? '25', 10) || 25));

    if (level === 'organization') {
      return NextResponse.json({
        data: [{ refId: 'organization', source: 'organization_wide', level: 'organization', name: 'المنظمة ككل (ضمن نطاق صلاحياتك)' }],
        total: 1, page: 1, limit, hasMore: false,
      });
    }

    let options: SubjectOption[] = [];
    if (level === 'employee') {
      const scopeCtx = await resolveEmployeeScopeFromDb(authScopeViewer(auth), undefined, auth.permissions);
      options = await listEmployeeSubjects(scopeCtx);
      if (!includeInactive) {
        options = options.filter((o) => o.employmentStatus === 'active' || !o.employmentStatus);
      }
    } else if (level === 'department' || level === 'team') {
      options = await listOrgNodeSubjects([level]);
    } else {
      // process / workflow: org units (departments + teams) serve as registered process owners until a dedicated process registry exists.
      options = await listOrgNodeSubjects(['department', 'team']);
    }

    // §3/§16 — unit options follow the same fail-closed subtree rule the
    // create/data-preview routes enforce: a unit is selectable only when
    // the caller's scope covers ALL its employees (never partially
    // visible units). ONE batched subtree resolution for the whole page.
    if (level !== 'employee') {
      const scopeCtx = await resolveEmployeeScopeFromDb(authScopeViewer(auth), undefined, auth.permissions);
      if (!scopeCtx.isUnrestricted) {
        const subtrees = await unitEmployeeIdsByNode(options.map((o) => o.refId));
        options = options.filter((o) => unitWithinScope(subtrees.get(o.refId) ?? [], scopeCtx));
      }
    }

    // Deduplicate by canonical refId (no duplicate entities).
    const seen = new Set<string>();
    options = options.filter((o) => {
      if (seen.has(o.refId)) return false;
      seen.add(o.refId);
      return true;
    });

    if (q) {
      options = options.filter((o) =>
        o.name.toLowerCase().includes(q)
        || String(o.code ?? '').toLowerCase().includes(q)
        || String(o.jobTitle ?? '').toLowerCase().includes(q)
        || String(o.department ?? '').toLowerCase().includes(q)
        || String(o.team ?? '').toLowerCase().includes(q),
      );
    }

    const total = options.length;
    const start = (page - 1) * limit;
    const paged = options.slice(start, start + limit);

    return NextResponse.json({
      data: paged,
      total,
      page,
      limit,
      hasMore: start + paged.length < total,
    });
  } catch (error) {
    console.error('[GET /api/assessment/subjects] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
