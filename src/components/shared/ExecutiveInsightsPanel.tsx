'use client';

// ══════════════════════════════════════════════════════════════
//  Executive Insights Panel — Phase 3 §G/§H (management view)
//
//  Renders the DETERMINISTIC executive-insights facts
//  (/api/executive-insights) with evidence, limitations and the
//  suggested investigation per insight — plus an optional ADVISORY
//  Arabic AI summary (/api/ai/insights-summary) behind the same
//  permission. Advisory statuses surface honestly (unavailable /
//  rate-limited / insufficient data) and never replace the facts.
// ══════════════════════════════════════════════════════════════

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Loader2, Lightbulb, AlertTriangle, Info, Sparkles, X, ShieldQuestion } from 'lucide-react';
import { T } from '@/lib/i18n/T';
import { translateUIText } from '@/lib/i18n/ui-text';
import { useLanguage } from '@/lib/i18n/language-context';
import { apiFetch } from '@/lib/api-fetch';
import { formatInteger } from '@/lib/i18n/format';

interface ExecutiveInsight {
  kind: string;
  level: 'info' | 'attention' | 'urgent';
  title: string;
  what: string;
  period: string;
  population: string;
  evidence: { recordCount: number; recordIds: string[]; employeeIds: string[]; departments: string[] };
  whyItMatters: string;
  limitations: string[];
  suggestedAttention: string;
}

interface InsightsResponse {
  periodLabel: string;
  windowMonths: string[];
  scopedEmployees: number;
  insights: ExecutiveInsight[];
  basisNotes: string[];
  generatedAt: string;
}

interface AIStatus {
  status: string;
  message?: string;
  result?: {
    executiveSummary: string;
    themes: string[];
    reviewItems: string[];
    limitations: string[];
    provider: string;
    model: string;
  };
}

const LEVEL_CONFIG: Record<string, { border: string; bg: string; text: string; icon: typeof Info; label: string }> = {
  urgent: { border: 'border-red-500/30', bg: 'bg-red-500/8', text: 'text-red-400', icon: AlertTriangle, label: 'عاجل' },
  attention: { border: 'border-amber-500/30', bg: 'bg-amber-500/8', text: 'text-amber-400', icon: Info, label: 'يستحق الانتباه' },
  info: { border: 'border-slate-600/40', bg: 'bg-slate-800/30', text: 'text-slate-400', icon: Info, label: 'للعلم' },
};

