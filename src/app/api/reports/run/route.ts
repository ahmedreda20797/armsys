// ══════════════════════════════════════════════════════════════
//  Unified Report Execution Endpoint (Milestone 8)
//
//    POST /api/reports/run
//    body: ReportRunRequest (+ optional format: 'json' | 'excel')
//
//  ONE endpoint for every registered report. The existing bespoke
//  report routes (generate/export/employee-detail/capa*) are the
//  legacy monthly report's own APIs and are NOT duplicated here —
//  architecture reports execute through the registry.
//
//  Enforcement order (backend is the security boundary):
//    1. resolve report from registry (unknown/disabled → 404)
//    2. verifyPermission(pageId, action) — JWT + effective perms
//    3. resolveReportRequest — employee scope modes, department,
//       TimeScope/date-range, allowed filters (strict, spec §21)
//    4. run the report's runner (canonical data consumer only)
//    5. envelope via buildReportRunResponse (declared metrics only)
//    6. excel format additionally requires the 'export' action
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { verifyPermission } from '@/lib/verify-permission';
import { apiError, ErrorCode, internalError, logServerFailure, notFoundError, validationError } from '@/lib/api-error';
import { buildReportExcel } from '@/lib/reports/excel';
import { getRegisteredReport } from '@/lib/reports/registry';
import { resolveReportRequest } from '@/lib/reports/scope';
import { resolveReportPopulation, POPULATION_EXCLUSION_AR, type ReportPopulation } from '@/lib/reports/population';
// §CLIENT-SAFE-BUNDLE — the identity PURE helpers live in identity.ts
// (imported by client components); the DB-bound resolver is route-only.
import { resolveReportScopeIdentity } from '@/lib/reports/identity-server';
import { contentDispositionFor, reportFileName } from '@/lib/reports/identity';
import { buildReportRunResponse } from '@/lib/reports/response';
import { asScopeViewer, resolveEmployeeScopeFromDb } from '@/lib/scope/server';
import type { ReportRunRequest } from '@/lib/reports/types';

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => null)) as (ReportRunRequest & { format?: string }) | null;
    if (!body || typeof body.reportId !== 'string' || body.reportId.length === 0) {
      return validationError('معرّف التقرير مطلوب');
    }

    // 1. Registry resolution — unknown/disabled reports do not exist.
    const registered = getRegisteredReport(body.reportId);
    if (!registered) {
      return notFoundError('التقرير غير موجود أو غير مُفعّل');
    }
    const definition = registered.definition;

    // 2. Permission enforcement (JWT + effective permissions).
    const action = definition.permission.action ?? 'view';
    const permCheck = await verifyPermission(request, definition.permission.pageId, action);
    if (!permCheck.allowed || !permCheck.user) {
      return apiError(403, ErrorCode.FORBIDDEN, permCheck.error ?? 'صلاحية غير كافية');
    }

    // ── 2b. AUTHORIZED employee scope — BEFORE request resolution (M0.4) ──
    // The report-request employee selection (lib/reports/scope) is a
    // REQUEST-SHAPE mechanism, never an authorization authority.
    // Authorization comes FIRST from the canonical employee scope
    // engine (the 'employees' permission entry). The request may
    // then only NARROW it:
    //     final = AUTHORIZED_SCOPE ∩ REQUESTED_SELECTION
    // An 'all' request from a scoped viewer is rewritten to the
    // authorized set; an explicit single/multiple request must be a
    // subset of the authorized set. A fail-closed viewer with an
    // empty authorized set cannot run employee reports at all.
    const authScope = await resolveEmployeeScopeFromDb(
      asScopeViewer(permCheck.user),
      undefined,
      permCheck.user.permissions,
    );
    if (!authScope.isUnrestricted) {
      const authorizedIds = [...authScope.employeeIds];
      if (authorizedIds.length === 0) {
        return apiError(403, ErrorCode.FORBIDDEN, 'صلاحية غير كافية');
      }
      const requestedSingle =
        typeof body.employeeId === 'string' && body.employeeId.length > 0 ? body.employeeId : null;
      const requestedMultiple = Array.isArray(body.employeeIds)
        ? body.employeeIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
        : [];
      // Mirror the request resolver's precedence: employeeScope
      // 'all' wins, then employeeIds, then employeeId, else 'all'.
      const asksAll = body.employeeScope === 'all' || (!requestedSingle && requestedMultiple.length === 0);
      if (asksAll) {
        body.employeeScope = undefined;
        body.employeeId = undefined;
        body.employeeIds = authorizedIds;
      } else if (requestedSingle) {
        if (!authScope.includes(requestedSingle)) {
          return apiError(403, ErrorCode.FORBIDDEN, 'صلاحية غير كافية');
        }
      } else {
        const intersection = requestedMultiple.filter((id) => authScope.includes(id));
        if (intersection.length === 0) {
          return apiError(403, ErrorCode.FORBIDDEN, 'صلاحية غير كافية');
        }
        body.employeeIds = intersection;
      }
    }

    // 3. Request resolution (scope modes, department, period, filters).
    const resolved = resolveReportRequest(definition, body);
    if (!resolved.ok) {
      return validationError(resolved.error);
    }

    // ── 3b. Lifecycle + eligibility population (approved §1.3/§1.2) ──
    // ONE resolution per execution: current mode for the current month
    // (active employees only), historical mode otherwise (the
    // employment ledger decides; legacy rows without a reliable date
    // are included and disclosed). The 'includeNotSubject' override is
    // honored ONLY with the explicit 'employees' page 'override'
    // action — fail-closed for everyone else.
    let includeNotSubject = body.includeNotSubject === true;
    if (includeNotSubject) {
      const overrideCheck = await verifyPermission(request, 'employees', 'override');
      if (!overrideCheck.allowed) {
        return apiError(403, ErrorCode.FORBIDDEN, 'تضمين غير الخاضعين للتقييم يتطلب صلاحية التجاوز الصريحة');
      }
    }
    const population = await resolveReportPopulation(resolved.value, { now: new Date(), includeNotSubject });

    // ── §REPORT-IDENTITY (Part 7) — ONE resolved subject for the run:
    //    print header, document title, Excel banner and filename all
    //    consume THIS object, so none of them can contradict another. ──
    const identity = await resolveReportScopeIdentity(resolved.value, population);
    const runnerPopulation = {
      mode: population.summary.mode,
      eligibleIds: population.eligibleIds,
      summary: {
        total: population.summary.total,
        eligible: population.summary.eligible,
        excludedByLifecycle: population.summary.excludedByLifecycle,
        excludedByClassification: population.summary.excludedByClassification,
        uncertain: population.summary.uncertain,
      },
    };

    // ── 3c. Pre-print population preview (§4C) — NO runner execution. ──
    if (body.previewOnly === true) {
      return NextResponse.json({
        preview: true,
        reportId: definition.reportId,
        period: resolved.value.period.label,
        scope: { employeeScope: resolved.value.employeeScope, department: resolved.value.department, team: resolved.value.team },
        identity,
        population: population.summary,
        // The excluded list comes from the viewer's OWN authorized
        // scope (scoped before resolution) — never another viewer's.
        excluded: population.excluded.map((x) => ({
          id: x.id,
          name: x.name,
          code: x.code,
          reason: x.reason,
          reasonLabel: POPULATION_EXCLUSION_AR[x.reason],
        })),
        includeNotSubject,
      });
    }

    // 4. Execute the registered runner (population in the context —
    //    §4E: one population drives rows, aggregates and exports).
    const runnerResult = await registered.run({
      request: body,
      resolved: resolved.value,
      actor: { userId: permCheck.user.id, role: permCheck.user.role },
      population: runnerPopulation,
    });
    // The population summary rides with the result into the response
    // envelope (scope.population) for the pre-print summary and print.
    runnerResult.population = { ...population.summary };
    // §REPORT-IDENTITY — the resolved subject rides into the envelope
    // (scope.identity) the same way.
    runnerResult.identity = identity;

    // 5. Envelope (summary intersected with declared metrics).
    const response = buildReportRunResponse(definition, body, resolved.value, runnerResult, {
      userId: permCheck.user.id,
      role: permCheck.user.role,
    });

