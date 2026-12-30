import { NextRequest, NextResponse } from 'next/server';
import { getAll, getAllBatch, TTL } from '@/lib/db';
import { dedupeEmployeesByIdentity, employeeIdentityKey } from '@/lib/risk/employee-identity';
import { loadOrgIndex } from '@/lib/reports/employee-org';
import { attachEmployeeCompanyId } from '@/lib/organization';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import {
  asScopeViewer,
  authScopeViewer,
  employeeInScope,
  filterEmployeesInScope,
  filterRowsByEmployeeScope,
  resolveEmployeeScopeFromDb,
} from '@/lib/scope/server';
import { isEffectiveDeduction } from '@/lib/quality-deductions/domain';
import { buildRiskFactors, thirtyDaysAgoKey, type RiskFactorRecords } from '@/lib/risk-intelligence/factors';
import { RISK_FACTOR_LABELS } from '@/lib/risk-intelligence/labels';
import { getSimpleListLabels } from '@/lib/master-data/simple-lists';
import { OBSERVATION_CATEGORIES_TABLE } from '@/lib/observation-categories';
import type { ObservationCategory } from '@/types/quality-kpi';
import type { PresentationLabels } from '@/lib/risk-assessment/presentation';
// ── risk-v2 (docs/RISK-METHODOLOGY.md) — the canonical assessment and
//    its full evidence trace, computed alongside v1 until validated.
//    A v2 engine failure degrades to an explicit `available:false`
//    envelope; the v1 fields below are still returned. ──
import { assessEmployeeScope } from '@/lib/risk-assessment/data/assess-scope';
import { monthKeyOfDate } from '@/lib/risk-assessment/frame';
import {
  buildTraceEvidence,
  buildTraceRecords,
  resolveFrameEndMonth,
  v2Envelope,
  v2TraceUnavailable,
  type V2TraceAssessment,
} from '@/lib/risk-assessment/data/dto';
import { viewerSourceVisibility } from '@/lib/risk-assessment/data/viewer';
import { projectAssessment } from '@/lib/risk-assessment/projection';

