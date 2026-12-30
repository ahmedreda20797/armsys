'use client';

// ══════════════════════════════════════════════════════════════
//  FollowUpsReportWorkspace — the Daily Follow-up reporting workspace
//  (Reports UX redesign task)
//
//  Replaces the small generic report dialog with a dedicated,
//  full-viewport reporting surface built on the SAME unified reporting
//  architecture (registry definitions + runners + run envelope +
//  per-user persisted filters + excel/print infrastructure):
//
//    • Workspace sizing — 96vw × 94vh (capped for very large screens),
//      full-screen on mobile; header + mode navigation stay fixed;
//      ONLY the content region scrolls.
//    • THREE genuinely different modes:
//        تفصيلي      — ONE card per follow-up RECORD (identity, problem
//                      description, observations, resolution, risk).
//                      No horizontal scrolling: fields flow as wrapped
//                      blocks, long text gets full-width rows.
//        مجمّع حسب الموظف — ONE row per EMPLOYEE (comparison table:
//                      counts, main categories, recurrence, resolution,
//                      canonical risk) + expandable per-employee record
//                      details (fetched per-employee, server-filtered).
//        نشاط الرصد   — monitoring-PROCESS analytics (actor workload,
//                      coverage, activity series, recurring patterns) —
//                      explicitly NOT employee problem performance.
//    • Print lifecycle — clicking Print captures the CURRENT mode's
//      document model, closes THIS dialog first, then opens the shared
//      print preview: the interactive dialog can never sit behind the
//      print interface.
//    • Excel — per-mode export through the run route (mode-correct
//      rows and columns by reportId).
//
//  Data integrity: all numbers come from the runners (server-built,
//  scope-authorized); risk is ONLY the canonical computeRisk with the
//  scope note surfaced; resolution time is the canonical closedAt −
//  createdAt gates; labels resolve through master data. No client-side
//  full-table loading beyond the run route's existing period-bounded
//  response; the detailed mode paginates that response for reading.
// ══════════════════════════════════════════════════════════════

