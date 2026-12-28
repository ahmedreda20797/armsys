// ══════════════════════════════════════════════════════════════
//  Employee History Intelligence — PURE builders (Phase 3 §4)
//
//  No db access. Every function takes loaded records + the canonical
//  attribution helpers. Missing data is surfaced explicitly (null /
//  'none' / empty arrays) — never zero-filled, never guessed.
// ══════════════════════════════════════════════════════════════

import {
  isActiveFollowUp,
  isTerminalFollowUp,
  isOverdueFollowUp,
} from '@/lib/metrics/followUpMetrics';
import { isTerminalCAPA, isOverdueCAPA } from '@/lib/metrics/capaMetrics';
import { isOpenComplaintStatus } from '@/lib/complaints/complaint-status';
import { isEffectiveDeduction } from '@/lib/quality-deductions/domain';
import { buildRiskFactors, type RiskSourceTables } from '@/lib/risk-intelligence/factors';
import type { RiskLevel } from '@/lib/metrics';
import type { RiskAssessmentSummary } from '@/lib/risk-assessment/contract';
import { rankOfClassification } from '@/lib/risk-assessment/matrix';
import type {
  BucketKpiMonth,
  HistoryBucket,
  HistoryCoverage,
  HistoryGranularity,
  HistorySourceModule,
  HistoryTimelineEvent,
  HistoryTrend,
  SourceCoverage,
} from './types';

// ─────────────────────────────────────────────────────────────
//  Granularity helpers
// ─────────────────────────────────────────────────────────────

/** '2026-11' → month '2026-11' | quarter '2026-Q4' | half '2026-H2' | annual '2026' | full 'full'. */
export function bucketKeyOfMonth(month: string, granularity: HistoryGranularity): string {
  const y = month.slice(0, 4);
  const m = Number(month.slice(5, 7));
  switch (granularity) {
    case 'month': return month;
    case 'quarter': return `${y}-Q${Math.floor((m - 1) / 3) + 1}`;
    case 'half': return `${y}-H${m <= 6 ? 1 : 2}`;
    case 'annual': return y;
    case 'full': return 'full';
  }
}

/** Ascending month keys grouped into consecutive buckets, ascending. */
export function groupMonthsIntoBuckets(months: readonly string[], granularity: HistoryGranularity): Array<{ key: string; months: string[] }> {
  const sorted = [...months].sort();
  const out: Array<{ key: string; months: string[] }> = [];
  for (const month of sorted) {
    const key = bucketKeyOfMonth(month, granularity);
    const last = out[out.length - 1];
    if (last && last.key === key) last.months.push(month);
    else out.push({ key, months: [month] });
  }
  return out;
}

// ─────────────────────────────────────────────────────────────
//  §4.3 Coverage
// ─────────────────────────────────────────────────────────────

export interface CoverageSourceInput {
  source: HistorySourceModule;
  /** Attributed month per record (null = unattributable). */
  attributedMonths: Array<string | null>;
  /** Attributed business date per record (null = unattributable). */
  dates: Array<string | null>;
}

export interface CoverageInput {
  employeeCreatedAt: string | null;
  hireDate: string | null;
  windowMonths: readonly string[];
  sources: ReadonlyArray<CoverageSourceInput>;
  kpiMonths: readonly string[];
  attendanceMonths: readonly string[];
  /** Snapshot months where the employee's ORG context is recoverable. */
  snapshotOrgMonths: readonly string[];
}