// 6. Excel export — gated by the page's 'export' action.
      if (body.format === 'excel') {
        if (!definition.exportFormats.includes('excel')) {
          return validationError('تصدير Excel غير متاح لهذا التقرير');
        }
        const exportCheck = await verifyPermission(request, definition.permission.pageId, 'export');
        if (!exportCheck.allowed) {
          return apiError(403, ErrorCode.FORBIDDEN, exportCheck.error ?? 'صلاحية التصدير غير كافية');
        }
        // §INPUT-TYPES — `lang` is an optional request field on the run
        // payload; a structural assertion (not a broad cast) keeps the
        // access type-safe.
        const locale = (body as { lang?: unknown }).lang === 'en' ? 'en' : 'ar';
        const buffer = await buildReportExcel(definition, response as never, locale, identity);
        // §REPORT-IDENTITY (Part 7.1) — descriptive Arabic filename
        // "report - subject - period.xlsx" (RFC 5987 encoded), never
        // a raw reportId + timestamp.
        const fileName = reportFileName(definition.name, identity, response.meta.period, 'xlsx');
        return new NextResponse(new Uint8Array(buffer), {
          headers: {
            'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition': contentDispositionFor(fileName),
          },
        });
      }

    return NextResponse.json(response);
  } catch (error) {
    logServerFailure('reports-run', 'POST', error);
    return internalError();
  }
}
