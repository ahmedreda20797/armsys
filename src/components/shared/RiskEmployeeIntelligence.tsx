'use client';

// ══════════════════════════════════════════════════════════════
//  Risk Employee Intelligence — Phase 3 §6.3/§6.4 (Risk Center dialog)
//
//  Read-only additions to the employee risk details panel:
//    • 6-month canonical risk TREND sparkline (month-attributed
//      scores from /api/risk-center/trend) with monitoring-coverage
//      disclosure — gap months render hollow and are explained;
//    • SOURCE TRACEABILITY (/api/risk-center/trace): the actual
//      records behind every factor count, loaded on demand.
//  The component NEVER computes a score — it renders canonical
//  results from the risk-intelligence layer.
// ══════════════════════════════════════════════════════════════

import { useEffect, useRef, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Loader2, TrendingUp, TrendingDown, Minus, Eye, History, Printer, ShieldQuestion } from 'lucide-react';
import { T } from '@/lib/i18n/T';
import { translateUIText } from '@/lib/i18n/ui-text';
import { useLanguage } from '@/lib/i18n/language-context';
import type { Locale } from '@/lib/i18n/dictionary';
import { formatInteger, formatMonthKey } from '@/lib/i18n/format';
import { useRiskTrend, useRiskTrace } from '@/hooks/use-queries';
import { openPrintReport } from '@/components/print/print-report-store';
import {
  riskEmployeeToPrintModel,
  type RiskEmployeePrintSource,
} from './risk-employee-print';
import { V2TraceEvidenceSection } from './RiskAssessmentV2';

/** Band color for a canonical score (same bands the page uses). */
function scoreColor(score: number): string {
  if (score >= 51) return 'text-red-400';
  if (score >= 26) return 'text-orange-400';
  if (score >= 11) return 'text-yellow-400';
  return 'text-green-400';
}

const TRACE_FACTOR_ORDER = [
  'openFollowUp', 'highPriorityFollowUp', 'criticalFollowUp', 'repeatedIssue',
  'delay', 'absence', 'quality', 'hr', 'complaint',
  'openCapa', 'overdueCapa', 'criticalCapa', 'reopenedCapa',
] as const;

const FACTOR_AR: Record<string, string> = {
  openFollowUp: 'متابعات مفتوحة',
  highPriorityFollowUp: 'متابعات عالية الأولوية',
  criticalFollowUp: 'متابعات حرجة',
  repeatedIssue: 'مشاكل متكررة',
  delay: 'تأخيرات',
  absence: 'غيابات',
  quality: 'مشاكل جودة',
  hr: 'خصومات موارد بشرية',
  complaint: 'شكاوى عملاء',
  openCapa: 'كابا مفتوحة',
  overdueCapa: 'كابا متأخرة',
  criticalCapa: 'كابا حرجة',
  reopenedCapa: 'كابا معاد فتحها',
};

/** CAPA status label for the trace's CAPA rows (§1.4 — no raw status keys). */
const CAPA_STATUS_AR: Record<string, string> = {
  open: 'مفتوحة',
  investigation: 'تحقيق',
  root_cause_analysis: 'تحليل السبب الجذري',
  corrective_action: 'الإجراء التصحيحي',
  preventive_action: 'الإجراء الوقائي',
  verification: 'التحقق',
  closed: 'مغلقة',
  rejected: 'مرفوضة',
  reopened: 'أُعيد فتحها',
};
const capaStatusLabel = (status: string | null | undefined, locale?: Locale): string => {
  if (!status) return '—';
  const ar = CAPA_STATUS_AR[status];
  return ar ? translateUIText(ar, locale) : status;
};

interface TrendMonth {
  monthKey: string;
  averageScore: number | null;
  maxScore: number;
  employeesScored: number;
  monitoredEmployees: number;
  coveragePercent: number | null;
  monitoringGap: boolean;
  sourceCounts: { followUps: number };
}

/** SVG sparkline of the monthly canonical scores (RTL-safe, pure SVG). */
function TrendSparkline({ months }: { months: TrendMonth[] }) {
  const width = 320;
  const height = 64;
  const scored = months.filter((m) => m.averageScore !== null);
  if (scored.length < 2) return null;
  const max = Math.max(...scored.map((m) => m.averageScore ?? 0), 10);
  const step = width / (months.length - 1);
  const points = months.map((m, i) => {
    const x = width - i * step; // newest month on the right in LTR coords; RTL flips visually
    const y = height - 6 - ((m.averageScore ?? 0) / max) * (height - 16);
    return { x, y, gap: m.monitoringGap, score: m.averageScore, monthKey: m.monthKey };
  });
  const path = points
    .filter((p) => p.score !== null)
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ');
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-16" role="img" aria-label="risk trend">
      <path d={path} fill="none" stroke="currentColor" className="text-brand-400" strokeWidth="2" strokeLinejoin="round" />
      {points.map((p) => (
        <circle
          key={p.monthKey}
          cx={p.x}
          cy={p.y}
          r={p.gap ? 2.5 : 3.5}
          className={p.gap ? 'fill-none stroke-slate-500' : scoreColor(p.score ?? 0).replace('text-', 'fill-')}
          strokeWidth={p.gap ? 1.5 : 0}
        />
      ))}
    </svg>
  );
}

