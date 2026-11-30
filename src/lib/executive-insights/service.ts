// ══════════════════════════════════════════════════════════════
//  Executive Insights — Service (Phase 3 §G)
//
//  READ-ONLY orchestration: batched cached reads + scope filtering →
//  the deterministic engine. NO formula here: KPI values come from
//  monthSnapshots verbatim, risk from the canonical trend layer,
//  predicates from lib/metrics.
//
//  The ROUTE performs authentication, the page-permission gate and
//  the employee-scope resolution — then passes the SCOPE CONTEXT in.
//  Every table is intersected with that scope BEFORE any analysis.
// ══════════════════════════════════════════════════════════════

import { getAllBatch } from '@/lib/db';
import type { EmployeeScopeContext } from '@/lib/scope';
import { dedupeEmployeesByIdentity, employeeIdentityKey } from '@/lib/risk/employee-identity';
import { loadOrgIndex } from '@/lib/reports/employee-org';
import { attachEmployeeCompanyId } from '@/lib/organization';
import { filterEmployeesInScope, filterRowsByEmployeeScope } from '@/lib/scope/server';
import { isEffectiveDeduction } from '@/lib/quality-deductions/domain';
import { getSimpleListLabels } from '@/lib/master-data/simple-lists';
import { buildRiskTrend, trendMonthKeys } from '@/lib/risk-intelligence/trend';
import { buildExecutiveInsights, type ExecutiveInsight } from './engine';

export interface ExecutiveInsightsResult {
  periodLabel: string;
  windowMonths: string[];
  scopedEmployees: number;
  insights: ExecutiveInsight[];
  basisNotes: string[];
  generatedAt: string;
}

export interface BuildExecutiveInsightsOptions {
  windowMonths: readonly string[];
  scopeCtx: EmployeeScopeContext;
  now: Date;
  /** Viewer lacks the HR section → HR deductions excluded entirely. */
  hrAuthorized: boolean;
}

