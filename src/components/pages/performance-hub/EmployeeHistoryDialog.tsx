'use client';

// ══════════════════════════════════════════════════════════════
//  Employee Full-History Dialog — Phase 3 §4 (WS E entry)
//
//  Renders the DETERMINISTIC full-history dataset
//  (/api/employee-history): earliest recorded month → current, one
//  bucket row per period at the selected granularity, with the
//  mandatory HISTORICAL COVERAGE indicator and disclosed limitations.
//  Missing data is an explicit status — never zero, never silence.
//  The server gates employee360:view + scope (fail-closed 404), so
//  the entry button only renders for viewers holding that page.
// ══════════════════════════════════════════════════════════════

import { useState } from 'react';
import { History, Loader2, AlertTriangle, Printer, ShieldX, GitCompareArrows } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { T } from '@/lib/i18n/T';
import { useLanguage } from '@/lib/i18n/language-context';
import { formatInteger, formatNumber } from '@/lib/i18n/format';
import { useEmployeeHistory } from '@/hooks/use-kpi-queries';
import { openPrintReport } from '@/components/print/print-report-store';
import { historyToPrintModel } from './history-print';
import { buildHistoryComparison, type EmployeeHistoryResponse } from './history-compare';

type Granularity = 'month' | 'quarter' | 'half' | 'annual' | 'full';

const GRANULARITY_LABELS: Record<Granularity, string> = {
  month: 'شهري',
  quarter: 'ربع سنوي',
  half: 'نصف سنوي',
  annual: 'سنوي',
  full: 'كامل الفترة',
};

const COVERAGE_BADGE: Record<'complete' | 'partial' | 'none', { cls: string; label: string }> = {
  complete: { cls: 'bg-green-500/15 text-green-400 border-green-500/30', label: 'تغطية كاملة' },
  partial: { cls: 'bg-amber-500/15 text-amber-400 border-amber-500/30', label: 'تغطية جزئية' },
  none: { cls: 'bg-slate-700/50 text-slate-500 border-slate-600/50', label: 'بلا بيانات' },
};

const TREND_LABEL: Record<string, { label: string; cls: string }> = {
  UP: { label: '↑ تحسن', cls: 'text-green-400' },
  DOWN: { label: '↓ تراجع', cls: 'text-red-400' },
  STABLE: { label: '→ مستقر', cls: 'text-slate-400' },
};

