// ══════════════════════════════════════════════════════════════
//  RISK INTELLIGENCE — Historical Trend (Phase 3 §6.3)
//
//  Month-by-month canonical risk over the SAME factor-counting
//  rules as the Risk Center's month-attributed mode (factors.ts).
//  The canonical engine (computeRisk) is the ONLY formula — this
//  module just runs it once per historical month.
//
//  §6.3 COVERAGE DISCLOSURE (mandatory): each month carries its
//  monitoring coverage (how many employees had Quality follow-ups
//  RECORDED that month, over the scoped population) and its source
//  record counts. A month with ZERO follow-up records is flagged
//  `monitoringGap` so the UI can state honestly that a risk
//  decrease may reflect reduced monitoring — never an improvement
//  claim on missing data.
//
//  No risk values are stored or overwritten: this is a read-only,
//  on-demand reconstruction from attributed source records (the
//  same verifiable basis the Risk Center already exposes).
// ══════════════════════════════════════════════════════════════

import { levelForScore } from '@/lib/metrics';
import type { RiskLevel } from '@/lib/metrics';
import {
  buildRiskFactors,
  recordInMonth,
  RISK_MONTH_FIELDS,
  thirtyDaysAgoKey,
  type IdentityKeyOf,
  type RiskSourceTables,
} from './factors';

/** One month's org-wide risk snapshot (aggregates only). */
export interface RiskTrendMonth {
  monthKey: string;
  /** Employees evaluated that month (identities with ≥1 factor record). */
  employeesScored: number;
  /** Canonical score aggregates over the SCORED population. */
  averageScore: number | null;
  maxScore: number;
  levelCounts: Record<RiskLevel, number>;
  /** Top-risk identities (score desc, then key asc — deterministic). */
  top: Array<{ identity: string; score: number; level: RiskLevel }>;
  /** Monitoring coverage: employees with follow-ups recorded / scoped. */
  monitoredEmployees: number;
  scopedEmployees: number;
  coveragePercent: number | null;
  /** Source record counts actually attributed to this month. */
  sourceCounts: {
    followUps: number;
    qualityDeductions: number;
    hrDeductions: number;
    complaints: number;
    capaCases: number;
    attendance: number;
  };
  /** True when ZERO follow-ups were recorded — risk may be under-reported. */
  monitoringGap: boolean;
}

export interface RiskTrendSeries {
  /** Ascending month keys. */
  months: string[];
  series: RiskTrendMonth[];
  /** Direction of the org average between the last two AVAILABLE
   *  months (null when fewer than two months carry scores). */
  direction: 'improving' | 'worsening' | 'stable' | null;
  basis: 'month-attributed';
}

/** Build ascending YYYY-MM keys for the last `count` months (incl. current). */
export function trendMonthKeys(count: number, now: Date = new Date()): string[] {
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

const EMPTY_SOURCE_COUNTS = () => ({
  followUps: 0,
  qualityDeductions: 0,
  hrDeductions: 0,
  complaints: 0,
  capaCases: 0,
  attendance: 0,
});

/**
 * Build the monthly canonical-risk series. Pure: everything derives
 * from the (scope-filtered) tables + identity resolver passed in.
 */
export function buildRiskTrend(
  tables: RiskSourceTables,
  identityOf: IdentityKeyOf,
  options: { months: ReadonlyArray<string>; now: Date; scopedEmployees: number; topN?: number },
): RiskTrendSeries {
  const thirtyDaysAgoStr = thirtyDaysAgoKey(options.now);
  const topN = options.topN ?? 5;
  const series: RiskTrendMonth[] = [];

  for (const monthKey of options.months) {
    // Monitoring coverage + source counts (raw attribution, no scoring).
    const monitored = new Set<string>();
    const sourceCounts = EMPTY_SOURCE_COUNTS();
    for (const f of tables.followUps) {
      if (!recordInMonth(f, RISK_MONTH_FIELDS.followUps, monthKey)) continue;
      sourceCounts.followUps += 1;
      const key = identityOf(f.employeeId);
      if (key) monitored.add(key);
    }
    sourceCounts.qualityDeductions = tables.qualityDeductions.filter((r) => recordInMonth(r, RISK_MONTH_FIELDS.qualityDeductions, monthKey)).length;
    sourceCounts.hrDeductions = tables.hrDeductions.filter((r) => recordInMonth(r, RISK_MONTH_FIELDS.hrDeductions, monthKey)).length;
    sourceCounts.complaints = tables.complaints.filter((r) => recordInMonth(r, RISK_MONTH_FIELDS.complaints, monthKey)).length;
    sourceCounts.capaCases = tables.capaCases.filter((r) => recordInMonth(r, RISK_MONTH_FIELDS.capaCases, monthKey)).length;
    sourceCounts.attendance = tables.attendance.filter((r) => recordInMonth(r, RISK_MONTH_FIELDS.attendance, monthKey)).length;

    // Canonical risk per identity for the month (shared counting rules).
    const factors = buildRiskFactors(tables, identityOf, { monthKey, now: options.now, thirtyDaysAgoStr });

    let total = 0;
    let maxScore = 0;
    const levelCounts: Record<RiskLevel, number> = { low: 0, medium: 0, high: 0, critical: 0 };
    const all: Array<{ identity: string; score: number; level: RiskLevel }> = [];
    for (const [identity, bundle] of factors) {
      const { score } = bundle.result;
      total += score;
      if (score > maxScore) maxScore = score;
      const level = levelForScore(score);
      levelCounts[level] += 1;
      all.push({ identity, score, level });
    }
    all.sort((a, b) => b.score - a.score || (a.identity < b.identity ? -1 : 1));

    series.push({
      monthKey,
      employeesScored: factors.size,
      averageScore: factors.size > 0 ? Math.round((total / factors.size) * 10) / 10 : null,
      maxScore,
      levelCounts,
      top: all.slice(0, topN).map(({ identity, score, level }) => ({ identity, score, level })),
      monitoredEmployees: monitored.size,
      scopedEmployees: options.scopedEmployees,
      coveragePercent: options.scopedEmployees > 0 ? Math.round((monitored.size / options.scopedEmployees) * 1000) / 10 : null,
      sourceCounts,
      monitoringGap: sourceCounts.followUps === 0,
    });
  }

  // Org direction over the last two months WITH scored employees.
  const scoredMonths = series.filter((m) => m.employeesScored > 0);
  let direction: RiskTrendSeries['direction'] = null;
  if (scoredMonths.length >= 2) {
    const a = scoredMonths[scoredMonths.length - 2].averageScore!;
    const b = scoredMonths[scoredMonths.length - 1].averageScore!;
    if (b > a) direction = 'worsening';
    else if (b < a) direction = 'improving';
    else direction = 'stable';
  }

  return {
    months: [...options.months],
    series,
    direction,
    basis: 'month-attributed',
  };
}