export function buildCoverage(input: CoverageInput): HistoryCoverage {
  const perSource: SourceCoverage[] = input.sources.map((s) => {
    const months = s.attributedMonths.filter((m): m is string => m !== null).sort();
    const dates = s.dates.filter((d): d is string => d !== null).sort();
    return {
      source: s.source,
      firstDate: dates.length > 0 ? dates[0] : null,
      lastDate: dates.length > 0 ? dates[dates.length - 1] : null,
      totalRecords: s.attributedMonths.length,
      monthsWithData: [...new Set(months)],
    };
  });

  const allDates = perSource.flatMap((s) => (s.firstDate ? [s.firstDate] : [])).sort();
  const firstRecordedDate = allDates.length > 0 ? allDates[0] : null;
  const firstSource = perSource.find((s) => s.firstDate === firstRecordedDate) ?? null;

  const windowSet = new Set(input.windowMonths);
  const monthsWithAny = new Set(perSource.flatMap((s) => s.monthsWithData));
  for (const m of input.kpiMonths) monthsWithAny.add(m);
  for (const m of input.attendanceMonths) monthsWithAny.add(m);

  const emptyMonths = [...windowSet].filter((m) => !monthsWithAny.has(m)).sort();
  const monthsWithoutKpi = [...windowSet].filter((m) => !input.kpiMonths.includes(m) && monthsWithAny.has(m)).sort();

  const totalRecords = perSource.reduce((s, x) => s + x.totalRecords, 0);
  const reliabilityNote = totalRecords === 0
    ? 'لا توجد أي سجلات تاريخية لهذا الموظف ضمن المصادر المتاحة — أي تحليل أدائي غير ممكن ولا يُنسب غياب البيانات إلى الموظف.'
    : emptyMonths.length === 0
      ? `تغطية كاملة: كل أشهر نافذة التحليل (${input.windowMonths.length} شهراً) تحتوي بيانات فعلية من مصدر واحد على الأقل.`
      : `تغطية جزئية: ${emptyMonths.length} شهراً من ${input.windowMonths.length} داخل النافذة بلا أي سجلات — الفترات الفارغة غير مقيَّمة ولا تُحسب انخفاضاً في الأداء.`;

  return {
    employeeCreatedAt: input.employeeCreatedAt,
    hireDate: input.hireDate,
    firstRecordedDate,
    firstOperationalSource: firstSource?.source ?? null,
    firstKpiMonth: input.kpiMonths.length > 0 ? [...input.kpiMonths].sort()[0] : null,
    firstAttendanceMonth: input.attendanceMonths.length > 0 ? [...input.attendanceMonths].sort()[0] : null,
    windowMonths: [...input.windowMonths].sort(),
    perSource,
    emptyMonths,
    monthsWithoutKpi,
    reliabilityNote,
    orgContextIsCurrentOnly: input.snapshotOrgMonths.length === 0,
  };
}

// ─────────────────────────────────────────────────────────────
//  §4.2 Unified timeline (deduplicated across related modules)
// ─────────────────────────────────────────────────────────────

/** Loose record shapes for the pure builders. */
export interface TimelineRecords {
  followUps: ReadonlyArray<Record<string, any>>;
  observations: ReadonlyArray<Record<string, any>>;
  qualityDeductions: ReadonlyArray<Record<string, any>>;
  hrDeductions: ReadonlyArray<Record<string, any>>;
  complaints: ReadonlyArray<Record<string, any>>;
  capaCases: ReadonlyArray<Record<string, any>>;
  kpiMonths: ReadonlyArray<{ month: string; score: number | null; weightedTotal: number | null; status: 'open' | 'closed' }>;
}

/**
 * DEDUP RULE (§4.2 — avoid duplicating the same event across related
 * modules): a CAPA escalated FROM a follow-up (relatedFollowUpId) or a
 * follow-up/deduction already carrying relatedCapaId stays ONE event —
 * the operational record is the event; the CAPA is a relatedIds
 * reference. A standalone CAPA (no relatedFollowUpId) is its own event.
 */
