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
import { attachEmployeeCompanyId, resolvePopulation } from '@/lib/organization';
import { filterEmployeesInScope, filterRowsByEmployeeScope } from '@/lib/scope/server';
import { isEffectiveDeduction } from '@/lib/quality-deductions/domain';
import { getSimpleListLabels } from '@/lib/master-data/simple-lists';
import { buildRiskTrend, trendMonthKeys } from '@/lib/risk-intelligence/trend';
import type { RiskConsumerAuthority } from '@/lib/risk-assessment/consumer';
import { assessScopeTrend } from '@/lib/risk-assessment/data/assess-scope';
import { RISK_CONSUMER_AUTHORITY } from '@/lib/risk-assessment/methodology.v2';
import {
  buildExecutiveInsights,
  resolveRiskHeadcountRule,
  riskHeadcountFrame,
  type ExecutiveInsight,
  type RiskHeadcountFrame,
} from './engine';

export interface ExecutiveInsightsResult {
  periodLabel: string;
  windowMonths: string[];
  scopedEmployees: number;
  insights: ExecutiveInsight[];
  basisNotes: string[];
  /**
   * risk-v2 (docs/RISK-METHODOLOGY.md §11) — the per-frame population
   * COUNTS the risk rule may read, carried beside the insights:
   *   • basis — which engine the risk rule actually read;
   *   • frames — null when the canonical engine is unavailable.
   * Never an average of the matrix index.
   */
  riskAssessment: {
    basis: RiskConsumerAuthority;
    /** True when risk-v2 is the authority but produced no usable frame (the legacy rule ran). */
    fellBack: boolean;
    frames: RiskHeadcountFrame[] | null;
  };
  generatedAt: string;
}

export interface BuildExecutiveInsightsOptions {
  windowMonths: readonly string[];
  scopeCtx: EmployeeScopeContext;
  now: Date;
  /** Viewer lacks the HR section → HR deductions excluded entirely. */
  hrAuthorized: boolean;
  /** Which engine the risk rule reads (defaults to the shipped authority). */
  riskAuthority?: RiskConsumerAuthority;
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
  // ── Lifecycle population (approved §1.3) — Executive Insights
  //    describe the CURRENT workforce: archived/inactive employees
  //    leave the population and its headcounts (their historical
  //    records stay untouched; scope filtering already applied above).
  const { eligible: lifecycleEmployees } = resolvePopulation(scopedEmployees, new Map(), { mode: 'current' });
  const identityIndex = dedupeEmployeesByIdentity(lifecycleEmployees);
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
    { months, now, scopedEmployees: lifecycleEmployees.length },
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

  // ── risk-v2 frames (§11) — the last two window months' frames in ONE
  //    canonical pass (the same assessIdentity the Risk Center uses).
  //    The viewer's scope bounds both the engine loop and the evidence
  //    (M0.5). Never throws: a failure leaves the frames null — the
  //    rule then reads the legacy average and the fallback is disclosed. ──
  const scopedIds = lifecycleEmployees.map((e: { id: string }) => e.id);
  const riskFrames: RiskHeadcountFrame[] | null = await (async (): Promise<RiskHeadcountFrame[] | null> => {
    const endMonths = months.slice(-2);
    if (endMonths.length === 0 || scopedIds.length === 0) return null;
    try {
      const trendScope = await assessScopeTrend({
        endMonths,
        now,
        onlyEmployeeIds: scopedIds,
        recordScope: scopeCtx.isUnrestricted ? undefined : new Set(scopedIds),
      });
      const people = new Set(scopedIds.map((id) => trendScope.identityOfRecord(id)).filter((k) => k !== null)).size;
      return trendScope.frames.map((frame) => riskHeadcountFrame(frame, trendScope.primariesByIdentity, people));
    } catch (error) {
      console.error('[executive-insights] risk-v2 frames unavailable (v1 insights unaffected):', error);
      return null;
    }
  })();
  const riskAuthority = options.riskAuthority ?? RISK_CONSUMER_AUTHORITY;
  const riskRule = resolveRiskHeadcountRule({ v2: riskFrames, authority: riskAuthority });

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
    riskFrames,
    riskAuthority,
    now,
  });

  const basisNotes = [
    'رؤى حتمية من السجلات الفعلية ضمن نطاق صلاحياتك — قيم KPI من اللقطات الرسمية، والخطر من المحرك القانوني عبر الطبقة المشتركة.',
    ...(hrAuthorized ? [] : ['خصومات الموارد البشرية مستبعدة — القسم غير مصرح لك.']),
    'الرؤى توصيفية وليست قرارات: كل رؤية تحمل أدلتها وقيودها وإجراء المراجعة المقترح.',
    ...(riskRule.basis === 'risk-v2'
      ? ['قاعدة الخطر عددية من التقييم المنهجي risk-v2 (عدد الموظفين المصنّفين) — لا يُطبَّق أي حد على متوسط المؤشر.']
      : riskRule.fellBack
        ? ['التقييم المنهجي risk-v2 غير متاح حالياً — قاعدة الخطر قرأت متوسط درجات الخطر القديم لهذه الرؤية.']
        : []),
  ];

  return {
    periodLabel: `${months[0]} → ${months[months.length - 1]}`,
    windowMonths: months,
    scopedEmployees: lifecycleEmployees.length,
    insights,
    basisNotes,
    riskAssessment: { basis: riskRule.basis, fellBack: riskRule.fellBack, frames: riskFrames },
    generatedAt: now.toISOString(),
  };
}

/** Month keys for a window ending at the current month (bounded 3..12). */
export function insightsMonthWindow(monthsParam: number | null, now: Date): string[] {
  const count = Math.min(12, Math.max(3, Number.isFinite(monthsParam) ? Math.trunc(monthsParam as number) : 6));
  return trendMonthKeys(count, now);
}
