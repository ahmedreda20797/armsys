'use client';

// ══════════════════════════════════════════════════════════════
//  CorporateAssessmentPage — Corporate Assessment Intelligence &
//  Continuous Organizational Improvement Workspace
//
//  Role-based Arabic-first RTL experience (§12):
//    • Ordinary managers & users: clean, task-oriented workflow with
//      Arabic status labels, criterion-specific maturity guides,
//      finding-linked RCA, and data-backed effectiveness checks — no
//      raw English status codes or repetitive methodology banners.
//    • Quality / System Admin (canManage): additional "الأطر والمنهجية"
//      tab exposing framework versioning, weights, confidence formula,
//      and technical source mappings.
// ══════════════════════════════════════════════════════════════

import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, BarChart3, CheckCircle2, ClipboardList, Compass,
  ExternalLink, Gauge, HelpCircle, Layers, LayoutDashboard, ListChecks, Loader2,
  Plus, Printer, RefreshCw, ShieldAlert, Sparkles,
} from 'lucide-react';
import { PageHeaderBar } from '@/components/shared/PageHeaderBar';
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
import { useAppStore } from '@/lib/store';
import { usePageState } from '@/hooks/use-page-state';
import { useLanguage } from '@/lib/i18n/language-context';
import { T } from '@/lib/i18n/T';
import { translateUIText } from '@/lib/i18n/ui-text';
import { formatInteger } from '@/lib/i18n/format';
import { usePermissions } from '@/hooks/usePermissions';
import type {
  AssessmentCriterionResult, AssessmentDashboard, AssessmentDimension,
  AssessmentFinding, AssessmentFramework, ClarificationQuestion,
  CorporateAssessment, EffectivenessDataCheck, FrameworkCriterion,
  ImprovementAction, PlanCadence, PreliminaryFinding, ResponsibilityAssessment,
} from '@/lib/assessment/types';
import { GuidedCreateDialog } from './GuidedCreateDialog';
import { GuidedRcaPanel } from './GuidedRcaPanel';
import {
  ACTION_STATUS_AR, COMPLETENESS_AR, CONFIDENCE_BAND_AR, DATA_STATE_AR,
  DATA_STATE_SHORT_AR, DIM_LABELS_AR, EFFECTIVENESS_AR, EMPLOYMENT_STATUS_AR,
  EVIDENCE_STATUS_AR, FINDING_KIND_AR, FINDING_VERIFICATION_AR, IMPACT_AR, LEVEL_LABELS_AR,
  MATURITY_AR, MATURITY_BAND_LABELS_AR, PERIOD_KIND_AR, PRELIMINARY_NOTE_AR, QUESTION_STATUS_AR,
  RESPONSIBILITY_AR, RUN_STATUS_AR, SEVERITY_AR,
} from './labels';

type Section = 'dashboard' | 'assessments' | 'clarifications' | 'plans' | 'rca' | 'frameworks';
type WorkspaceStep = 'data' | 'evaluate' | 'findings' | 'improve';

const DIM_ORDER: AssessmentDimension[] = [
  'performance', 'compliance', 'risk', 'process_quality', 'management_maturity', 'improvement_effectiveness',
];

const STATE_TONE: Record<string, string> = {
  EVALUATED: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  COMPLETE: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  IMPROVEMENT_CONFIRMED: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  confirmed: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  CONFIRMED: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  ANSWERED: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  PARTIAL: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  provisional: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  EFFECTIVENESS_EVALUATED: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  INSUFFICIENT_DATA: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
  PENDING_CLARIFICATION: 'border-violet-500/30 bg-violet-500/10 text-violet-300',
  PENDING_VERIFICATION: 'border-violet-500/30 bg-violet-500/10 text-violet-300',
  NOT_MEASURABLE: 'border-slate-600/40 bg-slate-800/60 text-slate-300',
  NOT_APPLICABLE: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
  CRITICAL: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
  HIGH: 'border-orange-500/30 bg-orange-500/10 text-orange-300',
  MEDIUM: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
  LOW: 'border-slate-600/40 bg-slate-700/30 text-slate-400',
  CREATED: 'border-slate-600/40 bg-slate-700/30 text-slate-300',
  ASSIGNED: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
  STARTED: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
  COMPLETED: 'border-violet-500/30 bg-violet-500/10 text-violet-300',
  EVIDENCE_SUBMITTED: 'border-violet-500/30 bg-violet-500/10 text-violet-300',
  EVIDENCE_VERIFIED: 'border-indigo-500/30 bg-indigo-500/10 text-indigo-300',
  REJECTED: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
  DEFERRED: 'border-slate-600/40 bg-slate-700/30 text-slate-400',
  CANCELLED: 'border-slate-600/40 bg-slate-700/30 text-slate-500',
};

interface Bundle {
  assessment: CorporateAssessment;
  results: AssessmentCriterionResult[];
  findings: AssessmentFinding[];
  questions: ClarificationQuestion[];
  actions: ImprovementAction[];
  /** §6 — advisory responsibility attribution (Phase 3D). */
  responsibility?: ResponsibilityAssessment | null;
  /** §10 — compatible previous-assessment comparison (Phase 3D). */
  comparison?: {
    previousAssessmentId: string; previousTitle: string; previousPeriodLabel: string;
    note: { kind: string; text: string } | null;
  } | null;
}

/** Arabic label of the persisted period (window → human phrase). */
function periodLabelAr(a: CorporateAssessment): string {
  const p = a.period;
  if (!p || p.kind === 'full_history') return 'السجل الكامل';
  if (p.kind === 'custom_range' && p.months.length > 1) return `${p.fromMonth} ← ${p.toMonth}`;
  if (p.months.length > 1) return `${PERIOD_KIND_AR[p.kind] ?? p.kind} (${p.fromMonth} ← ${p.toMonth})`;
  return p.label;
}

