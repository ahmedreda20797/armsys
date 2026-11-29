import { NextRequest, NextResponse } from 'next/server';
import { getAll } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { authScopeViewer, filterRowsByEmployeeScope, resolveEmployeeScopeFromDb } from '@/lib/scope/server';
import { isValidMonthKey } from '@/lib/month-utils';
import type { FollowUpsLocateResponse } from '@/lib/followups-locate';

// ══════════════════════════════════════════════════════════════
//  GET /api/follow-ups/locate?id=<recordId>   (§UNIFIED-NOTIFICATIONS-
//  FINAL · Improvement 3 — cross-month deep links)
//
//  Resolves ONE record's PERIOD for the deep-link receiver, so the
//  page can open the correct month before trying to highlight it.
//
//  Doctrine (identical to the list route):
//    • page permission gate ('followUps' view) — same as GET list;
//    • EMPLOYEE SCOPE runs before the lookup (M0.5): an out-of-scope
//      or unknown id is `found: false` with NO fields — the response
//      can never be used to enumerate records;
//    • NO payload expansion: the LIST API is untouched and stays
//      period-bounded + paginated (max 50). This endpoint answers for
//      exactly ONE record and ships only the fields the page's server
//      filters test (so the client clears only filters that actually
//      block the record).
// ══════════════════════════════════════════════════════════════

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const viewCheck = await verifyPermission(request, 'followUps', 'view');
    if (!viewCheck.allowed) {
      return NextResponse.json({ error: viewCheck.error }, { status: 403 });
    }

    const id = (new URL(request.url).searchParams.get('id') ?? '').trim();
    if (!id) {
      return NextResponse.json({ found: false, id: '' } satisfies FollowUpsLocateResponse);
    }

    // The SAME cached full-table read the list route uses — one read,
    // scope-filtered, then an in-memory id lookup. No new tables.
    let records = await getAll('followUps');
    const scopeCtx = await resolveEmployeeScopeFromDb(authScopeViewer(auth), undefined, auth.permissions);
    records = filterRowsByEmployeeScope(records as Array<{ employeeId?: string | null }>, scopeCtx);
    const record = (records as Array<Record<string, any>>).find((r) => r?.id === id);

    if (!record) {
      // Unknown OR out-of-scope: one indistinguishable answer.
      return NextResponse.json({ found: false, id } satisfies FollowUpsLocateResponse);
    }

    // The period dimension is the record's canonical `date` ("YYYY-MM-DD"
    // day key → its "YYYY-MM" prefix, validated). A missing or unusable
    // date resolves to month:null — the client gives up instead of
    // navigating to a wrong period.
    const rawMonth = typeof record.date === 'string' ? record.date.slice(0, 7) : '';
    return NextResponse.json({
      found: true,
      id,
      month: isValidMonthKey(rawMonth) ? rawMonth : null,
      record: {
        // The canonical day key — the page's custom date range tests it.
        date: record.date ?? null,
        status: record.status ?? null,
        followUpType: record.followUpType ?? null,
        priorityLevel: record.priorityLevel ?? null,
        department: record.department ?? null,
        employeeId: record.employeeId ?? null,
        subject: record.subject ?? null,
        detailedDescription: record.detailedDescription ?? null,
        employeeName: record.employeeName ?? null,
        nextFollowUpDate: record.nextFollowUpDate ?? null,
      },
    } satisfies FollowUpsLocateResponse);
  } catch (error) {
    console.error('[GET /api/follow-ups/locate] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export const dynamic = 'force-dynamic';
