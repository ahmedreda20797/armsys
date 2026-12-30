import { NextRequest, NextResponse } from 'next/server';
import { getAllBatch } from '@/lib/db';
import { dedupeEmployeesByIdentity, employeeIdentityKey } from '@/lib/risk/employee-identity';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { filterEmployeesInScope, authScopeViewer, filterRowsByEmployeeScope, resolveEmployeeScopeFromDb } from '@/lib/scope/server';
import { loadOrgIndex, resolveEmployeeOrgLabelsMap } from '@/lib/reports/employee-org';
import { attachEmployeeCompanyId } from '@/lib/organization';
import { isEffectiveDeduction } from '@/lib/quality-deductions/domain';
// Canonical metric layer — the ONLY risk/overdue definitions in the system.
import {
  isTerminalCAPA,
  RISK_LEVEL_BANDS,
  type RiskBreakdown,
} from '@/lib/metrics';
// Phase 3 — the ONE shared factor-counting implementation (extracted
// verbatim from this route; adds per-factor record-id traceability).
import { buildRiskFactors, thirtyDaysAgoKey, type RiskFactorRecords } from '@/lib/risk-intelligence/factors';
// ── risk-v2 (docs/RISK-METHODOLOGY.md) — computed alongside v1 until
//    validated. The v1 fields below are UNCHANGED; v2 rides in
//    `riskAssessment` with its own methodology version. A v2 engine
//    failure degrades to an explicit `available:false` envelope — the
//    v1 fields are still returned (missing ≠ zero). ──
import { assessEmployeeScope } from '@/lib/risk-assessment/data/assess-scope';
import { monthKeyOfDate } from '@/lib/risk-assessment/frame';
// Server-only loaders are imported directly — never through the
// organization barrel (which client bundles also import).
import {
  resolvePopulationFromDb,
  monthRangeOf,
} from '@/lib/organization/population-server';
import { resolvePopulation } from '@/lib/organization';
import type { PresentationLabels } from '@/lib/risk-assessment/presentation';
import { getSimpleListLabels } from '@/lib/master-data/simple-lists';
import { getAll, TTL } from '@/lib/db';
import { OBSERVATION_CATEGORIES_TABLE } from '@/lib/observation-categories';
import type { ObservationCategory } from '@/types/quality-kpi';
import {
  projectOrganizationalRisk,
  resolveFrameEndMonth,
  v2CountSummary,
  v2EmployeeRow,
  v2Envelope,
  v2ListUnavailable,
  type V2ListAssessment,
} from '@/lib/risk-assessment/data/dto';
import { scopedOrganizationalInput, viewerSourceVisibility } from '@/lib/risk-assessment/data/viewer';
import { assessOrganizationalRisk } from '@/lib/risk-assessment/organizational-risk';

