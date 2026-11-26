// ══════════════════════════════════════════════════════════════
//  Employee History — printable report adapter (P1-F)
//
//  Composes the A4 print model for the full-history dialog from the
//  SAME deterministic dataset the dialog renders (/api/employee-
//  history): coverage disclosure, bucket table, deterministic trend,
//  data-quality notes — plus an OPTIONAL two-period comparison
//  (absolute deltas only where BOTH sides carry values; missing data
//  is never zero-filled and incompatible coverage is disclosed).
//  §I18N-BOUNDARY — headings claimed UI; values render as stored.
// ══════════════════════════════════════════════════════════════

import type { PrintReportModel, PrintSection } from '@/components/print/print-report-store';
import type { Locale } from '@/lib/i18n/dictionary';
import type { EmployeeHistoryResponse } from './history-compare';

export interface HistoryComparisonRow {
  metric: string;
  aLabel: string;
  bLabel: string;
  /** Pre-formatted cell values ('—' when unavailable on either side). */
  a: string;
  b: string;
  /** Absolute delta when both sides numeric; null otherwise. */
  delta: number | null;
  /** Higher-is-better for KPI/attendance; lower-is-better for risk. */
  direction: 'higher-better' | 'lower-better' | null;
}

export function historyToPrintModel(input: {
  data: EmployeeHistoryResponse;
  locale: Locale;
  comparison?: {
    aLabel: string;
    bLabel: string;
    rows: HistoryComparisonRow[];
    coverageNote?: string;
  } | null;
}): PrintReportModel {
  const { data, locale, comparison } = input;
  const en = locale === 'en';
  const sections: PrintSection[] = [];

  // ── §4.3 coverage indicator (mandatory) ──
  sections.push({
    heading: en ? 'Historical Coverage' : 'التغطية التاريخية',
    paragraphs: [
      data.coverage.reliabilityNote,
      `${en ? 'Window' : 'النافذة'}: ${data.period.fromMonth ?? '—'} → ${data.period.toMonth} · ${en ? 'First operational record' : 'أول تسجيل تشغيلي'}: ${data.coverage.firstRecordedDate ?? '—'} · ${en ? 'First KPI snapshot' : 'أول لقطة KPI'}: ${data.coverage.firstKpiMonth ?? '—'}`,
      ...(data.coverage.monthsWithoutKpi.length > 0
        ? [`${en ? 'Months without a KPI snapshot (unavailable — never recomputed)' : 'أشهر بلا لقطة KPI (غير متاحة — لا تُعاد صياغتها)'}: ${data.coverage.monthsWithoutKpi.join(', ')}`]
        : []),
      ...(data.coverage.orgContextIsCurrentOnly
        ? [en
          ? 'Historical organizational context unavailable — only current (or snapshot-carried) data is used.'
          : 'السياق التنظيمي التاريخي غير متوفر — تُستخدم بيانات اليوم (أو ما تحمله اللقطات) فقط.']
        : []),
    ],
  });

  // ── Deterministic trend ──
  if (data.trend.direction) {
    const dir = { UP: en ? 'Improved' : 'تحسن', DOWN: en ? 'Declined' : 'تراجع', STABLE: en ? 'Stable' : 'مستقر' }[data.trend.direction];
    sections.push({
      heading: en ? 'KPI Trend' : 'اتجاه KPI',
      paragraphs: [
        `${en ? 'Direction across periods' : 'الاتجاه عبر الفترات'}: ${dir}`,
        ...(data.trend.excludedBuckets.length > 0
          ? [`${en ? 'Periods excluded for missing data' : 'فترات مستبعدة لنقص البيانات'}: ${data.trend.excludedBuckets.join(', ')}`]
          : []),
      ],
    });
  }

  // ── Bucket table ──
  sections.push({
    heading: en ? 'Performance by Period' : 'الأداء حسب الفترة',
    table: {
      columns: en
        ? ['Period', 'Coverage', 'KPI avg', 'Risk avg', 'Follow-ups', 'Observations', 'Quality ded.', 'HR ded.', 'Complaints', 'CAPA']
        : ['الفترة', 'التغطية', 'KPI', 'المخاطر', 'متابعات', 'ملاحظات', 'خصومات جودة', 'خصومات HR', 'شكاوى', 'CAPA'],
      rows: data.buckets.map((b) => [
        b.key,
        b.coverage === 'complete' ? (en ? 'full' : 'كاملة') : b.coverage === 'partial' ? (en ? 'partial' : 'جزئية') : (en ? 'none' : 'بلا بيانات'),
        b.kpi.averageFrozenScore === null ? '—' : b.kpi.averageFrozenScore,
        b.risk.averageScore === null ? '—' : b.risk.averageScore,
        b.monitoring.total,
        b.observations.total,
        b.qualityDeductions.total,
        b.hrDeductions.total,
        b.complaints.total,
        b.capa.total,
      ]),
      ltrColumns: [0],
    },
  });

  // ── P1-F comparison (absolute deltas, honest about missing sides) ──
  if (comparison) {
    sections.push({
      heading: `${en ? 'Period Comparison' : 'مقارنة الفترتين'}: ${comparison.aLabel} ← ${comparison.bLabel}`,
      paragraphs: comparison.coverageNote ? [comparison.coverageNote] : undefined,
      table: {
        columns: en ? ['Metric', comparison.aLabel, comparison.bLabel, 'Change'] : ['المؤشر', comparison.aLabel, comparison.bLabel, 'التغير'],
        rows: comparison.rows.map((r) => [
          r.metric,
          r.a,
          r.b,
          r.delta === null
            ? (en ? 'not comparable (missing data)' : 'غير قابل للمقارنة (بيانات ناقصة)')
            : `${r.delta > 0 ? '+' : ''}${r.delta}`,
        ]),
      },
    });
  }

  // ── Disclosed limitations ──
  if (data.dataQuality.notes.length > 0) {
    sections.push({
      heading: en ? 'Data Quality and Limitations' : 'جودة البيانات والقيود',
      paragraphs: data.dataQuality.notes.map((n) => `• ${n}`),
    });
  }

  return {
    title: en ? 'Employee Full Performance History' : 'التاريخ الكامل للأداء',
    identity: {
      name: data.employeeName,
      department: data.department ?? null,
    },
    period: `${data.period.fromMonth ?? '—'} → ${data.period.toMonth}`,
    stats: [
      { label: en ? 'Window months' : 'أشهر النافذة', value: data.coverage.windowMonths?.length ?? data.buckets.reduce((s, b) => s + b.months.length, 0) },
      { label: en ? 'Periods' : 'الفترات', value: data.buckets.length },
      { label: en ? 'Gap months' : 'أشهر بلا رصد', value: data.coverage.emptyMonths.length },
    ],
    sections,
    footerNote: en
      ? 'Deterministic values, frozen snapshots first — historically open months show as unavailable and are never recomputed.'
      : 'قيم حتمية من اللقطات المجمدة أولاً — الأشهر المفتوحة التاريخية تظهر كغير متاحة ولا تُعاد حسابها.',
  };
}