export default function CorporateAssessmentPage() {
  const { locale } = useLanguage();
  const { canView, canDoAction } = usePermissions('corporateAssessment');
  const queryClient = useQueryClient();
  const [section, setSection] = usePageState<Section>({
    page: 'corporateAssessment', slot: 'section', version: 2,
    initial: () => 'dashboard' as Section,
    validate: (raw) => (['dashboard', 'assessments', 'clarifications', 'plans', 'rca', 'frameworks'].includes(raw) ? (raw as Section) : null),
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [rcaFindingId, setRcaFindingId] = useState<string | null>(null);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['assessment'] });
  };

  if (!canView) {
    return (
      <div className="flex flex-col items-center justify-center py-20">
        <div className="size-16 rounded-full bg-slate-800 flex items-center justify-center mb-4">
          <ShieldAlert className="size-8 text-slate-500" />
        </div>
        <p className="text-slate-400 text-sm font-medium"><T>غير مصرح بالوصول</T></p>
        <p className="text-slate-600 text-xs mt-1"><T>ليس لديك صلاحية لعرض صفحة التقييم المؤسسي</T></p>
      </div>
    );
  }

  const canManage = canDoAction('corporateAssessment', 'manage');
  const perms: Perms = {
    invalidate,
    canUpdate: canDoAction('corporateAssessment', 'update'),
    canCreate: canDoAction('corporateAssessment', 'create'),
    canApprove: canDoAction('corporateAssessment', 'approve'),
    canUpload: canDoAction('corporateAssessment', 'upload'),
    canManage,
  };

  // §12.1 vs §12.2 — ordinary users see clean task-oriented navigation;
  // framework & methodology configuration stays admin-only (canManage).
  const visibleSections: Array<{ key: Section; label: string; icon: typeof LayoutDashboard }> = [
    { key: 'dashboard', label: 'نظرة عامة', icon: LayoutDashboard },
    { key: 'assessments', label: 'التقييمات', icon: ClipboardList },
    { key: 'clarifications', label: 'الأسئلة التوضيحية', icon: HelpCircle },
    { key: 'plans', label: 'خطط التحسين', icon: ListChecks },
    { key: 'rca', label: 'تحليل الأسباب', icon: Compass },
    ...(canManage ? [{ key: 'frameworks' as Section, label: 'الأطر والمنهجية', icon: Layers }] : []),
  ];

  const activeSection: Section = !canManage && section === 'frameworks' ? 'dashboard' : section;

  const openRcaForFinding = (findingId: string) => {
    setRcaFindingId(findingId);
    setSection('rca');
  };

  return (
    <div className="space-y-5">
      <PageHeaderBar
        icon={<Gauge className="size-5" />}
        iconClassName="bg-brand-500/15 border-brand-500/30 text-brand-400"
        title={translateUIText('التقييم المؤسسي والتحسين', locale)}
        description={<T>تقييم الأداء والامتثال والمخاطر وبناء خطط تحسين قابلة للقياس</T>}
      />

      <div className="flex flex-wrap items-center gap-1.5">
        {visibleSections.map((s) => {
          const Icon = s.icon;
          return (
            <button
              key={s.key}
              type="button"
              onClick={() => setSection(s.key)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium transition-colors ${
                activeSection === s.key
                  ? 'bg-brand-500/20 text-brand-300 border-brand-500/30'
                  : 'bg-slate-800/40 text-slate-400 border-slate-700/50 hover:text-slate-200'
              }`}
            >
              <Icon className="size-3.5" />
              <T>{s.label}</T>
            </button>
          );
        })}
      </div>

      {activeSection === 'dashboard' && <DashboardSection {...perms} onOpenAssessment={(id) => { setSelectedId(id); setSection('assessments'); }} />}
      {activeSection === 'assessments' && (
        <AssessmentsSection
          {...perms}
          selectedId={selectedId}
          onSelect={(id) => { setSelectedId(id || null); setRcaFindingId(null); }}
          onAnalyzeFinding={openRcaForFinding}
        />
      )}
      {activeSection === 'clarifications' && (
        <NeedsSelection selectedId={selectedId} onPick={() => setSection('assessments')}>
          {(id) => <ClarificationsSection {...perms} assessmentId={id} />}
        </NeedsSelection>
      )}
      {activeSection === 'plans' && (
        <NeedsSelection selectedId={selectedId} onPick={() => setSection('assessments')}>
          {(id) => <PlansSection {...perms} assessmentId={id} />}
        </NeedsSelection>
      )}
      {activeSection === 'rca' && (
        <NeedsSelection selectedId={selectedId} onPick={() => setSection('assessments')}>
          {(id) => <GuidedRcaPanel assessmentId={id} initialFindingId={rcaFindingId} canUpdate={perms.canUpdate} isAdminView={canManage} onInvalidate={invalidate} />}
        </NeedsSelection>
      )}
      {activeSection === 'frameworks' && canManage && <FrameworksSection {...perms} />}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
//  Shared helpers
// ─────────────────────────────────────────────────────────────

interface Perms {
  invalidate: () => void;
  canUpdate: boolean;
  canCreate: boolean;
  canApprove: boolean;
  canUpload: boolean;
  canManage: boolean;
}

function useAssessmentQuery<T>(key: string, path: string, enabled = true) {
  return useQuery({
    queryKey: ['assessment', key, path],
    queryFn: () => apiFetch<T>(path),
    staleTime: 15_000,
    enabled,
  });
}

function useAction(refresh: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

function SectionLoading() {
  return (
    <div className="space-y-3">
      <Skeleton className="h-16 w-full rounded-xl bg-slate-800/40" />
      <Skeleton className="h-40 w-full rounded-xl bg-slate-800/40" />
    </div>
  );
}

function ErrorBox({ onRetry }: { onRetry: () => void }) {
  return (
    <Card className="border-slate-700/40 bg-slate-800/30">
      <CardContent className="py-8 text-center space-y-2">
        <p className="text-slate-400 text-sm"><T>تعذر تحميل البيانات — حاول مرة أخرى</T></p>
        <Button size="sm" variant="outline" onClick={onRetry}><T>إعادة المحاولة</T></Button>
      </CardContent>
    </Card>
  );
}

function ActionError({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-200">{error}</div>
  );
}

function NeedsSelection({ selectedId, onPick, children }: {
  selectedId: string | null; onPick: () => void; children: (id: string) => ReactNode;
}) {
  if (!selectedId) {
    return (
      <Card className="border-slate-700/40 bg-slate-800/30">
        <CardContent className="py-10 text-center space-y-3">
          <p className="text-slate-300 text-sm"><T>اختر تقييماً أولاً لعرض هذا القسم</T></p>
          <Button size="sm" variant="outline" onClick={onPick}><T>اذهب إلى التقييمات</T></Button>
        </CardContent>
      </Card>
    );
  }
  return <>{children(selectedId)}</>;
}

function Stat({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className={`rounded-lg border px-3.5 py-2.5 ${tone}`}>
      <p className="text-slate-400 text-[11px] mb-0.5"><T>{label}</T></p>
      <p className="font-bold text-lg leading-tight tabular-nums">{formatInteger(value)}</p>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════
//  DASHBOARD — clean overview (separated dimensions, zero banners)
// ══════════════════════════════════════════════════════════════

function DashboardSection({ invalidate, onOpenAssessment }: Perms & { onOpenAssessment: (id: string) => void }) {
  const { data, isLoading, isError, refetch } = useAssessmentQuery<AssessmentDashboard>('dashboard', '/api/assessment/dashboard');
  const listQuery = useAssessmentQuery<{ data: CorporateAssessment[] }>('list', '/api/assessment');

  if (isLoading) return <SectionLoading />;
  if (isError || !data) return <ErrorBox onRetry={() => void refetch()} />;

  const d = data;
  const recent = (listQuery.data?.data ?? []).slice(0, 6);

  return (
    <div className="space-y-4">
      {/* Operational alerts ONLY — critical findings or overdue actions */}
      {(d.findings.critical > 0 || d.plans.weekly.overdue > 0 || d.plans.monthly.overdue > 0) && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200 flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="size-4 text-rose-400" />
            <T>تنبيهات تتطلب اهتماماً فورياً:</T>
          </span>
          {d.findings.critical > 0 && <span>{formatInteger(d.findings.critical)} <T>نتائج حرجة مفتوحة</T></span>}
          {(d.plans.weekly.overdue + d.plans.monthly.overdue) > 0 && (
            <span>{formatInteger(d.plans.weekly.overdue + d.plans.monthly.overdue)} <T>إجراءات تحسين متأخرة عن الاستحقاق</T></span>
          )}
        </div>
      )}

      {/* Six separate dimensions — never collapsed into one combined score */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {d.dimensions.length === 0 && (
          <Card className="col-span-full border-slate-700/40 bg-slate-800/30">
            <CardContent className="py-6 text-center text-xs text-slate-400">
              <T>ابدأ بإنشاء تقييم جديد لعرض نتائج الأبعاد الستة هنا</T>
            </CardContent>
          </Card>
        )}
        {d.dimensions.map((dim) => (
          <div key={dim.dimension} className={`rounded-lg border px-3.5 py-2.5 ${dim.band === null ? 'border-slate-700/50 bg-slate-800/40' : 'border-slate-700/50 bg-slate-800/40'}`}>
            <p className="text-slate-400 text-[11px] mb-0.5">{DIM_LABELS_AR[dim.dimension] ?? dim.dimension}</p>
            <p className={`font-bold text-base leading-tight ${dim.band === null ? 'text-slate-400' : 'text-slate-100'}`}>
              {dim.band === null ? <T>بيانات غير كافية</T> : `${MATURITY_AR[dim.maturity] ?? dim.maturity} (${dim.band}/4)`}
            </p>
            <p className="text-[10px] text-slate-500 mt-0.5"><T>اكتمال البيانات:</T> {formatInteger(Math.round(dim.coverage * 100))}%</p>
            {dim.criticalFindings > 0 && (
              <p className="text-[10px] text-rose-300 mt-0.5"><T>نتائج حرجة:</T> {formatInteger(dim.criticalFindings)}</p>
            )}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <Stat label="نتائج مؤكدة" value={d.findings.confirmed} tone="border-emerald-500/25 bg-emerald-500/8 text-emerald-400" />
        <Stat label="نتائج استرشادية" value={d.findings.provisional} tone="border-amber-500/25 bg-amber-500/8 text-amber-400" />
        <Stat label="نتائج حرجة" value={d.findings.critical} tone="border-rose-500/30 bg-rose-500/10 text-rose-300" />
        <Stat label="أسئلة بانتظار الإجابة" value={d.clarification.pending} tone="border-violet-500/25 bg-violet-500/8 text-violet-300" />
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <Stat label="خطط أسبوعية مفتوحة" value={Math.max(0, d.plans.weekly.total - d.plans.weekly.confirmed)} tone="border-slate-700/50 bg-slate-800/40 text-slate-200" />
        <Stat label="خطط شهرية مفتوحة" value={Math.max(0, d.plans.monthly.total - d.plans.monthly.confirmed)} tone="border-slate-700/50 bg-slate-800/40 text-slate-200" />
        <Stat label="تحسن مؤكد الفاعلية" value={d.plans.weekly.effectivenessConfirmed + d.plans.monthly.effectivenessConfirmed} tone="border-emerald-500/25 bg-emerald-500/8 text-emerald-400" />
        <Stat label="تقييمات مكتملة البيانات" value={d.completeness.complete} tone="border-sky-500/25 bg-sky-500/8 text-sky-300" />
      </div>

      {recent.length > 0 && (
        <Card className="border-slate-700/40 bg-slate-800/30">
          <CardContent className="p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-sm font-bold text-slate-100"><T>أحدث التقييمات</T></p>
              <Button size="sm" variant="ghost" onClick={() => { invalidate(); void refetch(); }} className="text-slate-400 h-7 text-xs">
                <RefreshCw className="size-3.5 ml-1" /><T>تحديث</T>
              </Button>
            </div>
            <div className="space-y-1.5">
              {recent.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => onOpenAssessment(a.id)}
                  className="w-full text-start rounded-lg border border-slate-700/50 bg-slate-900/40 hover:border-brand-500/40 px-3 py-2 flex items-center justify-between gap-2 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-100 truncate">{a.title}</p>
                    <p className="text-[11px] text-slate-400">{LEVEL_LABELS_AR[a.level] ?? a.level} · {a.scope?.label} · {a.periodLabel}</p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Badge variant="outline" className={`text-[10px] ${STATE_TONE[a.completeness] ?? ''}`}>
                      {COMPLETENESS_AR[a.completeness] ?? a.completeness}
                    </Badge>
                    <Badge variant="outline" className="text-[10px] border-slate-600/50 text-slate-300">
                      {RUN_STATUS_AR[a.status] ?? a.status}
                    </Badge>
                  </div>
                </button>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

// ══════════════════════════════════════════════════════════════
//  ASSESSMENTS — list + Guided 4-step Workspace
// ══════════════════════════════════════════════════════════════

function AssessmentsSection(props: Perms & {
  selectedId: string | null;
  onSelect: (id: string) => void;
  onAnalyzeFinding: (findingId: string) => void;
}) {
  const { data, isLoading, isError, refetch } = useAssessmentQuery<{ data: CorporateAssessment[]; total: number }>('list', '/api/assessment');
  const [creating, setCreating] = useState(false);

  if (props.selectedId) {
    return (
      <AssessmentWorkspace
        {...props}
        assessmentId={props.selectedId}
        onBack={() => props.onSelect('')}
      />
    );
  }
  if (isLoading) return <SectionLoading />;
  if (isError || !data) return <ErrorBox onRetry={() => void refetch()} />;

  const list = data.data ?? [];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-xs text-slate-400"><T>اختر تقييماً لاستكماله أو أنشئ تقييماً جديداً من سجلات النظام</T></p>
        {props.canCreate && (
          <Button size="sm" onClick={() => setCreating(true)} className="bg-brand-600 hover:bg-brand-700 text-white gap-1.5">
            <Plus className="size-4" /><T>تقييم جديد</T>
          </Button>
        )}
      </div>

      {list.length === 0 && (
        <Card className="border-slate-700/40 bg-slate-800/30">
          <CardContent className="py-10 text-center space-y-2">
            <p className="text-slate-300 text-sm"><T>لا توجد تقييمات مسجلة بعد</T></p>
            <p className="text-slate-500 text-xs"><T>ابدأ بإنشاء تقييم لموظف أو قسم أو عملية أو للمنظمة ككل</T></p>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {list.map((a) => (
          <Card key={a.id} className="border-slate-700/40 bg-slate-800/30 hover:border-brand-500/40 transition-colors">
            <CardContent className="p-3.5 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-100 truncate">{a.title}</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {LEVEL_LABELS_AR[a.level] ?? a.level} · {a.subjectSnapshot?.name ?? a.scope?.label}
                    {a.subjectSnapshot?.department ? ` · ${a.subjectSnapshot.department}` : ''} · {a.periodLabel}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  <Badge variant="outline" className={`text-[10px] ${STATE_TONE[a.completeness] ?? STATE_TONE.CREATED}`}>
                    {COMPLETENESS_AR[a.completeness] ?? a.completeness}
                  </Badge>
                  <span className="text-[10px] text-slate-500">{RUN_STATUS_AR[a.status] ?? a.status}</span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-2 text-[11px]">
                  {a.confidence && (
                    <span className="text-slate-400">
                      <T>موثوقية البيانات:</T> {CONFIDENCE_BAND_AR[a.confidence.band] ?? a.confidence.band} ({formatInteger(a.confidence.score)}%)
                    </span>
                  )}
                  {a.criticalFindingsCount > 0 && (
                    <span className="text-rose-300 font-semibold">{formatInteger(a.criticalFindingsCount)} <T>حرج</T></span>
                  )}
                </div>
                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => props.onSelect(a.id)}>
                  <T>فتح مساحة العمل</T>
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <GuidedCreateDialog
        key={creating ? 'create-dlg-open' : 'create-dlg-closed'}
        open={creating}
        onOpenChange={setCreating}
        onCreated={(created) => {
          props.invalidate();
          props.onSelect(created.id);
        }}
      />
    </div>
  );
}

function AssessmentWorkspace({ assessmentId, onBack, onAnalyzeFinding, ...perms }: Perms & {
  assessmentId: string;
  onBack: () => void;
  onAnalyzeFinding: (findingId: string) => void;
}) {
  const { data, isLoading, isError, refetch } = useAssessmentQuery<Bundle>(`detail-${assessmentId}`, `/api/assessment/${assessmentId}`);
  const frameworksQuery = useAssessmentQuery<{ data: AssessmentFramework[] }>('frameworks', '/api/assessment/frameworks');
  const [step, setStep] = useState<WorkspaceStep>('evaluate');
  const act = useAction(() => { perms.invalidate(); void refetch(); });

  if (isLoading) return <SectionLoading />;
  if (isError || !data) return <ErrorBox onRetry={() => void refetch()} />;

  const a = data.assessment;
  const results = data.results ?? [];
  const findings = data.findings ?? [];
  const questions = data.questions ?? [];
  const framework = (frameworksQuery.data?.data ?? []).find((f) => f.id === a.frameworkId) ?? null;
  const op = (body: Record<string, unknown>) => act.run(() => apiFetch(`/api/assessment/${assessmentId}`, { method: 'PUT', body: JSON.stringify(body) }));

  const pendingQuestionsCount = questions.filter((q) => q.status === 'PENDING').length;
  const openActionsCount = (data.actions ?? []).filter((actItem) => !['IMPROVEMENT_CONFIRMED', 'REJECTED', 'CANCELLED'].includes(actItem.status)).length;
  const nonStrengthFindings = findings.filter((f) => f.kind !== 'strength').length;

  const steps: Array<{ key: WorkspaceStep; num: string; label: string; badge?: number }> = [
    { key: 'data', num: '1', label: 'البيانات والأسئلة', badge: pendingQuestionsCount || undefined },
    { key: 'evaluate', num: '2', label: 'التقييم حسب الأبعاد' },
    { key: 'findings', num: '3', label: 'النتائج وتحليل الأسباب', badge: nonStrengthFindings || undefined },
    { key: 'improve', num: '4', label: 'خطط التحسين والفاعلية', badge: openActionsCount || undefined },
  ];

  return (
    <div className="space-y-4">
      {/* Header + Subject identity snapshot (§3.2) */}
      <Card className="border-slate-700/50 bg-slate-800/35">
        <CardContent className="p-4 space-y-3">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <p className="text-base font-bold text-slate-100">{a.title}</p>
                <Badge variant="outline" className={`text-[10px] ${STATE_TONE[a.completeness] ?? STATE_TONE.CREATED}`}>
                  {COMPLETENESS_AR[a.completeness] ?? a.completeness}
                </Badge>
                <Badge variant="outline" className="text-[10px] border-slate-600/50 text-slate-300">
                  {RUN_STATUS_AR[a.status] ?? a.status}
                </Badge>
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-400">
                <span>{LEVEL_LABELS_AR[a.level] ?? a.level}</span>
                <span>· {a.subjectSnapshot?.name ?? a.scope?.label}</span>
                {a.subjectSnapshot?.code && <span>#{a.subjectSnapshot.code}</span>}
                {a.subjectSnapshot?.jobTitle && <span>· {a.subjectSnapshot.jobTitle}</span>}
                {a.subjectSnapshot?.department && <span>· {a.subjectSnapshot.department}</span>}
                {a.subjectSnapshot?.team && <span>· {a.subjectSnapshot.team}</span>}
                {a.subjectSnapshot?.manager && <span>· المدير: {a.subjectSnapshot.manager}</span>}
                {a.subjectSnapshot?.employmentStatus && (
                  <span>· {EMPLOYMENT_STATUS_AR[a.subjectSnapshot.employmentStatus] ?? a.subjectSnapshot.employmentStatus}</span>
                )}
                <span>· <T>الفترة</T>: {periodLabelAr(a)}</span>
                {a.purpose && <span>· <T>الغرض</T>: {a.purpose}</span>}
              </div>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={() => window.print()}>
                <Printer className="size-3.5" /><T>طباعة التقرير</T>
              </Button>
              {perms.canUpdate && a.status === 'draft' && (
                <Button size="sm" className="h-7 text-xs bg-brand-600 hover:bg-brand-700 text-white" disabled={act.busy} onClick={() => void op({ op: 'finalize' })}>
                  <T>إرسال للمراجعة</T>
                </Button>
              )}
              {perms.canApprove && a.status === 'in_review' && (
                <Button size="sm" className="h-7 text-xs bg-emerald-600 hover:bg-emerald-700 text-white" disabled={act.busy} onClick={() => void op({ op: 'approve' })}>
                  <T>اعتماد التقييم</T>
                </Button>
              )}
              <Button size="sm" variant="ghost" className="h-7 text-xs text-slate-400" onClick={onBack}>
                <T>رجوع للقائمة</T>
              </Button>
            </div>
          </div>

          {/* §6 — advisory responsibility attribution (never an HR decision) */}
          {data.responsibility && (
            <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 px-3 py-2 text-xs text-amber-100 space-y-0.5">
              <p className="font-semibold">
                <T>تصنيف استرشادي للمسؤولية</T>: {RESPONSIBILITY_AR[data.responsibility.classification] ?? data.responsibility.classification}
              </p>
              <p className="text-[11px] text-amber-200/80 leading-relaxed">{data.responsibility.rationale}</p>
            </div>
          )}

          {/* §10 — comparison with the previous compatible assessment */}
          {data.comparison && (
            <div className="rounded-lg border border-slate-700/50 bg-slate-900/40 px-3 py-2 text-xs text-slate-300 space-y-0.5">
              <p className="font-semibold text-slate-200">
                <T>مقارنة بالتقييم السابق</T>: «{data.comparison.previousTitle}» ({data.comparison.previousPeriodLabel})
              </p>
              <p className="text-[11px] text-slate-400 leading-relaxed" dir="auto">
                {data.comparison.note?.text ?? <T>لا يوجد تغير دال بين التقييمين على مستوى الأبعاد</T>}
              </p>
            </div>
          )}

          {/* Guided workflow steps (§5.1) */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
            {steps.map((s) => {
              const active = step === s.key;
              return (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => setStep(s.key)}
                  className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                    active
                      ? 'border-brand-500/50 bg-brand-500/15 text-brand-200'
                      : 'border-slate-700/50 bg-slate-900/40 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span>{s.num}. <T>{s.label}</T></span>
                  {s.badge !== undefined && (
                    <span className="px-1.5 py-0.5 rounded-full bg-slate-800 text-[10px] tabular-nums text-slate-200">{formatInteger(s.badge)}</span>
                  )}
                </button>
              );
            })}
          </div>
          <ActionError error={act.error} />
        </CardContent>
      </Card>

      {/* Step 1: Data Completeness Preview + Adaptive Clarifications */}
      {step === 'data' && (
        <div className="space-y-4">
          <DataOverviewCard assessment={a} />
          <ClarificationsSection assessmentId={assessmentId} {...perms} />
        </div>
      )}

      {/* Step 2: Dimension-by-Dimension Evaluation */}
      {step === 'evaluate' && (
        <div className="space-y-4">
          <EvaluateStep
            assessment={a}
            framework={framework}
            results={results}
            perms={perms}
            busy={act.busy}
            onOp={op}
          />
          <AiAdvisoryPanel assessmentId={assessmentId} />
        </div>
      )}

      {/* Step 3: Findings + Finding-linked RCA */}
      {step === 'findings' && (
        <FindingsStep
          assessment={a}
          findings={findings}
          results={results}
          perms={perms}
          busy={act.busy}
          onOp={op}
          onAnalyzeFinding={onAnalyzeFinding}
        />
      )}

      {/* Step 4: Weekly / Monthly Improvement Plans + Effectiveness */}
      {step === 'improve' && (
        <div className="space-y-4">
          {perms.canCreate && (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" className="h-8 text-xs" disabled={act.busy} onClick={() => void op({ op: 'generate_plan', cadence: 'weekly' })}>
                <Sparkles className="size-3.5 ml-1" /><T>توليد مقترحات الخطة الأسبوعية</T>
              </Button>
              <Button size="sm" variant="outline" className="h-8 text-xs" disabled={act.busy} onClick={() => void op({ op: 'generate_plan', cadence: 'monthly' })}>
                <Sparkles className="size-3.5 ml-1" /><T>توليد مقترحات الخطة الشهرية</T>
              </Button>
            </div>
          )}
          <PlansSection assessmentId={assessmentId} {...perms} />
        </div>
      )}
    </div>
  );
}

// ── §9 — Advisory reading (AI gateway when configured; deterministic drafts always) ──

type AdvisoryDraft = { kind: string; text: string; requiresValidation: boolean };
type AdvisoryResponse = {
  status: string;
  message?: string | null;
  result?: { assessmentSummary: string; dimensionNotes: string[]; investigationItems: string[]; limitations: string[]; provider: string; model: string };
  advisory: { source: 'ai_advisory' | 'clarification_engine'; drafts: AdvisoryDraft[] };
};

function AiAdvisoryPanel({ assessmentId }: { assessmentId: string }) {
  const [data, setData] = useState<AdvisoryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true); setError(null);
    try {
      const res = await apiFetch<AdvisoryResponse>('/api/assessment/ai-advisory', {
        method: 'POST', body: JSON.stringify({ assessmentId }),
      });
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card className="border-slate-700/40 bg-slate-800/30">
      <CardContent className="p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <p className="text-sm font-bold text-slate-100"><T>قراءة تحليلية استرشادية</T></p>
            <p className="text-[11px] text-slate-400"><T>تفسير للأدلة والنتائج — ليس قراراً ولا حكماً، ويحتاج مراجعة بشرية دائماً</T></p>
          </div>
          <Button size="sm" variant="outline" className="h-8 text-xs border-violet-500/40 text-violet-200" disabled={loading} onClick={() => void load()}>
            {loading ? <Loader2 className="size-3.5 animate-spin ml-1" /> : <Sparkles className="size-3.5 ml-1" />}
            <T>توليد القراءة التحليلية</T>
          </Button>
        </div>
        <ActionError error={error} />

        {data && (
          <div className="space-y-2.5">
            {/* AI output is ALWAYS labeled and separated from verified facts */}
            {data.status === 'OK' && data.result && (
              <div className="rounded-lg border border-violet-500/30 bg-violet-500/5 px-3 py-2.5 space-y-1.5">
                <p className="text-[10px] font-semibold text-violet-300">
                  <T>اقتراح آلي (غير تحقق منه)</T> · {data.result.provider}
                </p>
                <p className="text-xs text-slate-200 leading-relaxed">{data.result.assessmentSummary}</p>
                {data.result.dimensionNotes.length > 0 && (
                  <div className="space-y-0.5">
                    {data.result.dimensionNotes.map((n, i) => <p key={i} className="text-[11px] text-slate-300">• {n}</p>)}
                  </div>
                )}
                {data.result.investigationItems.length > 0 && (
                  <div className="space-y-0.5">
                    <p className="text-[10px] font-semibold text-amber-300"><T>بنود تحتاج تحققاً</T></p>
                    {data.result.investigationItems.map((n, i) => <p key={i} className="text-[11px] text-slate-300">• {n}</p>)}
                  </div>
                )}
                {data.result.limitations.length > 0 && (
                  <p className="text-[10px] text-slate-500"><T>قيود:</T> {data.result.limitations.join(' · ')}</p>
                )}
              </div>
            )}
            {data.status !== 'OK' && data.message && (
              <p className="text-[11px] text-slate-400">{data.message}</p>
            )}

            {/* Deterministic engine drafts — the always-available fallback/basis */}
            <div className="rounded-lg border border-slate-700/50 bg-slate-900/40 px-3 py-2.5 space-y-1.5">
              <p className="text-[10px] font-semibold text-sky-300"><T>ملاحظات محرك التقييم (حتمية — من الأدلة الموثقة)</T></p>
              {data.advisory.drafts.length === 0 && (
                <p className="text-[11px] text-slate-400"><T>لا توجد ملاحظات إضافية من المحرك لهذا التقييم حالياً</T></p>
              )}
              {data.advisory.drafts.map((d, i) => (
                <p key={i} className="text-[11px] text-slate-300 leading-relaxed" dir="auto">• {d.text}</p>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ── Step 1 sub-component: Data coverage, limitations & preliminary findings ──

type PreviewPayload = {
  items: Array<{ key: string; label: string; status: string; summary?: string; link?: { page: string; query?: string } | null }>;
  manifest?: { sources: Array<{ key: string; status: string; freshnessNote?: string | null; error?: string | null; exclusionReason?: string | null }> };
  coverageSummary?: string;
  preliminaryFindings?: PreliminaryFinding[];
  historicalAttribution?: { note: string; currentOnly?: boolean };
};

function DataOverviewCard({ assessment }: { assessment: CorporateAssessment }) {
  const navigate = useAppStore((s) => s.navigateTo);
  const { canViewPage } = usePermissions();
  // The assessment's PERSISTED period drives collection (legacy runs
  // normalize to their single stored month — never reinterpreted).
  const period = assessment.period;
  const previewQuery = useQuery({
    queryKey: ['assessment', 'data-preview', assessment.level, assessment.scope?.refId ?? null, period?.kind ?? 'month', period?.fromMonth ?? '', period?.toMonth ?? assessment.periodLabel],
    queryFn: () => {
      // Replay the PERSISTED window exactly: every bounded kind
      // (month / previous_month / last_N / custom) is reproduced as an
      // explicit from..to range, so the workspace can never drift from
      // the window the assessment was created with.
      const params = new URLSearchParams({ level: assessment.level });
      if (assessment.scope?.refId) params.set('refId', assessment.scope.refId);
      if (period && period.kind !== 'full_history' && period.fromMonth && period.toMonth) {
        params.set('kind', 'custom_range');
        params.set('fromMonth', period.fromMonth);
        params.set('toMonth', period.toMonth);
      } else if (period?.kind === 'full_history') {
        params.set('kind', 'full_history');
      } else {
        params.set('kind', 'month');
        params.set('fromMonth', assessment.periodLabel);
      }
      return apiFetch<PreviewPayload>(`/api/assessment/data-preview?${params.toString()}`);
    },
    staleTime: 30_000,
  });

  const data = previewQuery.data;
  const items = data?.items ?? [];
  const sourcesByKey = new Map((data?.manifest?.sources ?? []).map((s) => [s.key, s]));
  // employee360 is an overlay destination handled by navigateTo itself.
  const openLink = (link: { page: string; query?: string }) => navigate(link.page, link.query || undefined);

  return (
    <Card className="border-slate-700/40 bg-slate-800/30">
      <CardContent className="p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <p className="text-sm font-bold text-slate-100"><T>البيانات المتاحة من النظام</T> <span className="text-slate-500 font-normal">({periodLabelAr(assessment)})</span></p>
          {assessment.confidence && (
            <Badge variant="outline" className="border-sky-500/30 bg-sky-500/10 text-sky-200 text-[11px]">
              <T>موثوقية البيانات:</T> {CONFIDENCE_BAND_AR[assessment.confidence.band] ?? assessment.confidence.band} ({formatInteger(assessment.confidence.score)}%)
            </Badge>
          )}
        </div>

        {/* §8 step 4 — coverage summary in clear Arabic */}
        {data?.coverageSummary && (
          <div className="rounded-lg border border-sky-500/25 bg-sky-500/5 px-3 py-2 text-[11px] text-sky-200">
            <span className="font-semibold"><T>تغطية البيانات:</T></span> {data.coverageSummary}
          </div>
        )}

        {items.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {items.map((it) => {
              const src = sourcesByKey.get(it.key);
              const tone = src?.status === 'LOADED_WITH_DATA' ? STATE_TONE.EVALUATED
                : src?.status === 'INSUFFICIENT_DATA' ? STATE_TONE.PARTIAL
                  : src?.status === 'ACCESS_DENIED' || src?.status === 'COLLECTION_FAILED' ? STATE_TONE.INSUFFICIENT_DATA
                    : src?.status === 'NOT_APPLICABLE' ? STATE_TONE.NOT_APPLICABLE
                      : STATE_TONE.NOT_MEASURABLE;
              return (
                <div key={it.key} className="rounded-lg border border-slate-700/50 bg-slate-900/40 px-3 py-2 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-200">{it.label}</p>
                    {it.summary && <p className="text-[11px] text-slate-400">{it.summary}</p>}
                    {src?.freshnessNote && <p className="text-[10px] text-slate-500 mt-0.5">{src.freshnessNote}</p>}
                    {src?.exclusionReason && <p className="text-[10px] text-slate-500 mt-0.5">{src.exclusionReason}</p>}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {it.link && canViewPage(it.link.page) && (
                      <Button
                        size="sm" variant="ghost"
                        className="h-6 px-2 text-[11px] text-sky-300 hover:text-sky-200"
                        onClick={() => openLink(it.link!)}
                      >
                        <ExternalLink className="size-3" /><T>فتح</T>
                      </Button>
                    )}
                    <Badge variant="outline" className={`text-[10px] ${tone}`}>
                      {src ? EVIDENCE_STATUS_AR[src.status] ?? src.status : (it.status === 'available' ? 'متوفرة' : it.status === 'partial' ? 'جزئية' : it.status === 'not_applicable' ? 'غير منطبقة' : 'غير متوفرة')}
                    </Badge>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* §3 — historical org attribution (as it was, or the disclosed gap) */}
        {data?.historicalAttribution && (
          <p className="text-[11px] text-slate-400 leading-relaxed">
            <T>السياق التنظيمي خلال الفترة:</T> {data.historicalAttribution.note}
          </p>
        )}

        {/* §8 step 5 — preliminary findings, clearly NOT validated conclusions */}
        {(data?.preliminaryFindings ?? []).length > 0 && (
          <div className="rounded-lg border border-violet-500/25 bg-violet-500/5 px-3 py-2.5 space-y-1.5">
            <p className="text-[11px] font-bold text-violet-200"><T>ملاحظات أولية من البيانات المجمعة</T></p>
            <p className="text-[10px] text-slate-400">{PRELIMINARY_NOTE_AR}</p>
            {(data?.preliminaryFindings ?? []).map((p) => (
              <p key={p.key} className="text-[11px] text-slate-200 leading-relaxed">• {p.text}</p>
            ))}
          </div>
        )}

        {(assessment.limitations ?? []).length > 0 && (
          <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 px-3 py-2 text-xs text-amber-200 space-y-0.5">
            {(assessment.limitations ?? []).map((l, i) => <p key={i}>• {l}</p>)}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ── Step 2 sub-component: 6-dimension evaluation with criterion-specific guides (§6) ──

function EvaluateStep({ assessment, framework, results, perms, busy, onOp }: {
  assessment: CorporateAssessment;
  framework: AssessmentFramework | null;
  results: AssessmentCriterionResult[];
  perms: Perms;
  busy: boolean;
  onOp: (body: Record<string, unknown>) => Promise<void>;
}) {
  const [scoreTarget, setScoreTarget] = useState<AssessmentCriterionResult | null>(null);
  const [naTarget, setNaTarget] = useState<AssessmentCriterionResult | null>(null);

  const byDim = DIM_ORDER.map((dim) => ({ dim, rows: results.filter((r) => r.dimension === dim) })).filter((g) => g.rows.length > 0);
  const dimResult = (dim: AssessmentDimension) => (assessment.dimensionResults ?? []).find((d) => d.dimension === dim);
  const snapshot = new Map((assessment.frameworkCriteriaSnapshot ?? []).map((c) => [c.id, c]));
  const configById = new Map((framework?.criteria ?? []).map((c) => [c.id, c]));

  return (
    <div className="space-y-3">
      {byDim.map(({ dim, rows }) => {
        const dr = dimResult(dim);
        return (
          <Card key={dim} className="border-slate-700/40 bg-slate-800/30">
            <CardContent className="p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-sm font-bold text-slate-100">{DIM_LABELS_AR[dim]}</p>
                <div className="flex items-center gap-2 text-[11px]">
                  {dr?.band !== null && dr?.band !== undefined ? (
                    <Badge variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-emerald-200">
                      {MATURITY_AR[dr.maturity] ?? dr.maturity} · {dr.band}/4
                    </Badge>
                  ) : (
                    <Badge variant="outline" className={STATE_TONE.INSUFFICIENT_DATA}>
                      <T>المعلومات المتاحة غير كافية لإصدار تقييم موثوق</T>
                    </Badge>
                  )}
                  {dr && <span className="text-slate-400"><T>التغطية:</T> {formatInteger(Math.round(dr.coverage * 100))}%</span>}
                  {(dr?.criticalFindings ?? 0) > 0 && (
                    <Badge variant="outline" className={STATE_TONE.CRITICAL}><T>نتائج حرجة:</T> {formatInteger(dr?.criticalFindings ?? 0)}</Badge>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                {rows.map((r) => {
                  const snap = snapshot.get(r.criterionId);
                  const cfg = configById.get(r.criterionId);
                  const autoEvaluable = ['compliance_link', 'risk_link', 'kpi_link', 'clarification'].includes(snap?.measurement ?? 'manual_band');
                  return (
                    <div key={r.id} className="rounded-lg border border-slate-700/50 bg-slate-900/40 px-3 py-2.5 space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-slate-100 flex-1 min-w-0">{r.criterionTitle}</span>
                        <Badge variant="outline" className={`${STATE_TONE[r.dataState] ?? ''} text-[10px]`}>
                          {DATA_STATE_SHORT_AR[r.dataState] ?? r.dataState}
                        </Badge>
                        {r.band !== null && r.band !== undefined && (
                          <span className="text-xs font-bold text-brand-300 tabular-nums">
                            {MATURITY_BAND_LABELS_AR[Math.round(r.band)] ?? `${r.band}/4`}
                          </span>
                        )}
                      </div>

                      {r.dataState !== 'EVALUATED' && r.dataState !== 'NOT_APPLICABLE' && (
                        <p className="text-[11px] text-slate-400">{DATA_STATE_AR[r.dataState]}</p>
                      )}
                      {r.sourceRefs?.note && (
                        <p className="text-[11px] text-slate-400 leading-relaxed" dir="auto">
                          <T>حسب بيانات النظام:</T> {r.sourceRefs.note}
                        </p>
                      )}
                      {r.justification && <p className="text-[11px] text-slate-300 leading-relaxed">{r.justification}</p>}
                      {r.naJustification && (
                        <p className="text-[11px] text-sky-300/90">
                          <T>مبرر الاستبعاد:</T> {r.naJustification} {r.naApprovedBy ? '· معتمد ✓' : '· بانتظار الاعتماد'}
                        </p>
                      )}
                      {(r.evidenceIds ?? []).length > 0 && (
                        <p className="text-[11px] text-emerald-300/90">
                          <T>الأدلة المرتبطة:</T> {formatInteger((r.evidenceIds ?? []).length)}
                        </p>
                      )}

                      {perms.canUpdate && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => setScoreTarget(r)}>
                            <T>تقييم المعيار</T>
                          </Button>
                          {autoEvaluable && (
                            <Button size="sm" variant="outline" className="h-7 text-[11px] border-sky-500/40 text-sky-300" disabled={busy} onClick={() => void onOp({ op: 'auto_evaluate', criterionResultId: r.id })}>
                              <BarChart3 className="size-3.5 ml-1" /><T>احتساب من بيانات النظام</T>
                            </Button>
                          )}
                          {r.dataState !== 'NOT_APPLICABLE' && (
                            <Button size="sm" variant="ghost" className="h-7 text-[11px] text-slate-400" onClick={() => setNaTarget(r)}>
                              <T>غير منطبق</T>
                            </Button>
                          )}
                          {r.dataState === 'NOT_APPLICABLE' && !r.naApprovedBy && perms.canApprove && (
                            <Button size="sm" variant="outline" className="h-7 text-[11px] border-emerald-500/40 text-emerald-300" disabled={busy} onClick={() => void onOp({ op: 'approve_na', criterionResultId: r.id })}>
                              <T>اعتماد الاستبعاد</T>
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        );
      })}

      <ScoreDialog
        target={scoreTarget}
        maturityHints={scoreTarget ? (configById.get(scoreTarget.criterionId)?.maturityHints ?? null) : null}
        onClose={() => setScoreTarget(null)}
        onSave={async (band, justification, evidenceIds) => {
          await onOp({ op: 'score_band', criterionResultId: scoreTarget?.id, band, justification, evidenceIds });
          setScoreTarget(null);
        }}
      />
      <NaDialog
        target={naTarget}
        onClose={() => setNaTarget(null)}
        onSave={async (justification) => {
          await onOp({ op: 'mark_na', criterionResultId: naTarget?.id, justification });
          setNaTarget(null);
        }}
      />
    </div>
  );
}

function ScoreDialog({ target, maturityHints, onClose, onSave }: {
  target: AssessmentCriterionResult | null;
  maturityHints: string[] | null;
  onClose: () => void;
  onSave: (band: number, justification: string, evidenceIds: string[]) => Promise<void>;
}) {
  const [band, setBand] = useState('3');
  const [justification, setJustification] = useState('');
  const [evidence, setEvidence] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!target) return;
    setSaving(true); setError(null);
    try {
      await onSave(Number(band), justification, evidence.split(',').map((s) => s.trim()).filter(Boolean));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!target} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-xl max-h-[90vh] flex flex-col bg-slate-900 border-slate-700/60 text-white">
        <DialogHeader>
          <DialogTitle className="text-sm">{target?.criterionTitle}</DialogTitle>
          <DialogDescription className="text-slate-400 text-xs">
            <T>اختر مستوى النضج المناسب استناداً إلى الأدلة والخصائص الموضحة لكل مستوى</T>
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto space-y-3 py-1 pe-1">
          {/* Criterion-specific 5-level maturity descriptions (§6) */}
          {maturityHints && maturityHints.length === 5 && (
            <div className="space-y-1.5">
              {maturityHints.map((desc, idx) => {
                const selected = Number(band) === idx;
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setBand(String(idx))}
                    className={`w-full text-start rounded-lg border px-3 py-2 transition-colors ${
                      selected
                        ? 'border-brand-500/60 bg-brand-500/15 text-white'
                        : 'border-slate-700/50 bg-slate-800/30 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    <p className="text-xs font-bold">{MATURITY_BAND_LABELS_AR[idx]}</p>
                    <p className="text-[11px] text-slate-300 mt-0.5 leading-relaxed">{desc}</p>
                  </button>
                );
              })}
            </div>
          )}

          {(!maturityHints || maturityHints.length !== 5) && (
            <Select value={band} onValueChange={setBand}>
              <SelectTrigger className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                {MATURITY_BAND_LABELS_AR.map((lbl, idx) => <SelectItem key={idx} value={String(idx)}>{lbl}</SelectItem>)}
              </SelectContent>
            </Select>
          )}

          <div className="space-y-1">
            <label className="text-[11px] text-slate-400"><T>مبرر التقييم (إلزامي — 10 أحرف على الأقل)</T></label>
            <Textarea value={justification} onChange={(e) => setJustification(e.target.value)} placeholder="اشرح الأدلة أو الملاحظات التي تدعم هذا التقييم..." className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs min-h-[75px]" />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-slate-400"><T>معرّفات الأدلة الداعمة (اختياري — تفصل بفاصلة)</T></label>
            <Input value={evidence} onChange={(e) => setEvidence(e.target.value)} placeholder="مثال: evd-1, evd-2" className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs" />
          </div>

          {error && <ActionError error={error} />}
        </div>

        <DialogFooter>
          <Button size="sm" variant="outline" onClick={onClose}><T>إلغاء</T></Button>
          <Button size="sm" onClick={submit} disabled={saving || justification.trim().length < 10} className="bg-brand-600 hover:bg-brand-700 text-white">
            {saving ? <Loader2 className="size-4 animate-spin" /> : <T>حفظ التقييم</T>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function NaDialog({ target, onClose, onSave }: {
  target: AssessmentCriterionResult | null; onClose: () => void; onSave: (justification: string) => Promise<void>;
}) {
  const [justification, setJustification] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!target) return;
    setSaving(true); setError(null);
    try { await onSave(justification); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setSaving(false); }
  };
  return (
    <Dialog open={!!target} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-lg bg-slate-900 border-slate-700/60 text-white">
        <DialogHeader>
          <DialogTitle className="text-sm"><T>استبعاد معيار — غير منطبق</T></DialogTitle>
          <DialogDescription className="text-slate-400 text-xs"><T>وثّق سبب عدم انطباق هذا المعيار على النطاق الحالي</T></DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <p className="text-xs text-slate-200">{target?.criterionTitle}</p>
          <Textarea value={justification} onChange={(e) => setJustification(e.target.value)} placeholder="مبرر الاستبعاد (10 أحرف على الأقل)" className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs min-h-[75px]" />
          {error && <ActionError error={error} />}
        </div>
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={onClose}><T>إلغاء</T></Button>
          <Button size="sm" onClick={submit} disabled={saving || justification.trim().length < 10} className="bg-brand-600 hover:bg-brand-700 text-white">
            {saving ? <Loader2 className="size-4 animate-spin" /> : <T>حفظ الاستبعاد</T>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Step 3 sub-component: Findings + direct "Analyze Root Cause" (§9.1) ──

function FindingsStep({ assessment, findings, results, perms, busy, onOp, onAnalyzeFinding }: {
  assessment: CorporateAssessment;
  findings: AssessmentFinding[];
  results: AssessmentCriterionResult[];
  perms: Perms;
  busy: boolean;
  onOp: (body: Record<string, unknown>) => Promise<void>;
  onAnalyzeFinding: (findingId: string) => void;
}) {
  const [addingFinding, setAddingFinding] = useState(false);

  return (
    <div className="space-y-4">
      <Card className="border-slate-700/40 bg-slate-800/30">
        <CardContent className="p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-sm font-bold text-slate-100"><T>النتائج</T> <span className="text-slate-500 font-normal">({formatInteger(findings.length)})</span></p>
              {assessment.criticalFindingsCount > 0 && (
                <p className="text-[11px] text-rose-300">{formatInteger(assessment.criticalFindingsCount)} <T>نتائج حرجة تتطلب معالجة فورية</T></p>
              )}
            </div>
            {perms.canUpdate && (
              <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setAddingFinding(true)}>
                <Plus className="size-3.5 ml-1" /><T>إضافة نتيجة</T>
              </Button>
            )}
          </div>

          {findings.length === 0 && (
            <p className="text-xs text-slate-400 py-4 text-center"><T>لا توجد نتائج مسجلة بعد</T></p>
          )}

          <div className="space-y-2">
            {findings.map((f) => (
              <div key={f.id} className="rounded-lg border border-slate-700/50 bg-slate-900/40 px-3 py-2.5 space-y-1.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge variant="outline" className={`${STATE_TONE[f.verification] ?? ''} text-[10px]`}>
                    {FINDING_VERIFICATION_AR[f.verification] ?? f.verification}
                  </Badge>
                  <Badge variant="outline" className="border-slate-600/40 bg-slate-700/30 text-slate-200 text-[10px]">
                    {FINDING_KIND_AR[f.kind] ?? f.kind}
                  </Badge>
                  <Badge variant="outline" className={`${STATE_TONE[f.severity === 'critical' ? 'CRITICAL' : f.severity === 'high' ? 'HIGH' : f.severity === 'medium' ? 'MEDIUM' : 'LOW'] ?? ''} text-[10px]`}>
                    {SEVERITY_AR[f.severity] ?? f.severity}
                  </Badge>
                  <span className="text-xs font-semibold text-slate-100 flex-1 min-w-0">{f.title}</span>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">{f.description}</p>
                {f.recurrenceOf && (
                  <p className="text-[11px] text-rose-300">
                    <T>تكرار لنتيجة سابقة — يُوصى بمراجعة فاعلية الإجراء السابق</T>
                  </p>
                )}
                {f.kind !== 'strength' && perms.canUpdate && (
                  <div className="pt-1">
                    <Button size="sm" variant="outline" className="h-7 text-[11px] border-brand-500/40 text-brand-200" onClick={() => onAnalyzeFinding(f.id)}>
                      <Compass className="size-3.5 ml-1" /><T>تحليل السبب الجذري</T>
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <AddFindingDialog
        open={addingFinding}
        onOpenChange={setAddingFinding}
        results={results}
        onSave={async (payload) => { await onOp({ op: 'add_finding', ...payload }); setAddingFinding(false); }}
      />
    </div>
  );
}

function AddFindingDialog({ open, onOpenChange, results, onSave }: {
  open: boolean; onOpenChange: (o: boolean) => void; results: AssessmentCriterionResult[];
  onSave: (payload: Record<string, unknown>) => Promise<void>;
}) {
  const [form, setForm] = useState({ title: '', description: '', dimension: 'process_quality', kind: 'weakness', severity: 'medium', criterionResultId: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setSaving(true); setError(null);
    try {
      const criterion = results.find((r) => r.id === form.criterionResultId);
      await onSave({
        title: form.title, description: form.description, dimension: form.dimension,
        kind: form.kind, severity: form.severity, criterionId: criterion?.criterionId ?? null,
      });
      setForm({ title: '', description: '', dimension: 'process_quality', kind: 'weakness', severity: 'medium', criterionResultId: '' });
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setSaving(false); }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg bg-slate-900 border-slate-700/60 text-white">
        <DialogHeader>
          <DialogTitle className="text-sm"><T>إضافة نتيجة</T></DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <Input value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} placeholder="عنوان النتيجة" className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs" />
          <Textarea value={form.description} onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))} placeholder="وصف النتيجة والأثر الملاحظ" className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs min-h-[70px]" />
          <div className="grid grid-cols-3 gap-2">
            <Select value={form.dimension} onValueChange={(v) => setForm((p) => ({ ...p, dimension: v }))}>
              <SelectTrigger className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                {DIM_ORDER.map((d) => <SelectItem key={d} value={d}>{DIM_LABELS_AR[d]}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={form.kind} onValueChange={(v) => setForm((p) => ({ ...p, kind: v }))}>
              <SelectTrigger className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(FINDING_KIND_AR).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={form.severity} onValueChange={(v) => setForm((p) => ({ ...p, severity: v }))}>
              <SelectTrigger className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(SEVERITY_AR).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <Select value={form.criterionResultId || '__none__'} onValueChange={(v) => setForm((p) => ({ ...p, criterionResultId: v === '__none__' ? '' : v }))}>
            <SelectTrigger className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs"><SelectValue placeholder="المعيار المرتبط" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__none__"><T>بدون معيار محدد</T></SelectItem>
              {results.map((r) => <SelectItem key={r.id} value={r.id}>{r.criterionTitle}</SelectItem>)}
            </SelectContent>
          </Select>
          {error && <ActionError error={error} />}
        </div>
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={() => onOpenChange(false)}><T>إلغاء</T></Button>
          <Button size="sm" onClick={submit} disabled={saving || !form.title || !form.description} className="bg-brand-600 hover:bg-brand-700 text-white">
            {saving ? <Loader2 className="size-4 animate-spin" /> : <T>حفظ</T>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ══════════════════════════════════════════════════════════════
//  CLARIFICATIONS — adaptive clarification inbox (§7)
// ══════════════════════════════════════════════════════════════

function ClarificationsSection({ assessmentId, ...perms }: Perms & { assessmentId: string }) {
  const { data, isLoading, isError, refetch } = useAssessmentQuery<{ data: ClarificationQuestion[] }>(
    `clarifications-${assessmentId}`, `/api/assessment/clarifications?assessmentId=${assessmentId}`,
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);

  const answer = async (q: ClarificationQuestion, value: unknown, documentRef?: string) => {
    setBusyId(q.id); setError(null);
    try {
      await apiFetch(`/api/assessment/clarifications/${q.id}`, {
        method: 'PUT', body: JSON.stringify({ answer: value, documentRef }),
      });
      perms.invalidate();
      await refetch();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const generateWave = async () => {
    setGenerating(true); setError(null);
    try {
      await apiFetch(`/api/assessment/${assessmentId}`, {
        method: 'PUT', body: JSON.stringify({ op: 'generate_clarifications' }),
      });
      perms.invalidate();
      await refetch();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setGenerating(false);
    }
  };

  if (isLoading) return <SectionLoading />;
  if (isError || !data) return <ErrorBox onRetry={() => void refetch()} />;

  const questions = data.data ?? [];
  const pending = questions.filter((q) => q.status === 'PENDING');

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-xs text-slate-400">
          <T>بانتظار الإجابة:</T> <span className="font-bold text-slate-200 tabular-nums">{formatInteger(pending.length)}</span>
          {' · '}
          <T>تمت الإجابة:</T> <span className="tabular-nums">{formatInteger(questions.filter((q) => q.status === 'ANSWERED' || q.status === 'CONFIRMED').length)}</span>
        </p>
        {perms.canUpdate && (
          <Button size="sm" variant="outline" className="h-7 text-xs" disabled={generating} onClick={() => void generateWave()}>
            {generating ? <Loader2 className="size-3.5 animate-spin ml-1" /> : <Sparkles className="size-3.5 ml-1" />}
            <T>تحديد الأسئلة المطلوبة</T>
          </Button>
        )}
      </div>
      <ActionError error={error} />

      {questions.length === 0 && (
        <Card className="border-slate-700/40 bg-slate-800/30">
          <CardContent className="py-8 text-center text-xs text-slate-400">
            <T>لا توجد أسئلة توضيح مطلوبة حالياً</T>
          </CardContent>
        </Card>
      )}

      <div className="space-y-2.5">
        {questions.map((q) => (
          <Card key={q.id} className={`border-slate-700/40 bg-slate-800/30 ${q.status !== 'PENDING' ? 'opacity-70' : ''}`}>
            <CardContent className="p-3.5 space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <Badge variant="outline" className={`${STATE_TONE[q.impact] ?? ''} text-[10px]`}>
                  {IMPACT_AR[q.impact] ?? q.impact}
                </Badge>
                <Badge variant="outline" className="border-slate-600/40 bg-slate-700/30 text-slate-300 text-[10px]">
                  {QUESTION_STATUS_AR[q.status] ?? q.status}
                </Badge>
                {q.dimension && <span className="text-[10px] text-slate-400">{DIM_LABELS_AR[q.dimension] ?? q.dimension}</span>}
              </div>
              <p className="text-sm font-semibold text-slate-100">{q.question}</p>
              {/* §8 step 6 — a short, plain explanation of WHY this is asked (never prompts/ids) */}
              <p className="text-[11px] text-slate-400 leading-relaxed">{q.generationReason}</p>
              {q.evidenceSummary && (
                <p className="text-[11px] text-sky-300/90 leading-relaxed" dir="auto">
                  <T>من البيانات المجمعة:</T> {q.evidenceSummary}
                </p>
              )}

              {q.status === 'PENDING' && (perms.canUpdate || perms.canApprove) && (
                <QuestionAnswer q={q} busy={busyId === q.id} canConfirm={perms.canApprove} onAnswer={answer} />
              )}
              {q.status !== 'PENDING' && q.answerLabel && (
                <p className="text-xs text-emerald-300">
                  <T>الإجابة:</T> {q.answerLabel}{q.answeredAt ? ` · ${q.answeredAt.slice(0, 10)}` : ''}
                </p>
              )}
              {/* §5.F — what the answer changed (or that it changed nothing), with the reasoning */}
              {q.status !== 'PENDING' && (q.conclusionImpact ?? []).length > 1 && (
                <div className="rounded-lg border border-slate-700/50 bg-slate-950/40 px-3 py-2 space-y-0.5">
                  <p className="text-[10px] font-semibold text-slate-400"><T>أثر الإجابة على التقييم</T></p>
                  {(q.conclusionImpact ?? []).slice(1).map((c, i) => (
                    <p key={i} className="text-[11px] text-slate-300 leading-relaxed" dir="auto">• {c.note}</p>
                  ))}
                </div>
              )}
              {q.status === 'VOIDED' && (
                <p className="text-[11px] text-slate-500"><T>لم يعد هذا السؤال مطلوباً بعد استكمال إجابة مرتبطة</T></p>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

function QuestionAnswer({ q, busy, canConfirm, onAnswer }: {
  q: ClarificationQuestion; busy: boolean; canConfirm: boolean;
  onAnswer: (q: ClarificationQuestion, value: unknown, documentRef?: string) => Promise<void>;
}) {
  const [text, setText] = useState('');
  const [multi, setMulti] = useState<string[]>([]);
  const btn = 'h-7 text-xs';
  switch (q.answerType) {
    case 'yes_no':
      return (
        <div className="flex gap-2">
          <Button size="sm" variant="outline" className={btn} disabled={busy} onClick={() => void onAnswer(q, 'yes')}><T>نعم</T></Button>
          <Button size="sm" variant="outline" className={btn} disabled={busy} onClick={() => void onAnswer(q, 'no')}><T>لا</T></Button>
        </div>
      );
    case 'single_choice':
      return (
        <div className="flex flex-wrap gap-2">
          {(q.options ?? []).map((o) => (
            <Button key={o} size="sm" variant="outline" className={btn} disabled={busy} onClick={() => void onAnswer(q, o)}>{o}</Button>
          ))}
        </div>
      );
    case 'multi_choice':
      return (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            {(q.options ?? []).map((o) => (
              <Button key={o} size="sm" variant={multi.includes(o) ? 'default' : 'outline'} className={btn} disabled={busy} onClick={() => setMulti((m) => (m.includes(o) ? m.filter((x) => x !== o) : [...m, o]))}>{o}</Button>
            ))}
          </div>
          <Button size="sm" className="bg-brand-600 hover:bg-brand-700 text-white" disabled={busy || multi.length === 0} onClick={() => void onAnswer(q, multi)}><T>إرسال</T></Button>
        </div>
      );
    case 'numeric':
    case 'percentage':
    case 'short_text':
    case 'detailed_text':
      return (
        <div className="flex gap-2 items-start">
          {q.answerType === 'detailed_text'
            ? <Textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="أدخل التوضيح..." className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs min-h-[60px] flex-1" />
            : <Input type={q.answerType === 'numeric' || q.answerType === 'percentage' ? 'number' : 'text'} value={text} onChange={(e) => setText(e.target.value)} placeholder="الإجابة" className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs flex-1" />}
          <Button size="sm" className="bg-brand-600 hover:bg-brand-700 text-white" disabled={busy || !text.trim()} onClick={() => void onAnswer(q, q.answerType === 'numeric' || q.answerType === 'percentage' ? Number(text) : text)}><T>إرسال</T></Button>
        </div>
      );
    case 'date':
      return (
        <div className="flex gap-2 items-center">
          <Input type="date" value={text} onChange={(e) => setText(e.target.value)} className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs" />
          <Button size="sm" className="bg-brand-600 hover:bg-brand-700 text-white" disabled={busy || !text} onClick={() => void onAnswer(q, text)}><T>إرسال</T></Button>
        </div>
      );
    case 'evidence':
      return (
        <div className="flex gap-2 items-center">
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="مرجع المستند أو الدليل" className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs flex-1" />
          <Button size="sm" className="bg-brand-600 hover:bg-brand-700 text-white" disabled={busy || !text.trim()} onClick={() => void onAnswer(q, { documentRef: text.trim() }, text.trim())}><T>إرفاق</T></Button>
        </div>
      );
    case 'manager_confirmation':
      return canConfirm ? (
        <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700 text-white" disabled={busy} onClick={() => void onAnswer(q, 'confirmed')}>
          <CheckCircle2 className="size-3.5 ml-1" /><T>تأكيد إداري</T>
        </Button>
      ) : (
        <p className="text-[11px] text-slate-400"><T>يتطلب تأكيداً من صاحب صلاحية الاعتماد</T></p>
      );
    default:
      return null;
  }
}

// ══════════════════════════════════════════════════════════════
//  PLANS — weekly/monthly improvement actions + data verification (§11)
// ══════════════════════════════════════════════════════════════

function PlansSection({ assessmentId, ...perms }: Perms & { assessmentId: string }) {
  const [cadence, setCadence] = useState<'all' | PlanCadence>('all');
  const { data, isLoading, isError, refetch } = useAssessmentQuery<{ data: ImprovementAction[] }>(
    `actions-${assessmentId}-${cadence}`,
    `/api/assessment/actions?assessmentId=${assessmentId}${cadence === 'all' ? '' : `&cadence=${cadence}`}`,
  );
  const [assignTarget, setAssignTarget] = useState<ImprovementAction | null>(null);
  const [evidenceTarget, setEvidenceTarget] = useState<ImprovementAction | null>(null);
  const [evalTarget, setEvalTarget] = useState<ImprovementAction | null>(null);
  const [capaTarget, setCapaTarget] = useState<ImprovementAction | null>(null);
  const [dataChecks, setDataChecks] = useState<EffectivenessDataCheck[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const call = async (a: ImprovementAction, body: Record<string, unknown>) => {
    setBusyId(a.id); setError(null);
    try {
      await apiFetch(`/api/assessment/actions/${a.id}`, { method: 'PUT', body: JSON.stringify(body) });
      perms.invalidate();
      await refetch();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const openEvalWithData = async (a: ImprovementAction) => {
    setBusyId(a.id); setError(null);
    try {
      const res = await apiFetch<{ checks: EffectivenessDataCheck[] }>(`/api/assessment/actions/${a.id}`, {
        method: 'PUT', body: JSON.stringify({ op: 'verify_with_data' }),
      });
      setDataChecks(res.checks ?? []);
      setEvalTarget(a);
    } catch {
      setDataChecks([]);
      setEvalTarget(a);
    } finally {
      setBusyId(null);
    }
  };

  const refreshAll = () => { perms.invalidate(); void refetch(); };

  if (isLoading) return <SectionLoading />;
  if (isError || !data) return <ErrorBox onRetry={() => void refetch()} />;

  const actions = data.data ?? [];
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        {(['all', 'weekly', 'monthly'] as const).map((c) => (
          <button key={c} type="button" onClick={() => setCadence(c)}
            className={`px-3 py-1.5 rounded-lg border text-xs ${cadence === c ? 'bg-brand-500/20 text-brand-300 border-brand-500/30' : 'bg-slate-800/40 text-slate-400 border-slate-700/50'}`}>
            {c === 'all' ? <T>جميع الخطط</T> : c === 'weekly' ? <T>الخطة الأسبوعية</T> : <T>الخطة الشهرية</T>}
          </button>
        ))}
      </div>
      <ActionError error={error} />

      {actions.length === 0 && (
        <Card className="border-slate-700/40 bg-slate-800/30">
          <CardContent className="py-8 text-center text-xs text-slate-400">
            <T>لا توجد إجراءات تحسين مسجلة لهذا التقييم</T>
          </CardContent>
        </Card>
      )}

      <div className="space-y-2.5">
        {actions.map((a) => {
          const overdue = !['IMPROVEMENT_CONFIRMED', 'REJECTED', 'CANCELLED'].includes(a.status) && a.dueDate && a.dueDate < today;
          return (
            <Card key={a.id} className={`border-slate-700/40 bg-slate-800/30 ${overdue ? 'border-orange-500/40' : ''}`}>
              <CardContent className="p-3.5 space-y-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge variant="outline" className={`${STATE_TONE[a.status] ?? ''} text-[10px]`}>
                    {ACTION_STATUS_AR[a.status] ?? a.status}
                  </Badge>
                  <Badge variant="outline" className={`${STATE_TONE[a.priority === 'critical' ? 'CRITICAL' : a.priority === 'high' ? 'HIGH' : a.priority === 'medium' ? 'MEDIUM' : 'LOW'] ?? ''} text-[10px]`}>
                    {SEVERITY_AR[a.priority] ?? a.priority}
                  </Badge>
                  <Badge variant="outline" className="border-slate-600/40 bg-slate-700/30 text-slate-300 text-[10px]">
                    {a.planCadence === 'weekly' ? <T>خطة أسبوعية</T> : <T>خطة شهرية</T>}
                  </Badge>
                  {overdue && <Badge variant="outline" className="border-orange-500/40 bg-orange-500/10 text-orange-300 text-[10px]"><T>متأخر</T></Badge>}
                  <span className="text-xs font-semibold text-slate-100 flex-1 min-w-0">{a.title}</span>
                </div>

                {a.description && <p className="text-xs text-slate-300 leading-relaxed">{a.description}</p>}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[11px] text-slate-400">
                  <span><T>المسؤول:</T> {a.responsibleId ?? 'غير مُسند'}</span>
                  <span><T>الاستحقاق:</T> {a.dueDate ?? '—'}</span>
                  <span><T>مؤشر النجاح:</T> {a.successIndicator || '—'}</span>
                  <span><T>الفاعلية:</T> {EFFECTIVENESS_AR[a.effectiveness?.verdict ?? 'pending']}</span>
                </div>
                {a.effectiveness?.measuredResult && (
                  <p className="text-[11px] text-emerald-300/90"><T>النتيجة المقاسة:</T> {a.effectiveness.measuredResult}</p>
                )}
                {a.effectiveness?.recurrenceDetected && (
                  <p className="text-[11px] text-rose-300"><T>تنبيه: عادت المشكلة بعد الإجراء — يلزم إعادة تقييم</T></p>
                )}
                {a.capaId && <p className="text-[11px] text-sky-300"><T>مرتبط بحالة CAPA:</T> {a.capaId}</p>}

                <div className="flex flex-wrap gap-1.5 pt-1">
                  {a.status === 'CREATED' && perms.canApprove && (
                    <>
                      <Button size="sm" variant="outline" className="h-7 text-xs border-emerald-500/40 text-emerald-300" onClick={() => setAssignTarget(a)}><T>اعتماد وإسناد</T></Button>
                      <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busyId === a.id} onClick={() => void call(a, { op: 'defer', note: 'تأجيل' })}><T>تأجيل</T></Button>
                      <Button size="sm" variant="outline" className="h-7 text-xs border-rose-500/40 text-rose-300" disabled={busyId === a.id} onClick={() => void call(a, { op: 'reject', note: 'رفض' })}><T>رفض</T></Button>
                    </>
                  )}
                  {a.status === 'DEFERRED' && perms.canApprove && (
                    <Button size="sm" variant="outline" className="h-7 text-xs border-emerald-500/40 text-emerald-300" onClick={() => setAssignTarget(a)}><T>إعادة إسناد</T></Button>
                  )}
                  {a.status === 'ASSIGNED' && perms.canUpdate && (
                    <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busyId === a.id} onClick={() => void call(a, { status: 'STARTED' })}><T>بدء التنفيذ</T></Button>
                  )}
                  {a.status === 'STARTED' && perms.canUpdate && (
                    <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busyId === a.id} onClick={() => void call(a, { status: 'COMPLETED' })}><T>تسجيل الاكتمال</T></Button>
                  )}
                  {a.status === 'COMPLETED' && perms.canUpload && (
                    <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setEvidenceTarget(a)}><T>إرفاق دليل التنفيذ</T></Button>
                  )}
                  {a.status === 'EVIDENCE_SUBMITTED' && perms.canApprove && (
                    <Button size="sm" variant="outline" className="h-7 text-xs border-indigo-500/40 text-indigo-300" disabled={busyId === a.id} onClick={() => void call(a, { op: 'verify_evidence' })}><T>التحقق من الدليل</T></Button>
                  )}
                  {a.status === 'EVIDENCE_VERIFIED' && perms.canApprove && (
                    <Button size="sm" variant="outline" className="h-7 text-xs border-amber-500/40 text-amber-300" disabled={busyId === a.id} onClick={() => void openEvalWithData(a)}><T>قياس وتقييم الفاعلية</T></Button>
                  )}
                  {a.status === 'EFFECTIVENESS_EVALUATED' && a.effectiveness?.verdict === 'confirmed' && perms.canApprove && (
                    <Button size="sm" variant="outline" className="h-7 text-xs border-emerald-500/40 text-emerald-300" disabled={busyId === a.id} onClick={() => void call(a, { op: 'confirm' })}><T>تأكيد التحسن</T></Button>
                  )}
                  {perms.canUpdate && (
                    <Button size="sm" variant="ghost" className="h-7 text-xs text-slate-400" onClick={() => setCapaTarget(a)}><T>ربط CAPA</T></Button>
                  )}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <AssignDialog target={assignTarget} onClose={() => setAssignTarget(null)} onDone={refreshAll} />
      <EvidenceDialog target={evidenceTarget} onClose={() => setEvidenceTarget(null)} onDone={refreshAll} />
      <EvaluateDialog target={evalTarget} checks={dataChecks} onClose={() => { setEvalTarget(null); setDataChecks(null); }} onDone={refreshAll} />
      <CapaLinkDialog target={capaTarget} onClose={() => setCapaTarget(null)} onDone={refreshAll} />
    </div>
  );
}

function AssignDialog({ target, onClose, onDone }: { target: ImprovementAction | null; onClose: () => void; onDone: () => void }) {
  const [responsibleId, setResponsibleId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!target) return;
    setSaving(true); setError(null);
    try {
      await apiFetch(`/api/assessment/actions/${target.id}`, { method: 'PUT', body: JSON.stringify({ op: 'assign', responsibleId }) });
      onDone(); onClose();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setSaving(false); }
  };
  return (
    <Dialog open={!!target} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-md bg-slate-900 border-slate-700/60 text-white">
        <DialogHeader>
          <DialogTitle className="text-sm"><T>اعتماد وإسناد الإجراء</T></DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <p className="text-xs text-slate-200">{target?.title}</p>
          <Input value={responsibleId} onChange={(e) => setResponsibleId(e.target.value)} placeholder="معرّف الموظف المسؤول" className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs" />
          {error && <ActionError error={error} />}
        </div>
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={onClose}><T>إلغاء</T></Button>
          <Button size="sm" onClick={submit} disabled={saving || !responsibleId.trim()} className="bg-brand-600 hover:bg-brand-700 text-white">
            {saving ? <Loader2 className="size-4 animate-spin" /> : <T>اعتماد وإسناد</T>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EvidenceDialog({ target, onClose, onDone }: { target: ImprovementAction | null; onClose: () => void; onDone: () => void }) {
  const [ref, setRef] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!target) return;
    setSaving(true); setError(null);
    try {
      await apiFetch(`/api/assessment/actions/${target.id}`, { method: 'PUT', body: JSON.stringify({ op: 'submit_evidence', documentRef: ref.trim() }) });
      onDone(); onClose();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setSaving(false); }
  };
  return (
    <Dialog open={!!target} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-md bg-slate-900 border-slate-700/60 text-white">
        <DialogHeader>
          <DialogTitle className="text-sm"><T>إرفاق دليل التنفيذ</T></DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <Input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="مرجع المستند أو الدليل" className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs" />
          {error && <ActionError error={error} />}
        </div>
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={onClose}><T>إلغاء</T></Button>
          <Button size="sm" onClick={submit} disabled={saving || !ref.trim()} className="bg-brand-600 hover:bg-brand-700 text-white">
            {saving ? <Loader2 className="size-4 animate-spin" /> : <T>إرسال</T>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EvaluateDialog({ target, checks, onClose, onDone }: {
  target: ImprovementAction | null; checks: EffectivenessDataCheck[] | null; onClose: () => void; onDone: () => void;
}) {
  const [verdict, setVerdict] = useState('confirmed');
  const [measured, setMeasured] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!target) return;
    setSaving(true); setError(null);
    try {
      await apiFetch(`/api/assessment/actions/${target.id}`, { method: 'PUT', body: JSON.stringify({ op: 'evaluate_effectiveness', verdict, measuredResult: measured }) });
      onDone(); onClose();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setSaving(false); }
  };
  return (
    <Dialog open={!!target} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-lg bg-slate-900 border-slate-700/60 text-white">
        <DialogHeader>
          <DialogTitle className="text-sm"><T>قياس وتقييم فاعلية الإجراء</T></DialogTitle>
          <DialogDescription className="text-slate-400 text-xs"><T>قارن النتائج الفعلية بخط الأساس قبل اعتماد فاعلية الإجراء</T></DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {checks && checks.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold text-sky-300"><T>مقارنة بيانات النظام (قبل وبعد التنفيذ)</T></p>
              {checks.map((c, i) => (
                <div key={i} className="rounded-lg border border-slate-700/50 bg-slate-950/40 px-3 py-2 text-xs space-y-0.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-100">{c.metric}</span>
                    <span className="tabular-nums text-slate-300">
                      {c.sufficient ? `${c.baseline} ← ${c.current}` : <T>بيانات غير كافية</T>}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">{c.note}</p>
                </div>
              ))}
            </div>
          )}
          <Select value={verdict} onValueChange={setVerdict}>
            <SelectTrigger className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="confirmed">فاعل — تحسن مقاس مؤكد</SelectItem>
              <SelectItem value="partially_effective">فاعل جزئياً</SelectItem>
              <SelectItem value="questionable">مشكوك فيه — يلزم إعادة تقييم</SelectItem>
              <SelectItem value="not_effective">غير فاعل</SelectItem>
            </SelectContent>
          </Select>
          <Textarea value={measured} onChange={(e) => setMeasured(e.target.value)} placeholder="وثّق النتيجة المقاسة..." className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs min-h-[70px]" />
          {error && <ActionError error={error} />}
        </div>
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={onClose}><T>إلغاء</T></Button>
          <Button size="sm" onClick={submit} disabled={saving || measured.trim().length < 3} className="bg-brand-600 hover:bg-brand-700 text-white">
            {saving ? <Loader2 className="size-4 animate-spin" /> : <T>حفظ التقييم</T>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CapaLinkDialog({ target, onClose, onDone }: { target: ImprovementAction | null; onClose: () => void; onDone: () => void }) {
  const [capaId, setCapaId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!target) return;
    setSaving(true); setError(null);
    try {
      await apiFetch(`/api/assessment/actions/${target.id}`, { method: 'PUT', body: JSON.stringify({ op: 'link_capa', capaId: capaId.trim() || null }) });
      onDone(); onClose();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setSaving(false); }
  };
  return (
    <Dialog open={!!target} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-md bg-slate-900 border-slate-700/60 text-white">
        <DialogHeader>
          <DialogTitle className="text-sm"><T>ربط بحالة CAPA</T></DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <Input value={capaId} onChange={(e) => setCapaId(e.target.value)} placeholder={target?.capaId ?? 'معرّف حالة CAPA'} className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs" />
          {error && <ActionError error={error} />}
        </div>
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={onClose}><T>إلغاء</T></Button>
          <Button size="sm" onClick={submit} disabled={saving} className="bg-brand-600 hover:bg-brand-700 text-white">
            {saving ? <Loader2 className="size-4 animate-spin" /> : <T>حفظ</T>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ══════════════════════════════════════════════════════════════
//  FRAMEWORKS & METHODOLOGY — Admin / Quality Owner only (§12.1)
// ══════════════════════════════════════════════════════════════

function FrameworksSection({ ...perms }: Perms) {
  const { data, isLoading, isError, refetch } = useAssessmentQuery<{ data: AssessmentFramework[] }>('frameworks', '/api/assessment/frameworks');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (isLoading) return <SectionLoading />;
  if (isError || !data) return <ErrorBox onRetry={() => void refetch()} />;

  const frameworks = data.data ?? [];
  const refresh = () => { perms.invalidate(); void refetch(); };

  const toggleStatus = async (f: AssessmentFramework) => {
    setError(null);
    try {
      await apiFetch(`/api/assessment/frameworks/${f.id}`, { method: 'PUT', body: JSON.stringify({ status: f.status === 'active' ? 'inactive' : 'active' }) });
      refresh();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  return (
    <div className="space-y-4">
      {/* Technical methodology reference — intentionally placed in the admin-only area (§12.1/§12.3) */}
      <Card className="border-slate-700/40 bg-slate-800/30">
        <CardContent className="p-3.5 space-y-1.5 text-xs text-slate-300">
          <p className="font-bold text-slate-100"><T>مرجع المنهجية وحساب الموثوقية (لإدارة الجودة والنظام)</T></p>
          <p className="text-[11px] text-slate-400">
            الموثوقية = 100 × (0.40·التغطية + 0.20·الحداثة [45 يوماً] + 0.20·تحقق الأدلة + 0.20·موثوقية الإجابات). التغطية دون 50% تبقي البعد بحالة INSUFFICIENT_DATA ولا تُحوَّل القيم المفقودة إلى صفر.
          </p>
          <p className="text-[11px] text-slate-400">
            مصادر البيانات المدمجة: employees / orgNodes (الهوية والهيكل)، kpi-reporting/EMPLOYEE (المؤشرات)، employee-performance (الأداء الشهري)، risk-intelligence/buildRiskFactors (المخاطر)، requirementAssessments (Phase 3A)، complaints / capaCases.
          </p>
        </CardContent>
      </Card>

      <ActionError error={error} />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {frameworks.map((f) => (
          <Card key={f.id} className="border-slate-700/40 bg-slate-800/30">
            <CardContent className="p-3.5 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-bold text-slate-100">{f.title}</p>
                  <p className="text-[11px] text-slate-400">{f.departmentLabel} · نسخة {formatInteger(f.version)} · {formatInteger((f.criteria ?? []).length)} معيار</p>
                </div>
                <Badge variant="outline" className={f.status === 'active' ? STATE_TONE.EVALUATED : STATE_TONE.CANCELLED}>
                  {f.status === 'active' ? 'نشط' : 'معطل'}
                </Badge>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setEditingId(editingId === f.id ? null : f.id)}>
                  {editingId === f.id ? <T>إخفاء المعايير</T> : <T>تعديل المعايير</T>}
                </Button>
                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => void toggleStatus(f)}>
                  {f.status === 'active' ? <T>تعطيل</T> : <T>تنشيط</T>}
                </Button>
              </div>
              {editingId === f.id && <FrameworkCriteriaEditor framework={f} onSaved={refresh} />}
            </CardContent>
          </Card>
        ))}
      </div>
      <CreateFrameworkDialog onDone={refresh} />
    </div>
  );
}

function FrameworkCriteriaEditor({ framework, onSaved }: { framework: AssessmentFramework; onSaved: () => void }) {
  const [draft, setDraft] = useState<FrameworkCriterion[]>(framework.criteria ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true); setError(null);
    try {
      await apiFetch(`/api/assessment/frameworks/${framework.id}`, { method: 'PUT', body: JSON.stringify({ criteria: draft }) });
      onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setSaving(false); }
  };
  const update = (i: number, patch: Partial<FrameworkCriterion>) => setDraft((p) => p.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  return (
    <div className="space-y-2 pt-2 border-t border-slate-700/50">
      {draft.map((c, i) => (
        <div key={c.id} className="grid grid-cols-[1fr_110px_64px_32px] gap-1.5 items-center">
          <Input value={c.title} onChange={(e) => update(i, { title: e.target.value })} className="h-7 bg-slate-950/50 border-slate-700/60 text-slate-100 text-[11px]" />
          <Select value={c.dimension} onValueChange={(v) => update(i, { dimension: v as AssessmentDimension })}>
            <SelectTrigger className="h-7 bg-slate-950/50 border-slate-700/60 text-slate-100 text-[11px]"><SelectValue /></SelectTrigger>
            <SelectContent>{DIM_ORDER.map((d) => <SelectItem key={d} value={d}>{DIM_LABELS_AR[d]}</SelectItem>)}</SelectContent>
          </Select>
          <Input type="number" min={0.5} step={0.5} value={c.weight} onChange={(e) => update(i, { weight: Number(e.target.value) })} className="h-7 bg-slate-950/50 border-slate-700/60 text-slate-100 text-[11px]" />
          <button type="button" onClick={() => update(i, { status: c.status === 'active' ? 'inactive' : 'active' })}
            className={`size-7 rounded-md border text-[10px] ${c.status === 'active' ? 'border-emerald-500/40 text-emerald-300' : 'border-slate-600/40 text-slate-500'}`}>
            {c.status === 'active' ? '✓' : '—'}
          </button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setDraft((p) => [...p, {
          id: `c-${framework.departmentKey}-${Date.now().toString(36)}`, dimension: 'process_quality', title: '', weight: 1,
          levels: ['department'], measurement: 'manual_band', status: 'active',
        }])}><Plus className="size-3.5 ml-1" /><T>معيار جديد</T></Button>
        <Button size="sm" className="h-7 text-xs bg-brand-600 hover:bg-brand-700 text-white" onClick={save} disabled={saving || draft.some((c) => !c.title.trim())}>
          {saving ? <Loader2 className="size-3.5 animate-spin" /> : <T>حفظ (يرفع نسخة الإطار)</T>}
        </Button>
      </div>
      <ActionError error={error} />
    </div>
  );
}

function CreateFrameworkDialog({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ departmentKey: '', departmentLabel: '', title: '', firstCriterion: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setSaving(true); setError(null);
    try {
      await apiFetch('/api/assessment/frameworks', {
        method: 'POST',
        body: JSON.stringify({
          departmentKey: form.departmentKey.trim(), departmentLabel: form.departmentLabel.trim(), title: form.title.trim(),
          criteria: form.firstCriterion.trim()
            ? [{ title: form.firstCriterion.trim(), dimension: 'process_quality', weight: 1, levels: ['department'] }]
            : [],
        }),
      });
      setOpen(false); setForm({ departmentKey: '', departmentLabel: '', title: '', firstCriterion: '' });
      onDone();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setSaving(false); }
  };
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)} className="bg-brand-600 hover:bg-brand-700 text-white gap-1.5">
        <Plus className="size-4" /><T>إطار مخصص جديد</T>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md bg-slate-900 border-slate-700/60 text-white">
          <DialogHeader>
            <DialogTitle className="text-sm"><T>إطار تقييم مخصص</T></DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <Input value={form.departmentKey} onChange={(e) => setForm((p) => ({ ...p, departmentKey: e.target.value }))} placeholder="مفتاح القسم (مثل: procurement)" className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs" />
              <Input value={form.departmentLabel} onChange={(e) => setForm((p) => ({ ...p, departmentLabel: e.target.value }))} placeholder="اسم الإدارة / القسم" className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs" />
            </div>
            <Input value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} placeholder="عنوان الإطار" className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs" />
            <Input value={form.firstCriterion} onChange={(e) => setForm((p) => ({ ...p, firstCriterion: e.target.value }))} placeholder="المعيار الأول" className="bg-slate-950/50 border-slate-700/60 text-slate-100 text-xs" />
            {error && <ActionError error={error} />}
          </div>
          <DialogFooter>
            <Button size="sm" variant="outline" onClick={() => setOpen(false)}><T>إلغاء</T></Button>
            <Button size="sm" onClick={submit} disabled={saving || !form.departmentKey || !form.departmentLabel || !form.title || !form.firstCriterion} className="bg-brand-600 hover:bg-brand-700 text-white">
              {saving ? <Loader2 className="size-4 animate-spin" /> : <T>إنشاء</T>}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
