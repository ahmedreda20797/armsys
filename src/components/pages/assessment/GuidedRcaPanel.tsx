'use client';

// ══════════════════════════════════════════════════════════════
//  GuidedRcaPanel — Finding-linked Guided Root Cause Investigation (§9)
//
//  Ordinary managers don't need to know "FMEA" or "Ishikawa":
//    • Select an actual finding (or arrive via "تحليل السبب الجذري")
//    • System recommends the most suitable investigation style
//    • Guided prompts for 5-Whys; plain Arabic explanations for FMEA
//    • Suggested causes stay labeled hypotheses until human validation
//    • Experienced Quality Managers can still pick any method manually
// ══════════════════════════════════════════════════════════════

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle, CheckCircle2, Compass, Loader2, Plus,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { apiFetch } from '@/lib/query-provider';
import { T } from '@/lib/i18n/T';
import { formatInteger } from '@/lib/i18n/format';
import type { AssessmentFinding, RcaMethodRecommendation } from '@/lib/assessment/types';
import { RCA_PLAIN_AR } from './labels';

interface RcaRecord {
  id: string;
  method: string;
  findingId: string | null;
  payload?: Record<string, unknown> | null;
  suggestedCauses?: Array<{ category: string; description: string; source: string }>;
  confirmedCauses?: Array<{ category: string; description: string; validatedBy: string; validatedAt: string }>;
  correlationNote: string | null;
  capaId: string | null;
}

interface RcaListResponse {
  data: RcaRecord[];
  total: number;
  recommendation: RcaMethodRecommendation | null;
  fiveWhysPrompts: string[];
}

interface Bundle {
  findings: AssessmentFinding[];
}

interface GuidedRcaPanelProps {
  assessmentId: string;
  initialFindingId?: string | null;
  canUpdate: boolean;
  isAdminView: boolean;
  onInvalidate: () => void;
}

const FMEA_GUIDE_AR = {
  severity: 'الخطورة (1–10): حجم الضرر إذا حدث الفشل (10 = أثر حرج)',
  occurrence: 'التكرار (1–10): مدى تكرار حدوث المشكلة (10 = شبه دائم)',
  detection: 'الاكتشاف (1–10): صعوبة اكتشاف الخطأ قبل وصوله للعميل (10 = يكاد لا يُكتشف)',
};

