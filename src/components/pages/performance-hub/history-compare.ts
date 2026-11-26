// ══════════════════════════════════════════════════════════════
//  Employee History — two-period comparison (P1-F, pure)
//
//  Deterministic deltas between two buckets of the SAME
//  /api/employee-history dataset (same employee, same granularity —
//  comparable populations by construction). Discipline:
//    • absolute deltas only where BOTH sides carry a value;
//    • percentage only when the base is valid and non-zero;
//    • missing data on either side → "not comparable", NEVER zero;
//    • coverage mismatch is disclosed, not hidden;
//    • direction annotations (higher-better / lower-better) map the
//      raw delta to improvement/deterioration wording in the UI.
// ══════════════════════════════════════════════════════════════

export interface EmployeeHistoryResponse {
  employeeId: string;
  employeeName: string;
  department: string | null;
  period: { fromMonth: string | null; toMonth: string; granularity: string; isFullHistory: boolean };
  coverage: {
    firstRecordedDate: string | null;
    firstKpiMonth: string | null;
    reliabilityNote: string;
    emptyMonths: string[];
    monthsWithoutKpi: string[];
    orgContextIsCurrentOnly: boolean;
    windowMonths?: string[];
    perSource?: Array<{ source: string; firstDate: string | null; totalRecords: number; monthsWithData: string[] }>;
  };
  buckets: HistoryBucket[];
  trend: { direction: 'UP' | 'DOWN' | 'STABLE' | null; excludedBuckets: string[] };
  timeline?: Array<Record<string, unknown>>;
  dataQuality: { notes: string[] };
  generatedAt: string;
}

export interface HistoryBucket {
  key: string;
  months: string[];
  monthsWithData: number;
  coverage: 'complete' | 'partial' | 'none';
  kpi: { averageFrozenScore: number | null; averageWeightedTotal: number | null };
  risk: { averageScore: number | null; maxScore: number; finalLevel: string | null; monitoringGapMonths: number };
  monitoring: { total: number; active: number; terminal: number; overdueNow: number; recordIds?: string[]; recurringTypes?: Array<{ type: string; count: number }> };
  observations: { total: number; approved?: number; pending?: number; recordIds?: string[] };
  qualityDeductions: { total: number; totalDays: number; recordIds?: string[] };
  hrDeductions: { total: number; recordIds?: string[] };
  complaints: { total: number; open: number; recordIds?: string[] };
  capa: { total: number; active: number; overdue: number; recordIds?: string[] };
  attendance: { monthsWithResult: number; totalLateDays: number; totalAbsentDays: number; averageCompliance: number | null };
}

export interface HistoryComparisonRow {
  metric: string;
  aLabel: string;
  bLabel: string;
  a: string;
  b: string;
  delta: number | null;
  direction: 'higher-better' | 'lower-better' | null;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

/** Absolute delta + valid-denominator percentage (null when either side missing). */
function deltaCell(
  a: number | null,
  b: number | null,
): { a: string; b: string; delta: number | null; percent: string | null } {
  if (a === null || b === null) return { a: '—', b: '—', delta: null, percent: null };
  const d = round1(b - a);
  const percent = a !== 0 ? `${d > 0 ? '+' : ''}${round1((d / Math.abs(a)) * 100)}%` : null;
  return { a: String(a), b: String(b), delta: d, percent };
}

export function buildHistoryComparison(
  data: EmployeeHistoryResponse,
  keyA: string,
  keyB: string,
): { aLabel: string; bLabel: string; rows: HistoryComparisonRow[]; coverageNote: string | null } | null {
  const a = data.buckets.find((b) => b.key === keyA);
  const b = data.buckets.find((x) => x.key === keyB);
  if (!a || !b || keyA === keyB) return null;

  const rows: HistoryComparisonRow[] = [];
  const push = (
    metric: string,
    da: { a: string; b: string; delta: number | null; percent: string | null },
    direction: 'higher-better' | 'lower-better' | null,
  ) => {
    rows.push({
      metric,
      aLabel: keyA,
      bLabel: keyB,
      a: da.a,
      b: da.b,
      delta: da.delta,
      direction,
    });
    // Attach the percentage to the delta cell text in the UI layer —
    // here we keep rows numeric; the dialog/print render `+d (+p%)`.
    const last = rows[rows.length - 1] as HistoryComparisonRow & { percent?: string | null };
    last.percent = da.percent;
  };

  push('KPI — ' + 'متوسط الدرجة المجمدة', deltaCell(a.kpi.averageFrozenScore, b.kpi.averageFrozenScore), 'higher-better');
  push('المخاطر — متوسط الدرجة', deltaCell(a.risk.averageScore, b.risk.averageScore), 'lower-better');
  push('المتابعات — إجمالي', deltaCell(a.monitoring.total, b.monitoring.total), null);
  push('المتابعات — نشطة', deltaCell(a.monitoring.active, b.monitoring.active), 'lower-better');
  push('المتابعات — متأخرة الآن', deltaCell(a.monitoring.overdueNow, b.monitoring.overdueNow), 'lower-better');
  push('الملاحظات — إجمالي', deltaCell(a.observations.total, b.observations.total), null);
  push('خصومات الجودة — العدد', deltaCell(a.qualityDeductions.total, b.qualityDeductions.total), 'lower-better');
  push('خصومات الجودة — الأيام', deltaCell(a.qualityDeductions.totalDays, b.qualityDeductions.totalDays), 'lower-better');
  push('خصومات HR — العدد', deltaCell(a.hrDeductions.total, b.hrDeductions.total), 'lower-better');
  push('الشكاوى — إجمالي', deltaCell(a.complaints.total, b.complaints.total), 'lower-better');
  push('الشكاوى — مفتوحة', deltaCell(a.complaints.open, b.complaints.open), 'lower-better');
  push('CAPA — إجمالي', deltaCell(a.capa.total, b.capa.total), null);
  push('CAPA — متأخرة', deltaCell(a.capa.overdue, b.capa.overdue), 'lower-better');
  push('الحضور — أيام تأخير', deltaCell(a.attendance.totalLateDays, b.attendance.totalLateDays), 'lower-better');
  push('الحضور — أيام غياب', deltaCell(a.attendance.totalAbsentDays, b.attendance.totalAbsentDays), 'lower-better');
  push('الحضور — متوسط الالتزام', deltaCell(a.attendance.averageCompliance, b.attendance.averageCompliance), 'higher-better');

  // Coverage comparability disclosure — never hidden.
  let coverageNote: string | null = null;
  if (a.coverage !== b.coverage) {
    const labelOf = (c: 'complete' | 'partial' | 'none') =>
      c === 'complete' ? 'تغطية كاملة' : c === 'partial' ? 'تغطية جزئية' : 'بلا بيانات';
    coverageNote = `تنبيه قابلية المقارنة: تغطية ${keyA} (${labelOf(a.coverage)}) تختلف عن تغطية ${keyB} (${labelOf(b.coverage)}) — الفروق قد تعكس اختلاف التغطية الرصدية لا اختلاف الأداء.`;
  }
  if (a.months.length !== b.months.length) {
    coverageNote = `${coverageNote ?? ''} ${a.months.length} !== ${b.months.length} — عدد الأشهر في الفترتين يختلف (${a.months.length} مقابل ${b.months.length})؛ الدلتا للقيم المتوسطة فقط.`.trim();
  }

  return { aLabel: keyA, bLabel: keyB, rows, coverageNote };
}