export function buildTimeline(records: TimelineRecords, limit = 400): HistoryTimelineEvent[] {
  const events: HistoryTimelineEvent[] = [];

  for (const f of records.followUps) {
    events.push({
      id: `followUps:${f.id}`,
      source: 'followUps',
      recordId: String(f.id ?? ''),
      employeeId: String(f.employeeId ?? ''),
      date: String(f.date ?? ''),
      createdAt: typeof f.createdAt === 'string' ? f.createdAt : null,
      classification: typeof f.followUpType === 'string' ? f.followUpType : null,
      status: typeof f.status === 'string' ? f.status : null,
      measurement: typeof f.score === 'number' ? String(f.score) : null,
      summary: String(f.subject ?? ''),
      relatedIds: f.relatedCapaId
        ? [{ source: 'capaCases' as const, recordId: String(f.relatedCapaId) }]
        : [],
    });
  }

  for (const o of records.observations) {
    events.push({
      id: `qualityObservations:${o.id}`,
      source: 'qualityObservations',
      recordId: String(o.id ?? ''),
      employeeId: String(o.employeeId ?? ''),
      date: String(o.observationDate ?? ''),
      createdAt: typeof o.createdAt === 'string' ? o.createdAt : null,
      classification: typeof o.categoryName === 'string' && o.categoryName ? o.categoryName : (typeof o.type === 'string' ? o.type : null),
      status: typeof o.status === 'string' ? o.status : null,
      measurement: typeof o.points === 'number' ? `${o.points}` : null,
      summary: String(o.notes ?? o.subject ?? ''),
      relatedIds: o.relatedCapaId
        ? [{ source: 'capaCases' as const, recordId: String(o.relatedCapaId) }]
        : [],
    });
  }

  for (const d of records.qualityDeductions) {
    events.push({
      id: `qualityDeductions:${d.id}`,
      source: 'qualityDeductions',
      recordId: String(d.id ?? ''),
      employeeId: String(d.employeeId ?? ''),
      date: String(d.date ?? ''),
      createdAt: typeof d.createdAt === 'string' ? d.createdAt : null,
      classification: typeof d.type === 'string' ? d.type : null,
      status: typeof d.approvalStatus === 'string' ? d.approvalStatus : null,
      measurement: typeof d.deductionDays === 'number' && d.deductionDays > 0 ? `${d.deductionDays}d` : (typeof d.deductionAmount === 'number' && d.deductionAmount > 0 ? `${d.deductionAmount}` : null),
      summary: String(d.description ?? ''),
      relatedIds: d.relatedCapaId
        ? [{ source: 'capaCases' as const, recordId: String(d.relatedCapaId) }]
        : [],
    });
  }

  for (const h of records.hrDeductions) {
    events.push({
      id: `hrDeductions:${h.id}`,
      source: 'hrDeductions',
      recordId: String(h.id ?? ''),
      employeeId: String(h.employeeId ?? ''),
      date: String(h.deductionDate ?? ''),
      createdAt: typeof h.createdAt === 'string' ? h.createdAt : null,
      classification: typeof h.type === 'string' ? h.type : null,
      status: typeof h.status === 'string' ? h.status : null,
      measurement: typeof h.amount === 'number' ? `${h.amount}${h.unit === 'days' ? 'd' : ''}` : null,
      summary: String(h.reason ?? ''),
      relatedIds: h.relatedCapaId
        ? [{ source: 'capaCases' as const, recordId: String(h.relatedCapaId) }]
        : [],
    });
  }

  for (const c of records.complaints) {
    events.push({
      id: `complaints:${c.id}`,
      source: 'complaints',
      recordId: String(c.id ?? ''),
      employeeId: String(c.employeeId ?? ''),
      date: String(c.createdAt ?? ''),
      createdAt: typeof c.createdAt === 'string' ? c.createdAt : null,
      classification: typeof c.type === 'string' ? c.type : null,
      status: typeof c.status === 'string' ? c.status : null,
      measurement: null,
      summary: String(c.title ?? c.description ?? ''),
      relatedIds: [],
    });
  }

  // Standalone CAPAs only — follow-up/deduction-escalated ones are
  // relatedIds references above (dedup rule).
  for (const c of records.capaCases) {
    if (c.relatedFollowUpId) continue;
    events.push({
      id: `capaCases:${c.id}`,
      source: 'capaCases',
      recordId: String(c.id ?? ''),
      employeeId: String(c.employeeId ?? ''),
      date: String(c.createdAt ?? ''),
      createdAt: typeof c.createdAt === 'string' ? c.createdAt : null,
      classification: typeof c.priority === 'string' ? c.priority : null,
      status: typeof c.status === 'string' ? c.status : null,
      measurement: null,
      summary: String(c.title ?? ''),
      relatedIds: [],
    });
  }

  for (const k of records.kpiMonths) {
    events.push({
      id: `kpi:${k.month}`,
      source: 'kpi',
      recordId: k.month,
      employeeId: '',
      date: `${k.month}-01`,
      createdAt: null,
      classification: k.status,
      status: k.status,
      measurement: k.score !== null ? String(k.score) : null,
      summary: k.weightedTotal !== null ? `KPI ${k.weightedTotal}` : 'KPI',
      relatedIds: [],
    });
  }

  return events
    .filter((e) => e.date)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id.localeCompare(b.id)))
    .slice(0, limit);
}

