'use client';

// ══════════════════════════════════════════════════════════════
//  GuidedCreateDialog — 4-step Guided Assessment Creation (§3 & §4)
//
//  Step 1: Choose subject level + real QNALYS record (debounced server
//          search on /api/assessment/subjects — never free-text ids)
//  Step 2: Choose framework, period, purpose, and title
//  Step 3: Automatic Data Collection & Preview (/api/assessment/data-preview)
//  Step 4: Confirm → creates assessment with canonical subjectSnapshot
// ══════════════════════════════════════════════════════════════

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertCircle, Building2, CheckCircle2, Loader2, Search, User, Users,
} from 'lucide-react';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { apiFetch } from '@/lib/query-provider';
import { T } from '@/lib/i18n/T';
import type {
  AssessmentDataPack, AssessmentFramework, AssessmentLevel, CorporateAssessment,
} from '@/lib/assessment/types';
import type { SubjectOption } from '@/lib/assessment/subjects';
import type { EvidenceManifest, PreliminaryFinding } from '@/lib/assessment/types';
import {
  DATA_ITEM_STATUS_AR, EMPLOYMENT_STATUS_AR, EVIDENCE_STATUS_AR, LEVEL_LABELS_AR, PERIOD_KIND_AR,
  PRELIMINARY_NOTE_AR,
} from './labels';

interface GuidedCreateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (assessment: CorporateAssessment) => void;
}

const PERIOD_KIND_OPTIONS = [
  'month', 'previous_month', 'last_3_months', 'last_6_months', 'last_12_months', 'custom_range', 'full_history',
] as const;
type PeriodKindOption = (typeof PERIOD_KIND_OPTIONS)[number];

/** The preview payload = the legacy data pack + the §4 manifest (Phase 3D). */
type PreviewPayload = AssessmentDataPack & {
  manifest?: EvidenceManifest;
  preliminaryFindings?: PreliminaryFinding[];
  coverageSummary?: string;
  historicalAttribution?: { note: string; currentOnly?: boolean };
};

const LEVEL_OPTIONS: Array<{ value: AssessmentLevel; label: string; icon: typeof User }> = [
  { value: 'employee', label: LEVEL_LABELS_AR.employee, icon: User },
  { value: 'team', label: LEVEL_LABELS_AR.team, icon: Users },
  { value: 'department', label: LEVEL_LABELS_AR.department, icon: Building2 },
  { value: 'process', label: LEVEL_LABELS_AR.process, icon: Building2 },
  { value: 'workflow', label: LEVEL_LABELS_AR.workflow, icon: Building2 },
  { value: 'organization', label: LEVEL_LABELS_AR.organization, icon: Building2 },
];