export function GuidedRcaPanel({
  assessmentId, initialFindingId, canUpdate, isAdminView, onInvalidate,
}: GuidedRcaPanelProps) {
  const [focusFindingId, setFocusFindingId] = useState<string>(initialFindingId ?? '');
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Adjust state during render when the parent hands us a new finding to
  // analyze (the codebase's prop→state pattern — no cascading effect).
  const [lastInitialFinding, setLastInitialFinding] = useState<string | null>(initialFindingId ?? null);
  if (initialFindingId && initialFindingId !== lastInitialFinding) {
    setLastInitialFinding(initialFindingId);
    setFocusFindingId(initialFindingId);
    setCreating(true);
  }

  const rcaQuery = useQuery({
    queryKey: ['assessment', 'rca', assessmentId, focusFindingId],
    queryFn: () => apiFetch<RcaListResponse>(
      `/api/assessment/rca?assessmentId=${assessmentId}${focusFindingId ? `&findingId=${focusFindingId}` : ''}`,
    ),
    staleTime: 10_000,
  });

  const bundleQuery = useQuery({
    queryKey: ['assessment', 'detail', assessmentId],
    queryFn: () => apiFetch<Bundle>(`/api/assessment/${assessmentId}`),
    staleTime: 15_000,
  });

  const refresh = () => {
    onInvalidate();
    void rcaQuery.refetch();
  };

  const validateCause = async (r: RcaRecord, index: number) => {
    setBusyId(r.id);
    setError(null);
    try {
      await apiFetch(`/api/assessment/rca/${r.id}`, {
        method: 'PUT',
        body: JSON.stringify({ op: 'validate_cause', index }),
      });
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  if (rcaQuery.isLoading) {
    return <Skeleton className="h-36 w-full rounded-xl bg-slate-800/40" />;
  }
  if (rcaQuery.isError || !rcaQuery.data) {
    return (
      <Card className="border-slate-700/40 bg-slate-800/30">
        <CardContent className="py-6 text-center text-xs text-slate-400">
          <Button size="sm" variant="outline" onClick={() => void rcaQuery.refetch()}><T>إعادة المحاولة</T></Button>
        </CardContent>
      </Card>
    );
  }

  const records = rcaQuery.data.data ?? [];
  const prompts = rcaQuery.data.fiveWhysPrompts ?? [];
  const recommendation = rcaQuery.data.recommendation;
  const findings = (bundleQuery.data?.findings ?? []).filter((f) => f.kind !== 'strength');
  const findingById = new Map(findings.map((f) => [f.id, f]));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-bold text-slate-100"><T>تحليل الأسباب الجذرية</T></p>
          <p className="text-[11px] text-slate-400"><T>اربط التحقيق بنتيجة فعلية لتحديد السبب الجذري قبل بناء خطة التحسين</T></p>
        </div>
        {canUpdate && (
          <Button size="sm" onClick={() => setCreating(true)} className="bg-brand-600 hover:bg-brand-700 text-white gap-1.5">
            <Plus className="size-4" /><T>بدء تحقيق جديد</T>
          </Button>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{error}</div>
      )}

      {records.length === 0 && (
        <Card className="border-slate-700/40 bg-slate-800/30">
          <CardContent className="py-8 text-center text-xs text-slate-400">
            <T>لا توجد تحقيقات مسجلة بعد — ابدأ تحليلاً من إحدى النتائج المسجلة</T>
          </CardContent>
        </Card>
      )}

      <div className="space-y-2.5">
        {records.map((r) => {
          const linked = r.findingId ? findingById.get(r.findingId) : null;
          const methodInfo = RCA_PLAIN_AR[r.method];
          return (
            <Card key={r.id} className="border-slate-700/40 bg-slate-800/30">
              <CardContent className="p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge variant="outline" className="border-brand-500/30 bg-brand-500/10 text-brand-200 text-[10px]">
                      {methodInfo?.label ?? r.method}
                    </Badge>
                    {linked && <span className="text-xs font-semibold text-slate-100">{linked.title}</span>}
                  </div>
                  {r.capaId && (
                    <Badge variant="outline" className="border-sky-500/30 bg-sky-500/10 text-sky-300 text-[10px]">
                      مرتبط بإجراء تصحيحي: {r.capaId}
                    </Badge>
                  )}
                </div>

                <RcaPayloadView payload={r.payload} method={r.method} isAdminView={isAdminView} />

                {(r.suggestedCauses ?? []).length > 0 && (
                  <div className="rounded-lg border border-sky-500/25 bg-sky-500/5 p-2.5 space-y-1.5">
                    <p className="text-[11px] font-bold text-sky-200"><T>فرضيات مقترحة (تحتاج تأكيدك قبل الاعتماد)</T></p>
                    {(r.suggestedCauses ?? []).map((c, i) => (
                      <div key={`${c.category}-${i}`} className="flex items-center gap-2 text-xs text-slate-200">
                        <AlertTriangle className="size-3.5 text-amber-400 shrink-0" />
                        <span className="flex-1">{c.description}</span>
                        {canUpdate && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-6 text-[10px] border-emerald-500/40 text-emerald-300"
                            disabled={busyId === r.id}
                            onClick={() => void validateCause(r, i)}
                          >
                            <T>اعتماد كسبب جذري</T>
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {(r.confirmedCauses ?? []).length > 0 && (
                  <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-2.5 space-y-1.5">
                    <p className="text-[11px] font-bold text-emerald-300"><T>أسباب جذرية معتمدة</T></p>
                    {(r.confirmedCauses ?? []).map((c, i) => (
                      <div key={`${c.category}-${i}`} className="flex items-center gap-2 text-xs text-slate-200">
                        <CheckCircle2 className="size-3.5 text-emerald-400 shrink-0" />
                        <span>{c.description}</span>
                      </div>
                    ))}
                  </div>
                )}

                {isAdminView && r.correlationNote && (
                  <p className="text-[10px] text-slate-500">{r.correlationNote}</p>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>

      <GuidedRcaDialog
        key={creating ? 'rca-dlg-open' : 'rca-dlg-closed'}
        open={creating}
        onOpenChange={(o) => {
          setCreating(o);
          if (!o && initialFindingId) setFocusFindingId('');
        }}
        assessmentId={assessmentId}
        findings={findings}
        defaultFindingId={focusFindingId}
        serverRecommendation={recommendation}
        fiveWhysPrompts={prompts}
        onDone={() => {
          refresh();
          setCreating(false);
        }}
      />
    </div>
  );
}

function RcaPayloadView({ payload, method, isAdminView }: {
  payload?: Record<string, unknown> | null; method: string; isAdminView: boolean;
}) {
  const safe = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  if (method === 'five_whys') {
    const steps = (Array.isArray(safe.steps) ? safe.steps : []) as Array<{ why: string; answer: string }>;
    return (
      <ol className="space-y-1 text-xs text-slate-300">
        {steps.map((s, i) => (
          <li key={i}>
            <span className="text-slate-500">{i + 1}. {s.why}</span> — <span className="text-slate-100">{s.answer}</span>
          </li>
        ))}
        {safe.rootCause ? <li className="text-brand-300 font-semibold pt-1"><T>السبب الجذري المستخلص:</T> {String(safe.rootCause)}</li> : null}
      </ol>
    );
  }
  if (method === 'fishbone') {
    const cats = (Array.isArray(safe.categories) ? safe.categories : []) as Array<{ label: string; causes?: string[] }>;
    return (
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-xs">
        {cats.map((c) => (
          <div key={c.label} className="rounded-md border border-slate-700/50 bg-slate-900/40 px-2.5 py-2">
            <p className="text-slate-400 text-[10px] font-bold mb-0.5">{c.label}</p>
            {(c.causes ?? []).length === 0 ? <p className="text-slate-600">—</p> : (c.causes ?? []).map((x, i) => <p key={i} className="text-slate-200">{x}</p>)}
          </div>
        ))}
      </div>
    );
  }
  if (method === 'pareto') {
    const entries = (Array.isArray(safe.entries) ? safe.entries : []) as Array<{ label: string; count: number; cumulativeShare: number }>;
    if (entries.length === 0) {
      return <p className="text-xs text-slate-500"><T>لا توجد نتائج كافية لتحديد الأولويات بعد</T></p>;
    }
    return (
      <ul className="space-y-1 text-xs text-slate-300">
        {entries.map((e) => (
          <li key={e.label} className="flex justify-between gap-2">
            <span>{e.label}</span>
            <span className="tabular-nums text-slate-400">{formatInteger(e.count)} · {formatInteger(Math.round(e.cumulativeShare * 100))}%</span>
          </li>
        ))}
      </ul>
    );
  }
  if (method === 'fmea') {
    const items = (Array.isArray(safe.items) ? safe.items : []) as Array<{ failure: string; severity: number; occurrence: number; detection: number; rpn: number }>;
    return (
      <ul className="space-y-1.5 text-xs text-slate-300">
        {items.map((it, i) => (
          <li key={i} className="rounded-md border border-slate-700/50 bg-slate-900/40 px-2.5 py-2 flex flex-wrap justify-between gap-2">
            <span className="font-medium text-slate-100">{it.failure}</span>
            <span className="tabular-nums text-slate-400">
              {isAdminView
                ? `الخطورة ${it.severity} × التكرار ${it.occurrence} × الاكتشاف ${it.detection} = ${formatInteger(it.rpn)}`
                : `أولوية الخطر: ${formatInteger(it.rpn)} / 1000`}
            </span>
          </li>
        ))}
      </ul>
    );
  }
  if (method === 'recurrence') {
    const rec = (Array.isArray(safe.recurring) ? safe.recurring : []) as Array<{ id: string; title: string; recurrenceOf: string | null }>;
    if (rec.length === 0) {
      return <p className="text-xs text-slate-500"><T>لم يُكتشف تكرار نتائج في هذا التقييم</T></p>;
    }
    return (
      <ul className="space-y-1 text-xs text-slate-300">
        {rec.map((x) => <li key={x.id}>{x.title} <span className="text-slate-500">← {x.recurrenceOf}</span></li>)}
      </ul>
    );
  }
  const deps = (Array.isArray(safe.dependencies) ? safe.dependencies : []) as string[];
  if (deps.length === 0) return <p className="text-xs text-slate-500"><T>لا توجد اعتماديات مسجلة</T></p>;
  return <ul className="space-y-1 text-xs text-slate-300">{deps.map((d, i) => <li key={i}>• {d}</li>)}</ul>;
}

function GuidedRcaDialog({
  open, onOpenChange, assessmentId, findings, defaultFindingId,
  serverRecommendation, fiveWhysPrompts, onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  assessmentId: string;
  findings: AssessmentFinding[];
  defaultFindingId: string;
  serverRecommendation: RcaMethodRecommendation | null;
  fiveWhysPrompts: string[];
  onDone: () => void;
}) {
  const [findingId, setFindingId] = useState(defaultFindingId);
  const [method, setMethod] = useState<string>(serverRecommendation?.method ?? 'five_whys');
  const [steps, setSteps] = useState<Array<{ why: string; answer: string }>>([{ why: fiveWhysPrompts[0] ?? 'ما الذي حدث؟', answer: '' }]);
  const [causes, setCauses] = useState([{ category: 'man', description: '' }]);
  const [items, setItems] = useState([{ failure: '', severity: '5', occurrence: '5', detection: '5' }]);
  const [deps, setDeps] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The parent remounts this dialog on every open (key=creating), so the
  // useState initializers above ARE the per-open form reset — no effect.

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      const body: Record<string, unknown> = { assessmentId, method, findingId: findingId || undefined };
      if (method === 'five_whys') body.steps = steps;
      if (method === 'fishbone') body.causes = causes;
      if (method === 'fmea') body.items = items.map((it) => ({ ...it, severity: Number(it.severity), occurrence: Number(it.occurrence), detection: Number(it.detection) }));
      if (method === 'dependency') body.dependencies = deps.split('\n').map((s) => s.trim()).filter(Boolean);
      await apiFetch('/api/assessment/rca', { method: 'POST', body: JSON.stringify(body) });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[92vh] flex flex-col bg-slate-900 border-slate-700/60 text-white">
        <DialogHeader>
          <DialogTitle className="text-sm"><T>تحقيق سبب جذري لمشكلة</T></DialogTitle>
          <DialogDescription className="text-slate-400 text-xs">
            <T>اختر النتيجة المرتبطة وأجب عن الأسئلة الإرشادية للوصول إلى السبب الحقيقي</T>
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto space-y-4 py-1 pe-1">
          <div className="space-y-1">
            <label className="text-[11px] text-slate-400"><T>النتيجة المراد تحليلها</T></label>
            <Select value={findingId || '__none__'} onValueChange={(v) => setFindingId(v === '__none__' ? '' : v)}>
              <SelectTrigger className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs">
                <SelectValue placeholder="اختر نتيجة من التقييم" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__"><T>تحليل عام للتقييم</T></SelectItem>
                {findings.map((f) => (
                  <SelectItem key={f.id} value={f.id}>{f.title}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {serverRecommendation && findingId === defaultFindingId && (
            <div className="rounded-lg border border-brand-500/30 bg-brand-500/10 p-3 flex items-start gap-2.5">
              <Compass className="size-4 text-brand-300 shrink-0 mt-0.5" />
              <div className="text-xs space-y-0.5">
                <p className="font-semibold text-brand-200">
                  <T>الأسلوب المقترح لهذه الحالة:</T> {RCA_PLAIN_AR[serverRecommendation.method]?.label}
                </p>
                <p className="text-[11px] text-slate-300">{serverRecommendation.reason}</p>
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-[11px] text-slate-400"><T>كيف تود التحقيق في هذه المشكلة؟</T></label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {Object.entries(RCA_PLAIN_AR).map(([key, meta]) => {
                const active = method === key;
                const isRec = serverRecommendation?.method === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setMethod(key)}
                    className={`text-start rounded-lg border p-2.5 transition-colors ${
                      active
                        ? 'border-brand-500/60 bg-brand-500/15 text-white'
                        : 'border-slate-700/50 bg-slate-800/30 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold">{meta.label}</span>
                      {isRec && <Badge variant="outline" className="text-[9px] border-brand-400/40 text-brand-200">مقترح</Badge>}
                    </div>
                    <p className="text-[10px] text-slate-400 mt-0.5 leading-relaxed">{meta.hint}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {method === 'five_whys' && (
            <div className="space-y-2">
              {steps.map((s, i) => (
                <div key={i} className="space-y-1 rounded-lg border border-slate-800 bg-slate-950/30 p-2.5">
                  <Input
                    value={s.why}
                    onChange={(e) => setSteps((p) => p.map((x, j) => (j === i ? { ...x, why: e.target.value } : x)))}
                    placeholder={fiveWhysPrompts[i] ?? `السؤال ${i + 1}`}
                    className="bg-slate-950/50 border-slate-700/60 text-slate-300 text-[11px]"
                  />
                  <Input
                    value={s.answer}
                    onChange={(e) => setSteps((p) => p.map((x, j) => (j === i ? { ...x, answer: e.target.value } : x)))}
                    placeholder="الإجابة الموثقة..."
                    className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs"
                  />
                </div>
              ))}
              <Button size="sm" variant="outline" className="h-7 text-[11px]" disabled={steps.length >= 5} onClick={() => setSteps((p) => [...p, { why: fiveWhysPrompts[p.length] ?? `لماذا #${p.length + 1}؟`, answer: '' }])}>
                <Plus className="size-3.5 ml-1" /><T>إضافة خطوة تتبع</T>
              </Button>
            </div>
          )}

          {method === 'fishbone' && (
            <div className="space-y-2">
              {causes.map((c, i) => (
                <div key={i} className="grid grid-cols-[140px_1fr] gap-2">
                  <Select value={c.category} onValueChange={(v) => setCauses((p) => p.map((x, j) => (j === i ? { ...x, category: v } : x)))}>
                    <SelectTrigger className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {[['man', 'الأفراد'], ['machine', 'الأنظمة والأدوات'], ['method', 'الإجراءات'], ['material', 'المدخلات'], ['measurement', 'القياس والمتابعة'], ['environment', 'بيئة العمل']].map(([v, l]) => (
                        <SelectItem key={v} value={v}>{l}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input value={c.description} onChange={(e) => setCauses((p) => p.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} placeholder="العامل المساهم" className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs" />
                </div>
              ))}
              <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => setCauses((p) => [...p, { category: 'method', description: '' }])}>
                <Plus className="size-3.5 ml-1" /><T>عامل إضافي</T>
              </Button>
            </div>
          )}

          {method === 'fmea' && (
            <div className="space-y-2.5">
              <div className="rounded-lg border border-slate-700/50 bg-slate-900/40 p-2.5 text-[11px] text-slate-300 space-y-0.5">
                <p>{FMEA_GUIDE_AR.severity}</p>
                <p>{FMEA_GUIDE_AR.occurrence}</p>
                <p>{FMEA_GUIDE_AR.detection}</p>
              </div>
              {items.map((it, i) => (
                <div key={i} className="grid grid-cols-[1fr_64px_64px_64px] gap-2">
                  <Input value={it.failure} onChange={(e) => setItems((p) => p.map((x, j) => (j === i ? { ...x, failure: e.target.value } : x)))} placeholder="وصف الفشل المحتمل" className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs" />
                  <Input type="number" min={1} max={10} value={it.severity} onChange={(e) => setItems((p) => p.map((x, j) => (j === i ? { ...x, severity: e.target.value } : x)))} title="الخطورة" className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs" />
                  <Input type="number" min={1} max={10} value={it.occurrence} onChange={(e) => setItems((p) => p.map((x, j) => (j === i ? { ...x, occurrence: e.target.value } : x)))} title="التكرار" className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs" />
                  <Input type="number" min={1} max={10} value={it.detection} onChange={(e) => setItems((p) => p.map((x, j) => (j === i ? { ...x, detection: e.target.value } : x)))} title="الاكتشاف" className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs" />
                </div>
              ))}
              <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => setItems((p) => [...p, { failure: '', severity: '5', occurrence: '5', detection: '5' }])}>
                <Plus className="size-3.5 ml-1" /><T>حالة فشل إضافية</T>
              </Button>
            </div>
          )}

          {(method === 'pareto' || method === 'recurrence') && (
            <p className="text-xs text-slate-400"><T>يُحسب تلقائياً من نتائج هذا التقييم — اضغط حفظ لإصدار التحليل.</T></p>
          )}

          {method === 'dependency' && (
            <Textarea value={deps} onChange={(e) => setDeps(e.target.value)} placeholder="اذكر كل جهة أو عملية يعتمد عليها العمل (سطر لكل اعتمادية)" className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs min-h-[85px]" />
          )}

          {error && <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{error}</div>}
        </div>

        <DialogFooter>
          <Button size="sm" variant="outline" onClick={() => onOpenChange(false)}><T>إلغاء</T></Button>
          <Button size="sm" onClick={submit} disabled={saving} className="bg-brand-600 hover:bg-brand-700 text-white">
            {saving ? <Loader2 className="size-4 animate-spin" /> : <T>حفظ التحليل</T>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