// ─────────────────────────────────────────────────────────────
//  §4.4 Buckets
// ─────────────────────────────────────────────────────────────

export interface BucketRecords extends TimelineRecords {
  attendanceResults: ReadonlyArray<Record<string, any>>;
  now: Date;
  /** Risk tables FILTERED to this employee (month attribution inside). */
  riskTables: RiskSourceTables;
  identity: string;
  /**
   * risk-v2 frame assessments by frame-END month (§11) — the canonical
   * series the buckets attach beside their legacy aggregates. A month
   * absent from the map = unavailable (never "no risk").
   */
  riskFrameByMonth?: ReadonlyMap<string, RiskAssessmentSummary>;
}

export function buildBuckets(
  records: BucketRecords,
  windowMonths: readonly string[],
  granularity: HistoryGranularity,
): HistoryBucket[] {
  const groups = groupMonthsIntoBuckets(windowMonths, granularity);
  const monthSet = new Set(windowMonths);

  // Month-of helpers (records already employee-filtered).
  const fuByMonth = new Map<string, Array<Record<string, any>>>();
  for (const f of records.followUps) {
    const m = String(f.date ?? '').slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(m) && monthSet.has(m)) {
      const list = fuByMonth.get(m) ?? [];
      list.push(f);
      fuByMonth.set(m, list);
    }
  }
  const obsByMonth = new Map<string, Array<Record<string, any>>>();
  for (const o of records.observations) {
    const m = typeof o.month === 'string' && /^\d{4}-\d{2}$/.test(o.month)
      ? o.month
      : displayMonthOf(o.observationDate);
    if (m && monthSet.has(m)) {
      const list = obsByMonth.get(m) ?? [];
      list.push(o);
      obsByMonth.set(m, list);
    }
  }
  const qdByMonth = new Map<string, Array<Record<string, any>>>();
  for (const d of records.qualityDeductions) {
    const m = typeof d.month === 'string' && /^\d{4}-\d{2}$/.test(d.month)
      ? d.month
      : displayMonthOf(d.date);
    if (m && monthSet.has(m)) {
      const list = qdByMonth.get(m) ?? [];
      list.push(d);
      qdByMonth.set(m, list);
    }
  }
  const hrByMonth = new Map<string, Array<Record<string, any>>>();
  for (const h of records.hrDeductions) {
    const m = typeof h.month === 'string' && /^\d{4}-\d{2}$/.test(h.month)
      ? h.month
      : displayMonthOf(h.deductionDate);
    if (m && monthSet.has(m)) {
      const list = hrByMonth.get(m) ?? [];
      list.push(h);
      hrByMonth.set(m, list);
    }
  }
  const compByMonth = new Map<string, Array<Record<string, any>>>();
  for (const c of records.complaints) {
    const m = isoMonthOf(c.createdAt);
    if (m && monthSet.has(m)) {
      const list = compByMonth.get(m) ?? [];
      list.push(c);
      compByMonth.set(m, list);
    }
  }
  const capaByMonth = new Map<string, Array<Record<string, any>>>();
  for (const c of records.capaCases) {
    const m = isoMonthOf(c.createdAt);
    if (m && monthSet.has(m)) {
      const list = capaByMonth.get(m) ?? [];
      list.push(c);
      capaByMonth.set(m, list);
    }
  }
  const kpiByMonth = new Map<string, { month: string; score: number | null; weightedTotal: number | null; status: 'open' | 'closed' }>();
  for (const k of records.kpiMonths) kpiByMonth.set(k.month, k);
  const attByMonth = new Map<string, Record<string, any>>();
  for (const a of records.attendanceResults) {
    const m = typeof a.month === 'string' ? a.month : null;
    if (m && monthSet.has(m)) attByMonth.set(m, a);
  }

  // Per-month canonical risk (month-attributed factor counting).
  const riskByMonth = new Map<string, { score: number; level: RiskLevel }>();
  for (const month of windowMonths) {
    const factors = buildRiskFactors(records.riskTables, () => records.identity, {
      monthKey: month,
      now: records.now,
      // Repeated rule uses the NOW-based 30-day window (route parity in
      // month mode); historical months therefore carry it as 0 — same
      // semantics as the Risk Center's month attribution.
      thirtyDaysAgoStr: isoDayOf(records.now),
    });
    const bundle = factors.get(records.identity);
    if (bundle) riskByMonth.set(month, { score: bundle.result.score, level: bundle.result.level });
  }

  const buckets: HistoryBucket[] = groups.map(({ key, months }) => {
    // ── KPI months (verbatim frozen-first) ──
    const kpiMonths: BucketKpiMonth[] = months
      .map((m) => kpiByMonth.get(m))
      .filter((k): k is NonNullable<typeof k> => !!k)
      .map((k) => ({
        month: k.month,
        frozenScore: k.score,
        frozenWeightedTotal: k.weightedTotal,
        snapshotStatus: k.status,
      }));
    const frozenScores = kpiMonths.map((k) => k.frozenScore).filter((s): s is number => s !== null);
    const weightedTotals = kpiMonths.map((k) => k.frozenWeightedTotal).filter((s): s is number => s !== null);

    // ── Risk (canonical, per-month then aggregated) ──
    const monthRisks = months.map((m) => riskByMonth.get(m)).filter((r): r is { score: number; level: RiskLevel } => !!r);
    const monitoringRecords = months.flatMap((m) => fuByMonth.get(m) ?? []);

    // ── Monitoring (internal follow-ups) ──
    const typeCounts = new Map<string, number>();
    for (const f of monitoringRecords) {
      const t = typeof f.followUpType === 'string' && f.followUpType ? f.followUpType : 'other';
      typeCounts.set(t, (typeCounts.get(t) ?? 0) + 1);
    }
    const byType = [...typeCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([type, count]) => ({ type, count }));
    const recurringTypes = byType.filter((t) => t.count >= 2).map((t) => ({ type: t.type, count: t.count }));

    // ── Other domains in the bucket ──
    const observations = months.flatMap((m) => obsByMonth.get(m) ?? []);
    const qualityDeductions = months.flatMap((m) => qdByMonth.get(m) ?? []).filter(isEffectiveDeduction);
    const hrDeductions = months.flatMap((m) => hrByMonth.get(m) ?? []);
    const complaints = months.flatMap((m) => compByMonth.get(m) ?? []);
    const capas = months.flatMap((m) => capaByMonth.get(m) ?? []);
    const attendanceResults = months.map((m) => attByMonth.get(m)).filter((a): a is Record<string, any> => !!a);

    const monthsWithData = months.filter((m) =>
      (fuByMonth.get(m)?.length ?? 0) > 0
      || (obsByMonth.get(m)?.length ?? 0) > 0
      || (qdByMonth.get(m)?.length ?? 0) > 0
      || (hrByMonth.get(m)?.length ?? 0) > 0
      || (compByMonth.get(m)?.length ?? 0) > 0
      || (capaByMonth.get(m)?.length ?? 0) > 0
      || kpiByMonth.has(m)
      || attByMonth.has(m),
    ).length;

    const coverage: HistoryBucket['coverage'] =
      monthsWithData === 0 ? 'none'
      : kpiMonths.length === months.length ? 'complete'
      : 'partial';

    const lastRisk = monthRisks.length > 0 ? monthRisks[monthRisks.length - 1] : null;
    // risk-v2 — the canonical assessment of the frame ending at the
    // bucket's LAST month (buckets are ascending). Absent = unavailable.
    const bucketEndMonth = months[months.length - 1] ?? null;
    const frameAssessment = (bucketEndMonth
      ? records.riskFrameByMonth?.get(bucketEndMonth) ?? null
      : null) ?? null;

    return {
      key,
      granularity,
      months,
      monthsWithData,
      coverage,
      kpi: {
        months: kpiMonths,
        averageFrozenScore: frozenScores.length > 0 ? round1(frozenScores.reduce((s, x) => s + x, 0) / frozenScores.length) : null,
        averageWeightedTotal: weightedTotals.length > 0 ? round1(weightedTotals.reduce((s, x) => s + x, 0) / weightedTotals.length) : null,
      },
      risk: {
        averageScore: monthRisks.length > 0 ? round1(monthRisks.reduce((s, r) => s + r.score, 0) / monthRisks.length) : null,
        maxScore: monthRisks.length > 0 ? Math.max(...monthRisks.map((r) => r.score)) : 0,
        finalLevel: lastRisk?.level ?? null,
        monitoringGapMonths: months.filter((m) => (fuByMonth.get(m)?.length ?? 0) === 0).length,
        frameAssessment,
      },
      monitoring: {
        total: monitoringRecords.length,
        active: monitoringRecords.filter(isActiveFollowUp).length,
        terminal: monitoringRecords.filter(isTerminalFollowUp).length,
        overdueNow: monitoringRecords.filter((f) => isOverdueFollowUp(f, records.now)).length,
        byType,
        recurringTypes,
        recordIds: monitoringRecords.map((f) => String(f.id ?? '')),
      },
      observations: {
        total: observations.length,
        approved: observations.filter((o) => o.approvalStatus === 'approved').length,
        pending: observations.filter((o) => o.approvalStatus === 'pending' || o.approvalStatus === 'draft').length,
        recordIds: observations.map((o) => String(o.id ?? '')),
      },
      qualityDeductions: {
        total: qualityDeductions.length,
        totalDays: qualityDeductions.reduce((s, d) => s + (typeof d.deductionDays === 'number' ? d.deductionDays : 0), 0),
        recordIds: qualityDeductions.map((d) => String(d.id ?? '')),
      },
      hrDeductions: {
        total: hrDeductions.length,
        recordIds: hrDeductions.map((h) => String(h.id ?? '')),
      },
      complaints: {
        total: complaints.length,
        open: complaints.filter((c) => isOpenComplaintStatus(c.status)).length,
        recordIds: complaints.map((c) => String(c.id ?? '')),
      },
      capa: {
        total: capas.length,
        active: capas.filter((c) => !isTerminalCAPA(c)).length,
        overdue: capas.filter((c) => isOverdueCAPA(c, records.now)).length,
        recordIds: capas.map((c) => String(c.id ?? '')),
      },
      attendance: {
        monthsWithResult: attendanceResults.length,
        totalLateDays: attendanceResults.reduce((s, a) => s + (typeof a.lateDays === 'number' ? a.lateDays : 0), 0),
        totalAbsentDays: attendanceResults.reduce((s, a) => s + (typeof a.absentDays === 'number' ? a.absentDays : 0), 0),
        averageCompliance: attendanceResults.length > 0
          ? round1(attendanceResults.reduce((s, a) => s + (typeof a.compliance === 'number' ? a.compliance : 0), 0) / attendanceResults.length)
          : null,
      },
    };
  });

  return buckets;
}