export function GuidedCreateDialog({ open, onOpenChange, onCreated }: GuidedCreateDialogProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [level, setLevel] = useState<AssessmentLevel>('employee');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [includeInactive, setIncludeInactive] = useState(false);
  const [selectedSubject, setSelectedSubject] = useState<SubjectOption | null>(null);

  const [frameworkId, setFrameworkId] = useState('');
  // §3 — explicit period selection (default = current month, editable).
  const [periodKind, setPeriodKind] = useState<PeriodKindOption>('month');
  const [periodLabel, setPeriodLabel] = useState(() => new Date().toISOString().slice(0, 7));
  const [customFrom, setCustomFrom] = useState(() => new Date().toISOString().slice(0, 7));
  const [customTo, setCustomTo] = useState(() => new Date().toISOString().slice(0, 7));
  const [purpose, setPurpose] = useState('تقييم دوري وتحسين مستمر');
  const [title, setTitle] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The parent remounts this dialog on every open (key=creating), so the
  // useState initializers above ARE the per-open wizard reset — no effect.

  // Debounce entity search (300ms).
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(searchInput.trim()), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  // Load native QNALYS subjects for the selected level (server-filtered & paginated).
  const needsEntity = level !== 'organization';
  const subjectsQuery = useQuery({
    queryKey: ['assessment', 'subjects', level, debouncedQ, includeInactive],
    queryFn: () => apiFetch<{ data: SubjectOption[]; total: number; hasMore: boolean }>(
      `/api/assessment/subjects?level=${level}&limit=30${debouncedQ ? `&q=${encodeURIComponent(debouncedQ)}` : ''}${includeInactive ? '&includeInactive=true' : ''}`,
    ),
    enabled: open && needsEntity,
    staleTime: 15_000,
  });

  // Load frameworks and auto-pick the best matching template for the level.
  const frameworksQuery = useQuery({
    queryKey: ['assessment', 'frameworks'],
    queryFn: () => apiFetch<{ data: AssessmentFramework[] }>('/api/assessment/frameworks'),
    enabled: open,
    staleTime: 30_000,
  });
  const frameworks = frameworksQuery.data?.data ?? [];

  // Render-phase auto-pick (the codebase's prop→state pattern): when the
  // selected framework is missing or no longer valid, pick the best
  // template for the level / subject's department.
  if (frameworks.length > 0 && !frameworks.some((f) => f.id === frameworkId)) {
    const preferred =
      (level === 'employee' ? frameworks.find((f) => f.departmentKey === 'employee') : null)
      ?? frameworks.find((f) => f.departmentKey === selectedSubject?.department)
      ?? frameworks.find((f) => f.departmentKey === 'organization')
      ?? frameworks[0];
    if (preferred && preferred.id !== frameworkId) setFrameworkId(preferred.id);
  }

  // §3 — the effective period for preview + creation.
  const periodForRequest = periodKind === 'custom_range'
    ? { kind: periodKind, fromMonth: customFrom, toMonth: customTo }
    : periodKind === 'month'
      ? { kind: periodKind, fromMonth: periodLabel }
      : { kind: periodKind };
  const periodInvalid = periodKind === 'custom_range'
    && (!/^\d{4}-\d{2}$/.test(customFrom) || !/^\d{4}-\d{2}$/.test(customTo) || customTo < customFrom);

  // Step 3: automatic data preview from canonical QNALYS modules.
  const refId = level === 'organization' ? null : selectedSubject?.refId ?? null;
  const previewQuery = useQuery({
    queryKey: ['assessment', 'data-preview', level, refId, periodKind, periodKind === 'custom_range' ? `${customFrom}..${customTo}` : periodLabel],
    queryFn: () => {
      const params = new URLSearchParams({ level });
      if (refId) params.set('refId', refId);
      params.set('kind', periodKind);
      if (periodKind === 'month') params.set('fromMonth', periodLabel);
      if (periodKind === 'custom_range') { params.set('fromMonth', customFrom); params.set('toMonth', customTo); }
      return apiFetch<PreviewPayload>(
        `/api/assessment/data-preview?${params.toString()}`,
      );
    },
    enabled: open && step === 3 && (!needsEntity || !!refId) && !periodInvalid,
    staleTime: 10_000,
  });

  const canNextStep1 = !needsEntity || !!selectedSubject;
  const canNextStep2 = !!frameworkId && title.trim().length >= 3
    && (periodKind === 'full_history' || (periodKind !== 'custom_range' && /^\d{4}-\d{2}$/.test(periodLabel)) || (periodKind === 'custom_range' && !periodInvalid));

  const handleCreate = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch<{ assessment: CorporateAssessment }>('/api/assessment', {
        method: 'POST',
        body: JSON.stringify({
          frameworkId,
          title: title.trim(),
          level,
          subjectRefId: refId,
          scopeRefId: refId,
          scopeLabel: level === 'organization' ? 'المنظمة ككل' : selectedSubject?.name ?? '',
          periodLabel: periodKind === 'month' ? periodLabel : undefined,
          period: periodForRequest,
          purpose: purpose.trim() || null,
        }),
      });
      onOpenChange(false);
      onCreated(res.assessment);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[92vh] flex flex-col bg-slate-900 border-slate-700/60 text-white">
        <DialogHeader>
          <DialogTitle className="text-base"><T>إنشاء تقييم جديد</T></DialogTitle>
          <DialogDescription className="text-slate-400 text-xs">
            {step === 1 && <T>الخطوة 1 من 3 — اختر نوع وموضوع التقييم من سجلات النظام</T>}
            {step === 2 && <T>الخطوة 2 من 3 — حدد الإطار وفترة التقييم والغرض</T>}
            {step === 3 && <T>الخطوة 3 من 3 — مراجعة البيانات المتاحة تلقائياً وتغطيتها قبل البدء</T>}
          </DialogDescription>
        </DialogHeader>

        {/* Step indicator */}
        <div className="flex items-center gap-2 text-[11px]">
          {[
            { n: 1 as const, label: 'اختيار الموضوع' },
            { n: 2 as const, label: 'النطاق والفترة' },
            { n: 3 as const, label: 'مراجعة البيانات' },
          ].map((s) => (
            <div
              key={s.n}
              className={`flex-1 rounded-lg border px-2.5 py-1.5 text-center font-medium ${
                step === s.n
                  ? 'border-brand-500/40 bg-brand-500/15 text-brand-200'
                  : step > s.n
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border-slate-700/50 bg-slate-800/30 text-slate-500'
              }`}
            >
              {s.n}. <T>{s.label}</T>
            </div>
          ))}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto space-y-4 py-1 pe-1">
          {/* ── STEP 1: Subject type + Native QNALYS Entity Selector ── */}
          {step === 1 && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {LEVEL_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const active = level === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setLevel(opt.value);
                        setSelectedSubject(null);
                        setSearchInput('');
                      }}
                      className={`flex items-center gap-2 rounded-lg border px-3 py-2.5 text-xs font-medium transition-colors text-start ${
                        active
                          ? 'border-brand-500/50 bg-brand-500/15 text-brand-200'
                          : 'border-slate-700/50 bg-slate-800/40 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      <Icon className="size-4 shrink-0" />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>

              {needsEntity ? (
                <div className="space-y-3">
                  <div className="relative">
                    <Search className="size-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <Input
                      value={searchInput}
                      onChange={(e) => setSearchInput(e.target.value)}
                      placeholder={level === 'employee' ? 'ابحث بالاسم أو الرقم الوظيفي أو القسم...' : 'ابحث باسم القسم أو الفريق...'}
                      className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs pr-9"
                    />
                  </div>

                  {level === 'employee' && (
                    <label className="inline-flex items-center gap-2 text-[11px] text-slate-400 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeInactive}
                        onChange={(e) => setIncludeInactive(e.target.checked)}
                        className="rounded border-slate-600"
                      />
                      <T>إظهار الموظفين غير النشطين أو المؤرشفين</T>
                    </label>
                  )}

                  {subjectsQuery.isLoading && (
                    <div className="flex items-center justify-center py-6 text-xs text-slate-400 gap-2">
                      <Loader2 className="size-4 animate-spin" />
                      <T>جاري تحميل السجلات المصرح بها...</T>
                    </div>
                  )}

                  {subjectsQuery.isError && (
                    <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
                      <T>تعذر تحميل قائمة السجلات — تحقق من الصلاحيات وحاول مجدداً</T>
                    </div>
                  )}

                  {!subjectsQuery.isLoading && !subjectsQuery.isError && (
                    <div className="space-y-1.5 max-h-60 overflow-y-auto">
                      {(subjectsQuery.data?.data ?? []).length === 0 && (
                        <p className="text-center text-xs text-slate-400 py-6">
                          <T>لا توجد سجلات مطابقة ضمن نطاق صلاحياتك</T>
                        </p>
                      )}
                      {(subjectsQuery.data?.data ?? []).map((item) => {
                        const active = selectedSubject?.refId === item.refId;
                        return (
                          <button
                            key={item.refId}
                            type="button"
                            onClick={() => {
                              setSelectedSubject(item);
                              if (!title.trim()) {
                                setTitle(`تقييم ${item.name} — ${periodLabel}`);
                              }
                            }}
                            className={`w-full text-start rounded-lg border px-3 py-2.5 transition-colors ${
                              active
                                ? 'border-brand-500/60 bg-brand-500/15'
                                : 'border-slate-700/50 bg-slate-800/30 hover:border-slate-600'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-xs font-bold text-slate-100 truncate">{item.name}</span>
                                {item.code && <span className="text-[10px] font-mono text-slate-400">#{item.code}</span>}
                              </div>
                              {item.employmentStatus && (
                                <Badge variant="outline" className="text-[10px] border-slate-600/50 text-slate-300 shrink-0">
                                  {EMPLOYMENT_STATUS_AR[item.employmentStatus] ?? item.employmentStatus}
                                </Badge>
                              )}
                            </div>
                            <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-400 mt-1">
                              {item.jobTitle && <span>{item.jobTitle}</span>}
                              {item.department && <span>{item.department}</span>}
                              {item.team && <span>· {item.team}</span>}
                              {item.manager && <span>· المدير: {item.manager}</span>}
                            </div>
                          </button>
                        );
                      })}
                      {subjectsQuery.data?.hasMore && (
                        <p className="text-[10px] text-slate-500 text-center pt-1">
                          <T>توجد نتائج إضافية — استخدم البحث لتضييق القائمة</T>
                        </p>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs text-emerald-200">
                  <T>سيشمل التقييم المنظمة ككل ضمن النطاق التنظيمي المصرح لحسابك.</T>
                </div>
              )}
            </div>
          )}

          {/* ── STEP 2: Framework, Period, Purpose, Title ── */}
          {step === 2 && (
            <div className="space-y-3">
              {selectedSubject && (
                <div className="rounded-lg border border-slate-700/50 bg-slate-800/40 px-3 py-2 text-xs flex items-center justify-between">
                  <span className="font-semibold text-slate-100">{selectedSubject.name}</span>
                  <span className="text-slate-400">{[selectedSubject.jobTitle, selectedSubject.department, selectedSubject.team].filter(Boolean).join(' · ')}</span>
                </div>
              )}

              <div className="space-y-1">
                <label className="text-[11px] text-slate-400"><T>عنوان التقييم</T></label>
                <Input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="مثال: تقييم الربع الرابع — خدمة العملاء"
                  className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] text-slate-400"><T>إطار التقييم</T></label>
                  <Select value={frameworkId} onValueChange={setFrameworkId}>
                    <SelectTrigger className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs">
                      <SelectValue placeholder="اختر الإطار" />
                    </SelectTrigger>
                    <SelectContent>
                      {frameworks.map((f) => (
                        <SelectItem key={f.id} value={f.id}>
                          {f.title} ({f.departmentLabel})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-slate-400"><T>فترة التقييم</T></label>
                  {/* §3 — explicit period selector: current month is the default and stays editable */}
                  <Select value={periodKind} onValueChange={(v) => setPeriodKind(v as PeriodKindOption)}>
                    <SelectTrigger className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PERIOD_KIND_OPTIONS.map((k) => (
                        <SelectItem key={k} value={k}>{PERIOD_KIND_AR[k] ?? k}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* Month pickers for the kinds that need them (editable, never hidden) */}
              {periodKind === 'month' && (
                <div className="space-y-1">
                  <label className="text-[11px] text-slate-400"><T>شهر التقييم (شهر / سنة)</T></label>
                  <Input
                    type="month"
                    value={periodLabel}
                    onChange={(e) => setPeriodLabel(e.target.value)}
                    className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs"
                  />
                </div>
              )}
              {periodKind === 'custom_range' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] text-slate-400"><T>من شهر</T></label>
                    <Input
                      type="month"
                      value={customFrom}
                      onChange={(e) => setCustomFrom(e.target.value)}
                      className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-slate-400"><T>إلى شهر</T></label>
                    <Input
                      type="month"
                      value={customTo}
                      onChange={(e) => setCustomTo(e.target.value)}
                      className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs"
                    />
                  </div>
                  {periodInvalid && (
                    <p className="text-[11px] text-rose-300 sm:col-span-2">
                      <T>حدد شهري بداية ونهاية صالحين، والنهاية بعد البداية</T>
                    </p>
                  )}
                </div>
              )}

              <div className="space-y-1">
                <label className="text-[11px] text-slate-400"><T>الغرض من التقييم</T></label>
                <Select value={purpose} onValueChange={setPurpose}>
                  <SelectTrigger className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="تقييم دوري وتحسين مستمر">تقييم دوري وتحسين مستمر</SelectItem>
                    <SelectItem value="تقييم تطوير وتدريب الموظف">تقييم تطوير وتدريب الموظف</SelectItem>
                    <SelectItem value="مراجعة أداء القسم والعمليات">مراجعة أداء القسم والعمليات</SelectItem>
                    <SelectItem value="متابعة بعد إجراء تصحيحي">متابعة بعد إجراء تصحيحي</SelectItem>
                    <SelectItem value="تقييم جاهزية وامتثال">تقييم جاهزية وامتثال</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}

          {/* ── STEP 3: Automatic Data Collection Preview (§4.3) ── */}
          {step === 3 && (
            <div className="space-y-3">
              {previewQuery.isLoading && (
                <div className="flex items-center justify-center py-10 gap-2 text-xs text-slate-300">
                  <Loader2 className="size-5 animate-spin text-brand-400" />
                  <T>جاري جمع البيانات المتاحة من وحدات النظام...</T>
                </div>
              )}

              {previewQuery.isError && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
                  <T>تعذر جمع معاينة البيانات — يمكنك المتابعة أو المحاولة مرة أخرى.</T>
                </div>
              )}

              {previewQuery.data && (
                <>
                  <div className="rounded-lg border border-slate-700/50 bg-slate-800/40 px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-100">
                      {previewQuery.data.subject?.name ?? title}
                    </span>
                    <span className="text-slate-400">
                      {[previewQuery.data.subject?.department, previewQuery.data.subject?.team, `الفترة: ${previewQuery.data.periodLabel ?? ''}`].filter(Boolean).join(' · ')}
                    </span>
                  </div>

                  {/* §4/§8 step 4 — transparent collection coverage (never a silent dataset) */}
                  {previewQuery.data.coverageSummary && (
                    <div className="rounded-lg border border-sky-500/25 bg-sky-500/5 px-3 py-2 text-[11px] text-sky-200">
                      <span className="font-semibold"><T>تغطية البيانات:</T></span> {previewQuery.data.coverageSummary}
                    </div>
                  )}

                  <div className="space-y-1.5">
                    {previewQuery.data.items.map((item) => {
                      const ok = item.status === 'available';
                      const partial = item.status === 'partial';
                      return (
                        <div
                          key={item.key}
                          className="rounded-lg border border-slate-700/50 bg-slate-900/50 px-3 py-2 flex items-start justify-between gap-3"
                        >
                          <div className="flex items-start gap-2 min-w-0">
                            {ok ? (
                              <CheckCircle2 className="size-4 text-emerald-400 shrink-0 mt-0.5" />
                            ) : partial ? (
                              <AlertCircle className="size-4 text-amber-400 shrink-0 mt-0.5" />
                            ) : (
                              <AlertCircle className="size-4 text-slate-500 shrink-0 mt-0.5" />
                            )}
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-slate-100">{item.label}</p>
                              {item.summary && <p className="text-[11px] text-slate-400 leading-relaxed">{item.summary}</p>}
                            </div>
                          </div>
                          <Badge
                            variant="outline"
                            className={`text-[10px] shrink-0 ${
                              ok
                                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                                : partial
                                  ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                                  : 'border-slate-600/40 bg-slate-800/40 text-slate-400'
                            }`}
                          >
                            {item.status === 'not_applicable'
                              ? DATA_ITEM_STATUS_AR.not_applicable
                              : previewQuery.data.manifest?.sources.find((s) => s.key === item.key)?.status
                                ? EVIDENCE_STATUS_AR[previewQuery.data.manifest.sources.find((s) => s.key === item.key)!.status] ?? item.status
                                : DATA_ITEM_STATUS_AR[item.status] ?? item.status}
                          </Badge>
                        </div>
                      );
                    })}
                  </div>

                  {/* §8 step 5 — preliminary findings: clearly distinguished from validated conclusions */}
                  {(previewQuery.data.preliminaryFindings ?? []).length > 0 && (
                    <div className="rounded-lg border border-violet-500/25 bg-violet-500/5 px-3 py-2.5 space-y-1.5">
                      <p className="text-[11px] font-bold text-violet-200"><T>ملاحظات أولية من البيانات المجمعة</T></p>
                      <p className="text-[10px] text-slate-400">{PRELIMINARY_NOTE_AR}</p>
                      {(previewQuery.data.preliminaryFindings ?? []).map((p) => (
                        <p key={p.key} className="text-[11px] text-slate-200 leading-relaxed">• {p.text}</p>
                      ))}
                    </div>
                  )}

                  {/* §3 — historical attribution honesty (org context as it was, or the disclosed gap) */}
                  {previewQuery.data.historicalAttribution && !previewQuery.data.historicalAttribution.currentOnly && (
                    <p className="text-[10px] text-slate-400 leading-relaxed">
                      <T>السياق التنظيمي خلال الفترة:</T> {previewQuery.data.historicalAttribution.note}
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{error}</div>
          )}
        </div>

        <DialogFooter className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800">
          <div>
            {step > 1 && (
              <Button size="sm" variant="outline" onClick={() => setStep((s) => (s === 3 ? 2 : 1))}>
                <T>السابق</T>
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" onClick={() => onOpenChange(false)}><T>إلغاء</T></Button>
            {step === 1 && (
              <Button size="sm" disabled={!canNextStep1} onClick={() => setStep(2)} className="bg-brand-600 hover:bg-brand-700 text-white">
                <T>التالي</T>
              </Button>
            )}
            {step === 2 && (
              <Button size="sm" disabled={!canNextStep2} onClick={() => setStep(3)} className="bg-brand-600 hover:bg-brand-700 text-white">
                <T>جمع البيانات ومراجعتها</T>
              </Button>
            )}
            {step === 3 && (
              <Button size="sm" disabled={submitting} onClick={() => void handleCreate()} className="bg-brand-600 hover:bg-brand-700 text-white gap-1.5">
                {submitting && <Loader2 className="size-3.5 animate-spin" />}
                <T>بدء التقييم</T>
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
