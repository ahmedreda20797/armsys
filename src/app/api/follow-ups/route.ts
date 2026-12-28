import { NextRequest, NextResponse } from 'next/server';
import { createId } from '@paralleldrive/cuid2';
import { getAll, withEmployee, createRecordWithId, getById, updateRecord } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { asScopeViewer, employeeInScope, authScopeViewer, filterRowsByEmployeeScope, resolveEmployeeScopeFromDb } from '@/lib/scope/server';
import { computeRisk, isOverdueFollowUp, isDueToday, isResolutionStatus } from '@/lib/metrics';
import { createSmartNotification } from '@/lib/rules-engine';
import { dispatchAutomationEvent } from '@/lib/automation/event-bridge';
import { assertSimpleValueIsActive } from '@/lib/master-data/simple-lists';
import { monthBounds, resolveFollowUpsMonth } from '@/lib/followups-period';
import {
  assertAttachableEvidenceImages,
  evidenceImageItems,
  projectLegacyEvidenceFields,
  sanitizeEvidenceItems,
  stampEvidenceItems,
} from '@/lib/evidence-items';
// §URL-EVIDENCE-MODULES — evidence links join the server-side `q` search
import { matchesEvidenceUrl } from '@/lib/search/search-url';
import { deleteEvidenceObjects, promoteEvidenceImages } from '@/lib/evidence-storage';
import { FirebaseConfigError } from '@/lib/firebase-server';
import type { EvidenceItem } from '@/types';
// ── risk-v2 (docs/RISK-METHODOLOGY.md §11) — carried beside the legacy
//    employeeRiskScores. The canonical classification/pending counts
//    describe the CURRENT 3-month frame of the filtered population;
//    the legacy field is UNCHANGED and a v2 failure degrades to an
//    explicit available:false — never a zero and never a thrown 500. ──
import { loadConsumerRiskAssessments } from '@/lib/risk-assessment/data/consumer';
import { monthKeyOfDate } from '@/lib/risk-assessment/frame';
import { CONFIG_FINGERPRINT, RISK_METHODOLOGY_VERSION } from '@/lib/risk-assessment/methodology.v2';
import type { AssessmentStatus, RiskClassification } from '@/lib/risk-assessment/types';

const SCORE_MAP: Record<string, number> = { low: 1, medium: 3, high: 5, critical: 10 };
const ACTIVE_FOLLOWUP_STATUSES = ['open', 'under_review', 'under_follow_up'] as const;

/**
 * §PAGINATION-ALL — the hard server-side safety cap for the `all`
 * page size. The response is always the PERIOD-FILTERED authorized
 * set (a month by default), so this bounds a bounded population; if a
 * period exceeds the cap, ordinary pagination continues at this size.
 */
const FOLLOW_UPS_ALL_PAGE_SIZE = 1000;

