import { NextRequest, NextResponse } from 'next/server';
import { getAllBatch, getById } from '@/lib/db';
import { dedupeEmployeesByIdentity, employeeIdentityKey } from '@/lib/risk/employee-identity';
import { loadOrgIndex } from '@/lib/reports/employee-org';
import { attachEmployeeCompanyId, resolveEmployeeCompanyNodeId } from '@/lib/organization';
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
import { buildRiskTrend, trendMonthKeys, type RiskTrendSeries } from '@/lib/risk-intelligence/trend';

/**
 * GET /api/risk-center/trend — Phase 3 §6.3 historical risk trend.
 *
 * Month-by-month CANONICAL risk (same counting rules as the Risk
 * Center's month-attributed mode, via lib/risk-intelligence/factors)
 * with mandatory monitoring-coverage disclosure per month, so a risk
 * decrease caused by reduced monitoring is never presented as an
 * improvement. Read-only: nothing is stored or overwritten.
 *
 * Query:
 *   months=3..24 (default 12) — window ending at the current month.
 *   employeeId=<id> (optional) — per-employee series; the employee
 *     must be inside the caller's scope (fail-closed 404).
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
    const monthsParam = Number(searchParams.get('months') ?? 12);
    const months = Number.isFinite(monthsParam) ? Math.min(24, Math.max(3, Math.trunc(monthsParam))) : 12;
    const employeeId = searchParams.get('employeeId');

    const now = new Date();
    const scopeCtx = await resolveEmployeeScopeFromDb(authScopeViewer(auth), undefined, auth.permissions);
    // §CODE-UNIQUE-PER-COMPANY — identities are scoped to the
    // employee's company bucket (one cached orgNodes read): codes
    // repeat across companies by design and must never merge two
    // humans into one series.
    const orgIndex = await loadOrgIndex();

    // ── Optional single-employee mode (fail-closed scope check) ──
    let employeeIdentity: string | null = null;
    let employeeName: string | null = null;
    if (employeeId) {
      const inScope = await employeeInScope(asScopeViewer(permCheck.user!), permCheck.user!.permissions, employeeId);
      if (!inScope) {
        return NextResponse.json({ error: 'الموظف غير موجود' }, { status: 404 });
      }
      const employee = await getById<Record<string, any>>('employees', employeeId);
      if (!employee) {
        return NextResponse.json({ error: 'الموظف غير موجود' }, { status: 404 });
      }
      employeeIdentity = employeeIdentityKey({
        code: employee.code ?? null,
        name: employee.name,
        companyId: resolveEmployeeCompanyNodeId(orgIndex, employee),
      });
      employeeName = typeof employee.name === 'string' ? employee.name : null;
    }

    // ── ONE batched read of the factor tables (cached in lib/db) ──
    const batch = await getAllBatch([
      'employees',
      'attendance',
      'qualityDeductions',
      'hrDeductions',
      'followUps',
      'complaints',
      'capaCases',
    ]);

    const scopedEmployees = attachEmployeeCompanyId(
      orgIndex,
      filterEmployeesInScope(batch.get('employees') || [], scopeCtx),
    );
    const identityIndex = dedupeEmployeesByIdentity(scopedEmployees);
    const idKey = (recordId: string | null | undefined) =>
      recordId ? identityIndex.identityOf(recordId) ?? employeeIdentityKey({ code: null, name: recordId }) : null;

    let attendance = filterRowsByEmployeeScope(batch.get('attendance') || [], scopeCtx);
    let qualityDeductions = filterRowsByEmployeeScope(batch.get('qualityDeductions') || [], scopeCtx)
      .filter(isEffectiveDeduction);
    let hrDeductions = filterRowsByEmployeeScope(batch.get('hrDeductions') || [], scopeCtx);
    let followUps = filterRowsByEmployeeScope(batch.get('followUps') || [], scopeCtx);
    let complaints = filterRowsByEmployeeScope(batch.get('complaints') || [], scopeCtx, { optionalLink: true });
    let capaCases = filterRowsByEmployeeScope(batch.get('capaCases') || [], scopeCtx, {
      optionalLink: true,
      relatedEmployeeIdsField: 'relatedEmployeeIds',
    });

    // Single-employee mode: keep ONLY that employee's records; the
    // identity resolver collapses to their identity so the series is
    // exactly their monthly canonical risk.
    let identityOf = idKey;
    let scopedCount = scopedEmployees.length;
    if (employeeId && employeeIdentity) {
      attendance = attendance.filter((r: any) => r.employeeId === employeeId);
      qualityDeductions = qualityDeductions.filter((r: any) => r.employeeId === employeeId);
      hrDeductions = hrDeductions.filter((r: any) => r.employeeId === employeeId);
      followUps = followUps.filter((r: any) => r.employeeId === employeeId);
      complaints = complaints.filter((r: any) => r.employeeId === employeeId);
      capaCases = capaCases.filter(
        (c: any) => c.employeeId === employeeId || (Array.isArray(c.relatedEmployeeIds) && c.relatedEmployeeIds.includes(employeeId)),
      );
      identityOf = (recordId: string | null | undefined) => (recordId ? employeeIdentity : null);
      scopedCount = 1;
    }

    const trend: RiskTrendSeries = buildRiskTrend(
      {
        attendance,
        qualityDeductions,
        hrDeductions,
        followUps,
        complaints,
        capaCases,
      },
      identityOf,
      { months: trendMonthKeys(months, now), now, scopedEmployees: scopedCount },
    );

    return NextResponse.json({
      trend,
      mode: employeeId ? 'employee' : 'organization',
      employeeId: employeeId ?? null,
      employeeName,
      generatedAt: now.toISOString(),
    });
  } catch (error) {
    console.error('[GET /api/risk-center/trend] Error:', error);
    return NextResponse.json({ error: 'Failed to load risk trend' }, { status: 500 });
  }
}