import React, { useMemo, useState } from 'react';
import { BarChart3, ChevronDown, ChevronLeft, FileSpreadsheet, Loader2, Printer, RotateCcw, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { EmployeeSearchInput } from '@/components/shared/EmployeeSearchInput';
import { DataPaginationBar, type PageSizeOption } from '@/components/shared/DataPaginationBar';
import { ReportSummaryCards } from '@/components/shared/reports/ReportView';
import { FollowUpsAnalyticsSections } from '@/components/shared/reports/FollowUpsAnalyticsSections';
import {
  buildRunRequest, defaultReportFilterValues, filterAllowed,
  type ReportFilterValues,
} from '@/components/shared/reports/report-request';
import { useReportDefinition, useReportFilterOptions, useReportRun } from '@/hooks/use-report-queries';
import { usePageState } from '@/hooks/use-page-state';
import { usePaginationState } from '@/hooks/use-pagination-state';
import { useEmployees } from '@/hooks/use-queries';
import { authFetch } from '@/lib/api-fetch';
import { generateMonthOptions } from '@/lib/date-utils';
import { useLanguage } from '@/lib/i18n/language-context';
import { T } from '@/lib/i18n/T';
import { translateUIText } from '@/lib/i18n/ui-text';
import { formatDateTime, formatInteger, formatNumber } from '@/lib/i18n/format';
import { openPrintReport } from '@/components/print/print-report-store';
import type { PrintReportIdentity } from '@/components/print/print-report-store';
import { fileNameFromDisposition } from '@/lib/reports/identity';
import type {
  FollowUpEmployeeReportRow,
  FollowUpReportRow,
  FollowUpsReportAnalytics,
} from '@/lib/reports/runners/follow-ups';
import type { ReportColumnSpec } from '@/lib/reports/types';

type Row = Record<string, unknown>;
type ReportMode = 'flat' | 'employee' | 'monitoring';

const MODES: Array<{ key: ReportMode; label: string }> = [
  { key: 'flat', label: 'تفصيلي — سجل بسجل' },
  { key: 'employee', label: 'مجمّع حسب الموظف' },
  { key: 'monitoring', label: 'نشاط الرصد' },
];

const REPORT_IDS: Record<ReportMode, string> = {
  flat: 'follow-ups',
  employee: 'follow-ups-employee',
  monitoring: 'follow-ups-monitoring',
};

const DETAILED_PAGE_SIZE_OPTIONS: PageSizeOption[] = [20, 50, 'all'];

/** Section heading primitive — consistent hierarchy inside the workspace. */
function SectionHeading({ children }: { children: string }) {
  return (
    <h3 className="text-sm font-bold text-slate-200 border-b border-slate-700/50 pb-1.5 print:text-slate-800 print:border-slate-300">
      <T>{children}</T>
    </h3>
  );
}

/** Risk chip — score + Arabic level (canonical vocabulary). */
function RiskChip({ score, level, locale }: { score: number; level: string; locale: 'ar' | 'en' }) {
  const tone = /حرج/.test(level) ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
    : /مرتفع/.test(level) ? 'border-orange-500/30 bg-orange-500/10 text-orange-300'
    : /متوسط/.test(level) ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
    : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300';
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold tabular-nums ${tone}`}>
      {formatNumber(score, { locale })} · {level}
    </span>
  );
}

/** One follow-up RECORD card — the detailed mode's unit. Full-width
    wrapped text blocks; nothing requires horizontal scrolling. */
function FollowUpRecordCard({ row, locale, compact = false }: { row: FollowUpReportRow; locale: 'ar' | 'en'; compact?: boolean }) {
  return (
    <div
      className={`rounded-xl border border-slate-700/50 bg-slate-900/40 px-4 py-3 space-y-2 break-inside-avoid print:border-slate-300 print:break-inside-avoid ${compact ? '' : ''}`}
      data-record-id={row.id}
    >
      {/* Identity */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-[11px] text-slate-400 tabular-nums" data-i18n="false">{row.date}</span>
        <span className="text-sm font-bold text-slate-100">{row.employeeName}</span>
        {row.department && <span className="text-[11px] text-slate-500">{row.department}</span>}
        {row.team && <span className="text-[11px] text-slate-500">· {row.team}</span>}
        <span className="ms-auto inline-flex items-center gap-1.5">
          <span className="px-2 py-0.5 rounded-md border border-brand-500/25 bg-brand-500/10 text-brand-300 text-[10px] font-semibold">
            {row.type}
          </span>
          <span className="px-2 py-0.5 rounded-md border border-slate-600/40 text-slate-400 text-[10px]">
            {row.priority}
          </span>
        </span>
      </div>

      {/* Problem */}
      <div className="space-y-1">
        <p className="text-xs font-semibold text-slate-200">{row.subject}</p>
        {row.description && (
          <p className="text-xs text-slate-300 leading-relaxed whitespace-pre-line">{row.description}</p>
        )}
        {row.observations && (
          <p className="text-[11px] text-slate-400 leading-relaxed whitespace-pre-line border-s border-slate-700/60 ps-3">
            {row.observations}
          </p>
        )}
      </div>

      {/* Resolution + risk context */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-1 border-t border-slate-800/60 print:border-slate-200">
        <span className="inline-flex items-center gap-1.5 text-[11px]">
          <span className="text-slate-500"><T>مدة الحل:</T></span>
          <span className={`font-semibold tabular-nums ${row.resolutionDays === null ? 'text-slate-500' : 'text-emerald-300'}`}>
            {row.resolutionLabel}
          </span>
        </span>
        <RiskChip score={row.riskScore} level={row.riskLevel} locale={locale} />
        <span className="text-[10px] text-slate-600 ms-auto"><T>مخاطر المتابعات — نطاق التقرير</T></span>
      </div>
    </div>
  );
}

/** Detailed mode — paginated record cards (no horizontal scrolling). */
function DetailedRecordsSection({
  rows, analytics, revalidating,
}: {
  rows: FollowUpReportRow[];
  analytics: FollowUpsReportAnalytics;
  revalidating: boolean;
}) {
  const { locale } = useLanguage();
  const { page, pageSize: pageSizeChoice, setPage, setPageSize } = usePaginationState({ defaultPageSize: 20 });

  const effectivePageSize = pageSizeChoice === 'all' ? Math.max(1, rows.length) : pageSizeChoice;
  const totalPages = Math.max(1, Math.ceil(rows.length / effectivePageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = pageSizeChoice === 'all'
    ? rows
    : rows.slice((safePage - 1) * effectivePageSize, safePage * effectivePageSize);

  if (rows.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-700/60 py-10 text-center text-sm text-slate-400">
        <T>لا توجد سجلات مطابقة للفلاتر المحددة</T>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="text-[11px] text-slate-500 flex items-center gap-2">
        <T>عدد السجلات: </T>
        <span className="tabular-nums">{formatNumber(rows.length, { locale })}</span>
        <span>·</span>
        <T>قابلة لقياس الحل:</T>
        <span className="tabular-nums">{formatNumber(analytics.executive.measurableResolutionPct, { locale })}%</span>
        {revalidating && <Loader2 className="size-3 animate-spin" aria-hidden="true" />}
      </div>
      <div className="space-y-3">
        {pageRows.map((row) => <FollowUpRecordCard key={row.id} row={row} locale={locale} />)}
      </div>
      <DataPaginationBar
        page={safePage}
        totalPages={totalPages}
        total={rows.length}
        pageSize={effectivePageSize}
        pageSizeChoice={pageSizeChoice}
        pageSizeOptions={DETAILED_PAGE_SIZE_OPTIONS}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        loading={revalidating}
      />
    </div>
  );
}

/** Aggregated mode — expandable employee row: fetches THAT employee's
    records through the flat report run (server-filtered, scoped). */
function EmployeeRecordsExpansion({
  employeeId, baseRequest, locale,
}: {
  employeeId: string;
  baseRequest: Record<string, unknown> | null;
  locale: 'ar' | 'en';
}) {
  const request = useMemo(
    () => (baseRequest ? { ...baseRequest, employeeId } as Record<string, unknown> : null),
    [baseRequest, employeeId],
  );
  const run = useReportRun<FollowUpReportRow>('follow-ups', request as never, !!request);

  if (!request || run.isLoading) {
    return (
      <div className="py-3 flex justify-center">
        <Loader2 className="size-4 animate-spin text-slate-500" />
      </div>
    );
  }
  if (run.isError || !run.data?.rows?.length) {
    return <p className="py-2 text-xs text-slate-500 text-center"><T>لا توجد سجلات لهذا الموظف ضمن النطاق.</T></p>;
  }
  return (
    <div className="space-y-2 py-2">
      {run.data.rows.map((row) => <FollowUpRecordCard key={row.id} row={row} locale={locale} compact />)}
    </div>
  );
}

/** Aggregated mode — the employee comparison table with expandable rows. */
function EmployeeComparisonSection({
  rows, baseRequest, locale,
}: {
  rows: FollowUpEmployeeReportRow[];
  baseRequest: Record<string, unknown> | null;
  locale: 'ar' | 'en';
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  return (
    <div className="rounded-xl border border-slate-700/50 overflow-hidden print:border-slate-300">
      <table className="w-full text-xs">
        <thead>
          <tr className="bg-slate-900/60 print:bg-slate-100">
            <th className="w-8" />
            <th className="text-right px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>الموظف</T></th>
            <th className="text-right px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>القسم</T></th>
            <th className="text-center px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>السجلات</T></th>
            <th className="text-right px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>أبرز الفئات</T></th>
            <th className="text-center px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>تكرار</T></th>
            <th className="text-center px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>مقيسة الحل</T></th>
            <th className="text-center px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>متوسط الحل (يوم)</T></th>
            <th className="text-center px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>المخاطر</T></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((g) => (
            <React.Fragment key={g.employeeId}>
              <tr
                className={`border-t border-slate-800/60 print:border-slate-200 cursor-pointer hover:bg-slate-800/40 print:hover:bg-transparent ${expandedId === g.employeeId ? 'bg-slate-800/30' : ''}`}
                onClick={() => setExpandedId(expandedId === g.employeeId ? null : g.employeeId)}
                aria-expanded={expandedId === g.employeeId}
              >
                <td className="px-1 py-2 text-center">
                  <ChevronDown
                    className={`size-3.5 text-slate-500 transition-transform inline-block ${expandedId === g.employeeId ? 'rotate-180' : ''}`}
                    aria-hidden="true"
                  />
                </td>
                <td className="px-3 py-2 text-slate-100 font-semibold whitespace-nowrap">{g.employeeName}</td>
                <td className="px-3 py-2 text-slate-400 whitespace-nowrap">{g.department || '—'}</td>
                <td className="px-3 py-2 text-center text-slate-200 tabular-nums">{formatNumber(g.followUpCount, { locale })}</td>
                <td className="px-3 py-2 text-slate-400 whitespace-pre-line leading-snug">{g.mainCategories || '—'}</td>
                <td className="px-3 py-2 text-center tabular-nums">
                  <span className={g.repeatedIssues > 0 ? 'text-amber-300 font-semibold' : 'text-slate-500'}>
                    {formatNumber(g.repeatedIssues, { locale })}
                  </span>
                </td>
                <td className="px-3 py-2 text-center text-slate-300 tabular-nums">{formatNumber(g.measurableResolutions, { locale })}</td>
                <td className="px-3 py-2 text-center text-slate-300 tabular-nums">
                  {g.avgResolutionDays === null ? '—' : formatNumber(g.avgResolutionDays, { locale })}
                </td>
                <td className="px-3 py-2 text-center"><RiskChip score={g.riskScore} level={g.riskLevel} locale={locale} /></td>
              </tr>
              {expandedId === g.employeeId && (
                <tr className="border-t border-slate-800/40 print:border-slate-200">
                  <td colSpan={9} className="bg-slate-950/40 px-4 py-2 print:bg-slate-50">
                    <EmployeeRecordsExpansion employeeId={g.employeeId} baseRequest={baseRequest} locale={locale} />
                  </td>
                </tr>
              )}
            </React.Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Risk distribution tally — presentation-level counts of the canonical
    per-employee levels (no second formula). */
function RiskDistributionSection({
  rows, locale,
}: {
  rows: FollowUpEmployeeReportRow[];
  locale: 'ar' | 'en';
}) {
  const counts: Record<string, number> = {};
  for (const g of rows) counts[g.riskLevel] = (counts[g.riskLevel] ?? 0) + 1;
  const order = ['حرج', 'مرتفع', 'متوسط', 'منخفض'];
  const total = rows.length || 1;
  const tone: Record<string, string> = {
    حرج: 'bg-rose-500/70',
    مرتفع: 'bg-orange-500/70',
    متوسط: 'bg-amber-500/70',
    منخفض: 'bg-emerald-500/70',
  };
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
      {order.map((level) => (
        <div key={level} className="rounded-xl border border-slate-700/50 bg-slate-900/40 px-3 py-2.5 print:border-slate-300">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-slate-400"><T>{level}</T></span>
            <span className="text-sm font-bold text-slate-100 tabular-nums">{formatNumber(counts[level] ?? 0, { locale })}</span>
          </div>
          <div className="mt-1.5 h-1.5 rounded-full bg-slate-800/80">
            <div className={`h-full rounded-full ${tone[level] ?? 'bg-slate-500'}`} style={{ width: `${Math.round(((counts[level] ?? 0) / total) * 100)}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function FollowUpsReportWorkspace({ onClose }: { onClose: () => void }) {
  const { locale } = useLanguage();
  const qcLocale = locale;
  const [mode, setMode] = usePageState<ReportMode>({
    page: 'followUps',
    slot: 'reportMode',
    version: 1,
    initial: () => 'flat',
    validate: (raw) => (raw === 'flat' || raw === 'employee' || raw === 'monitoring' ? raw : null),
  });

  const months = useMemo(() => generateMonthOptions('YYYY-MM'), []);
  const currentMonth = months[0];
  const { data: employees } = useEmployees();
  const { data: filterOptions } = useReportFilterOptions();

  // ── Definitions + persisted filter stores (SAME slots the previous
  //    ReportView instances used — existing user filters survive). ──
  const flatDef = useReportDefinition(REPORT_IDS.flat);
  const employeeDef = useReportDefinition(REPORT_IDS.employee);
  const monitoringDef = useReportDefinition(REPORT_IDS.monitoring);

  const [flatFilters, setFlatFilters, resetFlatFilters] = usePageState<ReportFilterValues>({
    page: REPORT_IDS.flat, slot: 'filters', version: 1,
    initial: () => defaultReportFilterValues(currentMonth),
  });
  const [employeeFilters, setEmployeeFilters, resetEmployeeFilters] = usePageState<ReportFilterValues>({
    page: REPORT_IDS.employee, slot: 'filters', version: 1,
    initial: () => defaultReportFilterValues(currentMonth),
  });
  const [monitoringFilters, setMonitoringFilters, resetMonitoringFilters] = usePageState<ReportFilterValues>({
    page: REPORT_IDS.monitoring, slot: 'filters', version: 1,
    initial: () => defaultReportFilterValues(currentMonth),
  });

  const definition = mode === 'flat' ? flatDef.definition : mode === 'employee' ? employeeDef.definition : monitoringDef.definition;
  const filters = mode === 'flat' ? flatFilters : mode === 'employee' ? employeeFilters : monitoringFilters;
  const setFilters = (patch: Partial<ReportFilterValues>) => {
    if (mode === 'flat') setFlatFilters((prev) => ({ ...prev, ...patch }));
    else if (mode === 'employee') setEmployeeFilters((prev) => ({ ...prev, ...patch }));
    else setMonitoringFilters((prev) => ({ ...prev, ...patch }));
  };
  const resetFilters = () => {
    if (mode === 'flat') resetFlatFilters();
    else if (mode === 'employee') resetEmployeeFilters();
    else resetMonitoringFilters();
  };

  const flatRequest = useMemo(() => (flatDef.definition ? buildRunRequest(flatDef.definition, flatFilters) : null), [flatDef.definition, flatFilters]);
  const employeeRequest = useMemo(() => (employeeDef.definition ? buildRunRequest(employeeDef.definition, employeeFilters) : null), [employeeDef.definition, employeeFilters]);
  const monitoringRequest = useMemo(() => (monitoringDef.definition ? buildRunRequest(monitoringDef.definition, monitoringFilters) : null), [monitoringDef.definition, monitoringFilters]);

  const flatRun = useReportRun<FollowUpReportRow>(REPORT_IDS.flat, flatRequest ?? { reportId: REPORT_IDS.flat }, !!flatDef.definition && mode === 'flat');
  const employeeRun = useReportRun<FollowUpEmployeeReportRow>(REPORT_IDS.employee, employeeRequest ?? { reportId: REPORT_IDS.employee }, !!employeeDef.definition && mode === 'employee');
  const monitoringRun = useReportRun<Row>(REPORT_IDS.monitoring, monitoringRequest ?? { reportId: REPORT_IDS.monitoring }, !!monitoringDef.definition && mode === 'monitoring');

  const activeDefinition = definition;
  const activeRun = mode === 'flat' ? flatRun : mode === 'employee' ? employeeRun : monitoringRun;
  const activeRequest = mode === 'flat' ? flatRequest : mode === 'employee' ? employeeRequest : monitoringRequest;
  const response = activeRun.data;
  const analytics = response?.analytics as never as
    | FollowUpsReportAnalytics
    | undefined;

  const canExport = !!activeDefinition && 'canExport' in activeDefinition ? Boolean((activeDefinition as { canExport?: boolean }).canExport) : false;
  const [exporting, setExporting] = useState(false);

  const handleExport = async () => {
    if (!activeRequest || exporting) return;
    setExporting(true);
    try {
      const res = await authFetch('/api/reports/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...activeRequest, format: 'excel' }),
      });
      if (res.ok) {
        const blob = await res.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        // §REPORT-IDENTITY (Part 7.1) — the server's descriptive
        // Arabic filename (RFC 5987) is authoritative.
        a.download = fileNameFromDisposition(res.headers.get('Content-Disposition'))
          ?? `${activeDefinition?.name ?? 'report'}.xlsx`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
      }
    } finally {
      setExporting(false);
    }
  };

  // ── §PRINT-LIFECYCLE — build the CURRENT mode's document model, close
  //    THIS dialog first, then open the shared print preview. The
  //    interactive dialog can never sit behind the print interface, and
  //    closing the preview returns a clean app (filters + mode persist).
  const handlePrint = () => {
    if (!response?.rows?.length) return;
    const model = buildPrintModelForMode(mode, {
      definition: activeDefinition,
      response: response as never,
      analytics,
      locale,
    });
    if (!model) return;
    onClose();
    openPrintReport(model as never);
  };

  const loadingDef = flatDef.isLoading || employeeDef.isLoading || monitoringDef.isLoading;

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent
        // §WORKSPACE-SIZING — the critical dimensions are INLINE STYLES,
        // not utility classes: they can never be dropped by a class-merge
        // conflict, a purge miss, or an HMR half-state (the reported bug:
        // the dialog rendered as a narrow center column with the page
        // visible around it and its content overflowing the viewport).
        // · width  = 96vw, capped at 1920px on very large displays;
        // · height = 94vh, capped at 1200px so the app chrome stays
        //   visible on tall screens;
        // · small screens go fully fluid via the scoped media query.
        style={{
          width: '96vw',
          maxWidth: '1920px',
          height: '94vh',
          maxHeight: 'min(94vh, 1200px)',
        }}
        className="fixed flex flex-col gap-0 p-0 overflow-hidden rounded-2xl backdrop-blur-xl bg-slate-900 border-slate-700"
        role="dialog"
        aria-label="تقارير المتابعات"
      >
        <style>{`
          @media (max-width: 640px) {
            [data-slot="dialog-content"][aria-label="تقارير المتابعات"] {
              width: 100vw !important;
              height: 100dvh !important;
              max-height: 100dvh !important;
              border-radius: 0 !important;
            }
          }
        `}</style>
        {/* ── Fixed workspace header: identity + mode nav + actions ── */}
        <DialogHeader className="px-5 pt-4 pb-3 border-b border-slate-700/60 space-y-2 shrink-0">
          <div className="flex items-center justify-between gap-3">
            <DialogTitle className="text-white flex items-center gap-2 text-base">
              <span className="size-9 rounded-xl bg-brand-500/15 border border-brand-500/25 flex items-center justify-center">
                <BarChart3 className="size-5 text-brand-400" />
              </span>
              <span>
                <T>تقارير المتابعات</T>
                <span className="block text-[11px] font-normal text-slate-400 mt-0.5">
                  <T>تحليل حتمي من البيانات الفعلية — بدون أي استنتاجات افتراضية</T>
                </span>
              </span>
            </DialogTitle>
            <div className="flex items-center gap-2">
              {response?.hasData && (
                <Button size="sm" variant="secondary" onClick={handlePrint} className="gap-1.5">
                  <Printer className="size-4" />
                  <T>طباعة</T>
                </Button>
              )}
              {canExport && (
                <Button size="sm" variant="secondary" onClick={handleExport} disabled={exporting || !response?.hasData} className="gap-1.5">
                  {exporting ? <Loader2 className="size-4 animate-spin" /> : <FileSpreadsheet className="size-4" />}
                  <T>تصدير Excel</T>
                </Button>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-700/60 bg-slate-950/40 p-1">
            {MODES.map((m) => (
              <button
                key={m.key}
                type="button"
                onClick={() => setMode(m.key)}
                className={`px-3 py-1.5 text-xs rounded-md transition-colors ${mode === m.key ? 'bg-brand-500/20 text-brand-300 font-semibold' : 'text-slate-400 hover:text-slate-200'}`}
              >
                <T>{m.label}</T>
              </button>
            ))}
            <span className="ms-auto text-[10px] text-slate-500 px-2" data-i18n="false">
              {response ? response.meta.period : ''}
            </span>
          </div>
        </DialogHeader>

        {/* ── DEDICATED content region — the ONLY scroll container.
            min-h-0 is REQUIRED: without it a flex child's content can
            stretch this region past the dialog and push the header out
            of the viewport (the reported disproportion). ── */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4" data-report-scroll="">
          {loadingDef ? (
            <div className="space-y-3">
              <Skeleton className="h-9 w-72 rounded-lg bg-slate-800/60" />
              <Skeleton className="h-16 w-full rounded-xl bg-slate-800/40" />
              <Skeleton className="h-64 w-full rounded-xl bg-slate-800/40" />
            </div>
          ) : !activeDefinition ? (
            <div className="py-16 text-center text-sm text-slate-400"><T>هذا التقرير غير متاح لحسابك</T></div>
          ) : (
            <>
              {/* Filters — definition-driven, per-mode persisted */}
              <WorkspaceFiltersBar
                definition={activeDefinition}
                filters={filters}
                setFilter={(key, value) => setFilters({ [key]: value } as Partial<ReportFilterValues>) as never}
                filterOptions={filterOptions}
                employees={(employees ?? []) as never}
                months={months}
                onReset={resetFilters}
              />

              {activeRun.isLoading ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                    {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-16 rounded-xl bg-slate-800/40" />)}
                  </div>
                  <Skeleton className="h-64 w-full rounded-xl bg-slate-800/40" />
                </div>
              ) : activeRun.isError ? (
                <div className="rounded-xl border border-dashed border-slate-700/60 py-10 text-center text-sm text-slate-400">
                  <T>تعذر تحميل التقرير — حاول مرة أخرى</T>
                </div>
              ) : !response || !response.hasData ? (
                <div className="rounded-xl border border-dashed border-slate-700/60 py-16 text-center">
                  <Search className="size-10 text-slate-600 mx-auto mb-3" />
                  <p className="text-slate-400 text-sm"><T>لا توجد بيانات مطابقة للفلاتر المحددة</T></p>
                </div>
              ) : (
                <div className="space-y-5">
                  {/* Compact executive context — ONE strip, shared by modes */}
                  <ReportSummaryCards metrics={activeDefinition.availableMetrics} summary={response.summary} />
                  {typeof insufficientBelowFor(mode) === 'number'
                    && (response.summary.totalCount ?? response.rows.length) < (insufficientBelowFor(mode) as number)
                    && (
                      <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
                        <T>بيانات غير كافية للتحليل — الأرقام المعروضة مازالت مستدلة من السجلات الفعلية ولكنها لا تكفي لاستنتاج أنماط.</T>
                      </div>
                    )}

                  {/* ── Mode content ── */}
                  {mode === 'flat' && analytics && (
                    <DetailedRecordsSection
                      rows={response.rows as unknown as FollowUpReportRow[]}
                      analytics={analytics}
                      revalidating={activeRun.isFetching}
                    />
                  )}

                  {mode === 'employee' && analytics && (
                    <div className="space-y-5">
                      <FollowUpsAnalyticsSections analytics={analytics} />
                      <section className="space-y-2">
                        <SectionHeading>مقارنة الموظفين — سجل لكل موظف (اضغط للتوسيع)</SectionHeading>
                        <RiskDistributionSection rows={response.rows as unknown as FollowUpEmployeeReportRow[]} locale={qcLocale} />
                        <EmployeeComparisonSection
                          rows={response.rows as unknown as FollowUpEmployeeReportRow[]}
                          baseRequest={flatRequest as unknown as Record<string, unknown> | null}
                          locale={qcLocale}
                        />
                      </section>
                    </div>
                  )}

                  {mode === 'monitoring' && analytics && (
                    <MonitoringSections analytics={analytics as never} rows={response.rows as never} />
                  )}

                  <div className="text-[11px] text-slate-500">
                    <T>الفترة: </T>{response.meta.period} · <T>تاريخ الإنشاء: </T>{formatDateTime(response.meta.generatedAt, locale)}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Insufficient-data thresholds per mode (aggregated analytics need more). */
function insufficientBelowFor(mode: ReportMode): number | null {
  return mode === 'flat' ? 5 : mode === 'employee' ? 5 : null;
}

// ─────────────────────────────────────────────────────────────
//  Filters bar — definition-driven (same controls as ReportView).
// ─────────────────────────────────────────────────────────────

function WorkspaceFiltersBar({
  definition, filters, setFilter, filterOptions, employees, months, onReset,
}: {
  definition: { allowedFilters: ReadonlyArray<{ key: string; label: string; control?: string; options?: ReadonlyArray<{ value: string; label: string }> }> };
  filters: ReportFilterValues;
  setFilter: (key: keyof ReportFilterValues, value: string | boolean) => void;
  filterOptions?: { departments?: string[]; teams?: string[] } | null;
  employees: never;
  months: string[];
  onReset: () => void;
}) {
  const { locale } = useLanguage();
  const has = (key: string) => filterAllowed(definition as never, key);
  const selectFilter = (key: string) => definition.allowedFilters.find((f) => f.key === key && f.control === 'select');

  return (
    <div className="rounded-xl border border-slate-700/50 bg-slate-900/40 p-3 space-y-3">
      <div className="flex flex-wrap items-end gap-2.5">
        {has('fromDate') && has('monthKey') && (
          <div className="flex items-center gap-1 rounded-lg border border-slate-700/60 bg-slate-950/40 p-1">
            <button
              type="button"
              onClick={() => setFilter('useDateRange', true)}
              className={`px-3 py-1.5 text-xs rounded-md transition-colors ${filters.useDateRange ? 'bg-brand-500/20 text-brand-300' : 'text-slate-400 hover:text-slate-200'}`}
            >
              <T>نطاق تاريخ</T>
            </button>
            <button
              type="button"
              onClick={() => setFilter('useDateRange', false)}
              className={`px-3 py-1.5 text-xs rounded-md transition-colors ${!filters.useDateRange ? 'bg-brand-500/20 text-brand-300' : 'text-slate-400 hover:text-slate-200'}`}
            >
              <T>حسب الشهر</T>
            </button>
          </div>
        )}
        {!filters.useDateRange && has('monthKey') && (
          <div className="min-w-40">
            <label className="block text-[11px] text-slate-400 mb-1"><T>الشهر</T></label>
            <Select value={filters.monthKey} onValueChange={(v) => setFilter('monthKey', v)}>
              <SelectTrigger className="h-9 bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {months.map((m) => <SelectItem key={m} value={m} data-i18n="false">{m}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
        {filters.useDateRange && has('fromDate') && (
          <>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1"><T>من تاريخ</T></label>
              <Input type="date" value={filters.fromDate} onChange={(e) => setFilter('fromDate', e.target.value)} className="h-9 w-40 bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs" />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1"><T>إلى تاريخ</T></label>
              <Input type="date" value={filters.toDate} onChange={(e) => setFilter('toDate', e.target.value)} className="h-9 w-40 bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs" />
            </div>
          </>
        )}
        {has('employeeId') && (
          <div className="min-w-56 flex-1 max-w-xs">
            <label className="block text-[11px] text-slate-400 mb-1"><T>الموظف</T></label>
            <EmployeeSearchInput
              employees={employees}
              value={filters.employeeId}
              onChange={(id) => setFilter('employeeId', id)}
              placeholder={translateUIText('كل الموظفين', locale)}
              variant="filter"
              showAllOption
              allOptionValue=""
              allOptionLabel={translateUIText('كل الموظفين', locale)}
              allowClear
            />
          </div>
        )}
        {has('search') && (
          <div className="min-w-44">
            <label className="block text-[11px] text-slate-400 mb-1"><T>بحث باسم الموظف</T></label>
            <div className="relative">
              <Search className="absolute right-2.5 top-1/2 -translate-y-1/2 size-3.5 text-slate-500" />
              <Input
                value={filters.search}
                onChange={(e) => setFilter('search', e.target.value)}
                placeholder={translateUIText('اسم أو رقم الموظف', locale)}
                className="h-9 w-44 bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs pr-8"
              />
            </div>
          </div>
        )}
        {has('department') && (
          <div className="min-w-40">
            <label className="block text-[11px] text-slate-400 mb-1"><T>القسم</T></label>
            <Select value={filters.department || '__all__'} onValueChange={(v) => setFilter('department', v === '__all__' ? '' : v)}>
              <SelectTrigger className="h-9 bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs"><SelectValue placeholder={translateUIText('كل الأقسام', locale)} /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__"><T>كل الأقسام</T></SelectItem>
                {(filterOptions?.departments ?? []).map((d) => <SelectItem key={d} value={d} data-i18n="false">{d}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
        {has('team') && (
          <div className="min-w-40">
            <label className="block text-[11px] text-slate-400 mb-1"><T>الفريق</T></label>
            <Select value={filters.team || '__all__'} onValueChange={(v) => setFilter('team', v === '__all__' ? '' : v)}>
              <SelectTrigger className="h-9 bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs"><SelectValue placeholder={translateUIText('كل الفرق', locale)} /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__"><T>كل الفرق</T></SelectItem>
                {(filterOptions?.teams ?? []).map((t) => <SelectItem key={t} value={t} data-i18n="false">{t}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
        {/* Generic select filters from the definition (type / status / actorRole). */}
        {(['type', 'status', 'actorRole'] as const).map((key) => {
          const spec = selectFilter(key);
          if (!spec?.options) return null;
          const value = (filters as unknown as Record<string, string>)[key];
          return (
            <div key={key} className="min-w-36">
              <label className="block text-[11px] text-slate-400 mb-1"><T>{spec.label}</T></label>
              <Select value={value || '__all__'} onValueChange={(v) => setFilter(key as keyof ReportFilterValues, v === '__all__' ? '' : v)}>
                <SelectTrigger className="h-9 bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs"><SelectValue placeholder={translateUIText('الكل', locale)} /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__"><T>الكل</T></SelectItem>
                  {spec.options.map((o) => <SelectItem key={o.value} value={o.value}><T>{o.label}</T></SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          );
        })}
        <Button size="sm" variant="ghost" className="text-slate-400" onClick={onReset}>
          <RotateCcw className="size-4" />
          <T>تصفير</T>
        </Button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
//  Monitoring mode — monitoring-PROCESS analytics (actors ≠ subjects).
// ─────────────────────────────────────────────────────────────

function MonitoringSections({
  analytics, rows,
}: {
  analytics: {
    metricsBasis: string;
    totals: { records: number; active: number; closed: number; overdue: number; completionRate: number | null };
    byDay: Array<{ key: string; count: number }>;
    byMonth: Array<{ key: string; count: number }>;
    byCategory: Array<{ typeLabel: string; count: number }>;
    byStatus: Array<{ status: string; count: number }>;
    byPriority: Array<{ priority: string; count: number }>;
    recurring: Array<{ key: string; employeeName: string; typeLabel: string; count: number }>;
    coverage: { monitoredEmployees: number; totalEmployees: number; coveragePercent: number | null };
    byCreator: Array<{ actorName: string; recordsCreated: number; distinctEmployees: number; activeRecords: number; closedRecords: number; closureRate: number | null; avgClosureDays: number | null; overdueRecords: number }>;
  };
  rows: Array<{ actorName: string; role: string; recordsCreated: number; distinctEmployees: number; activeRecords: number; closedRecords: number; closureRate: number | null; avgClosureDays: number | null; overdueRecords: number }>;
}) {
  const { locale } = useLanguage();
  const num = (v: number | null | undefined) => (v === null || v === undefined ? '—' : formatNumber(v, { locale }));
  const series = analytics.byMonth.length > 1 ? analytics.byMonth : analytics.byDay;

  return (
    <div className="space-y-5" data-i18n="false">
      {/* Basis banner — activity ≠ quality (rendered verbatim) */}
      <div className="rounded-lg border border-sky-500/25 bg-sky-500/5 px-3.5 py-2.5 text-[11px] leading-relaxed text-sky-200 print:border-slate-300 print:text-slate-700">
        {analytics.metricsBasis}
      </div>

      <section className="space-y-2">
        <SectionHeading>التغطية الرصدية</SectionHeading>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          <div className="rounded-xl border border-slate-700/50 bg-slate-900/40 px-3 py-2.5 print:border-slate-300">
            <div className="text-[10px] text-slate-400"><T>موظفون مرصودون</T></div>
            <div className="text-base font-bold text-slate-100 tabular-nums">{num(analytics.coverage.monitoredEmployees)}</div>
          </div>
          <div className="rounded-xl border border-slate-700/50 bg-slate-900/40 px-3 py-2.5 print:border-slate-300">
            <div className="text-[10px] text-slate-400"><T>إجمالي القوة العاملة المرخصة</T></div>
            <div className="text-base font-bold text-slate-100 tabular-nums">{num(analytics.coverage.totalEmployees)}</div>
          </div>
          <div className="rounded-xl border border-slate-700/50 bg-slate-900/40 px-3 py-2.5 print:border-slate-300">
            <div className="text-[10px] text-slate-400"><T>نسبة التغطية</T></div>
            <div className="text-base font-bold text-slate-100 tabular-nums">{num(analytics.coverage.coveragePercent)}%</div>
          </div>
        </div>
      </section>

      <section className="space-y-2">
        <SectionHeading>نشاط فريق الرصد — سجل لكل طرف راصد</SectionHeading>
        <div className="rounded-xl border border-slate-700/50 overflow-hidden print:border-slate-300">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-900/60 print:bg-slate-100">
                <th className="text-right px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>الطرف الراصد</T></th>
                <th className="text-center px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>السجلات</T></th>
                <th className="text-center px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>موظفون</T></th>
                <th className="text-center px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>نشطة</T></th>
                <th className="text-center px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>مغلقة</T></th>
                <th className="text-center px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>معدل الإغلاق</T></th>
                <th className="text-center px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>متوسط الإغلاق (يوم)</T></th>
                <th className="text-center px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>متأخرة</T></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.actorName} className="border-t border-slate-800/60 print:border-slate-200">
                  <td className="px-3 py-2 text-slate-100 whitespace-nowrap">{r.actorName}</td>
                  <td className="px-3 py-2 text-center text-slate-300 tabular-nums">{formatNumber(r.recordsCreated, { locale })}</td>
                  <td className="px-3 py-2 text-center text-slate-300 tabular-nums">{formatNumber(r.distinctEmployees, { locale })}</td>
                  <td className="px-3 py-2 text-center text-slate-300 tabular-nums">{formatNumber(r.activeRecords, { locale })}</td>
                  <td className="px-3 py-2 text-center text-slate-300 tabular-nums">{formatNumber(r.closedRecords, { locale })}</td>
                  <td className="px-3 py-2 text-center text-slate-300 tabular-nums">{r.closureRate === null ? '—' : `${formatNumber(r.closureRate, { locale })}%`}</td>
                  <td className="px-3 py-2 text-center text-slate-300 tabular-nums">{num(r.avgClosureDays)}</td>
                  <td className="px-3 py-2 text-center text-slate-300 tabular-nums">{formatNumber(r.overdueRecords, { locale })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {series.length > 1 && (
        <section className="space-y-2">
          <SectionHeading>النشاط عبر الزمن</SectionHeading>
          <div className="rounded-xl border border-slate-700/50 overflow-hidden print:border-slate-300">
            <table className="w-full text-xs">
              <tbody>
                {series.map((p) => (
                  <tr key={p.key} className="border-t border-slate-800/60 print:border-slate-200">
                    <td className="px-3 py-1.5 text-slate-300 tabular-nums w-32" data-i18n="false">{p.key}</td>
                    <td className="px-3 py-1.5">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-1.5 rounded-full bg-slate-800/80">
                          <div
                            className="h-full rounded-full bg-sky-500/70"
                            style={{ width: `${Math.round((p.count / Math.max(1, Math.max(...series.map((s) => s.count)))) * 100)}%` }}
                          />
                        </div>
                        <span className="text-slate-400 tabular-nums text-[10px]">{formatNumber(p.count, { locale })}</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {analytics.byCategory.length > 0 && (
        <section className="space-y-2">
          <SectionHeading>توزيع الرصد حسب فئة المتابعة</SectionHeading>
          <div className="rounded-xl border border-slate-700/50 overflow-hidden print:border-slate-300">
            <table className="w-full text-xs">
              <tbody>
                {analytics.byCategory.map((c) => (
                  <tr key={c.typeLabel} className="border-t border-slate-800/60 print:border-slate-200">
                    <td className="px-3 py-1.5 text-slate-200">{c.typeLabel}</td>
                    <td className="px-3 py-1.5 text-center text-slate-300 tabular-nums w-16">{formatNumber(c.count, { locale })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {analytics.recurring.length > 0 && (
        <section className="space-y-2">
          <SectionHeading>أنماط متكررة رُصدت (موظف × فئة، مرتان فأكثر)</SectionHeading>
          <div className="rounded-xl border border-slate-700/50 overflow-hidden print:border-slate-300">
            <table className="w-full text-xs">
              <tbody>
                {analytics.recurring.map((r) => (
                  <tr key={r.key} className="border-t border-slate-800/60 print:border-slate-200">
                    <td className="px-3 py-1.5 text-slate-100">{r.employeeName}</td>
                    <td className="px-3 py-1.5 text-slate-400">{r.typeLabel}</td>
                    <td className="px-3 py-1.5 text-center text-amber-300 font-semibold tabular-nums">{formatNumber(r.count, { locale })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
//  Print model builders — one per mode (mode-correct documents).
// ─────────────────────────────────────────────────────────────

export interface PrintModelInput {
  definition: { reportId: string; name: string; description: string; visibleColumns: ReadonlyArray<ReportColumnSpec> } | null;
  response: { meta: { period: string; generatedAt: string }; rows: Row[]; analytics?: Record<string, unknown> };
  analytics?: FollowUpsReportAnalytics | Record<string, unknown>;
  locale: 'ar' | 'en';
}

function cell(v: unknown, locale: 'ar' | 'en'): string | number {
  return v === null || v === undefined || v === '' ? '—' : typeof v === 'number' ? formatNumber(v, { locale }) : String(v);
}

export function buildPrintModelForMode(
  mode: ReportMode,
  input: PrintModelInput,
): Record<string, unknown> | null {
  const { definition, response, locale } = input;
  if (!definition) return null;
  const period = response.meta.period;
  const generatedAt = response.meta.generatedAt;
  const columns = definition.visibleColumns;
  const rows = response.rows as Row[];

  // §REPORT-IDENTITY (Part 7.2) — the server-resolved scope identity:
  // a single employee is the document subject; a group shows the named
  // scope + employee count. Never an arbitrary employee name.
  const identity = (response as unknown as { scope?: { identity?: PrintReportIdentity & { single: boolean; employeeCount?: number } } }).scope?.identity;
  const identityBlock = identity?.single
    ? {
        name: identity.name,
        code: identity.code,
        department: identity.department,
        team: identity.team,
      }
    : undefined;
  const subjectLine = identity
    ? [
        identity.name,
        identity.employeeCount != null && !identity.single
          ? (locale === 'en' ? `Employees: ${identity.employeeCount}` : `عدد الموظفين: ${identity.employeeCount}`)
          : null,
      ].filter((s): s is string => !!s && s.trim() !== '').join(' — ')
    : definition.description;
  const subject = subjectLine || definition.description;

  if (mode === 'flat') {
    const analytics = input.analytics as FollowUpsReportAnalytics | undefined;
    const exec = analytics?.executive;
    const recordsTable = {
      heading: 'السجلات المسجلة (سجل لكل متابعة)',
      table: {
        // §REPORT-FIELDS (kept) — no status / next-date / overdue-days /
        // responsible columns; 'مدة الحل' remains permitted here.
        columns: ['التاريخ', 'الموظف', 'القسم', 'الفئة', 'الموضوع', 'مدة الحل', 'النتيجة', 'المخاطر'],
        rows: rows.map((r) => [
          cell(r.date, locale), cell(r.employeeName, locale), cell(r.department, locale),
          cell(r.type, locale), cell(r.subject, locale), cell(r.resolutionLabel, locale), cell(r.outcome, locale), cell(r.riskLevel, locale),
        ]),
      },
    };
    // §RECORD-PRESENTATION (Part 5.1) — subject / description / notes /
    // root cause / corrective action / outcome / status / evidence are
    // SEPARATE lines. The subject is never duplicated into the
    // description; evidence has its own labeled line and is never mixed
    // into notes. Empty fields are omitted (never fabricated).
    const detailParagraphs = (rows as unknown as FollowUpReportRow[]).map((r, i) => {
      const lines = [
        `${i + 1}. ${r.date} — ${r.employeeName}${r.department ? ` (${r.department})` : ''} — ${r.type}`,
        `الموضوع: ${r.subject || '—'}`,
        r.description ? `الوصف: ${r.description}` : '',
        r.positiveNotes ? `الإيجابيات: ${r.positiveNotes}` : '',
        r.negativeNotes ? `الملاحظات: ${r.negativeNotes}` : '',
        r.rootCause ? `السبب الجذري: ${r.rootCause}` : '',
        r.correctiveAction ? `الإجراء التصحيحي: ${r.correctiveAction}` : '',
        `النتيجة: ${r.outcome} · مدة الحل: ${r.resolutionLabel}`,
        r.evidence ? `الأدلة المرفقة: ${r.evidence}` : '',
        `المخاطر: ${r.riskScore} (${r.riskLevel})`,
      ].filter(Boolean);
      return lines.join('\n');
    });
    return {
      title: definition.name,
      subject,
      identity: identityBlock,
      period,
      generatedAt,
      stats: exec ? [
        { label: 'إجمالي السجلات', value: exec.totalRecords },
        { label: 'الموظفون', value: exec.employees },
        { label: 'قابلة لقياس الحل', value: `${exec.measurableResolutionPct}%` },
        { label: 'متوسط الحل (يوم)', value: exec.avgResolutionDays ?? '—' },
      ] : undefined,
      sections: [
        ...(analytics ? [{ heading: 'نطاق درجات المخاطر', paragraphs: [analytics.scopeNote] }] : []),
        recordsTable,
        { heading: 'الوصف والملاحظات لكل سجل', paragraphs: detailParagraphs },
        // §REPORT-ANALYTICS (Part 10.4) — evidence-linked attention list.
        ...(analytics && analytics.managementAttention.length > 0 ? [{
          heading: 'أولويات تستدعي انتباه الإدارة',
          paragraphs: analytics.managementAttention.map((item) =>
            `${item.title}: ${item.detail}${item.recordIds.length > 0 ? ` — السجلات المصدر (${item.recordIds.length}): ${item.recordIds.join(', ')}` : ''}`),
        }] : []),
        // §REPORT-ANALYTICS (Part 10.3) — corrective-action context.
        ...(analytics && analytics.correctiveActions ? [{
          heading: 'الإجراءات التصحيحية — سياق النتائج',
          paragraphs: [
            `سجلات بإجراء مسجل: ${analytics.correctiveActions.recordsWithAction} — حُلت بعد إجراء: ${analytics.correctiveActions.resolvedWithAction} — ما زالت نشطة: ${analytics.correctiveActions.openWithAction} — بدون إجراء مسجل: ${analytics.correctiveActions.recordsWithoutAction}`,
            analytics.correctiveActions.note,
          ],
        }] : []),
      ],
      footerNote: 'المصدر: سجلات المتابعات المخولة ضمن النطاق — تحليل حتمي بلا ذكاء اصطناعي.',
    };
  }

  if (mode === 'employee') {
    const analytics = input.analytics as FollowUpsReportAnalytics | undefined;
    const exec = analytics?.executive;
    return {
      title: definition.name,
      subject,
      identity: identityBlock,
      period,
      generatedAt,
      stats: exec ? [
        { label: 'إجمالي السجلات', value: exec.totalRecords },
        { label: 'الموظفون', value: exec.employees },
        { label: 'الأقسام', value: exec.departments },
        { label: 'متوسط الحل (يوم)', value: exec.avgResolutionDays ?? '—' },
        { label: 'الوسيط (يوم)', value: exec.medianResolutionDays ?? '—' },
      ] : undefined,
      sections: [
        ...(analytics ? [{ heading: 'نطاق درجات المخاطر', paragraphs: [analytics.scopeNote] }] : []),
        ...(analytics?.categoryPareto.length ? [{
          heading: 'باريتو فئات المشكلات',
          table: { columns: ['الفئة', 'العدد', 'النسبة %', 'التراكمي %'], rows: analytics.categoryPareto.map((r) => [r.type, r.count, r.sharePct, r.cumulativePct]) },
        }] : []),
        ...(analytics?.departmentDistribution.length ? [{
          heading: 'توزيع المشكلات على الأقسام',
          table: { columns: ['القسم', 'السجلات', 'الموظفون', 'النسبة %'], rows: analytics.departmentDistribution.map((r) => [r.department, r.count, r.employees, r.sharePct]) },
        }] : []),
        ...(analytics?.resolutionByCategory.length ? [{
          heading: 'أداء الحل حسب الفئة (المقيسة فقط)',
          table: { columns: ['الفئة', 'مقيسة', 'متوسط (يوم)', 'وسيط (يوم)'], rows: analytics.resolutionByCategory.map((r) => [r.group, r.measurable, r.avgDays ?? '—', r.medianDays ?? '—']) },
        }] : []),
        ...(analytics?.insights.length ? [{ heading: 'رؤى إدارية', paragraphs: analytics.insights.map((i) => `• ${i.message}`) }] : []),
        // §REPORT-ANALYTICS — evidence-linked attention + corrective context.
        ...(analytics && analytics.managementAttention.length > 0 ? [{
          heading: 'أولويات تستدعي انتباه الإدارة',
          paragraphs: analytics.managementAttention.map((item) =>
            `${item.title}: ${item.detail}${item.recordIds.length > 0 ? ` — السجلات المصدر (${item.recordIds.length}): ${item.recordIds.join(', ')}` : ''}`),
        }] : []),
        ...(analytics && analytics.correctiveActions ? [{
          heading: 'الإجراءات التصحيحية — سياق النتائج',
          paragraphs: [
            `سجلات بإجراء مسجل: ${analytics.correctiveActions.recordsWithAction} — حُلت بعد إجراء: ${analytics.correctiveActions.resolvedWithAction} — ما زالت نشطة: ${analytics.correctiveActions.openWithAction}`,
            analytics.correctiveActions.note,
          ],
        }] : []),
        {
          heading: 'ملخصات الموظفين (موظف لكل سطر)',
          table: {
            columns: columns.map((c) => c.label),
            rows: rows.map((row) => columns.map((c) => cell(row[c.key], locale))),
          },
        },
      ],
      footerNote: 'المصدر: سجلات المتابعات المخولة ضمن النطاق — تحليل حتمي بلا ذكاء اصطناعي.',
    };
  }

  // monitoring
  const analytics = input.analytics as {
    metricsBasis: string;
    totals: { records: number; active: number; closed: number; overdue: number };
    coverage: { monitoredEmployees: number; totalEmployees: number; coveragePercent: number | null };
    byMonth: Array<{ key: string; count: number }>;
    byDay: Array<{ key: string; count: number }>;
    byCategory: Array<{ typeLabel: string; count: number }>;
    recurring: Array<{ employeeName: string; typeLabel: string; count: number }>;
  } | undefined;
  if (!analytics) return null;
  const series = analytics.byMonth.length > 1 ? analytics.byMonth : analytics.byDay;
  return {
    title: definition.name,
    subject,
    identity: identityBlock,
    period,
    generatedAt,
    stats: [
      { label: 'السجلات', value: analytics.totals.records },
      { label: 'نشطة', value: analytics.totals.active },
      { label: 'مغلقة', value: analytics.totals.closed },
      { label: 'متأخرة', value: analytics.totals.overdue },
      { label: 'نسبة التغطية', value: `${analytics.coverage.coveragePercent ?? 0}%` },
    ],
    sections: [
      { heading: 'أساس التعريفات', paragraphs: [analytics.metricsBasis] },
      {
        heading: 'النشاط عبر الزمن',
        table: { columns: ['الفترة', 'السجلات'], rows: series.map((p) => [p.key, p.count]) },
      },
      {
        heading: 'نشاط فريق الرصد',
        table: {
          columns: columns.map((c) => c.label),
          rows: rows.map((row) => columns.map((c) => cell(row[c.key], locale))),
        },
      },
      ...(analytics.byCategory.length ? [{
        heading: 'التوزيع حسب الفئة',
        table: { columns: ['الفئة', 'العدد'], rows: analytics.byCategory.map((c) => [c.typeLabel, c.count]) },
      }] : []),
      ...(analytics.recurring.length ? [{
        heading: 'أنماط متكررة رُصدت',
        table: { columns: ['الموظف', 'الفئة', 'التكرار'], rows: analytics.recurring.map((r) => [r.employeeName, r.typeLabel, r.count]) },
      }] : []),
    ],
    footerNote: 'مؤشرات نشاط رصد فريق الجودة — حجم السجلات ليس مؤشر جودة.',
  };
}