async function getUsernameById(userId: string): Promise<string> {
  const user = await getById('users', userId);
  return user?.name || 'النظام';
}

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // §28 SECURITY — explicit page-permission gate on GET (the employee
    // scope filter below stays the DATA boundary; server-side).
    const viewCheck = await verifyPermission(request, 'followUps', 'view');
    if (!viewCheck.allowed) {
      return NextResponse.json({ error: viewCheck.error }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const employeeId = searchParams.get('employeeId');
    const status = searchParams.get('status');
    const type = searchParams.get('type');
    const priority = searchParams.get('priority');
    const responsiblePerson = searchParams.get('responsiblePerson');
    const department = searchParams.get('department');
    const startDate = searchParams.get('startDate');
    const endDate = searchParams.get('endDate');
    const followedBy = searchParams.get('followedBy');
    // §P1-FIX — server-side SEARCH + canonical attention push-down.
    // `q` matches subject/description/employee name/id (post-scope, in
    // memory — the route already holds the scoped rows); `overdue=1` /
    // `dueToday=1` filter the LIST through the canonical predicates so
    // deep-link surfaces request exactly the records they display.
    const q = (searchParams.get('q') ?? '').trim().toLowerCase();
    const overdueOnlyParam = searchParams.get('overdue') === '1';
    const dueTodayOnlyParam = searchParams.get('dueToday') === '1';
    // §DEEP-LINK — when a record id is named, the response is the page
    // CONTAINING that record (post-sort), so deep-link highlighting
    // keeps working under server-side pagination.
    const highlightIdParam = searchParams.get('highlight');
    // §PERF-FOLLOWUPS — the PERIOD dimension, server-side. The selected
    // month ("YYYY-MM", project-wide convention) bounds the RESPONSE:
    // the client never receives history outside the requested period.
    // An explicit startDate/endDate range (custom window) overrides the
    // month when present; with NEITHER, the period defaults to the
    // CURRENT calendar month — an unparameterized request can never
    // return the full historical dataset again. The RTDB read itself
    // stays the proven full-node .get() behind the shared table cache:
    // indexed orderByChild range queries hang on this network (see the
    // user-lookup breaker in lib/db), so the safe bound is applied
    // here, post-scope, pre-serialization.
    const hasExplicitRange = Boolean(startDate || endDate);
    const month = hasExplicitRange ? null : resolveFollowUpsMonth(searchParams.get('month'));

    const t0 = performance.now();

    let records = await getAll('followUps');

    // ── READ SCOPE (M0.5) ──
    // Follow-ups are employee-linked through their STORED employeeId
    // — the authoritative relationship. Scope runs BEFORE all filters
    // (employeeId/status/date/department/…), so no filter, deal id
    // or date window can widen visibility. The per-employee risk
    // aggregate below then derives from the authorized dataset only.
    const scopeCtx = await resolveEmployeeScopeFromDb(authScopeViewer(auth), undefined, auth.permissions);
    records = filterRowsByEmployeeScope(records as Array<{ employeeId?: string | null }>, scopeCtx);

    // ── PERIOD RESTRICTION (after scope, before any other filter) ──
    // Membership uses the canonical record `date` (YYYY-MM-DD day key
    // → pure string comparison against the month bounds; no UTC
    // arithmetic). Due/overdue logic is NOT part of this window —
    // the overdue/due-today push-down filters below still run through
    // the canonical predicates, period-scoped; the cross-month
    // attention POPULATION is Home's surface (/api/home/stats computes
    // it from its own reads) — this response no longer ships it
    // (§UNIFIED-NOTIFICATIONS-CLEANUP: the per-page alert bar is gone,
    // so ~360 full records are no longer serialized on every request).
    if (hasExplicitRange) {
      if (startDate) records = records.filter((r: any) => r.date >= startDate);
      if (endDate) records = records.filter((r: any) => r.date <= endDate);
    } else {
      const { start, endExclusive } = monthBounds(month!);
      records = records.filter((r: any) => r.date >= start && r.date < endExclusive);
    }

    if (employeeId) records = records.filter((r: any) => r.employeeId === employeeId);
    if (status) records = records.filter((r: any) => r.status === status);
    if (type) records = records.filter((r: any) => r.followUpType === type);
    if (priority) records = records.filter((r: any) => r.priorityLevel === priority);
    if (responsiblePerson) records = records.filter((r: any) => r.responsiblePerson === responsiblePerson);
    if (department) records = records.filter((r: any) => r.department === department);
    if (followedBy) records = records.filter((r: any) => r.createdById === followedBy);
    if (overdueOnlyParam) records = records.filter((r: any) => isOverdueFollowUp(r));
    if (dueTodayOnlyParam) records = records.filter((r: any) => isDueToday(r));
    // §P1-FIX — server-side search across the stored text fields the
    // page searched client-side (subject, description, employee name,
    // employee id). Post-scope in-memory: no extra reads.
    // §URL-EVIDENCE-MODULES — evidence links (canonical items + legacy
    // evidence/attachments) match through the shared canonicalizer; the
    // rows are already held in memory, so zero additional reads.
    if (q) {
      records = records.filter((r: any) =>
        String(r.subject ?? '').toLowerCase().includes(q)
        || String(r.detailedDescription ?? '').toLowerCase().includes(q)
        || String(r.employeeName ?? '').toLowerCase().includes(q)
        || String(r.employeeId ?? '').toLowerCase().includes(q)
        || matchesEvidenceUrl(r, 'followup', q));
    }

    // §5.2 Phase 3 — TEAM filter: the REAL org-team label through the
    // shared org resolver (records carry department/position snapshots
    // only; team membership lives on the employee's org node). Resolved
    // lazily — one extra CACHED orgNodes read, only when a team is set.
    const teamParam = searchParams.get('team');
    if (teamParam) {
      const { loadOrgIndex, resolveEmployeeOrgLabelsMap } = await import('@/lib/reports/employee-org');
      const orgIndex = await loadOrgIndex();
      const { getEmployeeMap } = await import('@/lib/db');
      const employeesForTeam = await getEmployeeMap();
      const employeeArray = [...employeesForTeam.keys()].map((id) => ({ id }));
      const labels = resolveEmployeeOrgLabelsMap(orgIndex, employeeArray as Array<{ id: string }>);
      const teamEmployeeIds = new Set<string>();
      for (const [empId, l] of labels) {
        if (l.team === teamParam) teamEmployeeIds.add(empId);
      }
      records = records.filter((r: any) => teamEmployeeIds.has(r.employeeId));
    }

    // §P1-FIX — ONE deterministic order owned by the server: date desc,
    // then createdAt desc. This is exactly the order the page displayed
    // before (it sorted client-side by the same keys), so page
    // boundaries and the rendered order can never disagree on ties.
    records = [...records].sort((a: any, b: any) => {
      const dateCompare = String(b.date ?? '').localeCompare(String(a.date ?? ''));
      if (dateCompare !== 0) return dateCompare;
      return String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''));
    });

    // §P1-FIX — per-employee follow-up risk counts (canonical computeRisk,
    // derived from the FILTERED period set — the same inputs as before)
    // accumulated in ONE pass without materializing per-employee record
    // arrays. computeRisk itself runs ONLY for the employees on the page
    // (≤ pageSize records) instead of once per distinct employee.
    const fuCounts = new Map<string, { open: number; high: number; critical: number }>();
    for (const r of records as any[]) {
      const eid = r.employeeId;
      if (!eid) continue;
      let c = fuCounts.get(eid);
      if (!c) { c = { open: 0, high: 0, critical: 0 }; fuCounts.set(eid, c); }
      if (ACTIVE_FOLLOWUP_STATUSES.includes(r.status)) c.open += 1;
      if (r.priorityLevel === 'high' && ACTIVE_FOLLOWUP_STATUSES.includes(r.status)) c.high += 1;
      if (r.priorityLevel === 'critical' && ACTIVE_FOLLOWUP_STATUSES.includes(r.status)) c.critical += 1;
    }

    // §PERF-FOLLOWUPS diagnostics — prove the bound (records considered
    // post-scope vs returned) in DEV only; no verbose production logging.
    const durationMs = Math.round(performance.now() - t0);
    if (process.env.NODE_ENV !== 'production') {
      console.info(
        `[follow-ups] period=${hasExplicitRange ? `${startDate ?? ''}..${endDate ?? ''}` : month} `
        + `total=${records.length} ${durationMs}ms`,
      );
    }

    // ── §P1-FIX — SERVER-SIDE PAGINATION IS THE DEFAULT AND THE CAP IS
    //    UNCONDITIONAL. The previous contract made pagination opt-in
    //    (`page` had to be sent) and the real page never sent it for
    //    page 1 — so the initial load silently returned the ENTIRE
    //    period. Now EVERY response is one bounded slice of the sorted,
    //    filtered set: default page=1, pageSize=50, hard cap 50.
    //      • `highlight=<recordId>` returns the page CONTAINING that
    //        record (deep-link parity under pagination);
    //      • risk scores and meta.stats are computed over the FULL
    //        authorized filtered set — pagination bounds the record
    //        slice, never the aggregates.
    //    §PAGINATION-ALL (Global Fix · Part 2) — the ONE deliberate,
    //    SAFE exception: `pageSize=all` requests the whole FILTERED
    //    PERIOD (never the whole table — the period restriction above
    //    still bounds the set) at a hard safety cap of
    //    FOLLOW_UPS_ALL_PAGE_SIZE records. It is still ordinary
    //    server-side pagination: if the period holds more records than
    //    the cap, the response is the first slice and meta.totalPages
    //    > 1 — the user pages through the remainder at the same size.
    //    No unlimited browser load exists at any page size.
    const pageParam = Number(searchParams.get('page') ?? 1);
    const allMode = searchParams.get('pageSize') === 'all';
    const sizeParam = Number(searchParams.get('pageSize') ?? 50);
    const pageSize = allMode
      ? FOLLOW_UPS_ALL_PAGE_SIZE
      : Math.min(50, Math.max(10, Math.trunc(sizeParam) || 50));
    const total = records.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    let pageNumber = Math.min(Math.max(1, Math.trunc(pageParam) || 1), totalPages);
    // Deep-link: land on the page that holds the named record.
    if (highlightIdParam) {
      const idx = records.findIndex((r: any) => r.id === highlightIdParam);
      if (idx >= 0) pageNumber = Math.floor(idx / pageSize) + 1;
    }
    const pageRecords = records.slice((pageNumber - 1) * pageSize, pageNumber * pageSize);

    // ── meta.stats over the FULL filtered set (one pass): the stat
    //    cards describe the filtered population, not the 50-record slice.
    const stats = { total: records.length, open: 0, underFollow: 0, resolved: 0, highPriority: 0, monitoredEmployees: 0 };
    {
      const monitored = new Set<string>();
      for (const r of records as any[]) {
        if (r.status === 'open') stats.open += 1;
        if (r.status === 'under_follow_up' || r.status === 'under_review') stats.underFollow += 1;
        if (r.status === 'resolved' || r.status === 'closed') stats.resolved += 1;
        if (r.priorityLevel === 'high' || r.priorityLevel === 'critical') stats.highPriority += 1;
        if (r.status === 'open' || r.status === 'under_follow_up') monitored.add(r.employeeId);
      }
      stats.monitoredEmployees = monitored.size;
    }

    // ── Risk scores ONLY for the employees on this page (canonical
    //    computeRisk over the per-employee counts accumulated above — the
    //    score keeps its full-period meaning; only the work is bounded).
    const empRiskMap = new Map<string, number>();
    for (const r of pageRecords as any[]) {
      const eid = r.employeeId;
      if (!eid || empRiskMap.has(eid)) continue;
      const c = fuCounts.get(eid) ?? { open: 0, high: 0, critical: 0 };
      const risk = computeRisk({
        delayCount: 0, absenceCount: 0, qualityCount: 0, hrCount: 0,
        openFollowUpCount: c.open,
        highPriorityFollowUpCount: c.high,
        criticalFollowUpCount: c.critical,
        openComplaintCount: 0,
        repeatedIssueCount: 0,
        openCapaCount: 0, overdueCapaCount: 0, criticalCapaCount: 0, reopenedCapaCount: 0,
      });
      empRiskMap.set(eid, risk.score);
    }

    // ── risk-v2 (§11) — the canonical classification of the FULL
    //    filtered population (not just the page slice), in ONE engine
    //    pass. The viewer's scope is the read boundary (M0.5), exactly
    //    as the Risk Center applies it. Degrade-safe by construction. ──
    const now = new Date();
    const v2EmployeeIds = [...new Set((records as any[]).map((r) => r.employeeId).filter(Boolean))];
    const riskAssessment = await (async () => {
      if (v2EmployeeIds.length === 0) {
        return {
          methodologyVersion: RISK_METHODOLOGY_VERSION, configFingerprint: CONFIG_FINGERPRINT,
          available: false, unavailableReason: 'NO_ASSESSMENT' as const,
          frame: null, assessmentMode: null,
          summary: null, employees: {} as Record<string, { status: string; classification: string | null; index: number | null }>,
        };
      }
      const loaded = await loadConsumerRiskAssessments({
        endMonth: monthKeyOfDate(now),
        now,
        employeeIds: v2EmployeeIds,
        scope: scopeCtx.isUnrestricted ? { unrestricted: true } : { employeeRecordIds: scopeCtx.employeeIds },
        logTag: 'GET /api/follow-ups',
      });
      if (!loaded.available) {
        return {
          methodologyVersion: RISK_METHODOLOGY_VERSION, configFingerprint: CONFIG_FINGERPRINT,
          available: false, unavailableReason: 'ENGINE_UNAVAILABLE' as const,
          frame: null, assessmentMode: null,
          summary: null, employees: {} as Record<string, { status: string; classification: string | null; index: number | null }>,
        };
      }
      const summary = { low: 0, medium: 0, high: 0, critical: 0 } as Record<RiskClassification, number>;
      let notAssessed = 0;
      let pendingVerification = 0;
      const employeesBlock: Record<string, { status: AssessmentStatus; classification: RiskClassification | null; index: number | null }> = {};
      const seen = new Set<unknown>();
      for (const eid of v2EmployeeIds) {
        const person = loaded.byEmployeeId.get(eid);
        if (!person) continue;
        employeesBlock[eid] = { status: person.status, classification: person.classification, index: person.index };
        if (seen.has(person)) continue; // one unit per person
        seen.add(person);
        if (person.status === 'PENDING_VERIFICATION') pendingVerification += 1;
        if (person.status === 'ASSESSED' && person.classification) summary[person.classification] += 1;
        else notAssessed += 1;
      }
      return {
        methodologyVersion: loaded.methodologyVersion,
        configFingerprint: CONFIG_FINGERPRINT,
        available: true,
        unavailableReason: null,
        frame: loaded.frame,
        assessmentMode: loaded.assessmentMode,
        summary: { employees: seen.size, byClassification: summary, notAssessed, pendingVerification },
        employees: employeesBlock,
      };
    })();

    // Enrich ONLY the page slice with employee name/department — one
    // cached employee read; records outside the page are never enriched.
    const recordsWithEmployee = await withEmployee(
      pageRecords.filter((r: any) => r.employeeId) as any[]
    );
    const enrichedMap = new Map(recordsWithEmployee.map((r: any) => [r.id, r]));
    const data = pageRecords.map((r: any) => enrichedMap.get(r.id) || r);

    return NextResponse.json({
      data,
      employeeRiskScores: Object.fromEntries(empRiskMap),
      // ── risk-v2 (parallel until validated — compat plan §11) ──
      riskAssessment,
      meta: {
        month: hasExplicitRange ? null : month,
        count: total,
        page: pageNumber,
        pageSize,
        total,
        totalPages,
        stats,
      },
    });
  } catch (error) {
    console.error('Fetch follow-ups error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { verifyPermission } = await import('@/lib/verify-permission');
    const permCheck = await verifyPermission(request, 'followUps', 'create');
    if (!permCheck.allowed) {
      return NextResponse.json({ error: permCheck.error }, { status: 403 });
    }

    const body = await request.json();
    const {
      employeeId,
      date,
      followUpType,
      subject,
      detailedDescription,
      positiveNotes,
      negativeNotes,
      rootCause,
      actionTaken,
      department,
      position,
      priorityLevel,
      responsiblePerson,
      nextFollowUpDate,
      followUpRequired,
      status,
      attachments,
      evidence,
      evidenceItems,
      relatedDeductionId,
      relatedCapaId,
    } = body;

    if (!employeeId || !date || !followUpType || !subject) {
      return NextResponse.json(
        { error: 'Employee, date, type, and subject are required' },
        { status: 400 }
      );
    }

    // ── §MASTER-DATA deactivation guard — a type deactivated in the
    // Settings Center cannot be selected for NEW records (unknown /
    // legacy values stay accepted; deactivation guard, not a whitelist).
    const masterDataGuard = await assertSimpleValueIsActive('followUpTypes', followUpType);
    if (masterDataGuard) {
      return NextResponse.json({ error: masterDataGuard }, { status: 400 });
    }

    // ── TARGET-EMPLOYEE SCOPE (M0.4) ──
    // Follow-ups are employee-linked records: the target employee
    // (body.employeeId) must be inside the caller's employee scope
    // BEFORE validation and create; out-of-scope is denied without
    // revealing existence.
    const inScope = await employeeInScope(
      asScopeViewer(permCheck.user!),
      permCheck.user!.permissions,
      employeeId,
    );
    if (!inScope) {
      return NextResponse.json({ error: 'صلاحية غير كافية' }, { status: 403 });
    }

    // Validate employee exists and is active
    const { validateEmployeeId } = await import('@/lib/validate-employee');
    const empValidation = await validateEmployeeId(employeeId, true);
    if (!empValidation.valid) {
      return NextResponse.json(
        { error: empValidation.error },
        { status: 400 }
      );
    }

    // Auto-calculate score
    const score = SCORE_MAP[priorityLevel] || 3;

    // Get creator info from JWT-verified auth
    const userId = permCheck.user?.id || 'system';
    const userName = permCheck.user ? await getUsernameById(permCheck.user.id) : 'النظام';

    // Get employee info for department/position
    const employees = await getAll('employees');
    const empRecord = employees.find((e: any) => e.id === employeeId);
    const autoDept = department || empRecord?.department || '';
    const autoPos = position || empRecord?.position || '';
    const empName = empRecord?.name || '';

    // ── §EVIDENCE-ITEMS — normalized multi-item evidence ──
    // Authoritative sanitize; staged images promote to parent-bound
    // paths BEFORE the write; a failed write rolls the promoted
    // objects back (§21). The legacy `evidence` string + `attachments`
    // URL list are PROJECTED from the items so every existing reader
    // (details card, attachments chips) stays correct (§17).
    let savedEvidenceItems: EvidenceItem[] | null = null;
    if (evidenceItems !== undefined) {
      const parsedEvidence = sanitizeEvidenceItems(evidenceItems);
      if (!parsedEvidence.ok) return NextResponse.json({ error: parsedEvidence.error }, { status: 400 });
      const attachError = assertAttachableEvidenceImages(parsedEvidence.items, null);
      if (attachError) return NextResponse.json({ error: attachError }, { status: 400 });
      savedEvidenceItems = stampEvidenceItems(parsedEvidence.items, new Date().toISOString(), userId);
    }
    const legacyFields = savedEvidenceItems
      ? projectLegacyEvidenceFields(savedEvidenceItems, 'followup')
      : {
          evidence: typeof evidence === 'string' && evidence.trim() !== '' ? evidence.trim() : null,
          attachments: attachments || [],
        };

    // §21 — promote staged images before the record write.
    const recordId = createId();
    let promotedItems = savedEvidenceItems;
    if (savedEvidenceItems && evidenceImageItems(savedEvidenceItems).length > 0) {
      try {
        promotedItems = await promoteEvidenceImages('followUps', recordId, savedEvidenceItems);
      } catch (error) {
        if (error instanceof FirebaseConfigError) {
          return NextResponse.json({ error: error.message, errorKey: 'FIREBASE_CONFIG' }, { status: 503 });
        }
        console.error('Promote evidence images error:', error);
        return NextResponse.json({ error: 'فشل حفظ أدلة الصورة — حاول مرة أخرى' }, { status: 500 });
      }
    }

    let followUp: Record<string, unknown>;
    try {
      followUp = await createRecordWithId('followUps', recordId, {
        employeeId,
        employeeName: empName,
        date,
        followUpType,
        subject: subject || '',
        detailedDescription: detailedDescription || '',
        positiveNotes: positiveNotes || '',
        negativeNotes: negativeNotes || '',
        rootCause: rootCause || '',
        actionTaken: actionTaken || '',
        department: autoDept,
        position: autoPos,
        priorityLevel: priorityLevel || 'medium',
        responsiblePerson: responsiblePerson || '',
        nextFollowUpDate: nextFollowUpDate || null,
        followUpRequired: followUpRequired !== false,
        status: status || 'open',
        score,
        attachments: legacyFields.attachments as string[],
        // §EVIDENCE — dedicated evidence/link field (URL, Drive link,
        // document link). Never scraped from the description text.
        evidence: legacyFields.evidence as string | null,
        evidenceItems: promotedItems ?? null,
        createdById: userId,
        createdByName: userName,
        relatedDeductionId: relatedDeductionId || null,
        relatedCapaId: relatedCapaId || null,
      });
    } catch (error) {
      if (promotedItems) {
        void deleteEvidenceObjects(evidenceImageItems(promotedItems).map((i) => i.image!.storagePath));
      }
      throw error;
    }

    // §FOLLOW-UP-RESOLUTION — a record CREATED directly in a resolution
    // status was closed the moment it entered the system: the server
    // stamps closedAt = the record's OWN createdAt (deterministic,
    // duration exactly 0, never clock-skewed ahead of the creation
    // instant the write path assigned). Never fabricated for open or
    // cancelled records.
    if (isResolutionStatus(status || 'open')) {
      try {
        followUp = await updateRecord('followUps', (followUp as { id: string }).id, {
          closedAt: (followUp as { createdAt: string }).createdAt,
        }) ?? followUp;
      } catch (stampError) {
        console.error('Stamp closedAt on create error:', stampError);
      }
    }

    // ═══ Create notifications (using AppNotification schema) ═══
    // §13: automation event — active followUps-module rules fire here.
    void dispatchAutomationEvent('record_created', 'followUps', {
      employeeId,
      employeeName: empName,
      department: autoDept,
      status: status || 'open',
      priority: priorityLevel || 'medium',
      sourceRecordId: (followUp as any).id,
      extra: { followUpType, subject: subject || null },
    });
    try {
      const respRecord = employees.find((e: any) => e.id === responsiblePerson);
      const respName = respRecord?.name || 'مسؤول';

      await createSmartNotification({
        title: 'متابعة جديدة مُسندة إليك',
        description: `تم تعيين متابعة جديدة للموظف "${empName}" - الموضوع: ${subject || 'بدون موضوع'}. تاريخ المتابعة القادمة: ${nextFollowUpDate || 'غير محدد'}.`,
        priority: priorityLevel === 'critical' ? 'critical' : priorityLevel === 'high' ? 'high' : 'medium',
        category: 'followUp',
        sourceModule: 'followUps',
        sourceRecordId: (followUp as any).id,
        targetPage: 'followUps',
        employeeId: employeeId,
        employeeName: empName,
        assignedTo: responsiblePerson,
        assignedToName: respName,
        sourceType: 'manual',
      });

      // Critical case notification to admin
      if (priorityLevel === 'critical') {
        await createSmartNotification({
          title: 'حالة حرجة - متابعة جديدة',
          description: `تم إنشاء حالة حرجة للموظف "${empName}" - الموضوع: ${subject}. الأولوية: حرجة.`,
          priority: 'critical',
          category: 'risk',
          sourceModule: 'followUps',
          sourceRecordId: (followUp as any).id,
          targetPage: 'followUps',
          employeeId: employeeId,
          employeeName: empName,
          sourceType: 'manual',
        });
      }

      // Check if employee has 3+ cases in last 30 days
      const allFollowUps = await getAll('followUps');
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      const thirtyDaysAgoStr = thirtyDaysAgo.toISOString().split('T')[0];
      const recentCases = allFollowUps.filter(
        (f: any) => f.employeeId === employeeId && f.date >= thirtyDaysAgoStr && f.id !== (followUp as any).id
      );
      if (recentCases.length >= 2) { // 2 existing + 1 new = 3
        // §NOTIFICATIONS-DEEPLINK — the risk alert carries its real
        // case count (never a hardcoded "3") plus the structured
        // context the Risk Center consumes: WHO (employeeId), WHICH
        // period (the current risk month), WHY (case count).
        const riskCaseCount = recentCases.length + 1;
        const nowForMonth = new Date();
        const riskMonth = `${nowForMonth.getFullYear()}-${String(nowForMonth.getMonth() + 1).padStart(2, '0')}`;
        await createSmartNotification({
          title: `تنبيه مخاطر - ${riskCaseCount} حالات للموظف`,
          description: `الموظف "${empName}" لديه ${riskCaseCount} حالات متابعة خلال آخر 30 يوم. يرجى المراجعة.`,
          priority: 'high',
          category: 'risk',
          sourceModule: 'riskCenter',
          sourceRecordId: employeeId,
          targetPage: 'riskCenter',
          employeeId: employeeId,
          employeeName: empName,
          sourceType: 'manual',
          navParams: {
            employeeId,
            employeeName: empName,
            month: riskMonth,
            caseCount: String(riskCaseCount),
            source: 'followUps',
          },
        });
      }
    } catch (notifError) {
      console.error('Failed to create notifications:', notifError);
    }

    return NextResponse.json(followUp, { status: 201 });
  } catch (error) {
    console.error('Create follow-up error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}