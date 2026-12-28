// ══════════════════════════════════════════════════════════════
//  Employee History Intelligence — Service (Phase 3 §4)
//
//  READ-ONLY orchestration: batched/INDEXED per-employee reads →
//  pure builders (build.ts). No formula lives here:
//    • KPI values come from monthSnapshots VERBATIM (frozen-first;
//      historical open months stay unavailable — never recomputed);
//    • risk values come from the canonical computeRisk via the
//      shared month-attributed factor counting (risk-intelligence);
//    • attendance context comes from STORED monthly results only.
//
//  Authorization is applied by the ROUTE (page permission + employee
//  scope + the HR-deduction section gate passed in as hrAuthorized).
// ══════════════════════════════════════════════════════════════

import { getAll, getAllByChildEqualTo, TTL } from '@/lib/db';
import { dedupeEmployeesByIdentity, employeeIdentityKey } from '@/lib/risk/employee-identity';
import { loadOrgIndex, resolveEmployeeOrgLabelsMap } from '@/lib/reports/employee-org';
import { resolveEmployeeCompanyNodeId } from '@/lib/organization';
import { isEffectiveDeduction } from '@/lib/quality-deductions/domain';
import { monthKeyOfDisplayDate } from '@/lib/performance-intelligence/month-attribution';
import { buildBuckets, buildCoverage, buildHistoryTrend, buildRiskFrameFacts, buildTimeline } from './build';
import { assessScopeTrend } from '@/lib/risk-assessment/data/assess-scope';
import { summarizeAssessment } from '@/lib/risk-assessment/assessment';
import type { RiskAssessmentSummary } from '@/lib/risk-assessment/contract';
import type {
  EmployeeHistoryDataset,
  HistoryGranularity,
} from './types';
import { currentMonthKey } from '@/lib/date-utils';

/** Safety bound for the analysis window (5 years — full history in
 *  practice; disclosed via period.isFullHistory=false if exceeded). */
const MAX_WINDOW_MONTHS = 60;

export interface BuildEmployeeHistoryInput {
  employeeId: string;
  granularity: HistoryGranularity;
  /** Optional explicit window (YYYY-MM, inclusive); default = full history. */
  fromMonth?: string | null;
  toMonth?: string | null;
  /** HR-deduction section gate (viewer-authorized). */
  hrAuthorized: boolean;
  now?: Date;
}

interface SnapshotLike {
  id?: string;
  monthKey?: string;
  status?: string;
  employeeScores?: Record<string, { score?: number } | undefined>;
  kpiResults?: Record<string, { weightedTotal?: number | null } | undefined>;
}

