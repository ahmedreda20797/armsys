// ══════════════════════════════════════════════════════════════
//  Report Runner — Employee Performance History (Phase 3 §4.6)
//
//  One row per period bucket of ONE employee's FULL available
//  history (canonical KPI frozen-first, canonical month-attributed
//  risk, quality-monitoring counts, observations, deductions,
//  attendance context, per-bucket coverage). Consumes the SAME
//  service as /api/employee-history — the exported rows can never
//  disagree with the on-screen analysis (§22 screen/export parity).
//
//  The runner is scope-exempt BY CONSTRUCTION: the employee360 page
//  permission gates the report, and the service reads ONE employee
//  only (the route already enforced scope before reaching here —
//  the unified run route authorizes the page/action).
// ══════════════════════════════════════════════════════════════

import { buildEmployeeHistory } from '@/lib/employee-history';
import type { HistoryGranularity } from '@/lib/employee-history';
import { CLASSIFICATION_AR, STATUS_AR } from '@/lib/risk-assessment/labels';
import { followUpTypeLabel } from '@/lib/risk-assessment/presentation';
import { getSimpleListLabels } from '@/lib/master-data/simple-lists';
import type { ResolvedReportRequest } from '../scope';
import type { ReportRunnerContext } from '../registry';
import type { ReportDataModeInfo, ReportRunnerResult } from '../types';

/** One row per history bucket. */
export interface EmployeeHistoryReportRow {
  bucket: string;
  employeeName: string;
  department: string | null;
  kpiScore: number | null;
  kpiBasis: string;
  riskScore: number | null;
  riskLevel: string;
  /** risk-v2 (docs/RISK-METHODOLOGY.md §11) — the canonical frame assessment
   *  of the bucket's last month, carried BESIDE the legacy aggregates. The
   *  index is مؤشر الخطر (a matrix position) and is never averaged. */
  riskIndex: number | null;
  riskClassification: string;
  riskStatus: string;
  followUpsCount: number;
  observationsCount: number;
  deductionsCount: number;
  attendanceDays: number;
  capaCount: number;
  coverage: string;
  monthsWithData: number;
  monthsInBucket: number;
  recurringTypes: string;
  notes: string;
}

const GRANULARITIES: readonly HistoryGranularity[] = ['month', 'quarter', 'half', 'annual'];

export async function runEmployeePerformanceHistoryReport(
  resolved: ResolvedReportRequest,
  population?: ReportRunnerContext['population'],
): Promise<ReportRunnerResult<EmployeeHistoryReportRow>> {
  const employeeId = typeof resolved.filters.employeeId === 'string' ? resolved.filters.employeeId : '';
  if (!employeeId) {
    return {
      rows: [],
      summary: { buckets: 0, bucketsWithData: 0, totalMonitoringRecords: 0 },
      hasData: false,
      dataMode: { dataMode: 'hybrid', scopeLabel: resolved.period.label, source: 'monthSnapshots+live' },
    };
  }

  // §4E — the resolved population (lifecycle + eligibility gate, §1.3/
  // §1.2): a person outside the population for this period — archived
  // before it, not yet restored, or classified not-subject — yields NO
  // row, never a zero row. Historical periods still include anyone the
  // employment ledger employed in them.
  if (population && !population.eligibleIds.has(employeeId)) {
    return {
      rows: [],
      summary: { buckets: 0, bucketsWithData: 0, totalMonitoringRecords: 0 },
      hasData: false,
      dataMode: { dataMode: 'hybrid', scopeLabel: resolved.period.label, source: 'monthSnapshots+live' },
    };
  }

  const granularityParam = typeof resolved.filters.granularity === 'string' ? resolved.filters.granularity : 'month';
  const granularity = (GRANULARITIES as readonly string[]).includes(granularityParam)
    ? granularityParam as HistoryGranularity
    : 'month';

  // 'career' scope = full history; month-scoped kinds narrow the window.
  const monthKeys = resolved.period.monthKeys;
  const fromMonth = monthKeys && monthKeys.length > 0 ? [...monthKeys].sort()[0] : null;

  const [dataset, followUpTypeLabels] = await Promise.all([
    buildEmployeeHistory({
      employeeId,
      granularity,
      fromMonth,
      hrAuthorized: false, // HR counts stay excluded from the EXPORTED file (least privilege)
    }),
    // §1.4 — recurring follow-up types print by label (one cached read).
    getSimpleListLabels('followUpTypes').catch(() => undefined as unknown as Record<string, string>),
  ]);

  if (!dataset) {
    return {
      rows: [],
      summary: { buckets: 0, bucketsWithData: 0, totalMonitoringRecords: 0 },
      hasData: false,
      dataMode: { dataMode: 'hybrid', scopeLabel: resolved.period.label, source: 'monthSnapshots+live' },
    };
  }

  const rows: EmployeeHistoryReportRow[] = dataset.buckets.map((b) => ({
    bucket: b.key,
    employeeName: dataset.employeeName,
    department: dataset.department,
    kpiScore: b.kpi.averageFrozenScore,
    kpiBasis: b.kpi.months.some((m) => m.snapshotStatus === 'open') ? 'MTD/LIVE' : 'FINALIZED',
    riskScore: b.risk.averageScore,
    riskLevel: b.risk.finalLevel ?? '',
    riskIndex: b.risk.frameAssessment?.index ?? null,
    riskClassification: b.risk.frameAssessment?.classification
      ? CLASSIFICATION_AR[b.risk.frameAssessment.classification]
      : '',
    riskStatus: b.risk.frameAssessment ? STATUS_AR[b.risk.frameAssessment.status] : '',
    followUpsCount: b.monitoring.total,
    observationsCount: b.observations.total,
    deductionsCount: b.qualityDeductions.total,
    attendanceDays: b.attendance.totalLateDays + b.attendance.totalAbsentDays,
    capaCount: b.capa.total,
    coverage: b.coverage === 'complete' ? 'كاملة' : b.coverage === 'partial' ? 'جزئية' : 'لا بيانات',
    monthsWithData: b.monthsWithData,
    monthsInBucket: b.months.length,
    recurringTypes: b.monitoring.recurringTypes
      .map((r) => `${followUpTypeLabel(r.type, 'ar', { followUpTypeLabels })}×${r.count}`)
      .join(' · '),
    notes: b.risk.monitoringGapMonths > 0 ? `${b.risk.monitoringGapMonths} شهر بلا رصد` : '',
  }));

  const bucketsWithData = rows.filter((r) => r.coverage !== 'لا بيانات').length;
  const summary: Record<string, number> = {
    buckets: rows.length,
    bucketsWithData,
    totalMonitoringRecords: dataset.buckets.reduce((s, b) => s + b.monitoring.total, 0),
  };

  const dataMode: ReportDataModeInfo = {
    dataMode: 'hybrid',
    scopeLabel: resolved.period.label,
    source: 'monthSnapshots+followUps+qualityObservations',
  };
  return { rows, summary, hasData: rows.length > 0, dataMode };
}
