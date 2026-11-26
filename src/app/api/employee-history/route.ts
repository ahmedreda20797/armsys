import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { asScopeViewer, employeeInScope } from '@/lib/scope/server';
import { resolveEmployee360SectionGate } from '@/lib/permissions/employee360-access';
import { buildEmployeeHistory } from '@/lib/employee-history';
import type { HistoryGranularity } from '@/lib/employee-history';

/**
 * GET /api/employee-history — Phase 3 §4 Employee Performance
 * Intelligence over the FULL available history.
 *
 * One employee, earliest recorded month → current month, bucketed
 * (month/quarter/half/annual/full), with the mandatory historical
 * COVERAGE indicator and disclosed limitations. Values are canonical:
 * KPI frozen-first from monthSnapshots, risk via computeRisk over the
 * shared month-attributed factor counting, attendance from STORED
 * monthly results.
 *
 * Authorization: employee360:view + the target employee inside the
 * caller's scope (fail-closed 404, anti-enumeration) + the HR
 * section gate decides whether HR deductions are included.
 *
 * Query: employeeId (required), granularity=month|quarter|half|annual|full
 * (default month), from/to=YYYY-MM (optional window override).
 */
const GRANULARITIES: readonly HistoryGranularity[] = ['month', 'quarter', 'half', 'annual', 'full'];

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const permCheck = await verifyPermission(request, 'employee360', 'view');
    if (!permCheck.allowed) {
      return NextResponse.json({ error: permCheck.error }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const employeeId = searchParams.get('employeeId');
    if (!employeeId) {
      return NextResponse.json({ error: 'employeeId مطلوب' }, { status: 400 });
    }

    const granularityParam = searchParams.get('granularity') ?? 'month';
    const granularity = (GRANULARITIES as readonly string[]).includes(granularityParam)
      ? granularityParam as HistoryGranularity
      : 'month';

    const from = searchParams.get('from');
    const to = searchParams.get('to');
    const fromMonth = from && /^\d{4}-\d{2}$/.test(from) ? from : null;
    const toMonth = to && /^\d{4}-\d{2}$/.test(to) ? to : null;
    if (fromMonth && toMonth && fromMonth > toMonth) {
      return NextResponse.json({ error: 'نطاق التاريخ غير صالح' }, { status: 400 });
    }

    // Fail-closed employee scope (identical 404 body, anti-enumeration).
    const inScope = await employeeInScope(asScopeViewer(permCheck.user!), permCheck.user!.permissions, employeeId);
    if (!inScope) {
      return NextResponse.json({ error: 'الموظف غير موجود' }, { status: 404 });
    }

    // HR-deduction section gate (same resolver the Performance Hub uses).
    const gate = resolveEmployee360SectionGate(permCheck.user!.permissions);
    const hrAuthorized = gate.hrDeductions === true;

    const dataset = await buildEmployeeHistory({ employeeId, granularity, fromMonth, toMonth, hrAuthorized });
    if (!dataset) {
      return NextResponse.json({ error: 'الموظف غير موجود' }, { status: 404 });
    }

    return NextResponse.json(dataset);
  } catch (error) {
    console.error('[GET /api/employee-history] Error:', error);
    return NextResponse.json({ error: 'Failed to load employee history' }, { status: 500 });
  }
}