export function RiskEmployeeIntelligence({
  employeeId,
  month,
  employee,
}: {
  employeeId: string;
  month: string | null;
  /** The selected card's canonical row — identity + score + server
   *  recommendations for the printable report (P1-E). */
  employee?: RiskEmployeePrintSource;
}) {
  const { locale } = useLanguage();
  const [traceOpen, setTraceOpen] = useState(false);
  const [printPending, setPrintPending] = useState(false);
  const printOpenedRef = useRef(false);

  const trendQuery = useRiskTrend(6, employeeId);
  const traceQuery = useRiskTrace(traceOpen ? employeeId : null, month);

  const series: TrendMonth[] | null = trendQuery.data?.trend?.series ?? null;
  const direction: string | null = trendQuery.data?.trend?.direction ?? null;
  const gapMonths = series?.filter((m) => m.monitoringGap).length ?? 0;

  const trace = traceQuery.data && !traceQuery.data.__notFound ? traceQuery.data : null;

  // §P1-E — the print action needs BOTH canonical payloads. The first
  // click opens the trace fetch; once trend + trace have data the
  // model is composed from those SAME payloads (never recomputed) and
  // pushed to the shared print host exactly once. No state writes
  // here — the button's disabled logic self-resolves once trace lands.
  useEffect(() => {
    if (!printPending || printOpenedRef.current) return;
    if (!trendQuery.data || !trace || !employee) return;
    printOpenedRef.current = true;
    openPrintReport(riskEmployeeToPrintModel({
      employee,
      trace: trace as never,
      trend: trendQuery.data.trend as never,
      locale,
      periodLabel: trace.basisLabel,
    }));
  }, [printPending, trendQuery.data, trace, employee, locale]);

  const handlePrint = () => {
    if (!employee) return;
    printOpenedRef.current = false;
    if (trace) {
      setPrintPending(true); // trace already loaded → effect fires
    } else {
      setTraceOpen(true);    // triggers the trace fetch; effect prints on arrival
      setPrintPending(true);
    }
  };

  return (
    <Card className="border-slate-700/40 bg-slate-900/40">
      <CardHeader className="px-4 pt-3.5 pb-1">
        <CardTitle className="text-slate-200 text-sm font-semibold flex items-center gap-2">
          <History className="size-4 text-brand-400" />
          <T>الاتجاه الزمني ومصادر الخطر</T>
        </CardTitle>
      </CardHeader>
      <CardContent className="px-4 pb-3.5 space-y-3">
        {/* ── Trend — canonical monthly scores + honest coverage note ── */}
        {trendQuery.isLoading && (
          <div className="flex items-center gap-2 text-slate-500 text-xs py-2">
            <Loader2 className="size-3.5 animate-spin" />
            <T>جارٍ تحميل الاتجاه الزمني…</T>
          </div>
        )}
        {series && (
          <div>
            <TrendSparkline months={series} />
            <div className="flex items-center justify-between mt-1 text-[10px] text-slate-500">
              <span>{formatMonthKey(series[0]?.monthKey ?? '', locale)}</span>
              {direction === 'worsening' && <span className="flex items-center gap-1 text-red-400"><TrendingUp className="size-3" /><T>اتجاه تصاعدي</T></span>}
              {direction === 'improving' && <span className="flex items-center gap-1 text-green-400"><TrendingDown className="size-3" /><T>اتجاه تحسن</T></span>}
              {(direction === 'stable' || direction === null) && <span className="flex items-center gap-1 text-slate-500"><Minus className="size-3" /><T>مستقر</T></span>}
              <span>{formatMonthKey(series[series.length - 1]?.monthKey ?? '', locale)}</span>
            </div>
            {/* §6.3 — reduced monitoring is NEVER an improvement */}
            {gapMonths > 0 && (
              <div className="mt-2 rounded-md border border-amber-500/25 bg-amber-500/8 px-2.5 py-1.5 text-[10px] text-amber-200 flex items-start gap-1.5">
                <ShieldQuestion className="size-3.5 shrink-0 mt-0.5" />
                <span>
                  <T>انتباه: </T>{formatInteger(gapMonths, locale)}<T> من الأشهر الأخيرة بدون أي متابعات جودة مسجلة ضمن صلاحياتك — انخفاض الخطر فيها قد يعني انخفاض التغطية الرصدية وليس تحسن الفعلي.</T>
                </span>
              </div>
            )}
          </div>
        )}

        {/* ── Traceability — the records behind the score ── */}
        <Button
          size="sm"
          variant="outline"
          className="w-full text-xs bg-slate-800/60 border-slate-700/60 text-slate-300 hover:bg-slate-800 hover:text-white"
          onClick={() => setTraceOpen((v) => !v)}
        >
          <Eye className="size-3.5 ml-1" />
          {traceOpen ? <T>إخفاء سجلات المصدر</T> : <T>عرض سجلات المصدر لهذا الخطر</T>}
        </Button>

        {/* ── P1-E — printable employee risk report (canonical sources only) ── */}
        {employee && (
          <Button
            size="sm"
            variant="outline"
            disabled={printPending && !trace}
            className="w-full text-xs border-brand-500/30 text-brand-300 hover:bg-brand-500/10"
            onClick={handlePrint}
          >
            {printPending && !trace
              ? <Loader2 className="size-3.5 ml-1 animate-spin" />
              : <Printer className="size-3.5 ml-1" />}
            <T>طباعة تقرير المخاطر</T>
          </Button>
        )}

        {traceOpen && traceQuery.isLoading && (
          <div className="flex items-center gap-2 text-slate-500 text-xs py-2">
            <Loader2 className="size-3.5 animate-spin" />
            <T>جارٍ تحميل السجلات المصدرية…</T>
          </div>
        )}

        {traceOpen && trace && (
          <div className="space-y-2">
            <p className="text-[10px] text-slate-500">{trace.basisLabel}</p>

            {/* risk-v2 — the canonical evidence breakdown (§9): incidents
                behind the score, recurrence context, unresolved and
                excluded records with reasons. Everything the viewer may
                not see is already omitted server-side. */}
            {trace.riskAssessment?.available && <V2TraceEvidenceSection v2={trace.riskAssessment} />}

            {trace.risk?.breakdown
              ? TRACE_FACTOR_ORDER.filter((k) => (trace.risk.breakdown[k]?.count ?? 0) > 0).map((k) => {
                  const entry = trace.risk.breakdown[k];
                  const recs = trace.factorRecords?.[k] ?? [];
                  return (
                    <div key={k} className="rounded-md border border-slate-700/40 bg-slate-800/40 px-2.5 py-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-300">{FACTOR_AR[k] ?? k}</span>
                        <span className="text-slate-400">
                          <span className="text-white font-semibold">{formatInteger(entry.count, locale)}</span>
                          {' · '}
                          {formatInteger(entry.points, locale)}<T> نقطة</T>
                        </span>
                      </div>
                      {recs.length > 0 && (
                        /* §1.4 — the number of source records, not their
                           database ids (the v2 trace above lists each
                           record by title with its navigation link). */
                        <p className="text-[9px] text-slate-600 mt-0.5">
                          {formatInteger(recs.length, locale)} <T>سجل مصدري</T>
                        </p>
                      )}
                    </div>
                  );
                })
              : (
                <p className="text-[11px] text-slate-500"><T>لا توجد عوامل خطر مسجلة لهذا الموظف في هذه الفترة.</T></p>
              )}

            {/* Follow-up source records — the Quality monitoring trail */}
            {trace.records?.followUps?.length > 0 && (
              <div>
                <p className="text-[10px] text-slate-500 mb-1"><T>سجلات المتابعة المصدرية:</T></p>
                <div className="space-y-1">
                  {trace.records.followUps.slice(0, 8).map((f: any) => (
                    <div key={f.id} className="flex items-center justify-between gap-2 rounded bg-slate-800/30 px-2 py-1 text-[10px]">
                      <span className="text-slate-300 truncate">{f.subject}</span>
                      <span className="text-slate-600 shrink-0">{f.date} · {f.typeLabel}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Corrective actions context (CAPA) */}
            {trace.records?.capaCases?.length > 0 && (
              <div>
                <p className="text-[10px] text-slate-500 mb-1"><T>الإجراءات التصحيحية (كابا):</T></p>
                <div className="space-y-1">
                  {trace.records.capaCases.slice(0, 5).map((c: any) => (
                    <div key={c.id} className="flex items-center justify-between gap-2 rounded bg-slate-800/30 px-2 py-1 text-[10px]">
                      {/* §1.4 — title or a localized fallback, never the id; status via its label. */}
                      <span className="text-slate-300 truncate">
                        {c.title || translateUIText('إجراء تصحيحي — كابا', locale)}
                      </span>
                      <span className="text-slate-600 shrink-0">{capaStatusLabel(c.status, locale)}{c.correctiveDueDate ? ` · ${c.correctiveDueDate}` : ''}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {trace.monitoringCoverage && (
              <p className="text-[10px] text-slate-500 pt-1 border-t border-slate-700/40">
                <T>تغطية الرصد في الفترة: </T>
                {formatInteger(trace.monitoringCoverage.followUpsRecorded, locale)}
                <T> متابعة على </T>
                {formatInteger(trace.monitoringCoverage.monitoredEmployees, locale)}
                <T> موظف.</T>
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
