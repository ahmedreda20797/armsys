'use client';

// ══════════════════════════════════════════════════════════════
//  FollowUpsAnalyticsSections — the analytical report sections
//  (Global Fix task · Part 3)
//
//  Renders the runner-built §REPORT-ANALYTICS payload (built
//  SERVER-SIDE from the verified rows — the client only presents):
//    • the risk-scope honesty note (Part 4: this is the follow-up-
//      DOMAIN risk within the report scope, via the canonical
//      computeRisk — never presented as the overall Risk Center score)
//    • the executive dashboard (coverage + resolution measurability)
//    • problem analysis: category Pareto + department distribution
//    • time trend (monthly, canonical record date)
//    • resolution performance by category / department
//    • management insights — every message carries its own numbers
//
//  Print-friendly by construction: distribution "bars" are plain
//  bordered divs (no chart library, no SVG, RTL-safe, page-break safe).
//  Arabic-first labels mirror the runner's (the analytics payload is
//  business data; section headings are claimed UI).
// ══════════════════════════════════════════════════════════════

import { memo } from 'react';
import { Info, AlertTriangle, OctagonAlert, ShieldQuestion } from 'lucide-react';
import { useLanguage } from '@/lib/i18n/language-context';
import { T } from '@/lib/i18n/T';
import { formatNumber } from '@/lib/i18n/format';
import type { FollowUpsReportAnalytics } from '@/lib/reports/runners/follow-ups';

const num = (v: number | null | undefined, locale: 'ar' | 'en'): string =>
  v === null || v === undefined ? '—' : formatNumber(v, { locale });

/** A horizontal distribution bar — pure CSS, RTL-aware, printable. */
function ShareBar({ pct, tone = 'brand' }: { pct: number; tone?: 'brand' | 'amber' | 'rose' }) {
  const clamped = Math.max(0, Math.min(100, pct));
  const toneCls = tone === 'amber' ? 'bg-amber-500/70' : tone === 'rose' ? 'bg-rose-500/70' : 'bg-brand-500/70';
  return (
    <div className="h-1.5 w-full rounded-full bg-slate-800/80 print:bg-slate-200" aria-hidden="true">
      <div className={`h-full rounded-full ${toneCls}`} style={{ width: `${clamped}%` }} />
    </div>
  );
}

function SectionHeading({ children }: { children: string }) {
  return (
    <h3 className="text-sm font-bold text-slate-200 border-b border-slate-700/50 pb-1.5 print:text-slate-800 print:border-slate-300">
      <T>{children}</T>
    </h3>
  );
}

const INSIGHT_ICON = {
  info: Info,
  warning: AlertTriangle,
  critical: OctagonAlert,
} as const;

const INSIGHT_TONE = {
  info: 'text-sky-400',
  warning: 'text-amber-400',
  critical: 'text-rose-400',
} as const;