/**
 * GET /api/risk-center/trace — Phase 3 §6.4 source traceability.
 *
 * The contributing SOURCE RECORDS behind one employee's canonical risk
 * result, for the rolling basis or a specific attributed month:
 *   • factor counts + the record ids behind each count (factors.ts —
 *     the SAME shared counting the Risk Center route uses);
 *   • the actual record summaries the viewer is authorized to see
 *     (follow-ups: subject/type/status/priority/date; complaints;
 *     CAPA cases with status/due; quality + HR deductions);
 *   • CAPA corrective-action context (owners, due dates, status);
 *   • an explicit monitoring-coverage note for month mode: how many
 *     follow-ups were recorded in the month (a low-coverage month
 *     means a low score is NOT proof of improvement).
 *
 * risk-v2 (docs/RISK-METHODOLOGY.md §9) rides in `riskAssessment`:
 * the canonical assessment for the 3-month frame ending at `month`
 * (or the current month) with its evidence breakdown — incidents
 * included in the score, history in the two preceding frames,
 * organizational attributions, pending verifications and excluded
 * records with their reasons — plus projection-only record summaries.
 *
 * Authorization: riskCenter:view + the target employee must be inside
 * the caller's scope (fail-closed 404, anti-enumeration).
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const permCheck = await verifyPermission(request, 'riskCenter', 'view');
    if (!permCheck.allowed) {
      return NextResponse.json({ error: permCheck.error }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const employeeId = searchParams.get('employeeId');
    if (!employeeId) {
      return NextResponse.json({ error: 'employeeId مطلوب' }, { status: 400 });
    }
    const monthParam = searchParams.get('month');
    const monthKey = monthParam && /^\d{4}-\d{2}$/.test(monthParam) ? monthParam : null;

    // Fail-closed scope: out-of-scope employees are indistinguishable
    // from missing ones (identical 404 body, no enumeration).
    const inScope = await employeeInScope(asScopeViewer(permCheck.user!), permCheck.user!.permissions, employeeId);
    if (!inScope) {
      return NextResponse.json({ error: 'الموظف غير موجود' }, { status: 404 });
    }

    const now = new Date();
    const [batch, followUpTypeLabels, complaintTypeLabels, observationCategoryRows, orgIndex] = await Promise.all([
      getAllBatch([
        'employees',
        'attendance',
        'qualityDeductions',
        'hrDeductions',
        'followUps',
        'complaints',
        'capaCases',
      ]),
      // §DYNAMIC-LABELS — configured category labels (one cached read;
      // dynamically added/renamed types present their configured label).
      getSimpleListLabels('followUpTypes'),
      // §1.4 presentation — complaint-type labels for the evidence trace.
      getSimpleListLabels('complaintTypes').catch(() => undefined as unknown as Record<string, string>),
      // §1.4 presentation — observation-category names resolve the
      // engine's obs:<categoryId> keys (one cached master-data read).
      getAll<ObservationCategory>(OBSERVATION_CATEGORIES_TABLE, TTL.STATIC).catch(() => [] as ObservationCategory[]),
      // §CODE-UNIQUE-PER-COMPANY — one cached orgNodes read scopes the
      // identity to the employee's company bucket, exactly as the Risk
      // Center route does (trace and center must agree on the key).
      loadOrgIndex(),
    ]);
    const presentationLabels: PresentationLabels = {
      followUpTypeLabels,
      complaintTypeLabels,
      observationCategories: observationCategoryRows,
    };

    const scopeCtx = await resolveEmployeeScopeFromDb(authScopeViewer(auth), undefined, auth.permissions);
    const scopedEmployees = attachEmployeeCompanyId(
      orgIndex,
      filterEmployeesInScope(batch.get('employees') || [], scopeCtx),
    );
    const identityIndex = dedupeEmployeesByIdentity(scopedEmployees);
    const employee = scopedEmployees.find((e: any) => e.id === employeeId);
    if (!employee) {
      return NextResponse.json({ error: 'الموظف غير موجود' }, { status: 404 });
    }
    const identity = identityIndex.identityOf(employeeId) ?? employeeIdentityKey(employee);

    // Scope-filtered factor tables (identical filtering to the route).
    const attendance = filterRowsByEmployeeScope(batch.get('attendance') || [], scopeCtx)
      .filter((r: any) => r.employeeId === employeeId);
    const qualityDeductions = filterRowsByEmployeeScope(batch.get('qualityDeductions') || [], scopeCtx)
      .filter(isEffectiveDeduction)
      .filter((r: any) => r.employeeId === employeeId);
    const hrDeductions = filterRowsByEmployeeScope(batch.get('hrDeductions') || [], scopeCtx)
      .filter((r: any) => r.employeeId === employeeId);
    const followUps = filterRowsByEmployeeScope(batch.get('followUps') || [], scopeCtx)
      .filter((r: any) => r.employeeId === employeeId);
    const complaints = filterRowsByEmployeeScope(batch.get('complaints') || [], scopeCtx, { optionalLink: true })
      .filter((r: any) => r.employeeId === employeeId);
    const capaCases = filterRowsByEmployeeScope(batch.get('capaCases') || [], scopeCtx, {
      optionalLink: true,
      relatedEmployeeIdsField: 'relatedEmployeeIds',
    }).filter((c: any) => c.employeeId === employeeId || (Array.isArray(c.relatedEmployeeIds) && c.relatedEmployeeIds.includes(employeeId)));

    const factors = buildRiskFactors(
      { attendance, qualityDeductions, hrDeductions, followUps, complaints, capaCases },
      (rid) => (rid ? identityIndex.identityOf(rid) ?? employeeIdentityKey({ code: null, name: rid }) : null),
      { monthKey, now, thirtyDaysAgoStr: thirtyDaysAgoKey(now) },
    );
    const bundle = factors.get(identity) ?? null;

    // ── Record summaries the trace dialog renders (authorized rows only) ──
    const byId = (ids: string[]) => new Set(ids.filter(Boolean));
    const followUpRecords = bundle
      ? followUps
          .filter((f: any) => byId(bundle.records.openFollowUp).has(f.id)
            || byId(bundle.records.highPriorityFollowUp).has(f.id)
            || byId(bundle.records.criticalFollowUp).has(f.id)
            || byId(bundle.records.repeatedIssue).has(f.id))
          .map((f: any) => ({
            id: f.id,
            date: f.date ?? null,
            subject: f.subject ?? '',
            type: f.followUpType ?? null,
            typeLabel: RISK_FACTOR_LABELS.followUpType(f.followUpType, followUpTypeLabels),
            status: f.status ?? null,
            priorityLevel: f.priorityLevel ?? null,
            responsiblePersonName: f.responsiblePersonName ?? null,
          }))
      : [];
    const qualityRecords = bundle
      ? qualityDeductions.filter((q: any) => byId(bundle.records.quality).has(q.id))
          .map((q: any) => ({ id: q.id, date: q.date ?? null, type: q.type ?? null, description: q.description ?? '' }))
      : [];
    const hrRecords = bundle
      ? hrDeductions.filter((h: any) => byId(bundle.records.hr).has(h.id))
          .map((h: any) => ({ id: h.id, deductionDate: h.deductionDate ?? null, type: h.type ?? null, reason: h.reason ?? '' }))
      : [];
    const complaintRecords = bundle
      ? complaints.filter((c: any) => byId(bundle.records.complaint).has(c.id))
          .map((c: any) => ({ id: c.id, createdAt: c.createdAt ?? null, status: c.status ?? null, title: c.title ?? '' }))
      : [];
    const capaRecords = (bundle?.capaIds ?? []).length > 0
      ? capaCases
          .filter((c: any) => (bundle?.capaIds ?? []).includes(c.id))
          .map((c: any) => ({
            id: c.id,
            title: c.title ?? '',
            status: c.status ?? null,
            priority: c.priority ?? null,
            correctiveDueDate: c.correctiveDueDate ?? null,
            correctiveActionOwner: c.correctiveActionOwner ?? c.actionOwner ?? null,
            closedAt: c.closedAt ?? null,
            createdAt: c.createdAt ?? null,
          }))
      : [];

    // ── Monitoring coverage context (month mode) ──
    let monitoringCoverage: { followUpsRecorded: number; monitoredEmployees: number } | null = null;
    if (monthKey) {
      const monthFollowUps = filterRowsByEmployeeScope(batch.get('followUps') || [], scopeCtx)
        .filter((f: any) => {
          const v = f.date;
          return typeof v === 'string' && /^\d{4}-\d{2}/.test(v) && v.slice(0, 7) === monthKey;
        });
      const monitored = new Set<string>();
      for (const f of monthFollowUps) {
        const key = f.employeeId ? identityIndex.identityOf(f.employeeId) : null;
        if (key) monitored.add(key);
      }
      monitoringCoverage = {
        followUpsRecorded: monthFollowUps.length,
        monitoredEmployees: monitored.size,
      };
    }

    // ═══════════════════════════════════════════════════
    //  risk-v2 — the canonical assessment + its evidence trace (§9).
    //  `month` is the FRAME'S END month (§6.1): the three calendar
    //  months ending there. The calculation has NO viewer permission
    //  parameter — the classification, index, status and confidence
    //  below are the same for every viewer; only the evidence detail
    //  (members, records, pending, excluded) is projected through the
    //  viewer's section gate.
    // ═══════════════════════════════════════════════════
    const riskAssessment: V2TraceAssessment = await (async (): Promise<V2TraceAssessment> => {
      const { visibility, kpiVisible, restrictedSources } = viewerSourceVisibility(auth.permissions);
      const v2Context = { now, restrictedSources };
      const { endMonth, invalid } = resolveFrameEndMonth(monthKey, now);
      if (invalid) return v2TraceUnavailable(v2Context, 'INVALID_MONTH');
      try {
        const scopeAssessment = await assessEmployeeScope({
          endMonth,
          now,
          onlyEmployeeIds: [employeeId],
          recordScope: scopeCtx.isUnrestricted ? undefined : new Set(scopedEmployees.map((e: { id: string }) => e.id)),
          // Lifecycle population (approved §1.3): the current frame
          // traces ACTIVE employees; a past frame traces anyone the
          // employment ledger employed in it (archive-month history).
          populationMode: endMonth === monthKeyOfDate(now) ? 'current' : 'historical',
        });
        const result = scopeAssessment.assessmentFor(employeeId);
        if (!result) return v2TraceUnavailable(v2Context, 'NO_ASSESSMENT');

        // Record summaries are looked up in the SAME restricted tables
        // the engine read (no second retrieval path). Labels resolve
        // server-side with the master data loaded above (§1.4).
        const evidence = buildTraceEvidence(result, { visibility, kpiVisible, labels: presentationLabels });
        const records = buildTraceRecords(evidence, {
          rows: {
            followUps: scopeAssessment.tables.followUps,
            observations: scopeAssessment.tables.observations,
            qualityDeductions: scopeAssessment.tables.qualityDeductions,
            hrDeductions: scopeAssessment.tables.hrDeductions,
            complaints: scopeAssessment.tables.complaints,
            capaCases: scopeAssessment.tables.capaCases,
            attendanceResults: scopeAssessment.tables.attendanceResults,
          },
        }, visibility, presentationLabels);

        return {
          ...v2Envelope(v2Context, {
            assessmentMode: scopeAssessment.assessmentMode,
            frame: scopeAssessment.frame,
            sourcesStatus: scopeAssessment.sourcesStatus,
          }),
          employeeId,
          assessment: projectAssessment(result, { visibility, kpiVisible }),
          evidence,
          records,
        };
      } catch (error) {
        console.error('[GET /api/risk-center/trace] risk-v2 assessment failed (v1 fields unaffected):', error);
        return v2TraceUnavailable(v2Context, 'ENGINE_UNAVAILABLE');
      }
    })();

    return NextResponse.json({
      employeeId,
      employeeName: typeof employee.name === 'string' ? employee.name : null,
      basis: monthKey ? 'month' : 'rolling',
      monthKey,
      basisLabel: monthKey
        ? `عوامل الخطر المسجلة خلال ${monthKey}`
        : 'إجمالي السجل — كل الفترات (بدون تحديد فترة)',
      risk: bundle?.result ?? null,
      factorRecords: bundle?.records ?? null,
      records: {
        followUps: followUpRecords,
        qualityDeductions: qualityRecords,
        hrDeductions: hrRecords,
        complaints: complaintRecords,
        capaCases: capaRecords,
        attendance: {
          delayCount: bundle?.input.delayCount ?? 0,
          absenceCount: bundle?.input.absenceCount ?? 0,
          recordIds: { delay: bundle?.records.delay ?? [], absence: bundle?.records.absence ?? [] },
        },
      },
      monitoringCoverage,
      capaIds: bundle?.capaIds ?? [],
      generatedAt: now.toISOString(),
      // ── risk-v2 (parallel until validated — compat plan §11) ──
      riskAssessment,
    });
  } catch (error) {
    console.error('[GET /api/risk-center/trace] Error:', error);
    return NextResponse.json({ error: 'Failed to load risk trace' }, { status: 500 });
  }
}