// ─────────────────────────────────────────────────────────────
//  §4.4 Trend (KPI point deltas across consecutive buckets)
// ─────────────────────────────────────────────────────────────

export function buildHistoryTrend(buckets: readonly HistoryBucket[]): HistoryTrend {
  const valueBearing = buckets.filter((b) => b.kpi.averageFrozenScore !== null);
  const excludedBuckets = buckets.filter((b) => b.kpi.averageFrozenScore === null && b.coverage !== 'none').map((b) => b.key);

  const deltas: HistoryTrend['deltas'] = [];
  for (let i = 1; i < valueBearing.length; i++) {
    const a = valueBearing[i - 1];
    const b = valueBearing[i];
    deltas.push({
      from: a.key,
      to: b.key,
      deltaPoints: round1((b.kpi.averageFrozenScore ?? 0) - (a.kpi.averageFrozenScore ?? 0)),
    });
  }

  let direction: HistoryTrend['direction'] = null;
  if (deltas.length > 0) {
    const last = deltas[deltas.length - 1].deltaPoints;
    direction = last > 0 ? 'UP' : last < 0 ? 'DOWN' : 'STABLE';
  }

  return { deltas, direction, excludedBuckets };
}

// ─────────────────────────────────────────────────────────────
//  Small date helpers (pure string forms only)
// ─────────────────────────────────────────────────────────────

