// ══════════════════════════════════════════════════════════════
//  Employee Risk Report — print model adapter (P1-E)
//
//  Composes the printable A4 model for ONE employee's operational
//  risk from the SAME canonical sources the on-screen dialog renders:
//    • score/level/breakdown — the Risk Center's canonical result
//      (computeRisk verbatim — no recomputation here);
//    • factors + source records + monitoring coverage —
//      /api/risk-center/trace (P1-E items 3, 4, 8);
//    • historical monthly trend — /api/risk-center/trend (item 5)
//      with gap-month disclosure (reduced monitoring is NEVER an
//      improvement claim);
//    • recommendations — the server's rule-generated list VERBATIM
//      (item 10: no invented recommendations);
//    • CAPA context — the trace's corrective-action rows (item 9).
//  §I18N-BOUNDARY — headings/labels are claimed UI; identity fields,
//  record subjects and values render exactly as provided.
// ══════════════════════════════════════════════════════════════

import type { PrintReportModel, PrintSection } from '@/components/print/print-report-store';
import type { Locale } from '@/lib/i18n/dictionary';

/** The Risk Center page's employee row (canonical result + org context). */
export interface RiskEmployeePrintSource {
  employeeId: string;
  employeeName: string;
  department: string;
  position: string;
  riskScore: number;
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  breakdown: Record<string, { count: number; points: number }>;
  openCases: number;
  lastActivity: string;
  recommendations: string[];
}

/** /api/risk-center/trace payload (the parts the report renders). */
export interface RiskTracePrintSource {
  basisLabel?: string;
  risk?: { score: number; level: string; breakdown: Record<string, { count: number; points: number }> } | null;
  factorRecords?: Record<string, string[]> | null;
  records?: {
    followUps?: Array<{ id: string; date: string | null; subject: string; typeLabel: string; status: string | null; priorityLevel: string | null }>;
    capaCases?: Array<{ id: string; title: string; status: string | null; priority: string | null; correctiveDueDate: string | null; correctiveActionOwner: string | null }>;
  };
  monitoringCoverage?: { followUpsRecorded: number; monitoredEmployees: number } | null;
}

/** /api/risk-center/trend per-employee series (the parts rendered). */
export interface RiskTrendPrintSource {
  months?: string[];
  series?: Array<{
    monthKey: string;
    averageScore: number | null;
    maxScore: number;
    monitoringGap: boolean;
    sourceCounts: { followUps: number };
  }>;
}

const FACTOR_AR: Record<string, string> = {
  delay: 'تأخيرات',
  absence: 'غيابات',
  quality: 'مشاكل جودة',
  hr: 'خصومات موارد بشرية',
  openFollowUp: 'متابعات مفتوحة',
  highPriorityFollowUp: 'متابعات عالية الأولوية',
  criticalFollowUp: 'متابعات حرجة',
  complaint: 'شكاوى عملاء',
  repeatedIssue: 'مشاكل متكررة',
  openCapa: 'كابا مفتوحة',
  overdueCapa: 'كابا متأخرة',
  criticalCapa: 'كابا حرجة',
  reopenedCapa: 'كابا معاد فتحها',
};

const LEVEL_AR: Record<string, string> = {
  low: 'منخفض',
  medium: 'متوسط',
  high: 'مرتفع',
  critical: 'حرج',
};

const FACTOR_ORDER = [
  'criticalFollowUp', 'highPriorityFollowUp', 'openFollowUp', 'repeatedIssue',
  'delay', 'absence', 'quality', 'hr', 'complaint',
  'overdueCapa', 'criticalCapa', 'reopenedCapa', 'openCapa',
] as const;

function dash(v: unknown): string {
  return v === null || v === undefined || v === '' ? '—' : String(v);
}

/** Deterministic monitoring-coverage warning (same wording doctrine as
 *  the on-screen dialog): gaps are stated, never read as improvement. */
function coverageParagraphs(trend: RiskTrendPrintSource | null): string[] {
  const out: string[] = [];
  const gapMonths = trend?.series?.filter((m) => m.monitoringGap) ?? [];
  if (gapMonths.length > 0) {
    out.push(
      `تنبيه تغطية: ${gapMonths.length} من أشهر النافذة بدون أي متابعات جودة مسجلة (${gapMonths.map((m) => m.monthKey).join('، ')}) — انخفاض الخطر فيها قد يعني انخفاض التغطية الرصدية وليس تحسناً فعلياً.`,
    );
  }
  return out;
}