export async function buildEmployeeHistory(input: BuildEmployeeHistoryInput): Promise<EmployeeHistoryDataset | null> {
  const now = input.now ?? new Date();

  // ── Employee + org context (current; historical org only from snapshots) ──
  const employees = await getAll<Record<string, any>>('employees');
  const employee = employees.find((e) => e && e.id === input.employeeId);
  if (!employee) return null;
  const orgIndex = await loadOrgIndex();
  const labels = resolveEmployeeOrgLabelsMap(orgIndex, [{ id: input.employeeId }]).get(input.employeeId);

  // ── Per-employee record loads (guarded indexed queries; cached) ──
  const [followUps, observations, qualityDeductionsAll, hrDeductionsAll, complaints, capaAll, attendanceResults, snapshots] =
    await Promise.all([
      getAllByChildEqualTo<Record<string, any>>('followUps', 'employeeId', input.employeeId, { ttl: TTL.MEDIUM }),
      getAllByChildEqualTo<Record<string, any>>('qualityObservations', 'employeeId', input.employeeId, { ttl: TTL.MEDIUM }),
      getAll<Record<string, any>>('qualityDeductions'),
      input.hrAuthorized ? getAll<Record<string, any>>('hrDeductions') : Promise.resolve([]),
      getAllByChildEqualTo<Record<string, any>>('complaints', 'employeeId', input.employeeId, { ttl: TTL.MEDIUM }),
      getAll<Record<string, any>>('capaCases'),
      getAllByChildEqualTo<Record<string, any>>('attendanceResults', 'employeeId', input.employeeId, { ttl: TTL.STATIC }),
      getAll<SnapshotLike>('monthSnapshots'),
    ]);

  const ownFollowUps = followUps.filter((f) => f && f.employeeId === input.employeeId);
  const ownObservations = observations.filter((o) => o && o.employeeId === input.employeeId);
  const qualityDeductions = qualityDeductionsAll.filter((d) => d && d.employeeId === input.employeeId && isEffectiveDeduction(d));
  const hrDeductions = hrDeductionsAll.filter((h) => h && h.employeeId === input.employeeId);
  const ownComplaints = complaints.filter((c) => c && c.employeeId === input.employeeId);
  const capaCases = capaAll.filter(
    (c) => c && (c.employeeId === input.employeeId
      || (Array.isArray(c.relatedEmployeeIds) && c.relatedEmployeeIds.includes(input.employeeId))),
  );

  // ── KPI months from snapshots (VERBATIM, frozen-first) ──
  const kpiMonths: Array<{ month: string; score: number | null; weightedTotal: number | null; status: 'open' | 'closed' }> = [];
  const snapshotOrgMonths: string[] = [];
  for (const snap of snapshots) {
    const monthKey = typeof snap.monthKey === 'string' ? snap.monthKey : typeof snap.id === 'string' ? snap.id : null;
    if (!monthKey || !/^\d{4}-\d{2}$/.test(monthKey)) continue;
    const scoreEntry = snap.employeeScores?.[input.employeeId];
    const kpiEntry = snap.kpiResults?.[input.employeeId];
    if (!scoreEntry && !kpiEntry) continue;
    kpiMonths.push({
      month: monthKey,
      score: typeof scoreEntry?.score === 'number' ? scoreEntry.score : null,
      weightedTotal: typeof kpiEntry?.weightedTotal === 'number' ? kpiEntry.weightedTotal : null,
      status: snap.status === 'closed' ? 'closed' : 'open',
    });
    // Historical org context is recoverable for months whose snapshot
    // carries an employeeScores entry (employeeSnapshot exists there).
    if (scoreEntry) snapshotOrgMonths.push(monthKey);
  }

  // ── Attendance months (STORED results only) ──
  const attendanceMonths = attendanceResults
    .filter((r) => r && r.employeeId === input.employeeId && typeof r.month === 'string' && /^\d{4}-\d{2}$/.test(r.month))
    .map((r) => r.month as string);

  // ── Determine the window: earliest attributed month → toMonth/current ──
  const attributedMonthOf = (dateLike: unknown, fallbackMonth?: unknown): string | null => {
    if (typeof fallbackMonth === 'string' && /^\d{4}-\d{2}$/.test(fallbackMonth)) return fallbackMonth;
    if (typeof dateLike === 'string') {
      if (/^\d{4}-\d{2}/.test(dateLike)) return dateLike.slice(0, 7);
      return monthKeyOfDisplayDate(dateLike);
    }
    return null;
  };

  const allMonths = new Set<string>();
  for (const f of ownFollowUps) allMonths.add(attributedMonthOf(f.date) ?? '');
  for (const o of ownObservations) allMonths.add(attributedMonthOf(o.observationDate, o.month) ?? '');
  for (const d of qualityDeductions) allMonths.add(attributedMonthOf(d.date, d.month) ?? '');
  for (const h of hrDeductions) allMonths.add(attributedMonthOf(h.deductionDate, h.month) ?? '');
  for (const c of ownComplaints) allMonths.add(attributedMonthOf(c.createdAt) ?? '');
  for (const c of capaCases) allMonths.add(attributedMonthOf(c.createdAt) ?? '');
  for (const m of kpiMonths) allMonths.add(m.month);
  for (const m of attendanceMonths) allMonths.add(m);
  allMonths.delete('');

  const toMonth = input.toMonth && /^\d{4}-\d{2}$/.test(input.toMonth) ? input.toMonth : currentMonthKey(now);
  let startMonth = input.fromMonth && /^\d{4}-\d{2}$/.test(input.fromMonth)
    ? input.fromMonth
    : ([...allMonths].sort()[0] ?? toMonth);

  // Full ascending window (bounded).
  const fullWindow: string[] = [];
  {
    const [sy, sm] = startMonth.split('-').map(Number);
    const [ey, em] = toMonth.split('-').map(Number);
    let y = sy;
    let m = sm;
    while ((y < ey || (y === ey && m <= em)) && fullWindow.length <= MAX_WINDOW_MONTHS) {
      fullWindow.push(`${y}-${String(m).padStart(2, '0')}`);
      m += 1;
      if (m > 12) { m = 1; y += 1; }
    }
  }
  const isFullHistory = fullWindow.length <= MAX_WINDOW_MONTHS && !input.fromMonth;
  // The window covers the FULL span [startMonth, toMonth] — empty
  // months stay in and are DISCLOSED by the coverage layer (§4.3),
  // never silently dropped.
  const windowMonths = fullWindow;

  // ── Coverage (§4.3) ──
  const coverage = buildCoverage({
    employeeCreatedAt: typeof employee.createdAt === 'string' ? employee.createdAt : null,
    hireDate: typeof employee.hireDate === 'string' && employee.hireDate ? employee.hireDate : null,
    windowMonths,
    sources: [
      {
        source: 'followUps',
        attributedMonths: ownFollowUps.map((f) => attributedMonthOf(f.date)),
        dates: ownFollowUps.map((f) => (typeof f.date === 'string' ? f.date : null)),
      },
      {
        source: 'qualityObservations',
        attributedMonths: ownObservations.map((o) => attributedMonthOf(o.observationDate, o.month)),
        dates: ownObservations.map((o) => (typeof o.observationDate === 'string' ? o.observationDate : null)),
      },
      {
        source: 'qualityDeductions',
        attributedMonths: qualityDeductions.map((d) => attributedMonthOf(d.date, d.month)),
        dates: qualityDeductions.map((d) => (typeof d.date === 'string' ? d.date : null)),
      },
      ...(input.hrAuthorized
        ? [{
            source: 'hrDeductions' as const,
            attributedMonths: hrDeductions.map((h) => attributedMonthOf(h.deductionDate, h.month)),
            dates: hrDeductions.map((h) => (typeof h.deductionDate === 'string' ? h.deductionDate : null)),
          }]
        : []),
      {
        source: 'complaints',
        attributedMonths: ownComplaints.map((c) => attributedMonthOf(c.createdAt)),
        dates: ownComplaints.map((c) => (typeof c.createdAt === 'string' ? c.createdAt : null)),
      },
      {
        source: 'capaCases',
        attributedMonths: capaCases.map((c) => attributedMonthOf(c.createdAt)),
        dates: capaCases.map((c) => (typeof c.createdAt === 'string' ? c.createdAt : null)),
      },
      {
        source: 'kpi',
        attributedMonths: kpiMonths.map((k) => k.month),
        dates: kpiMonths.map((k) => `${k.month}-01`),
      },
      {
        source: 'attendance',
        attributedMonths: attendanceMonths.map((m) => m),
        dates: attendanceMonths.map((m) => `${m}-01`),
      },
    ],
    kpiMonths: kpiMonths.map((k) => k.month),
    attendanceMonths,
    snapshotOrgMonths,
  });

  // ── Risk tables FILTERED to this employee (shared canonical counting) ──
  // §CODE-UNIQUE-PER-COMPANY — the identity carries the employee's
  // company bucket, the same key the Risk Center computes for them.
  const historyCompanyId = resolveEmployeeCompanyNodeId(orgIndex, employee);
  const identity = dedupeEmployeesByIdentity([{
    id: String(employee.id ?? input.employeeId),
    name: String(employee.name ?? ''),
    code: typeof employee.code === 'string' ? employee.code : null,
    companyId: historyCompanyId,
  }]).identityOf(input.employeeId)
    ?? employeeIdentityKey({
      code: typeof employee.code === 'string' ? employee.code : null,
      name: String(employee.name ?? ''),
      companyId: historyCompanyId,
    });
  const riskTables = {
    attendance: [], // attendance factor uses STORED monthly results below
    qualityDeductions,
    hrDeductions,
    followUps: ownFollowUps,
    complaints: ownComplaints,
    capaCases,
  };
  // Attendance factor parity with the hub's period risk: the STORED
  // monthly result counters (lateDays/absentDays) attributed per month.
  const attendanceAsFactorRecords = attendanceResults
    .filter((r) => r && typeof r.month === 'string' && /^\d{4}-\d{2}$/.test(r.month))
    .flatMap((r) => {
      const late = typeof r.lateDays === 'number' ? r.lateDays : 0;
      const absent = typeof r.absentDays === 'number' ? r.absentDays : 0;
      const out: Array<Record<string, any>> = [];
      for (let i = 0; i < Math.min(late, 31); i++) out.push({ id: `${r.id}-late-${i}`, employeeId: input.employeeId, date: `${r.month}-15`, status: 'late' });
      for (let i = 0; i < Math.min(absent, 31); i++) out.push({ id: `${r.id}-absent-${i}`, employeeId: input.employeeId, date: `${r.month}-16`, status: 'absent' });
      return out;
    });

  // ── risk-v2 — the per-frame canonical series over the window (§11) ──
  // ONE population pass; each window month becomes the END of its own
  // 3-month frame, assessed through the same engine the Risk Center
  // uses. It never fails the history view: an engine failure yields an
  // empty series, null classification facts and an explicit note —
  // never "no risk" and never a zero-filled count.
  let riskFrameByMonth = new Map<string, RiskAssessmentSummary>();
  let riskFacts: ReturnType<typeof buildRiskFrameFacts> | null = null;
  try {
    const scope = await assessScopeTrend({
      endMonths: windowMonths,
      now,
      onlyEmployeeIds: [input.employeeId],
      recordScope: new Set([input.employeeId]),
    });
    for (const frame of scope.frames) {
      const result = scope.assessmentFor(frame.monthKey, input.employeeId);
      if (result) riskFrameByMonth.set(frame.monthKey, summarizeAssessment(result.assessment));
    }
    riskFacts = buildRiskFrameFacts(windowMonths, riskFrameByMonth);
  } catch (error) {
    console.error('[employee-history] risk-v2 frame series unavailable:', error);
  }

  // ── Buckets + timeline + trend ──
  const buckets = buildBuckets(
    {
      followUps: ownFollowUps,
      observations: ownObservations,
      qualityDeductions,
      hrDeductions,
      complaints: ownComplaints,
      capaCases,
      kpiMonths,
      attendanceResults: attendanceResults.filter((r) => r && r.employeeId === input.employeeId),
      now,
      riskTables: { ...riskTables, attendance: attendanceAsFactorRecords },
      identity,
      // risk-v2 — the per-frame canonical series attached beside the
      // legacy aggregates (§11). Absent months = unavailable.
      riskFrameByMonth: riskFrameByMonth,
    },
    windowMonths,
    input.granularity,
  );

  const timeline = buildTimeline({
    followUps: ownFollowUps,
    observations: ownObservations,
    qualityDeductions,
    hrDeductions,
    complaints: ownComplaints,
    capaCases,
    kpiMonths,
  });

  const trend = buildHistoryTrend(buckets);

  const unattributed = [
    { collection: 'followUps', count: ownFollowUps.filter((f) => attributedMonthOf(f.date) === null).length },
    { collection: 'qualityObservations', count: ownObservations.filter((o) => attributedMonthOf(o.observationDate, o.month) === null).length },
    { collection: 'qualityDeductions', count: qualityDeductions.filter((d) => attributedMonthOf(d.date, d.month) === null).length },
  ].filter((x) => x.count > 0);

  const notes: string[] = [];
  if (!input.hrAuthorized) notes.push('خصومات الموارد البشرية مستبعدة — غير مصرح لك في هذا القسم.');
  if (!isFullHistory) notes.push(`النافذة محدودة بـ ${MAX_WINDOW_MONTHS} شهراً كحد أقصى لأغراض الأداء.`);
  if (coverage.monthsWithoutKpi.length > 0) notes.push(`${coverage.monthsWithoutKpi.length} شهراً بلا لقطة KPI مخزنة (شهور مفتوحة تاريخياً أو قبل تشغيل النظام) — قيمها غير متاحة ولا تعاد صياغتها.`);
  if (coverage.orgContextIsCurrentOnly) notes.push('السياق التنظيمي التاريخي غير متوفر بالكامل — القسم/الفريق الحالي هو المعروض، وما تحمله اللقطات المغلقة يُستخدم حيث يوجد.');
  if (!riskFacts) notes.push('السلسلة المنهجية للمخاطر (risk-v2) غير متاحة لهذه الفترة — العروض القديمة للخطر تظل كما هي.');

  return {
    datasetKind: 'EMPLOYEE_HISTORY_INTELLIGENCE',
    employeeId: input.employeeId,
    employeeName: String(employee.name ?? ''),
    employeeCode: typeof employee.code === 'string' && employee.code ? employee.code : null,
    department: labels?.department ?? (typeof employee.department === 'string' ? employee.department : null),
    team: labels?.team ?? null,
    position: typeof employee.position === 'string' ? employee.position : null,
    employmentStatus: typeof employee.status === 'string' ? employee.status : null,
    period: {
      fromMonth: startMonth,
      toMonth,
      granularity: input.granularity,
      isFullHistory,
    },
    coverage,
    buckets,
    trend,
    timeline,
    // risk-v2 frame series — null facts when the engine could not run.
    riskFrameSeries: riskFacts?.riskFrameSeries ?? [],
    riskClassificationLatest: riskFacts?.riskClassificationLatest ?? null,
    riskClassificationWorst: riskFacts?.riskClassificationWorst ?? null,
    riskNotAssessedMonths: riskFacts ? riskFacts.riskNotAssessedMonths : null,
    dataQuality: { unattributedRecords: unattributed, notes },
    generatedAt: now.toISOString(),
  };
}