export async function buildExecutiveInsightsForScope(options: BuildExecutiveInsightsOptions): Promise<ExecutiveInsightsResult> {
  const { scopeCtx, windowMonths, now, hrAuthorized } = options;
  const months = [...windowMonths].sort();
  const monthSet = new Set(months);

  const [batch, followUpTypeLabels, orgIndex] = await Promise.all([
    getAllBatch([
      'employees',
      'monthSnapshots',
      'qualityObservations',
      'qualityDeductions',
      'hrDeductions',
      'followUps',
      'complaints',
      'capaCases',
    ]),
    // §DYNAMIC-LABELS — configured category labels for management-facing
    // insight text (one cached master-data read, never per-record).
    getSimpleListLabels('followUpTypes'),
    // §CODE-UNIQUE-PER-COMPANY — one cached orgNodes read scopes every
    // identity to its company bucket, exactly as the Risk Center does.
    loadOrgIndex(),
  ]);

  const scopedEmployees = attachEmployeeCompanyId(
    orgIndex,
    filterEmployeesInScope(batch.get('employees') || [], scopeCtx),
  );
  const identityIndex = dedupeEmployeesByIdentity(scopedEmployees);
  const identityOf = (id: string | null | undefined) =>
    id ? identityIndex.identityOf(id) ?? employeeIdentityKey({ code: null, name: id }) : null;

  const followUps = filterRowsByEmployeeScope(batch.get('followUps') || [], scopeCtx);
  const observations = filterRowsByEmployeeScope(batch.get('qualityObservations') || [], scopeCtx);
  const qualityDeductions = filterRowsByEmployeeScope(batch.get('qualityDeductions') || [], scopeCtx)
    .filter(isEffectiveDeduction);
  const capaCases = filterRowsByEmployeeScope(batch.get('capaCases') || [], scopeCtx, {
    optionalLink: true,
    relatedEmployeeIdsField: 'relatedEmployeeIds',
  });
  const complaints = filterRowsByEmployeeScope(batch.get('complaints') || [], scopeCtx, { optionalLink: true });
  const hrDeductions = hrAuthorized
    ? filterRowsByEmployeeScope(batch.get('hrDeductions') || [], scopeCtx)
    : [];

  // ── Canonical monthly risk series over the window (shared layer) ──
  const trend = buildRiskTrend(
    {
      attendance: filterRowsByEmployeeScope(batch.get('attendance') || [], scopeCtx),
      qualityDeductions,
      hrDeductions,
      followUps,
      complaints,
      capaCases,
    },
    identityOf,
    { months, now, scopedEmployees: scopedEmployees.length },
  );

  // ── Frozen KPI series from monthSnapshots (VERBATIM; closed preferred,
  //    open snapshots still carry employeeScores for the live preview) ──
  const kpiSeries: Array<{ employeeId: string; employeeName: string; month: string; score: number | null }> = [];
  for (const snap of batch.get('monthSnapshots') || [] as Array<Record<string, any>>) {
    const month = typeof snap.monthKey === 'string' ? snap.monthKey : typeof snap.id === 'string' ? snap.id : null;
    if (!month || !monthSet.has(month) || !/^\d{4}-\d{2}$/.test(month)) continue;
    const scores = snap.employeeScores as Record<string, { score?: number; employeeSnapshot?: { employeeId?: string; employeeName?: string } }> | undefined;
    if (!scores) continue;
    for (const [employeeId, entry] of Object.entries(scores)) {
      if (!identityOf(employeeId)) continue; // out of scope
      kpiSeries.push({
        employeeId,
        employeeName: entry?.employeeSnapshot?.employeeName ?? employeeId,
        month,
        score: typeof entry?.score === 'number' ? entry.score : null,
      });
    }
  }

  // Window-attributed records for the deterministic rules (in-memory).
  const inWindow = <T extends Record<string, any>>(rows: ReadonlyArray<T>, monthOf: (r: T) => string | null): T[] =>
    rows.filter((r) => {
      const m = monthOf(r);
      return m !== null && monthSet.has(m);
    });

  const windowFollowUps = inWindow(followUps, (r) => (typeof r.date === 'string' && /^\d{4}-\d{2}/.test(r.date) ? r.date.slice(0, 7) : null));
  const windowObservations = inWindow(observations, (r) => {
    if (typeof r.month === 'string' && /^\d{4}-\d{2}$/.test(r.month)) return r.month;
    if (typeof r.observationDate === 'string') {
      const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(r.observationDate);
      if (m) return `${m[3]}-${m[2]}`;
    }
    return null;
  });
  const windowDeductions = inWindow(qualityDeductions, (r) => {
    if (typeof r.month === 'string' && /^\d{4}-\d{2}$/.test(r.month)) return r.month;
    if (typeof r.date === 'string') {
      const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(r.date);
      if (m) return `${m[3]}-${m[2]}`;
    }
    return null;
  });

  const insights = buildExecutiveInsights({
    windowMonths: months,
    periodLabel: `${months[0]} → ${months[months.length - 1]}`,
    riskTrend: trend.series,
    kpiSeries,
    followUps: windowFollowUps,
    observations: windowObservations,
    qualityDeductions: windowDeductions,
    capaCases,
    followUpTypeLabels,
    now,
  });

  const basisNotes = [
    'رؤى حتمية من السجلات الفعلية ضمن نطاق صلاحياتك — قيم KPI من اللقطات الرسمية، والخطر من المحرك القانوني عبر الطبقة المشتركة.',
    ...(hrAuthorized ? [] : ['خصومات الموارد البشرية مستبعدة — القسم غير مصرح لك.']),
    'الرؤى توصيفية وليست قرارات: كل رؤية تحمل أدلتها وقيودها وإجراء المراجعة المقترح.',
  ];

  return {
    periodLabel: `${months[0]} → ${months[months.length - 1]}`,
    windowMonths: months,
    scopedEmployees: scopedEmployees.length,
    insights,
    basisNotes,
    generatedAt: now.toISOString(),
  };
}

/** Month keys for a window ending at the current month (bounded 3..12). */
export function insightsMonthWindow(monthsParam: number | null, now: Date): string[] {
  const count = Math.min(12, Math.max(3, Number.isFinite(monthsParam) ? Math.trunc(monthsParam as number) : 6));
  return trendMonthKeys(count, now);
}