export function EmployeeHistoryDialog({
  open,
  onOpenChange,
  employeeId,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  employeeId: string | null;
}) {
  const { locale } = useLanguage();
  const [granularity, setGranularity] = useState<Granularity>('quarter');
  const [compareA, setCompareA] = useState<string>('');
  const [compareB, setCompareB] = useState<string>('');
  const [compareOpen, setCompareOpen] = useState(false);
  const query = useEmployeeHistory(employeeId, granularity, open);
  const data = query.data as EmployeeHistoryResponse | undefined;
  const buckets = data?.buckets ?? [];
  const comparison = data && compareOpen && compareA && compareB
    ? buildHistoryComparison(data, compareA, compareB)
    : null;

  const handlePrint = () => {
    if (!data) return;
    openPrintReport(historyToPrintModel({
      data,
      locale,
      comparison: comparison
        ? {
          aLabel: comparison.aLabel,
          bLabel: comparison.bLabel,
          rows: comparison.rows.map((r) => ({
            metric: r.metric,
            aLabel: r.aLabel,
            bLabel: r.bLabel,
            a: r.a,
            b: r.b,
            delta: r.delta,
            direction: r.direction,
          })),
          coverageNote: comparison.coverageNote ?? undefined,
        }
        : null,
    }));
  };

  // Reset the comparison selection when the granularity changes —
  // bucket keys are granularity-specific identities.
  const changeGranularity = (g: Granularity) => {
    setGranularity(g);
    setCompareA('');
    setCompareB('');
    setCompareOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="backdrop-blur-xl bg-slate-900 border-slate-700 max-w-5xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-white text-base flex items-center gap-2">
            <History className="size-4.5 text-brand-400" />
            <T>التاريخ الكامل للأداء</T>
            {data?.employeeName && <span className="text-brand-300 text-sm">— {data.employeeName}</span>}
          </DialogTitle>
          <DialogDescription className="text-slate-500 text-xs">
            <T>أقدم شهر مسجّل → الشهر الحالي، من المحركات الحتمية نفسها مع مؤشر التغطية التاريخية والقيود المفصح عنها.</T>
          </DialogDescription>
        </DialogHeader>

        {/* Granularity selector + compare toggle + print */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(Object.keys(GRANULARITY_LABELS) as Granularity[]).map((g) => (
            <button
              key={g}
              onClick={() => changeGranularity(g)}
              className={`px-2.5 py-1 text-xs rounded-md transition-colors ${granularity === g
                ? 'bg-brand-500/20 text-brand-300 border border-brand-500/30'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'}`}
            >
              <T>{GRANULARITY_LABELS[g]}</T>
            </button>
          ))}
          {buckets.length >= 2 && (
            <button
              onClick={() => setCompareOpen((v) => !v)}
              className={`px-2.5 py-1 text-xs rounded-md border transition-colors ${compareOpen
                ? 'bg-brand-500/20 text-brand-300 border-brand-500/30'
                : 'text-slate-400 hover:text-slate-200 border-slate-700/50'}`}
            >
              <GitCompareArrows className="size-3.5 inline ml-1" />
              <T>مقارنة فترتين</T>
            </button>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={handlePrint}
            disabled={!data}
            className="mr-auto text-xs border-brand-500/30 text-brand-300 hover:bg-brand-500/10"
          >
            <Printer className="size-3.5 ml-1" />
            <T>طباعة التقرير</T>
          </Button>
        </div>

        {/* ── P1-F — two-period comparison (deterministic deltas) ── */}
        {compareOpen && buckets.length >= 2 && (
          <div className="rounded-lg border border-slate-700/40 bg-slate-800/30 px-3.5 py-3 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-slate-400"><T>الفترة أ:</T></span>
              <select
                value={compareA}
                onChange={(e) => setCompareA(e.target.value)}
                className="bg-slate-800/70 border border-slate-700/70 rounded-md text-xs text-white px-2 py-1"
                aria-label="الفترة أ"
              >
                <option value="">—</option>
                {buckets.map((b) => <option key={b.key} value={b.key}>{b.key}</option>)}
              </select>
              <span className="text-[11px] text-slate-400"><T>الفترة ب:</T></span>
              <select
                value={compareB}
                onChange={(e) => setCompareB(e.target.value)}
                className="bg-slate-800/70 border border-slate-700/70 rounded-md text-xs text-white px-2 py-1"
                aria-label="الفترة ب"
              >
                <option value="">—</option>
                {buckets.map((b) => <option key={b.key} value={b.key}>{b.key}</option>)}
              </select>
            </div>
            {comparison ? (
              <div className="overflow-x-auto rounded-md border border-slate-700/40">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-700/40 bg-slate-800/50 text-slate-400 text-[10px]">
                      <th className="text-right px-2.5 py-1.5"><T>المؤشر</T></th>
                      <th className="text-center px-2.5 py-1.5" dir="ltr">{comparison.aLabel}</th>
                      <th className="text-center px-2.5 py-1.5" dir="ltr">{comparison.bLabel}</th>
                      <th className="text-center px-2.5 py-1.5"><T>التغير</T></th>
                    </tr>
                  </thead>
                  <tbody>
                    {comparison.rows.map((r) => {
                      const worsening =
                        (r.direction === 'higher-better' && r.delta !== null && r.delta < 0) ||
                        (r.direction === 'lower-better' && r.delta !== null && r.delta > 0);
                      const improving =
                        (r.direction === 'higher-better' && r.delta !== null && r.delta > 0) ||
                        (r.direction === 'lower-better' && r.delta !== null && r.delta < 0);
                      return (
                        <tr key={r.metric} className="border-b border-slate-700/20">
                          <td className="px-2.5 py-1.5 text-slate-300">{r.metric}</td>
                          <td className="px-2.5 py-1.5 text-center text-slate-200" dir="ltr">{r.a}</td>
                          <td className="px-2.5 py-1.5 text-center text-slate-200" dir="ltr">{r.b}</td>
                          <td className="px-2.5 py-1.5 text-center" dir="ltr">
                            {r.delta === null
                              ? <span className="text-slate-500"><T>غير قابل للمقارنة</T></span>
                              : (
                                <span className={improving ? 'text-green-400' : worsening ? 'text-red-400' : 'text-slate-300'}>
                                  {r.delta > 0 ? '+' : ''}{formatNumber(r.delta, { locale, maximumFractionDigits: 1 })}
                                  {(r as { percent?: string | null }).percent ? <span className="text-slate-500 text-[10px]"> ({(r as { percent?: string | null }).percent})</span> : null}
                                  {improving ? ' ↑' : worsening ? ' ↓' : ''}
                                </span>
                              )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500"><T>اختر فترتين مختلفتين للمقارنة.</T></p>
            )}
            {comparison?.coverageNote && (
              <p className="text-[10px] text-amber-300/80 flex items-start gap-1.5">
                <AlertTriangle className="size-3 shrink-0 mt-0.5" />
                {comparison.coverageNote}
              </p>
            )}
          </div>
        )}

        {query.isLoading && (
          <div className="flex items-center gap-2 text-slate-500 text-xs py-6 justify-center">
            <Loader2 className="size-4 animate-spin" />
            <T>جارٍ بناء التاريخ الكامل من السجلات المخوّلة…</T>
          </div>
        )}

        {query.isError && (
          <div className="rounded-lg border border-red-800/40 bg-red-950/20 px-4 py-3 text-center">
            <p className="text-red-300 text-xs flex items-center justify-center gap-1.5">
              <ShieldX className="size-4" />
              {query.error instanceof Error ? query.error.message : <T>تعذر تحميل التاريخ الكامل</T>}
            </p>
          </div>
        )}

        {data && (
          <div className="space-y-3">
            {/* §4.3 — the mandatory historical COVERAGE indicator */}
            <div className="rounded-lg border border-slate-700/40 bg-slate-800/30 px-3.5 py-2.5 space-y-1.5">
              <p className="text-[11px] text-slate-300 leading-relaxed">{data.coverage.reliabilityNote}</p>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-slate-500">
                <span><T>النافذة: </T><span dir="ltr">{data.period.fromMonth ?? '—'} → {data.period.toMonth}</span></span>
                <span><T>أول تسجيل تشغيلي: </T><span dir="ltr">{data.coverage.firstRecordedDate ?? '—'}</span></span>
                <span><T>أول لقطة KPI: </T><span dir="ltr">{data.coverage.firstKpiMonth ?? '—'}</span></span>
              </div>
              {data.coverage.monthsWithoutKpi.length > 0 && (
                <p className="text-[10px] text-amber-300/70 flex items-start gap-1">
                  <AlertTriangle className="size-3 shrink-0 mt-0.5" />
                  <T>أشهر بلا لقطة KPI (تُعرض كغير متاحة — لا تُعاد حسابها): </T>
                  <span dir="ltr">{data.coverage.monthsWithoutKpi.join(', ')}</span>
                </p>
              )}
              {data.coverage.orgContextIsCurrentOnly && (
                <p className="text-[10px] text-amber-300/70">
                  <T>السياق التنظيمي التاريخي غير متوفر — تُستخدم بيانات اليوم (أو ما تحمله اللقطات) فقط.</T>
                </p>
              )}
            </div>

            {/* Trend direction (deterministic facts only) */}
            {data.trend.direction && (
              <p className={`text-xs font-bold ${TREND_LABEL[data.trend.direction]?.cls ?? ''}`}>
                <T>اتجاه KPI عبر الفترات: </T><T>{TREND_LABEL[data.trend.direction]?.label ?? ''}</T>
                {data.trend.excludedBuckets.length > 0 && (
                  <span className="text-slate-500 font-normal text-[10px]"> · <T>فترات مستبعدة لنقص البيانات: </T><span dir="ltr">{data.trend.excludedBuckets.join(', ')}</span></span>
                )}
              </p>
            )}

            {/* Bucket table */}
            <div className="overflow-x-auto rounded-lg border border-slate-700/40">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-700/40 bg-slate-800/50 text-slate-400 text-[10px]">
                    <th className="text-right px-2.5 py-2 whitespace-nowrap"><T>الفترة</T></th>
                    <th className="text-center px-2.5 py-2 whitespace-nowrap"><T>التغطية</T></th>
                    <th className="text-center px-2.5 py-2 whitespace-nowrap"><T>KPI</T></th>
                    <th className="text-center px-2.5 py-2 whitespace-nowrap"><T>المخاطر</T></th>
                    <th className="text-center px-2.5 py-2 whitespace-nowrap"><T>متابعات</T></th>
                    <th className="text-center px-2.5 py-2 whitespace-nowrap"><T>ملاحظات</T></th>
                    <th className="text-center px-2.5 py-2 whitespace-nowrap"><T>خصومات جودة</T></th>
                    <th className="text-center px-2.5 py-2 whitespace-nowrap"><T>خصومات HR</T></th>
                    <th className="text-center px-2.5 py-2 whitespace-nowrap"><T>شكاوى</T></th>
                    <th className="text-center px-2.5 py-2 whitespace-nowrap"><T>CAPA</T></th>
                  </tr>
                </thead>
                <tbody>
                  {data.buckets.map((b) => {
                    const cov = COVERAGE_BADGE[b.coverage];
                    return (
                      <tr key={b.key} className="border-b border-slate-700/20 hover:bg-slate-800/40">
                        <td className="px-2.5 py-2 whitespace-nowrap text-slate-200 font-medium" dir="ltr">{b.key}</td>
                        <td className="px-2.5 py-2 text-center">
                          <Badge variant="outline" className={`text-[9px] ${cov.cls}`}><T>{cov.label}</T></Badge>
                        </td>
                        <td className="px-2.5 py-2 text-center text-slate-200" dir="ltr">
                          {b.kpi.averageFrozenScore !== null
                            ? formatNumber(b.kpi.averageFrozenScore, { locale, maximumFractionDigits: 1 })
                            : <span className="text-slate-600" title="غير متاحة">—</span>}
                        </td>
                        <td className="px-2.5 py-2 text-center" dir="ltr">
                          {b.risk.averageScore !== null
                            ? <span className={b.risk.finalLevel === 'critical' ? 'text-red-400' : b.risk.finalLevel === 'high' ? 'text-orange-400' : b.risk.finalLevel === 'medium' ? 'text-amber-400' : 'text-green-400'}>
                                {formatNumber(b.risk.averageScore, { locale, maximumFractionDigits: 1 })}
                              </span>
                            : <span className="text-slate-600">—</span>}
                          {b.risk.monitoringGapMonths > 0 && (
                            <span className="text-[9px] text-slate-600 block">{formatInteger(b.risk.monitoringGapMonths, locale)} <T>شهر فجوة رصد</T></span>
                          )}
                        </td>
                        <td className="px-2.5 py-2 text-center text-slate-300" dir="ltr">{formatInteger(b.monitoring.total, locale)}</td>
                        <td className="px-2.5 py-2 text-center text-slate-300" dir="ltr">{formatInteger(b.observations.total, locale)}</td>
                        <td className="px-2.5 py-2 text-center text-slate-300" dir="ltr">{formatInteger(b.qualityDeductions.total, locale)}</td>
                        <td className="px-2.5 py-2 text-center text-slate-300" dir="ltr">{formatInteger(b.hrDeductions.total, locale)}</td>
                        <td className="px-2.5 py-2 text-center text-slate-300" dir="ltr">{formatInteger(b.complaints.total, locale)}</td>
                        <td className="px-2.5 py-2 text-center text-slate-300" dir="ltr">{formatInteger(b.capa.total, locale)}</td>
                      </tr>
                    );
                  })}
                  {data.buckets.length === 0 && (
                    <tr><td colSpan={10} className="px-3 py-4 text-center text-slate-500 text-xs"><T>لا توجد سجلات مسجّلة لهذا الموظف ضمن النافذة.</T></td></tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Recurring types inside the latest bucket with data */}
            {(() => {
              const lastWithData = [...data.buckets].reverse().find((b) => (b.monitoring.recurringTypes?.length ?? 0) > 0);
              if (!lastWithData) return null;
              const recurring = lastWithData.monitoring.recurringTypes ?? [];
              return (
                <div className="rounded-lg border border-slate-700/40 bg-slate-800/30 px-3.5 py-2.5">
                  <p className="text-[11px] text-slate-300 font-medium mb-1">
                    <T>أنواع متكررة في </T><span dir="ltr">{lastWithData.key}</span>
                    <T> (تكرار ≥ 2):</T>
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {recurring.map((t) => (
                      <Badge key={t.type} variant="outline" className="text-[10px] border-slate-600/50 text-slate-300">
                        {t.type} · {formatInteger(t.count, locale)}
                      </Badge>
                    ))}
                  </div>
                </div>
              );
            })()}

            {/* Disclosed limitations (§4.6) */}
            {data.dataQuality.notes.length > 0 && (
              <div className="space-y-1">
                {data.dataQuality.notes.map((n, i) => (
                  <p key={i} className="text-[10px] text-slate-500 flex items-start gap-1.5">
                    <AlertTriangle className="size-3 shrink-0 mt-0.5 text-amber-300/60" />
                    {n}
                  </p>
                ))}
              </div>
            )}

            <p className="text-[10px] text-slate-600 text-center pt-1 border-t border-slate-800/60">
              <T>قيم حتمية من اللقطات المجمدة أولاً — الأشهر المفتوحة التاريخية تظهر كغير متاحة ولا تُعاد حسابها.</T>
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