interface EmployeeRisk {
  employeeId: string;
  employeeName: string;
  department: string;
  position: string;
  riskScore: number;
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  // Canonical breakdown shape — every factor is { count, points }.
  breakdown: RiskBreakdown;
  // §6.4 Phase 3 TRACEABILITY — the source record ids behind every
  // factor count (follow-ups, deductions, complaints, CAPA, attendance).
  factorRecords: RiskFactorRecords;
  openCases: number;
  lastActivity: string;
  trend: 'increasing' | 'stable' | 'improving';
  recommendations: string[];
  capaIds: string[];
}

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // M0.2: risk data is gated by the existing 'riskCenter' page
    // permission — a valid token alone must not expose workforce risk
    // scores. Admin bypass unchanged (inside verifyPermission).
    const permCheck = await verifyPermission(request, 'riskCenter', 'view');
    if (!permCheck.allowed) {
      return NextResponse.json({ error: permCheck.error }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const deptFilter = searchParams.get('department');
    const levelFilter = searchParams.get('level');
    // Milestone 7 §14 — optional month attribution: when present, risk
    // factors are computed from the records RECORDED in that month
    // (traceable source data), instead of the default rolling snapshot.
    // The comparison answer is "how did recorded factors change", never
    // a fabricated reconstruction of a past state.
    const monthParam = searchParams.get('month');
    const monthKey =
      monthParam && /^\d{4}-\d{2}$/.test(monthParam) ? monthParam : null;

    const batch = await getAllBatch([
      'employees',
      'attendance',
      'qualityDeductions',
      'hrDeductions',
      'followUps',
      'complaints',
      'capaCases',
    ]);

    // ═══════════════════════════════════════════════════
    // READ SCOPE (M0.5) — risk rows exist only for employees
    // inside the caller's authorized scope, and every factor
    // table is intersected with the same scope BEFORE any
    // score, ranking, summary or department analysis is
    // computed. Complaints/CAPA follow the M0.4 optional-link
    // rule (unlinked = organizational; any present link,
    // incl. CAPA relatedEmployeeIds, must be in scope) so a
    // per-employee breakdown only counts cases the viewer
    // could actually open. The risk formula itself is
    // untouched — authorization only changes WHICH employees
    // are scored.
    // ═══════════════════════════════════════════════════
    const scopeCtx = await resolveEmployeeScopeFromDb(authScopeViewer(auth), undefined, auth.permissions);
    // ── Canonical organization labels (org-tree migration) ──
    // Risk rows' department context resolves from orgNodeId through
    // the ONE shared resolver; the stored free-text string survives
    // only for employees without a node. One extra CACHED orgNodes
    // read; pure per-row resolution (no N+1).
    const riskOrgIndex = await loadOrgIndex();
    const riskEmpLabels = resolveEmployeeOrgLabelsMap(
      riskOrgIndex,
      (batch.get('employees') || []) as Array<{ id: string }>,
    );
    // §IDENTITY — ONE risk profile per human. Duplicate employee
    // records (same code or same name) merge here: factor maps below
    // aggregate under the IDENTITY key, and exactly one row is emitted
    // per identity (the primary record). This is the root-cause fix
    // for duplicated employees in the Risk Center — not a UI merge.
    // §CODE-UNIQUE-PER-COMPANY: the identity is scoped to the
    // employee's company bucket first — codes repeat across companies
    // by design, so "4" of company A and "4" of company B stay two
    // humans and never collapse into one merged profile.
    const scopedEmployees = attachEmployeeCompanyId(
      riskOrgIndex,
      filterEmployeesInScope(batch.get('employees') || [], scopeCtx),
    );

    // ── Lifecycle population (approved §1.3) — WHO belongs in THIS view ──
    // Current view (no month, or the current month): ACTIVE employees
    // only — an archived employee immediately disappears from the Risk
    // Center, its counts and its department analysis. A PAST month
    // view: everyone the employment ledger employed during that month
    // (archive-month inclusion; legacy rows without a reliable date are
    // included and disclosed as uncertain — never invented).
    const monthScoped = monthKey !== null;
    const now = new Date();
    const currentMonthKey = monthKeyOfDate(now);
    const populationMode: 'current' | 'historical' =
      monthScoped && monthKey !== currentMonthKey ? 'historical' : 'current';
    const lifecyclePopulation = populationMode === 'historical'
      ? await resolvePopulationFromDb(scopedEmployees, {
          mode: 'historical',
          period: monthRangeOf(monthKey!) ?? undefined,
        })
      : resolvePopulation(scopedEmployees, new Map(), { mode: 'current' });
    const populationEmployees = lifecyclePopulation.eligible;

    const identityIndex = dedupeEmployeesByIdentity(populationEmployees);
    const employees = identityIndex.primaries;
    const idKey = (recordId: string | null | undefined) =>
      recordId ? identityIndex.identityOf(recordId) ?? employeeIdentityKey({ code: null, name: recordId }) : null;
    const attendanceRecords = filterRowsByEmployeeScope(batch.get('attendance') || [], scopeCtx);
    // §WORKFLOW — only APPROVED discounts raise an employee's risk.
    const qualityDeductions = filterRowsByEmployeeScope(batch.get('qualityDeductions') || [], scopeCtx)
      .filter(isEffectiveDeduction);
    const hrDeductions = filterRowsByEmployeeScope(batch.get('hrDeductions') || [], scopeCtx);
    const followUps = filterRowsByEmployeeScope(batch.get('followUps') || [], scopeCtx);
    const complaints = filterRowsByEmployeeScope(
      batch.get('complaints') || [],
      scopeCtx,
      { optionalLink: true },
    );
    const capaCases = filterRowsByEmployeeScope(
      batch.get('capaCases') || [],
      scopeCtx,
      { optionalLink: true, relatedEmployeeIdsField: 'relatedEmployeeIds' },
    );

    // ── Time windows (route-owned display heuristics) ──
    // (`now` is resolved above, before the lifecycle population —
    // the current-month verdict and the windows share one clock.)
    const thirtyDaysAgoStr = thirtyDaysAgoKey(now);
    const sevenDaysAgo = new Date(now);
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    const sevenDaysAgoStr = sevenDaysAgo.toISOString().split('T')[0];

    // ── §14 factor counting — the ONE shared implementation ──
    // Extracted verbatim into lib/risk-intelligence/factors.ts so the
    // Risk Center, the risk TREND and the risk TRACE endpoints derive
    // counts (and now record-id evidence) through the SAME code. The
    // canonical computeRisk formula is untouched.
    const factors = buildRiskFactors(
      {
        attendance: attendanceRecords,
        qualityDeductions,
        hrDeductions,
        followUps,
        complaints,
        capaCases,
      },
      idKey,
      { monthKey, now, thirtyDaysAgoStr },
    );

    // ── Build risk for each employee ──
    const risks: EmployeeRisk[] = [];

    for (const emp of employees) {
      const identity = employeeIdentityKey(emp);
      const bundle = factors.get(identity);

      // Canonical risk score — the ONLY formula in the system.
      // Zero-risk employees are INCLUDED with score 0 so lowRiskCount
      // reflects the true workforce, not just employees with any factor.
      const { score: totalScore, level: riskLevel, breakdown } = bundle?.result ?? {
        score: 0,
        level: 'low' as const,
        breakdown: {
          delay: { count: 0, points: 0 }, absence: { count: 0, points: 0 },
          quality: { count: 0, points: 0 }, hr: { count: 0, points: 0 },
          openFollowUp: { count: 0, points: 0 }, highPriorityFollowUp: { count: 0, points: 0 },
          criticalFollowUp: { count: 0, points: 0 }, complaint: { count: 0, points: 0 },
          repeatedIssue: { count: 0, points: 0 }, openCapa: { count: 0, points: 0 },
          overdueCapa: { count: 0, points: 0 }, criticalCapa: { count: 0, points: 0 },
          reopenedCapa: { count: 0, points: 0 },
        } satisfies RiskBreakdown,
      };
      const input = bundle?.input;
      const att = { delays: input?.delayCount ?? 0, absences: input?.absenceCount ?? 0 };
      const qCount = input?.qualityCount ?? 0;
      const hCount = input?.hrCount ?? 0;
      const fu = {
        open: input?.openFollowUpCount ?? 0,
        critical: input?.criticalFollowUpCount ?? 0,
        repeated: input?.repeatedIssueCount ?? 0,
      };
      const comp = { open: input?.openComplaintCount ?? 0 };
      const capa = { open: input?.openCapaCount ?? 0, overdue: input?.overdueCapaCount ?? 0, reopened: input?.reopenedCapaCount ?? 0 };

      // ── Trend (simple heuristic: recent 7 days activity vs older) ──
      // §14: in month-attributed mode the 7-day trend is NOT computable
      // from the attributed month alone — reported as stable (never
      // fabricated) so the UI can flag it honestly.
      let trend: 'increasing' | 'stable' | 'improving' = 'stable';
      if (!monthScoped) {
        const recentAttendance = attendanceRecords.filter(
          (r: any) => idKey(r.employeeId) === identity && r.date >= sevenDaysAgoStr && (r.status === 'late' || r.status === 'absent')
        ).length;
        const recentFollowUps = followUps.filter(
          (f: any) => idKey(f.employeeId) === identity && f.date >= sevenDaysAgoStr && (f.status === 'open' || f.status === 'under_follow_up')
        ).length;
        const recentCapas = capaCases.filter(
          (c: any) => (idKey(c.employeeId) === identity || (c.relatedEmployeeIds || []).some((rid: string) => idKey(rid) === identity)) && !isTerminalCAPA(c) && (c.updatedAt || c.createdAt || '') >= sevenDaysAgoStr
        ).length;
        if (recentAttendance >= 3 || recentFollowUps >= 2 || recentCapas >= 2) trend = 'increasing';
        else if (recentAttendance === 0 && recentFollowUps === 0 && recentCapas === 0 && totalScore > 10) trend = 'improving';
      }

      // ── Recommendations ──
      const recommendations: string[] = [];
      if (att.delays >= 3) recommendations.push('مراجعة سجل الحضور مع الموظف');
      if (att.absences >= 2) recommendations.push('تحقيق في أسباب الغياب المتكرر');
      if (qCount >= 2) recommendations.push('إعادة تدريب على معايير الجودة');
      if (hCount >= 2) recommendations.push('إحالة لإدارة الموارد البشرية');
      if (fu.critical > 0) recommendations.push('فتح قضية CAPA');
      if (comp.open > 0) recommendations.push('مراجعة شكاوى العملاء');
      if (riskLevel === 'critical') recommendations.push('تصعيد لمدير الموارد البشرية فوراً');
      if (fu.repeated > 0) recommendations.push('تحليل السبب الجذري للمشكلة المتكررة');
      if (capa.overdue > 0) recommendations.push('إعطاز حالات كابا — اتخاذ إجراء فوري');
      if (capa.reopened > 0) recommendations.push('حالات كابا معاد فتحها — مراجعة فعالية الإجراءات التصحيحية');
      if (capa.open >= 3) recommendations.push('عدد كبير من حالات كابا المفتوحة — تحليل نمطي مطلوب');

      risks.push({
        employeeId: emp.id,
        employeeName: emp.name,
        department: riskEmpLabels.get(emp.id)?.department ?? '',
        position: emp.position || '',
        riskScore: totalScore,
        riskLevel,
        breakdown,
        factorRecords: bundle?.records ?? {
          delay: [], absence: [], quality: [], hr: [],
          openFollowUp: [], highPriorityFollowUp: [], criticalFollowUp: [],
          complaint: [], repeatedIssue: [],
          openCapa: [], overdueCapa: [], criticalCapa: [], reopenedCapa: [],
        },
        openCases: fu.open + comp.open + capa.open,
        lastActivity: bundle?.lastActivity ?? '',
        trend,
        recommendations,
        capaIds: bundle?.capaIds ?? [],
      });
    }

    // ── Sort by risk score descending ──
    risks.sort((a, b) => b.riskScore - a.riskScore);

    // ── Filters ──
    let filtered = risks;
    if (deptFilter) filtered = filtered.filter(r => r.department === deptFilter);
    if (levelFilter) filtered = filtered.filter(r => r.riskLevel === levelFilter);

    // ── Summary stats ──
    const totalEmployees = employees.length;
    const lowRiskCount = risks.filter(r => r.riskLevel === 'low').length;
    const mediumRiskCount = risks.filter(r => r.riskLevel === 'medium').length;
    const highRiskCount = risks.filter(r => r.riskLevel === 'high').length;
    const criticalRiskCount = risks.filter(r => r.riskLevel === 'critical').length;
    const openCasesTotal = risks.reduce((s, r) => s + r.openCases, 0);
    const immediateActionCount = risks.filter(r => r.riskScore >= RISK_LEVEL_BANDS.high).length;

    // ── Department analysis ──
    const deptAnalysis: Record<string, { count: number; avgScore: number; totalScore: number; openCases: number; qualityViolations: number; attendanceIssues: number; openCapas: number; overdueCapas: number }> = {};
    for (const r of risks) {
      const dept = r.department || 'بدون قسم';
      if (!deptAnalysis[dept]) deptAnalysis[dept] = { count: 0, avgScore: 0, totalScore: 0, openCases: 0, qualityViolations: 0, attendanceIssues: 0, openCapas: 0, overdueCapas: 0 };
      deptAnalysis[dept].count += 1;
      deptAnalysis[dept].totalScore += r.riskScore;
      deptAnalysis[dept].openCases += r.openCases;
      deptAnalysis[dept].qualityViolations += r.breakdown.quality.count;
      deptAnalysis[dept].attendanceIssues += r.breakdown.delay.count + r.breakdown.absence.count;
      deptAnalysis[dept].openCapas += r.breakdown.openCapa.count;
      deptAnalysis[dept].overdueCapas += r.breakdown.overdueCapa.count;
    }
    for (const dept of Object.values(deptAnalysis)) {
      dept.avgScore = dept.count > 0 ? Math.round(dept.totalScore / dept.count) : 0;
    }

    // ═══════════════════════════════════════════════════
    //  risk-v2 — canonical multi-source assessment (§9).
    //  One calculation per person, computed with NO viewer
    //  permission parameter; the response below projects evidence
    //  detail through THIS viewer's section gate. The classification,
    //  index, status and confidence are identical for every
    //  viewer of the same employee.
    //
    //  The `month` parameter is the FRAME'S END month (§6.1) — the
    //  three calendar months ending there. A frame that has not
    //  started yet is reported unavailable, never assessed.
    // ═══════════════════════════════════════════════════
    // ── §1.4 presentation labels — one cached read each, shared by the
    //    organizational card and any label-bearing field of the response. ──
    const [complaintTypeLabels, observationCategoryRows] = await Promise.all([
      getSimpleListLabels('complaintTypes').catch(() => undefined as unknown as Record<string, string>),
      getAll<ObservationCategory>(OBSERVATION_CATEGORIES_TABLE, TTL.STATIC).catch(() => [] as ObservationCategory[]),
    ]);
    const presentationLabels: PresentationLabels = {
      complaintTypeLabels,
      observationCategories: observationCategoryRows,
    };

    const riskAssessment: V2ListAssessment = await (async (): Promise<V2ListAssessment> => {
      const { visibility, kpiVisible, restrictedSources } = viewerSourceVisibility(auth.permissions);
      const v2Context = { now, restrictedSources };
      const { endMonth, invalid } = resolveFrameEndMonth(monthKey, now);
      if (invalid) return v2ListUnavailable(v2Context, 'INVALID_MONTH');
      try {
        const scopeAssessment = await assessEmployeeScope({
          endMonth,
          now,
          // Lifecycle population agreed with the v1 list above — the
          // v1 rows and the v2 block always cover the SAME people.
          populationMode,
          // Engine loop restricted to the viewer's scope; a restricted
          // viewer's evidence set is ALSO reduced to in-scope-owned
          // records (the M0.5 boundary) so no out-of-scope record can
          // reach their result through a duplicate employee record.
          onlyEmployeeIds: populationEmployees.map((e: { id: string }) => e.id),
          recordScope: scopeCtx.isUnrestricted ? undefined : new Set(populationEmployees.map((e: { id: string }) => e.id)),
        });
        const unrestricted = scopeCtx.isUnrestricted;
        const orgInput = scopedOrganizationalInput(
          scopeAssessment,
          populationEmployees.map((e: { id: string }) => e.id),
          unrestricted,
        );
        const departmentOf = (employeeId: string): string | null => {
          const record = scopeAssessment.tables.employees.find((e) => e.id === employeeId);
          const label = record ? scopeAssessment.labels.get(record.id) : null;
          if (label?.department) return label.department;
          // Identity fallback: another record of the same person.
          const key = scopeAssessment.identityOfRecord(employeeId);
          return key ? scopeAssessment.labels.get(scopeAssessment.primariesByIdentity.get(key)?.id ?? '')?.department ?? null : null;
        };
        const organizationalRisk = projectOrganizationalRisk(
          assessOrganizationalRisk({
            incidents: orgInput.incidents,
            items: orgInput.items,
            frame: scopeAssessment.frame,
            now,
            departmentOfEmployee: departmentOf,
          }),
          visibility,
          presentationLabels,
        );

        const rows = populationEmployees
          .map((emp: { id: string }) => {
            const result = scopeAssessment.assessmentFor(emp.id);
            return result ? v2EmployeeRow(result, { visibility, kpiVisible }) : null;
          })
          .filter((row): row is NonNullable<typeof row> => row !== null);

        return {
          ...v2Envelope(v2Context, {
            assessmentMode: scopeAssessment.assessmentMode,
            frame: scopeAssessment.frame,
            sourcesStatus: scopeAssessment.sourcesStatus,
          }),
          employees: rows,
          summary: v2CountSummary(rows),
          organizationalRisk,
        };
      } catch (error) {
        console.error('[GET /api/risk-center] risk-v2 assessment failed (v1 fields unaffected):', error);
        return v2ListUnavailable(v2Context, 'ENGINE_UNAVAILABLE');
      }
    })();

    return NextResponse.json({
      employees: filtered,
      summary: {
        totalEmployees,
        lowRiskCount,
        mediumRiskCount,
        highRiskCount,
        criticalRiskCount,
        openCasesTotal,
        immediateActionCount,
      },
      departmentAnalysis: deptAnalysis,
      // §14 auditability: which attribution produced these numbers.
      basis: monthScoped ? 'month' : 'rolling',
      monthKey,
      basisLabel: monthScoped
        ? `عوامل الخطر المسجلة خلال ${monthKey}`
        : 'إجمالي السجل — كل الفترات (بدون تحديد فترة)',
      // ── risk-v2 (parallel until validated — compat plan §11).
      // NOTE: the legacy engine above stays the displayed authority
      // until risk-v2 is validated. ──
      riskAssessment,
    });
  } catch (error) {
    console.error('[GET /api/risk-center] Error:', error);
    return NextResponse.json({ error: 'Failed to load risk center data' }, { status: 500 });
  }
}