/** '05/11/2026' (DD/MM/YYYY) → '2026-11'; else null. */
function displayMonthOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  return m ? `${m[3]}-${m[2]}` : null;
}

/** ISO timestamp → 'YYYY-MM'; else null. */
function isoMonthOf(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}/.test(value)) return null;
  const candidate = value.slice(0, 7);
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(candidate) ? candidate : null;
}

function isoDayOf(date: Date): string {
  return date.toISOString().split('T')[0];
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

// ─────────────────────────────────────────────────────────────
//  risk-v2 frame-series facts (docs/RISK-METHODOLOGY.md §11)
//
//  The dataset-level view over the per-frame canonical series: latest
//  and worst classification over ASSESSED frames, and the count of
//  window months whose frame is not assessed. The matrix index is
//  NEVER averaged — no aggregate number is produced from it. PURE.
// ─────────────────────────────────────────────────────────────

export interface RiskFrameFacts {
  riskFrameSeries: Array<{
    monthKey: string;
    status: RiskAssessmentSummary['status'];
    classification: RiskAssessmentSummary['classification'];
    index: number | null;
    confidence: RiskAssessmentSummary['confidence']['level'];
    assessmentMode: RiskAssessmentSummary['assessmentMode'];
  }>;
  riskClassificationLatest: RiskAssessmentSummary['classification'];
  riskClassificationWorst: RiskAssessmentSummary['classification'];
  riskNotAssessedMonths: number;
}

/**
 * Build the frame-series facts from the per-month frame assessments
 * (ascending window months). Every month yields a point when its frame
 * was assessed; months without an assessment are absent from the
 * series and counted in riskNotAssessedMonths — never zero-filled.
 */
export function buildRiskFrameFacts(
  windowMonths: readonly string[],
  frameByMonth: ReadonlyMap<string, RiskAssessmentSummary>,
): RiskFrameFacts {
  const series = windowMonths
    .map((monthKey) => {
      const a = frameByMonth.get(monthKey);
      return a
        ? {
            monthKey,
            status: a.status,
            classification: a.classification,
            index: a.index,
            confidence: a.confidence.level,
            assessmentMode: a.assessmentMode,
          }
        : null;
    })
    .filter((p): p is NonNullable<typeof p> => !!p);

  let latest: RiskAssessmentSummary['classification'] = null;
  let worst: RiskAssessmentSummary['classification'] = null;
  for (const point of series) {
    if (point.status !== 'ASSESSED' || point.classification === null) continue;
    latest = point.classification;
    if (worst === null || rankOfClassification(point.classification) > rankOfClassification(worst)) {
      worst = point.classification;
    }
  }

  return {
    riskFrameSeries: series,
    riskClassificationLatest: latest,
    riskClassificationWorst: worst,
    riskNotAssessedMonths: windowMonths.length - series.filter((p) => p.status === 'ASSESSED').length,
  };
}