export const FollowUpsAnalyticsSections = memo(function FollowUpsAnalyticsSections({
  analytics,
}: {
  analytics: FollowUpsReportAnalytics;
}) {
  const { locale } = useLanguage();
  const { executive } = analytics;

  return (
    <div className="space-y-5" data-i18n="false">
      {/* ── §RISK-SCOPE honesty note (Part 4.3 — never an overall score) ── */}
      <div className="rounded-lg border border-sky-500/25 bg-sky-500/5 px-3.5 py-2.5 text-[11px] leading-relaxed text-sky-200 flex items-start gap-2 print:border-slate-300 print:text-slate-700">
        <ShieldQuestion className="size-4 shrink-0 mt-0.5" aria-hidden="true" />
        <span>{analytics.scopeNote}</span>
      </div>

      {/* ── Executive dashboard ── */}
      <section className="space-y-2">
        <SectionHeading>الملخص التنفيذي</SectionHeading>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {[
            { label: 'إجمالي السجلات', value: num(executive.totalRecords, locale) },
            { label: 'الموظفون المشمولون', value: num(executive.employees, locale) },
            { label: 'الأقسام الممثلة', value: num(executive.departments, locale) },
            { label: 'فئات المشكلات', value: num(executive.categories, locale) },
            { label: 'قابلة لقياس الحل', value: `${num(executive.measurableResolutionPct, locale)}%` },
            { label: 'متوسط مدة الحل', value: num(executive.avgResolutionDays, locale) },
            { label: 'الوسيط', value: num(executive.medianResolutionDays, locale) },
            { label: 'أسرع حل', value: num(executive.minResolutionDays, locale) },
            { label: 'أبطأ حل', value: num(executive.maxResolutionDays, locale) },
          ].map((item) => (
            <div key={item.label} className="rounded-xl border border-slate-700/50 bg-slate-900/40 px-3 py-2.5 print:border-slate-300">
              <div className="text-[10px] text-slate-400 truncate print:text-slate-500"><T>{item.label}</T></div>
              <div className="text-base font-bold text-slate-100 mt-0.5 tabular-nums print:text-slate-900">{item.value}</div>
            </div>
          ))}
        </div>
      </section>

      {/* ── Problem analysis: category Pareto ── */}
      {analytics.categoryPareto.length > 0 && (
        <section className="space-y-2">
          <SectionHeading>تحليل المشكلات — باريتو الفئات</SectionHeading>
          <div className="rounded-xl border border-slate-700/50 overflow-hidden print:border-slate-300">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-900/60 print:bg-slate-100">
                  <th className="text-right px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>الفئة</T></th>
                  <th className="text-center px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>العدد</T></th>
                  <th className="text-center px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>النسبة</T></th>
                  <th className="text-center px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>التراكمي</T></th>
                  <th className="text-right px-3 py-2 text-slate-400 font-medium print:text-slate-600 w-40"><T>التوزيع</T></th>
                </tr>
              </thead>
              <tbody>
                {analytics.categoryPareto.map((row) => (
                  <tr key={row.typeKey} className="border-t border-slate-800/60 print:border-slate-200">
                    <td className="px-3 py-2 text-slate-200 print:text-slate-800">{row.type}</td>
                    <td className="px-3 py-2 text-center text-slate-300 tabular-nums print:text-slate-800">{formatNumber(row.count, { locale })}</td>
                    <td className="px-3 py-2 text-center text-slate-300 tabular-nums print:text-slate-800">{formatNumber(row.sharePct, { locale })}%</td>
                    <td className="px-3 py-2 text-center text-slate-400 tabular-nums print:text-slate-600">{formatNumber(row.cumulativePct, { locale })}%</td>
                    <td className="px-3 py-2"><ShareBar pct={row.sharePct} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ── Department distribution ── */}
      {analytics.departmentDistribution.length > 0 && (
        <section className="space-y-2">
          <SectionHeading>توزيع المشكلات على الأقسام</SectionHeading>
          <div className="rounded-xl border border-slate-700/50 overflow-hidden print:border-slate-300">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-900/60 print:bg-slate-100">
                  <th className="text-right px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>القسم</T></th>
                  <th className="text-center px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>السجلات</T></th>
                  <th className="text-center px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>الموظفون</T></th>
                  <th className="text-center px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>النسبة</T></th>
                  <th className="text-right px-3 py-2 text-slate-400 font-medium print:text-slate-600 w-40"><T>التوزيع</T></th>
                </tr>
              </thead>
              <tbody>
                {analytics.departmentDistribution.map((row) => (
                  <tr key={row.department} className="border-t border-slate-800/60 print:border-slate-200">
                    <td className="px-3 py-2 text-slate-200 print:text-slate-800">{row.department}</td>
                    <td className="px-3 py-2 text-center text-slate-300 tabular-nums print:text-slate-800">{formatNumber(row.count, { locale })}</td>
                    <td className="px-3 py-2 text-center text-slate-300 tabular-nums print:text-slate-800">{formatNumber(row.employees, { locale })}</td>
                    <td className="px-3 py-2 text-center text-slate-300 tabular-nums print:text-slate-800">{formatNumber(row.sharePct, { locale })}%</td>
                    <td className="px-3 py-2"><ShareBar pct={row.sharePct} tone="amber" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ── Time trend ── */}
      {analytics.monthlyTrend.length > 1 && (
        <section className="space-y-2">
          <SectionHeading>التغير عبر الفترات</SectionHeading>
          <div className="rounded-xl border border-slate-700/50 overflow-hidden print:border-slate-300">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-900/60 print:bg-slate-100">
                  <th className="text-right px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>الشهر</T></th>
                  <th className="text-center px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>السجلات</T></th>
                  <th className="text-right px-3 py-2 text-slate-400 font-medium print:text-slate-600"><T>أعلى فئة</T></th>
                </tr>
              </thead>
              <tbody>
                {analytics.monthlyTrend.map((row) => (
                  <tr key={row.monthKey} className="border-t border-slate-800/60 print:border-slate-200">
                    <td className="px-3 py-2 text-slate-200 print:text-slate-800">{row.monthKey}</td>
                    <td className="px-3 py-2 text-center text-slate-300 tabular-nums print:text-slate-800">{formatNumber(row.count, { locale })}</td>
                    <td className="px-3 py-2 text-slate-400 print:text-slate-600">{row.topCategory ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ── Resolution performance ── */}
      {(analytics.resolutionByCategory.length > 0 || analytics.resolutionByDepartment.length > 0) && (
        <section className="space-y-2">
          <SectionHeading>أداء الحل (الحالات المقيسة فقط — لم تُحل لا تدخل الحساب)</SectionHeading>
          <div className="grid gap-4 lg:grid-cols-2">
            {[
              { title: 'حسب فئة المشكلة', rows: analytics.resolutionByCategory },
              { title: 'حسب القسم', rows: analytics.resolutionByDepartment },
            ].map((block) => block.rows.length > 0 && (
              <div key={block.title} className="rounded-xl border border-slate-700/50 overflow-hidden print:border-slate-300">
                <p className="px-3 py-2 text-[11px] font-semibold text-slate-300 bg-slate-900/60 print:text-slate-700 print:bg-slate-100"><T>{block.title}</T></p>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-900/40 print:bg-slate-50">
                      <th className="text-right px-3 py-1.5 text-slate-400 font-medium print:text-slate-600"><T>المجموعة</T></th>
                      <th className="text-center px-3 py-1.5 text-slate-400 font-medium print:text-slate-600"><T>مقيسة</T></th>
                      <th className="text-center px-3 py-1.5 text-slate-400 font-medium print:text-slate-600"><T>متوسط (يوم)</T></th>
                      <th className="text-center px-3 py-1.5 text-slate-400 font-medium print:text-slate-600"><T>وسيط (يوم)</T></th>
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row) => (
                      <tr key={row.group} className="border-t border-slate-800/60 print:border-slate-200">
                        <td className="px-3 py-1.5 text-slate-200 print:text-slate-800">{row.group}</td>
                        <td className="px-3 py-1.5 text-center text-slate-300 tabular-nums print:text-slate-800">{formatNumber(row.measurable, { locale })}</td>
                        <td className="px-3 py-1.5 text-center text-slate-300 tabular-nums print:text-slate-800">{num(row.avgDays, locale)}</td>
                        <td className="px-3 py-1.5 text-center text-slate-300 tabular-nums print:text-slate-800">{num(row.medianDays, locale)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ── §REPORT-ANALYTICS — management attention (Part 10.4) ──
          Server-built, deterministic, each item carries its own source
          record count + ids (evidence-linked). */}
      {analytics.managementAttention.length > 0 && (
        <section className="space-y-2">
          <SectionHeading>أولويات تستدعي انتباه الإدارة</SectionHeading>
          <ul className="space-y-1.5">
            {analytics.managementAttention.map((item, i) => {
              const Icon = INSIGHT_ICON[item.severity] ?? Info;
              return (
                <li
                  key={i}
                  className="rounded-lg border border-slate-700/40 bg-slate-900/40 px-3 py-2 text-xs text-slate-200 leading-relaxed print:border-slate-300 print:text-slate-800"
                >
                  <div className="flex items-start gap-2">
                    <Icon className={`size-3.5 shrink-0 mt-0.5 ${INSIGHT_TONE[item.severity] ?? 'text-sky-400'}`} aria-hidden="true" />
                    <span className="font-semibold">{item.title}</span>
                  </div>
                  <p className="mt-1 pr-6 text-slate-300 print:text-slate-700">{item.detail}</p>
                  {item.recordIds.length > 0 && (
                    <p className="mt-1 pr-6 text-[10px] text-slate-500 print:text-slate-500">
                      <T>السجلات المصدر: </T>
                      {formatNumber(item.recordIds.length, { locale })}
                      <span className="hidden print:inline"> — {item.recordIds.join(', ')}</span>
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* ── §REPORT-ANALYTICS — corrective-action outcome context (Part 10.3) ──
          Counts only; the note explicitly declines a causation claim. */}
      {analytics.correctiveActions && (
        <section className="space-y-2">
          <SectionHeading>الإجراءات التصحيحية — سياق النتائج</SectionHeading>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div className="rounded-xl border border-slate-700/50 bg-slate-900/40 p-3 print:border-slate-300">
              <div className="text-[11px] text-slate-400"><T>سجلات بإجراء مسجل</T></div>
              <div className="text-lg font-bold text-slate-100 tabular-nums print:text-slate-800">{formatNumber(analytics.correctiveActions.recordsWithAction, { locale })}</div>
            </div>
            <div className="rounded-xl border border-slate-700/50 bg-slate-900/40 p-3 print:border-slate-300">
              <div className="text-[11px] text-slate-400"><T>حُلت بعد إجراء</T></div>
              <div className="text-lg font-bold text-emerald-400 tabular-nums print:text-slate-800">{formatNumber(analytics.correctiveActions.resolvedWithAction, { locale })}</div>
            </div>
            <div className="rounded-xl border border-slate-700/50 bg-slate-900/40 p-3 print:border-slate-300">
              <div className="text-[11px] text-slate-400"><T>ما زالت نشطة</T></div>
              <div className="text-lg font-bold text-amber-400 tabular-nums print:text-slate-800">{formatNumber(analytics.correctiveActions.openWithAction, { locale })}</div>
            </div>
          </div>
          <p className="text-[11px] text-slate-400 leading-relaxed print:text-slate-600">{analytics.correctiveActions.note}</p>
        </section>
      )}

      {/* ── Management insights ── */}
      {analytics.insights.length > 0 && (
        <section className="space-y-2">
          <SectionHeading>رؤى إدارية وأولويات التحسين</SectionHeading>
          <ul className="space-y-1.5">
            {analytics.insights.map((insight, i) => {
              const Icon = INSIGHT_ICON[insight.severity] ?? Info;
              return (
                <li
                  key={i}
                  className="flex items-start gap-2 rounded-lg border border-slate-700/40 bg-slate-900/40 px-3 py-2 text-xs text-slate-200 leading-relaxed print:border-slate-300 print:text-slate-800"
                >
                  <Icon className={`size-3.5 shrink-0 mt-0.5 ${INSIGHT_TONE[insight.severity] ?? 'text-sky-400'}`} aria-hidden="true" />
                  <span>{insight.message}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
});