export function ExecutiveInsightsPanel({ enabled }: { enabled: boolean }) {
  const { locale } = useLanguage();
  const [months, setMonths] = useState(6);
  const [ai, setAi] = useState<AIStatus | null>(null);
  const [aiLoading, setAiLoading] = useState(false);

  const query = useQuery<InsightsResponse>({
    queryKey: ['executiveInsights', months],
    queryFn: () => apiFetch<InsightsResponse>(`/api/executive-insights?months=${months}`),
    staleTime: 60_000,
    enabled,
  });

  const loadAiSummary = async () => {
    setAiLoading(true);
    setAi(null);
    try {
      const res = await apiFetch<AIStatus>('/api/ai/insights-summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ months }),
      });
      setAi(res);
    } catch (err: any) {
      setAi({ status: 'AI_ERROR', message: err?.message || translateUIText('تعذر توليد الملخص الذكي.', locale) });
    } finally {
      setAiLoading(false);
    }
  };

  if (!enabled) return null;

  const insights = query.data?.insights ?? [];

  return (
    <Card className="border-brand-500/25 bg-slate-900/40">
      <CardHeader className="px-4 pt-4 pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-white text-base font-bold flex items-center gap-2">
            <Lightbulb className="size-5 text-brand-400" />
            <T>الرؤى التنفيذية</T>
            <span className="text-[10px] font-normal text-slate-500">{query.data?.periodLabel}</span>
          </CardTitle>
          <div className="flex items-center gap-2">
            <select
              value={months}
              onChange={(e) => setMonths(Number(e.target.value))}
              className="bg-slate-800/70 border border-slate-700/70 rounded-md text-xs text-white px-2 py-1.5"
              aria-label={translateUIText('نافذة التحليل', locale)}
            >
              {[3, 6, 12].map((m) => (
                <option key={m} value={m}>{m} <T>أشهر</T></option>
              ))}
            </select>
            <Button
              size="sm"
              variant="outline"
              disabled={aiLoading || insights.length === 0}
              onClick={() => void loadAiSummary()}
              className="text-xs border-brand-500/30 text-brand-300 hover:bg-brand-500/10"
            >
              {aiLoading ? <Loader2 className="size-3.5 animate-spin ml-1" /> : <Sparkles className="size-3.5 ml-1" />}
              <T>ملخص تنفيذي ذكي (استشاري)</T>
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="px-4 pb-4 space-y-3">
        {/* Basis banner — deterministic facts, advisory AI on top */}
        {query.data?.basisNotes?.slice(0, 1).map((note, i) => (
          <p key={i} className="text-[10px] text-slate-500 flex items-start gap-1.5">
            <ShieldQuestion className="size-3.5 shrink-0 mt-0.5" />
            {note}
          </p>
        ))}

        {query.isLoading && (
          <div className="flex items-center gap-2 text-slate-500 text-xs py-4">
            <Loader2 className="size-4 animate-spin" />
            <T>جارٍ تحليل السجلات ضمن صلاحياتك…</T>
          </div>
        )}

        {query.data && insights.length === 0 && (
          <div className="rounded-lg border border-slate-700/40 bg-slate-800/30 px-4 py-6 text-center">
            <p className="text-slate-400 text-sm"><T>لا توجد رؤى تستحق الانتباه في هذه النافذة ضمن نطاق صلاحياتك.</T></p>
            <p className="text-slate-600 text-xs mt-1"><T>غياب الرؤى قد يعني استقراراً أو انخفاض تغطية الرصد — راجع مؤشر التغطية في مركز المخاطر.</T></p>
          </div>
        )}

        {/* AI advisory summary (§H) — explicit status handling */}
        {ai && (
          <div className="rounded-xl border border-brand-500/30 bg-brand-500/5 px-4 py-3 space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-brand-300 flex items-center gap-1.5">
                <Sparkles className="size-3.5" />
                <T>ملخص تنفيذي — استشاري (يحتاج مراجعة بشرية)</T>
              </p>
              <button onClick={() => setAi(null)} className="p-1 rounded text-slate-500 hover:text-white hover:bg-slate-800">
                <X className="size-3.5" />
              </button>
            </div>
            {ai.status === 'OK' && ai.result ? (
              <div className="space-y-2 text-xs">
                <p className="text-slate-200 leading-relaxed">{ai.result.executiveSummary}</p>
                {ai.result.themes.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {ai.result.themes.map((th, i) => (
                      <Badge key={i} variant="outline" className="text-[10px] border-brand-500/30 text-brand-300">{th}</Badge>
                    ))}
                  </div>
                )}
                {ai.result.reviewItems.length > 0 && (
                  <ul className="list-disc pr-4 space-y-0.5 text-slate-400">
                    {ai.result.reviewItems.map((r, i) => <li key={i}>{r}</li>)}
                  </ul>
                )}
                {ai.result.limitations.length > 0 && (
                  <p className="text-[10px] text-slate-600">{ai.result.limitations.join(' · ')}</p>
                )}
                <p className="text-[9px] text-slate-600">{ai.result.provider} · {ai.result.model}</p>
              </div>
            ) : (
              <p className="text-xs text-slate-400">{ai.message}</p>
            )}
          </div>
        )}

        {/* Deterministic insight cards */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
          {insights.map((ins, i) => {
            const cfg = LEVEL_CONFIG[ins.level] ?? LEVEL_CONFIG.info;
            const Icon = cfg.icon;
            return (
              <div key={`${ins.kind}-${i}`} className={`rounded-lg border ${cfg.border} ${cfg.bg} px-3.5 py-3 space-y-1.5`}>
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs font-bold text-slate-100 flex items-start gap-1.5 leading-relaxed">
                    <Icon className={`size-3.5 shrink-0 mt-0.5 ${cfg.text}`} />
                    {ins.title}
                  </p>
                  <Badge variant="outline" className={`text-[9px] shrink-0 ${cfg.text} ${cfg.border}`}>{translateUIText(cfg.label, locale)}</Badge>
                </div>
                <p className="text-[11px] text-slate-300 leading-relaxed">{ins.what}</p>
                <p className="text-[10px] text-slate-500">{translateUIText('المجال: ', locale)}{ins.population} · {translateUIText('الفترة: ', locale)}{ins.period}</p>
                <p className="text-[10px] text-slate-400 leading-relaxed">
                  <span className="text-slate-500">{translateUIText('لماذا يهم: ', locale)}</span>{ins.whyItMatters}
                </p>
                <p className="text-[10px] text-brand-300/90 leading-relaxed">
                  <span className="text-slate-500">{translateUIText('مراجعة مقترحة: ', locale)}</span>{ins.suggestedAttention}
                </p>
                {(ins.evidence.recordIds.length > 0 || ins.evidence.recordCount > 0) && (
                  <p className="text-[9px] text-slate-600" dir="ltr">
                    {translateUIText('أدلة: ', locale)}{formatInteger(ins.evidence.recordCount, locale)}
                    {ins.evidence.recordIds.length > 0 ? ` · ${ins.evidence.recordIds.slice(0, 5).join(', ')}${ins.evidence.recordIds.length > 5 ? '…' : ''}` : ''}
                  </p>
                )}
                {ins.limitations.length > 0 && (
                  <p className="text-[9px] text-amber-200/60 leading-relaxed">
                    {translateUIText('قيود: ', locale)}{ins.limitations.join(' · ')}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