export function riskEmployeeToPrintModel(input: {
  employee: RiskEmployeePrintSource;
  trace: RiskTracePrintSource | null;
  trend: RiskTrendPrintSource | null;
  locale: Locale;
  periodLabel?: string;
}): PrintReportModel {
  const { employee, trace, trend, locale } = input;
  const en = locale === 'en';
  const sections: PrintSection[] = [];

  // ── 2) Current canonical risk ──
  sections.push({
    heading: en ? 'Current Operational Risk' : 'الخطر التشغيلي الحالي',
    stats: [
      { label: en ? 'Risk score' : 'درجة الخطر', value: employee.riskScore },
      { label: en ? 'Level' : 'المستوى', value: LEVEL_AR[employee.riskLevel] ?? employee.riskLevel },
      { label: en ? 'Open cases' : 'الحالات المفتوحة', value: employee.openCases },
      { label: en ? 'Last activity' : 'آخر نشاط', value: dash(employee.lastActivity || '—') },
    ],
  });

  // ── 3) Factors and their contribution ──
  const factorRows = FACTOR_ORDER
    .filter((k) => (employee.breakdown[k]?.count ?? 0) > 0)
    .map((k) => [
      FACTOR_AR[k] ?? k,
      employee.breakdown[k].count,
      employee.breakdown[k].points,
      (trace?.factorRecords?.[k] ?? []).slice(0, 8).join(' · ') || '—',
    ]);
  sections.push({
    heading: en ? 'Risk Factors and Contribution' : 'عوامل الخطر ومساهمتها',
    paragraphs: trace?.basisLabel ? [trace.basisLabel] : undefined,
    table: {
      columns: en ? ['Factor', 'Count', 'Points', 'Source record ids'] : ['العامل', 'العدد', 'النقاط', 'معرفات السجلات المصدرية'],
      rows: factorRows.length > 0 ? factorRows : [[en ? 'No recorded risk factors' : 'لا توجد عوامل خطر مسجلة', '—', '—', '—']],
      ltrColumns: [3],
    },
  });

  // ── 4) Source follow-up records (traceable) ──
  const fuRows = (trace?.records?.followUps ?? []).map((f) => [
    dash(f.date),
    f.typeLabel || '—',
    f.subject || '—',
    dash(f.status),
    dash(f.priorityLevel),
  ]);
  if (fuRows.length > 0) {
    sections.push({
      heading: en ? 'Source Monitoring Records' : 'سجلات الرصد المصدرية',
      table: {
        columns: en ? ['Date', 'Category', 'Subject', 'Status', 'Priority'] : ['التاريخ', 'التصنيف', 'الموضوع', 'الحالة', 'الأولوية'],
        rows: fuRows,
        ltrColumns: [0],
      },
    });
  }

  // ── 9) Corrective-action context ──
  const capaRows = (trace?.records?.capaCases ?? []).map((c) => [
    c.title || c.id,
    dash(c.status),
    dash(c.priority),
    dash(c.correctiveDueDate),
    dash(c.correctiveActionOwner),
  ]);
  if (capaRows.length > 0) {
    sections.push({
      heading: en ? 'Corrective Actions (CAPA) Context' : 'الإجراءات التصحيحية (كابا)',
      table: {
        columns: en ? ['Case', 'Status', 'Priority', 'Due date', 'Owner'] : ['الحالة', 'الوضع', 'الأولوية', 'تاريخ الاستحقاق', 'المسؤول'],
        rows: capaRows,
      },
    });
  }

  // ── 5) Historical trend + 8) coverage disclosure ──
  if (trend?.series?.length) {
    sections.push({
      heading: en ? 'Historical Risk Trend (month-attributed, canonical)' : 'الاتجاه التاريخي للخطر (شهري — المحرك المعتمد)',
      table: {
        columns: en ? ['Month', 'Average score', 'Max score', 'Monitoring records', 'Coverage note'] : ['الشهر', 'متوسط الدرجة', 'أعلى درجة', 'سجلات الرصد', 'ملاحظة التغطية'],
        rows: trend.series.map((m) => [
          m.monthKey,
          m.averageScore === null ? (en ? 'unavailable' : 'غير متاحة') : m.averageScore,
          m.maxScore,
          m.sourceCounts.followUps,
          m.monitoringGap ? (en ? 'monitoring gap' : 'شهر بدون رصد') : '—',
        ]),
        ltrColumns: [0],
      },
      paragraphs: coverageParagraphs(trend),
    });
  }

  // ── 10) Recommendations — the server's rule-generated list verbatim ──
  if (employee.recommendations.length > 0) {
    sections.push({
      heading: en ? 'Suggested Actions (rule-generated)' : 'إجراءات مقترحة (مولّدة بالقواعد)',
      paragraphs: employee.recommendations.map((r) => `• ${r}`),
    });
  }

  // ── Traceability / limitation footer paragraph ──
  const limitation = en
    ? 'Values are canonical engine output verbatim; source record ids are listed for every factor. Missing data is disclosed, never zero-filled.'
    : 'القيم ناتج المحرك المعتمد حرفياً؛ معرفات السجلات المصدرية مذكورة لكل عامل. البيانات الناقصة تُفصح عنها ولا تُعوَّض بصفر.';

  return {
    title: en ? 'Employee Operational Risk Report' : 'تقرير المخاطر التشغيلية للموظف',
    identity: {
      name: employee.employeeName,
      department: employee.department || null,
      position: employee.position || null,
    },
    period: input.periodLabel,
    stats: [
      { label: en ? 'Risk score' : 'درجة الخطر', value: employee.riskScore, hint: LEVEL_AR[employee.riskLevel] ?? employee.riskLevel },
      { label: en ? 'Open cases' : 'حالات مفتوحة', value: employee.openCases },
      { label: en ? 'Monitored (period)' : 'رصد الفترة', value: trace?.monitoringCoverage ? `${trace.monitoringCoverage.followUpsRecorded}/${trace.monitoringCoverage.monitoredEmployees}` : '—' },
    ],
    sections,
    footerNote: limitation,
  };
}
