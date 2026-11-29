'use client';

// ══════════════════════════════════════════════════════════════
//  StandardsPage — Phase 3A Standards & Compliance workspace
//
//  Section navigation (NOT one enormous page):
//    لوحة الامتثال        — executive/department dashboard (basis note)
//    مكتبة المعايير       — standards + clause hierarchy explorer
//    تقييم الفجوات        — assessments list + per-requirement gap editor
//    الأدلة               — evidence repository lifecycle
//    خطط التنفيذ          — implementation actions
//    التدقيق الداخلي      — audits + findings
//
//  Data flows through /api/standards/* (server-authorized); the page
//  reads snapshots via the shared query cache and never loads tables
//  beyond the visible lists (server pagination on the growing tables).
// ══════════════════════════════════════════════════════════════

import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookOpen, ClipboardCheck, FileText, FolderCheck, LayoutDashboard,
  ListChecks, Loader2, Plus, RefreshCw, ShieldAlert,
} from 'lucide-react';
import { PageHeaderBar } from '@/components/shared/PageHeaderBar';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
import { usePageState } from '@/hooks/use-page-state';
import { useLanguage } from '@/lib/i18n/language-context';
import { T } from '@/lib/i18n/T';
import { translateUIText } from '@/lib/i18n/ui-text';
import { formatInteger } from '@/lib/i18n/format';
import { usePermissions } from '@/hooks/usePermissions';
import type {
  ComplianceAction, ComplianceAssessment, ComplianceEvidence,
  InternalAudit, RequirementAssessment, StandardRecord, StandardRequirement,
} from '@/lib/standards/types';

type Section = 'dashboard' | 'library' | 'assessments' | 'evidence' | 'actions' | 'audits';

const SECTIONS: Array<{ key: Section; label: string; icon: typeof LayoutDashboard }> = [
  { key: 'dashboard', label: 'لوحة الامتثال', icon: LayoutDashboard },
  { key: 'library', label: 'مكتبة المعايير', icon: BookOpen },
  { key: 'assessments', label: 'تقييم الفجوات', icon: ClipboardCheck },
  { key: 'evidence', label: 'الأدلة', icon: FolderCheck },
  { key: 'actions', label: 'خطط التنفيذ', icon: ListChecks },
  { key: 'audits', label: 'التدقيق الداخلي', icon: ShieldAlert },
];

const RESULT_TONE: Record<string, string> = {
  COMPLIANT: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  PARTIALLY_COMPLIANT: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  NON_COMPLIANT: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
  NOT_ASSESSED: 'border-slate-600/40 bg-slate-700/30 text-slate-400',
  NOT_APPLICABLE: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
  PENDING_VERIFICATION: 'border-violet-500/30 bg-violet-500/10 text-violet-300',
};

const EVIDENCE_TONE: Record<string, string> = {
  DRAFT: 'border-slate-600/40 bg-slate-700/30 text-slate-400',
  SUBMITTED: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
  UNDER_REVIEW: 'border-violet-500/30 bg-violet-500/10 text-violet-300',
  VERIFIED: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  REJECTED: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
  EXPIRED: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  SUPERSEDED: 'border-slate-600/40 bg-slate-700/30 text-slate-400',
};

export default function StandardsPage() {
  const { locale } = useLanguage();
  const { canView, canDoAction } = usePermissions('standards');
  const queryClient = useQueryClient();
  const [section, setSection] = usePageState<Section>({
    page: 'standards', slot: 'section', version: 1,
    initial: () => 'dashboard' as Section,
    validate: (raw) => (SECTIONS.some((s) => s.key === raw) ? (raw as Section) : null),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['standards'] });
  };

  // ═══ Permission guard (server routes re-verify everything) ═══
  if (!canView) {
    return (
      <div className="flex flex-col items-center justify-center py-20">
        <div className="size-16 rounded-full bg-slate-800 flex items-center justify-center mb-4">
          <ShieldAlert className="size-8 text-slate-500" />
        </div>
        <p className="text-slate-400 text-sm font-medium"><T>غير مصرح بالوصول</T></p>
        <p className="text-slate-600 text-xs mt-1"><T>ليس لديك صلاحية لعرض صفحة المعايير والامتثال</T></p>
      </div>
    );
  }

  const sectionProps = { invalidate };

  return (
    <div className="space-y-5">
      <PageHeaderBar
        icon={<BookOpen className="size-5" />}
        iconClassName="bg-brand-500/15 border-brand-500/30 text-brand-400"
        title={translateUIText('المعايير والامتثال', locale)}
        description={<T>مكتبة المعايير وتقييم الفجوات والأدلة وخطط التنفيذ والتدقيق الداخلي</T>}
      />

      {/* Section navigation */}
      <div className="flex flex-wrap items-center gap-1.5">
        {SECTIONS.map((s) => {
          const Icon = s.icon;
          return (
            <button
              key={s.key}
              type="button"
              onClick={() => setSection(s.key)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium transition-colors ${
                section === s.key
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

      {section === 'dashboard' && <DashboardSection {...sectionProps} />}
      {section === 'library' && <LibrarySection canManage={canDoAction('standards', 'manage')} {...sectionProps} />}
      {section === 'assessments' && <AssessmentsSection canAssess={canDoAction('standards', 'update')} canApprove={canDoAction('standards', 'approve')} {...sectionProps} />}
      {section === 'evidence' && <EvidenceSection canUpload={canDoAction('standards', 'upload')} canApprove={canDoAction('standards', 'approve')} canUpdate={canDoAction('standards', 'update')} {...sectionProps} />}
      {section === 'actions' && <ActionsSection canCreate={canDoAction('standards', 'create')} canUpdate={canDoAction('standards', 'update')} canApprove={canDoAction('standards', 'approve')} {...sectionProps} />}
      {section === 'audits' && <AuditsSection canManage={canDoAction('standards', 'manage')} {...sectionProps} />}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
//  Shared list hook (one snapshot per table, cached + invalidated)
// ─────────────────────────────────────────────────────────────

function useStandardsList<T>(key: string, path: string, enabled = true) {
  return useQuery({
    queryKey: ['standards', key],
    queryFn: () => apiFetch<{ data: T[]; total: number }>(path),
    staleTime: 15_000,
    enabled,
  });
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

// ══════════════════════════════════════════════════════════════
//  DASHBOARD — separated counts + explicit basis + disclaimers
// ══════════════════════════════════════════════════════════════

interface DashboardPayload {
  scope: { label: string };
  basis: string;
  disclaimers: string[];
  requirements: Record<string, number>;
  implementation: Record<string, number>;
  evidence: Record<string, number>;
  audits: { upcoming: Array<{ id: string; title: string; scheduledAt: string | null }>; openFindings: number };
}

function DashboardSection({ invalidate }: { invalidate: () => void }) {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['standards', 'dashboard'],
    queryFn: () => apiFetch<DashboardPayload>('/api/standards/dashboard'),
    staleTime: 15_000,
  });
  if (isLoading) return <SectionLoading />;
  if (isError || !data) return <ErrorBox onRetry={() => void refetch()} />;

  const stat = (label: string, value: number, tone: string) => (
    <div key={label} className={`rounded-lg border px-3.5 py-2.5 ${tone}`}>
      <p className="text-slate-400 text-[11px] mb-0.5"><T>{label}</T></p>
      <p className="font-bold text-lg leading-tight tabular-nums">{formatInteger(value)}</p>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-sky-500/25 bg-sky-500/5 px-3.5 py-2.5 text-[11px] text-sky-200">
        {data.basis}
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
        {stat('متطلبات خاضعة للتقييم', data.requirements.applicable, 'border-slate-700/50 bg-slate-800/40 text-slate-200')}
        {stat('مطابقة', data.requirements.compliant, 'border-emerald-500/25 bg-emerald-500/8 text-emerald-400')}
        {stat('مطابقة جزئياً', data.requirements.partiallyCompliant, 'border-amber-500/25 bg-amber-500/8 text-amber-400')}
        {stat('غير مطابقة', data.requirements.nonCompliant, 'border-rose-500/25 bg-rose-500/8 text-rose-400')}
        {stat('بانتظار التحقق', data.requirements.pendingVerification, 'border-violet-500/25 bg-violet-500/8 text-violet-400')}
        {stat('غير مقيّمة', data.requirements.notAssessed, 'border-slate-700/50 bg-slate-800/40 text-slate-300')}
        {stat('فجوات حرجة', data.requirements.criticalGaps, 'border-rose-500/30 bg-rose-500/10 text-rose-300')}
        {stat('إجراءات متأخرة', data.implementation.overdue, 'border-orange-500/25 bg-orange-500/8 text-orange-400')}
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {stat('إجراءات مفتوحة', data.implementation.open, 'border-slate-700/50 bg-slate-800/40 text-slate-200')}
        {stat('أدلة VERIFIED', data.evidence.verified, 'border-emerald-500/25 bg-emerald-500/8 text-emerald-400')}
        {stat('أدلة بانتظار المراجعة', data.evidence.pendingReview, 'border-violet-500/25 bg-violet-500/8 text-violet-400')}
        {stat('نتائج تدقيق مفتوحة', data.audits.openFindings, 'border-rose-500/25 bg-rose-500/8 text-rose-400')}
      </div>
      {data.audits.upcoming.length > 0 && (
        <Card className="border-slate-700/40 bg-slate-800/30">
          <CardContent className="p-3">
            <p className="text-[11px] font-bold text-slate-300 mb-2"><T>تدقيق قادم</T></p>
            <ul className="space-y-1">
              {data.audits.upcoming.map((a) => (
                <li key={a.id} className="text-xs text-slate-300 flex justify-between">
                  <span>{a.title}</span>
                  <span className="text-slate-500 tabular-nums">{a.scheduledAt ?? '—'}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
      {data.disclaimers.map((d, i) => (
        <div key={i} className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3.5 py-2 text-[11px] text-amber-200">{d}</div>
      ))}
      <div className="flex justify-end">
        <Button size="sm" variant="ghost" onClick={() => { invalidate(); void refetch(); }} className="text-slate-500">
          <RefreshCw className="size-3.5 ml-1" /><T>تحديث</T>
        </Button>
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════
//  LIBRARY — standards + clause hierarchy explorer
// ══════════════════════════════════════════════════════════════

function LibrarySection({ canManage, invalidate }: { canManage: boolean; invalidate: () => void }) {
  const { locale } = useLanguage();
  const standardsList = useStandardsList<StandardRecord>('library', '/api/standards');
  const standardsData: StandardRecord[] = standardsList.data?.data ?? [];
  const { isLoading: listLoading, isError: listError, refetch: refetchList } = standardsList;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const queryClient = useQueryClient();


  const selected = standardsData.find((s) => s.id === selectedId) ?? null;
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const toggle = (id: string) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        {canManage && (
          <Button size="sm" onClick={() => setCreating(true)} className="bg-brand-600 hover:bg-brand-700 text-white gap-1.5">
            <Plus className="size-4" /><T>إضافة معيار</T>
          </Button>
        )}
      </div>
      {listLoading ? <SectionLoading /> : listError || !standardsData ? <ErrorBox onRetry={() => void refetchList()} /> : (
        <div className="space-y-3">
          {standardsData.map((standard) => (
            <Card key={standard.id} className={`border-slate-700/40 bg-slate-800/30 cursor-pointer transition-colors ${selectedId === standard.id ? 'border-brand-500/40' : 'hover:border-slate-600/60'}`}
              onClick={() => { setSelectedId(selectedId === standard.id ? null : standard.id); setExpanded(new Set()); }}>
              <CardContent className="p-3.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-slate-100">{standard.name}</p>
                    <p className="text-[11px] text-slate-500" data-i18n="false">{standard.version} · {standard.issuer}</p>
                  </div>
                  <Badge variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-emerald-300">{standard.status}</Badge>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">{standard.description}</p>
                <p className="text-[10px] text-slate-600 leading-relaxed">{standard.license.attribution}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Requirement hierarchy explorer */}
      {selected && (
        <Card className="border-slate-700/40 bg-slate-800/30">
          <CardContent className="p-3.5 space-y-2">
            <p className="text-xs font-bold text-slate-200"><T>بنية المتطلبات — </T><span className="text-slate-400">{selected.name}</span></p>
            {listLoading ? <Skeleton className="h-32 w-full rounded-lg bg-slate-800/40" /> : <RequirementTree standardId={selected.id} expanded={expanded} onToggle={toggle} />}
          </CardContent>
        </Card>
      )}

      <CreateStandardDialog open={creating} onClose={() => { setCreating(false); invalidate(); }} />
    </div>
  );
}

function RequirementTree({ standardId, expanded, onToggle }: {
  standardId: string;
  expanded: Set<string>;
  onToggle: (id: string) => void;
}) {
  const { data, isLoading } = useQuery({
    queryKey: ['standards', 'req-tree', standardId],
    queryFn: () => apiFetch<{ data: StandardRequirement[] }>(`/api/standards/requirements?standardId=${standardId}`),
    staleTime: 30_000,
  });
  if (isLoading) return <Skeleton className="h-24 w-full rounded-lg bg-slate-800/40" />;
  const reqs = data?.data ?? [];
  if (reqs.length === 0) return <p className="text-xs text-slate-500 py-2"><T>لا توجد متطلبات مسجلة بعد لهذا المعيار.</T></p>;

  const clauses = reqs.filter((r) => r.level === 'subclause');
  return (
    <ul className="space-y-1">
      {clauses.map((req) => {
        const isOpen = expanded.has(req.id);
        return (
          <li key={req.id}>
            <button
              type="button"
              onClick={() => onToggle(req.id)}
              aria-expanded={isOpen}
              className="w-full text-right flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-slate-800/50 transition-colors"
            >
              <span className="text-[10px] font-mono text-brand-300 w-14 shrink-0" data-i18n="false">{req.clauseCode}</span>
              <span className="text-xs text-slate-200 flex-1 text-right">{req.title}</span>
              <ChevronGlyph open={isOpen} />
            </button>
            {isOpen && (
              <div className="ms-6 border-s border-slate-700/50 ps-3 py-2 space-y-2">
                <p className="text-[11px] text-slate-300 leading-relaxed">{req.summary}</p>
                <p className="text-[11px] text-slate-500 leading-relaxed">{req.intent}</p>
                {req.expectedControls.length > 0 && (
                  <p className="text-[11px] text-slate-400"><T>ضوابط متوقعة: </T>{req.expectedControls.join(' · ')}</p>
                )}
                {req.evidenceExamples.length > 0 && (
                  <p className="text-[11px] text-slate-400"><T>أمثلة أدلة: </T>{req.evidenceExamples.join(' · ')}</p>
                )}
                {req.implementationGuidance && (
                  <p className="text-[11px] text-brand-300/90 leading-relaxed"><T>إرشاد التنفيذ: </T>{req.implementationGuidance}</p>
                )}
                <p className="text-[10px] text-slate-600"><T>المحتوى التفسيري أداء أصلي من Qnalys — لا يمثل النص الرسمي للمعيار.</T></p>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function ChevronGlyph({ open }: { open: boolean }) {
  return <span className={`text-slate-500 text-[10px] transition-transform inline-block ${open ? 'rotate-90' : ''}`} aria-hidden="true">▸</span>;
}

function CreateStandardDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [form, setForm] = useState({ code: '', name: '', version: '', issuer: '', description: '', scope: '', sourceReference: '' });
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    if (!form.code || !form.name || !form.version) return;
    setSaving(true);
    try {
      await apiFetch('/api/standards', { method: 'POST', body: JSON.stringify(form) });
      onClose();
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg bg-slate-900 border-slate-700">
        <DialogHeader><DialogTitle className="text-white"><T>إضافة معيار</T></DialogTitle>
          <DialogDescription className="text-slate-400 text-xs"><T>أضف مرجع معيار بهويته وإصداره — لا تُدخل نصوص المعيار الرسمية المحمية بحقوق النشر.</T></DialogDescription>
        </DialogHeader>
        <div className="space-y-2.5">
          {([['code', 'الرمز (ISO9001)'], ['name', 'الاسم'], ['version', 'الإصدار (ISO 9001:2015)'], ['issuer', 'الجهة المصدرة']] as Array<[keyof typeof form, string]>).map(([key, label]) => (
            <Input key={key} value={form[key]} onChange={(e) => setForm((p) => ({ ...p, [key]: e.target.value }))} placeholder={label} className="bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs" />
          ))}
          <Input value={form.description} onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))} placeholder="الوصف" className="bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs" />
        </div>
        <DialogFooter>
          <Button size="sm" onClick={submit} disabled={saving || !form.code || !form.name || !form.version} className="bg-brand-600 hover:bg-brand-700 text-white">
            {saving ? <Loader2 className="size-4 animate-spin" /> : <T>حفظ</T>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ══════════════════════════════════════════════════════════════
//  ASSESSMENTS — list + per-requirement gap editor
// ══════════════════════════════════════════════════════════════

function AssessmentsSection({ canAssess, canApprove, invalidate }: {
  canAssess: boolean; canApprove: boolean; invalidate: () => void;
}) {
  const { data, isLoading, isError, refetch } = useStandardsList<ComplianceAssessment>('assessments', '/api/standards/assessments');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const standardsList = useStandardsList<StandardRecord>('library', '/api/standards');
  const standards: StandardRecord[] = standardsList.data?.data ?? [];

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button size="sm" onClick={() => setCreating(true)} className="bg-brand-600 hover:bg-brand-700 text-white gap-1.5">
          <Plus className="size-4" /><T>تقييم جديد</T>
        </Button>
      </div>
      {isLoading ? <SectionLoading /> : isError || !data ? <ErrorBox onRetry={() => void refetch()} /> : (
        <div className="space-y-3">
          {data.data.map((assessment) => (
            <Card key={assessment.id} className={`border-slate-700/40 bg-slate-800/30 cursor-pointer transition-colors ${selectedId === assessment.id ? 'border-brand-500/40' : 'hover:border-slate-600/60'}`}
              onClick={() => setSelectedId(selectedId === assessment.id ? null : assessment.id)}>
              <CardContent className="p-3.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-bold text-slate-100">{assessment.title}</p>
                  <Badge variant="outline" className={
                    assessment.status === 'approved' ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : assessment.status === 'in_review' ? 'border-violet-500/30 bg-violet-500/10 text-violet-300'
                    : 'border-slate-600/40 bg-slate-700/30 text-slate-400'
                  }>{assessment.status}</Badge>
                </div>
                <p className="text-[11px] text-slate-500" data-i18n="false">
                  {assessment.standardVersion} · {assessment.scope.label} · {assessment.periodLabel}
                </p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {selectedId && (
        <AssessmentDetail
          assessmentId={selectedId}
          standards={standards}
          canAssess={canAssess}
          canApprove={canApprove}
          invalidate={invalidate}
        />
      )}

      <CreateAssessmentDialog open={creating} standards={standards} onClose={() => { setCreating(false); invalidate(); }} />
    </div>
  );
}

function AssessmentDetail({ assessmentId, standards, canAssess, canApprove, invalidate }: {
  assessmentId: string;
  standards: StandardRecord[];
  canAssess: boolean;
  canApprove: boolean;
  invalidate: () => void;
}) {
  const { locale } = useLanguage();
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['standards', 'assessment-detail', assessmentId],
    queryFn: () => apiFetch<{ assessment: ComplianceAssessment; requirementAssessments: RequirementAssessment[] }>(`/api/standards/assessments/${assessmentId}`),
    staleTime: 10_000,
  });
  const [editingId, setEditingId] = useState<string | null>(null);

  if (isLoading) return <SectionLoading />;
  if (isError || !data) return <ErrorBox onRetry={() => void refetch()} />;
  const { assessment, requirementAssessments: rows } = data;
  const standard = standards.find((s) => s.id === assessment.standardId);

  return (
    <Card className="border-brand-500/30 bg-slate-800/30">
      <CardContent className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-bold text-slate-100">{assessment.title}</p>
          <span className="text-[11px] text-slate-500" data-i18n="false">{assessment.standardVersion}</span>
        </div>
        <p className="text-[11px] text-slate-500"><T>النطاق: </T>{assessment.scope.label} · <T>الفترة: </T>{assessment.periodLabel} · <T>الحالة: </T>{assessment.status}</p>

        <div className="space-y-2">
          {rows.map((row) => (
            <div key={row.id} className="rounded-lg border border-slate-700/50 bg-slate-900/40 px-3 py-2.5 space-y-1.5">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[10px] font-mono text-brand-300" data-i18n="false">{row.requirementSnapshot.clauseCode}</span>
                <span className="text-xs font-semibold text-slate-200">{row.requirementSnapshot.title}</span>
                <span className={`ms-auto px-2 py-0.5 rounded-md border text-[10px] font-bold ${RESULT_TONE[row.result]}`}>{row.result}</span>
              </div>
              {row.explanation && <p className="text-[11px] text-slate-400 leading-relaxed">{row.explanation}</p>}
              {row.gaps && <p className="text-[11px] text-rose-300/90 leading-relaxed"><T>الفجوات: </T>{row.gaps}</p>}
              {(row.evidenceIds ?? []).length > 0 && (
                <p className="text-[10px] text-slate-500"><T>أدلة مرجعية: </T><span className="tabular-nums">{formatInteger((row.evidenceIds ?? []).length)}</span></p>
              )}
              {canAssess && (
                <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => setEditingId(editingId === row.id ? null : row.id)}>
                  {editingId === row.id ? <T>إغلاق</T> : <T>تقييم</T>}
                </Button>
              )}
              {editingId === row.id && canAssess && (
                <AssessmentEditor
                  row={row}
                  assessmentId={assessmentId}
                  standardId={assessment.standardId}
                  canApprove={canApprove}
                  onSaved={() => { setEditingId(null); invalidate(); void refetch(); }}
                  locale={locale}
                />
              )}
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function AssessmentEditor({ row, assessmentId, standardId, canApprove, onSaved, locale }: {
  row: RequirementAssessment;
  assessmentId: string;
  standardId: string;
  canApprove: boolean;
  onSaved: () => void;
  locale: 'ar' | 'en';
}) {
  const [result, setResult] = useState(row.result);
  const [explanation, setExplanation] = useState(row.explanation);
  const [gaps, setGaps] = useState(row.gaps);
  const [evidenceIds, setEvidenceIds] = useState<string[]>(row.evidenceIds ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data: evidenceData } = useQuery({
    queryKey: ['standards', 'evidence-for', standardId],
    queryFn: () => apiFetch<{ data: ComplianceEvidence[] }>(`/api/standards/evidence?standardId=${standardId}`),
    staleTime: 10_000,
  });
  const evidenceOptions = (evidenceData?.data ?? []).filter((e) => e.status === 'VERIFIED' || (row.evidenceIds ?? []).includes(e.id));

  const submit = async (op: 'assess' | 'endorse') => {
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/api/standards/assessments/${assessmentId}`, {
        method: 'PUT',
        body: JSON.stringify({
          op,
          requirementAssessmentId: row.id,
          result,
          explanation,
          gaps,
          evidenceIds,
          ...(op === 'endorse' ? { decision: 'endorsed', comments: explanation } : {}),
        }),
      });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'خطأ');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-2 rounded-lg border border-slate-700/60 bg-slate-950/40 p-3">
      <div>
        <label className="block text-[10px] text-slate-400 mb-1"><T>نتيجة التقييم</T></label>
        <Select value={result} onValueChange={(v) => setResult(v as RequirementAssessment['result'])}>
          <SelectTrigger className="h-8 bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            {(['COMPLIANT', 'PARTIALLY_COMPLIANT', 'NON_COMPLIANT', 'NOT_APPLICABLE'] as const).map((r) => (
              <SelectItem key={r} value={r}>{r}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div>
        <label className="block text-[10px] text-slate-400 mb-1"><T>الشرح / المبرر</T></label>
        <Input value={explanation} onChange={(e) => setExplanation(e.target.value)} className="bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs" />
      </div>
      <div>
        <label className="block text-[10px] text-slate-400 mb-1"><T>الفجوات</T></label>
        <Input value={gaps} onChange={(e) => setGaps(e.target.value)} className="bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs" />
      </div>
      <div>
        <label className="block text-[10px] text-slate-400 mb-1"><T>الأدلة المرجعية (VERIFIED فقط تحتسب للامتثال)</T></label>
        <div className="space-y-1 max-h-28 overflow-y-auto">
          {evidenceOptions.map((e) => (
            <label key={e.id} className="flex items-center gap-2 text-[11px] text-slate-300">
              <input
                type="checkbox"
                checked={evidenceIds.includes(e.id)}
                onChange={(ev) => setEvidenceIds((prev) => ev.target.checked ? [...prev, e.id] : prev.filter((id) => id !== e.id))}
              />
              {e.title} <span className="text-slate-500">({e.status})</span>
            </label>
          ))}
          {evidenceOptions.length === 0 && <p className="text-[10px] text-slate-600"><T>لا توجد أدلة بعد — قدّم أدلة من قسم الأدلة أولاً.</T></p>}
        </div>
      </div>
      {result === 'COMPLIANT' && !canApprove && (
        <p className="text-[10px] text-violet-300"><T>سيُحفظ التقييم بحالة PENDING_VERIFICATION — الاعتماد النهائي بصلاحية المراجعة.</T></p>
      )}
      {error && <p className="text-[11px] text-rose-400">{error}</p>}
      <div className="flex gap-2">
        <Button size="sm" onClick={() => submit('assess')} disabled={saving} className="bg-brand-600 hover:bg-brand-700 text-white text-xs">
          {saving ? <Loader2 className="size-3.5 animate-spin" /> : <T>حفظ التقييم</T>}
        </Button>
        {canApprove && row.result === 'PENDING_VERIFICATION' && (
          <Button size="sm" variant="outline" onClick={() => submit('endorse')} disabled={saving} className="text-xs">
            <T>اعتماد المراجعة</T>
          </Button>
        )}
      </div>
    </div>
  );
}

function CreateAssessmentDialog({ open, standards, onClose }: {
  open: boolean;
  standards: StandardRecord[];
  onClose: () => void;
}) {
  const [form, setForm] = useState({ standardId: '', title: '', scopeType: 'organization', scopeLabel: '', periodLabel: '' });
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    if (!form.standardId || !form.title || !form.scopeLabel) return;
    setSaving(true);
    try {
      await apiFetch('/api/standards/assessments', { method: 'POST', body: JSON.stringify(form) });
      onClose();
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md bg-slate-900 border-slate-700">
        <DialogHeader><DialogTitle className="text-white"><T>تقييم فجوات جديد</T></DialogTitle></DialogHeader>
        <div className="space-y-2.5">
          <Select value={form.standardId} onValueChange={(v) => setForm((p) => ({ ...p, standardId: v }))}>
            <SelectTrigger className="bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs"><SelectValue placeholder="المعيار" /></SelectTrigger>
            <SelectContent>
              {standards.map((s) => <SelectItem key={s.id} value={s.id}>{s.name} — {s.version}</SelectItem>)}
            </SelectContent>
          </Select>
          <Input value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} placeholder="عنوان التقييم" className="bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs" />
          <Select value={form.scopeType} onValueChange={(v) => setForm((p) => ({ ...p, scopeType: v }))}>
            <SelectTrigger className="bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              {(['organization', 'department', 'team', 'process', 'activity'] as const).map((t) => (
                <SelectItem key={t} value={t}>{t}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input value={form.scopeLabel} onChange={(e) => setForm((p) => ({ ...p, scopeLabel: e.target.value }))} placeholder="وصف النطاق (المنظمة/القسم/العملية)" className="bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs" />
          <Input value={form.periodLabel} onChange={(e) => setForm((p) => ({ ...p, periodLabel: e.target.value }))} placeholder="فترة التقييم" className="bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs" />
        </div>
        <DialogFooter>
          <Button size="sm" onClick={submit} disabled={saving || !form.standardId || !form.title || !form.scopeLabel} className="bg-brand-600 hover:bg-brand-700 text-white">
            {saving ? <Loader2 className="size-4 animate-spin" /> : <T>إنشاء</T>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ══════════════════════════════════════════════════════════════
//  EVIDENCE — repository with lifecycle actions
// ══════════════════════════════════════════════════════════════

function EvidenceSection({ canUpload, canApprove, canUpdate, invalidate }: {
  canUpload: boolean; canApprove: boolean; canUpdate: boolean; invalidate: () => void;
}) {
  const [statusFilter, setStatusFilter] = useState('');
  const { data, isLoading, isError, refetch } = useStandardsList<ComplianceEvidence>(
    `evidence-${statusFilter}`,
    `/api/standards/evidence${statusFilter ? `?status=${statusFilter}` : ''}`,
  );
  const [creating, setCreating] = useState(false);
  const transition = async (id: string, action: string, comment?: string) => {
    await apiFetch(`/api/standards/evidence/${id}`, { method: 'PUT', body: JSON.stringify({ action, comment }) });
    invalidate();
    void refetch();
  };

  const nextActions = (e: ComplianceEvidence): Array<{ action: string; label: string }> => {
    switch (e.status) {
      case 'DRAFT': return canUpload ? [{ action: 'submit', label: 'تقديم' }] : [];
      case 'SUBMITTED': return canUpdate ? [{ action: 'start_review', label: 'بدء المراجعة' }] : [];
      case 'UNDER_REVIEW': return canApprove
        ? [{ action: 'verify', label: 'تحقق واعتماد' }, { action: 'reject', label: 'رفض' }]
        : [];
      case 'REJECTED': return canUpload ? [{ action: 'back_to_draft', label: 'إعادة للتعديل' }] : [];
      case 'VERIFIED': return canApprove ? [{ action: 'expire', label: 'إبطال (انتهاء)' }] : [];
      default: return [];
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <Select value={statusFilter || '__all__'} onValueChange={(v) => setStatusFilter(v === '__all__' ? '' : v)}>
          <SelectTrigger className="w-44 bg-slate-800/50 border-slate-700/50 text-white text-xs"><SelectValue placeholder="الحالة" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__"><T>كل الحالات</T></SelectItem>
            {(['DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'VERIFIED', 'REJECTED', 'EXPIRED', 'SUPERSEDED'] as const).map((s) => (
              <SelectItem key={s} value={s}>{s}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {canUpload && (
          <Button size="sm" onClick={() => setCreating(true)} className="bg-brand-600 hover:bg-brand-700 text-white gap-1.5">
            <Plus className="size-4" /><T>دليل جديد</T>
          </Button>
        )}
      </div>
      {isLoading ? <SectionLoading /> : isError || !data ? <ErrorBox onRetry={() => void refetch()} /> : (
        <div className="space-y-2.5">
          {data.data.map((e) => (
            <Card key={e.id} className="border-slate-700/40 bg-slate-800/30">
              <CardContent className="p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-slate-100">{e.title}</p>
                  <Badge variant="outline" className={`${EVIDENCE_TONE[e.status]}`}>{e.status}</Badge>
                </div>
                {e.description && <p className="text-[11px] text-slate-400 leading-relaxed">{e.description}</p>}
                <p className="text-[10px] text-slate-600" data-i18n="false">{e.documentRef}</p>
                {e.reviewComments && <p className="text-[11px] text-amber-300/80"><T>ملاحظات المراجعة: </T>{e.reviewComments}</p>}
                {nextActions(e).length > 0 && (
                  <div className="flex gap-1.5 pt-1">
                    {nextActions(e).map((a) => (
                      <Button key={a.action} size="sm" variant="outline" className="h-7 text-[11px]"
                        onClick={() => void transition(e.id, a.action)}>
                        {a.label}
                      </Button>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      <CreateEvidenceDialog open={creating} onClose={() => { setCreating(false); invalidate(); }} />
    </div>
  );
}

function CreateEvidenceDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [form, setForm] = useState({ title: '', description: '', standardId: '', requirementId: '', documentRef: '', type: 'document', expiryDate: '' });
  const [saving, setSaving] = useState(false);
  const standardsList = useStandardsList<StandardRecord>('library', '/api/standards');
  const standards: StandardRecord[] = standardsList.data?.data ?? [];
  const submit = async () => {
    if (!form.title || !form.standardId || !form.documentRef) return;
    setSaving(true);
    try {
      await apiFetch('/api/standards/evidence', { method: 'POST', body: JSON.stringify({ ...form, expiryDate: form.expiryDate || null }) });
      onClose();
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md bg-slate-900 border-slate-700">
        <DialogHeader><DialogTitle className="text-white"><T>دليل امتثال جديد</T></DialogTitle></DialogHeader>
        <div className="space-y-2.5">
          <Input value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} placeholder="عنوان الدليل" className="bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs" />
          <Input value={form.documentRef} onChange={(e) => setForm((p) => ({ ...p, documentRef: e.target.value }))} placeholder="مرجع المستند (رابط/مسار التخزين القائم)" className="bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs" />
          <Select value={form.standardId} onValueChange={(v) => setForm((p) => ({ ...p, standardId: v }))}>
            <SelectTrigger className="bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs"><SelectValue placeholder="المعيار" /></SelectTrigger>
            <SelectContent>
              {standards.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Input type="date" value={form.expiryDate} onChange={(e) => setForm((p) => ({ ...p, expiryDate: e.target.value }))} className="bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs" />
        </div>
        <DialogFooter>
          <Button size="sm" onClick={submit} disabled={saving || !form.title || !form.standardId || !form.documentRef} className="bg-brand-600 hover:bg-brand-700 text-white">
            {saving ? <Loader2 className="size-4 animate-spin" /> : <T>حفظ</T>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ══════════════════════════════════════════════════════════════
//  ACTIONS — implementation roadmap
// ══════════════════════════════════════════════════════════════

function ActionsSection({ canCreate, canUpdate, canApprove, invalidate }: {
  canCreate: boolean; canUpdate: boolean; canApprove: boolean; invalidate: () => void;
}) {
  const [statusFilter, setStatusFilter] = useState('');
  const { data, isLoading, isError, refetch } = useStandardsList<ComplianceAction>(
    `actions-${statusFilter}`,
    `/api/standards/actions${statusFilter ? `?status=${statusFilter}` : ''}`,
  );
  const [creating, setCreating] = useState(false);
  const transition = async (id: string, status: string) => {
    await apiFetch(`/api/standards/actions/${id}`, { method: 'PUT', body: JSON.stringify({ status }) });
    invalidate();
    void refetch();
  };
  const nextStatuses = (a: ComplianceAction): string[] => ({
    NOT_STARTED: ['PLANNED', 'IN_PROGRESS'],
    PLANNED: ['IN_PROGRESS', 'BLOCKED'],
    IN_PROGRESS: ['SUBMITTED_FOR_REVIEW', 'BLOCKED'],
    BLOCKED: ['IN_PROGRESS'],
    SUBMITTED_FOR_REVIEW: ['VERIFIED', 'IN_PROGRESS'],
    VERIFIED: [],
    CANCELLED: [],
  }[a.status] ?? []);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <Select value={statusFilter || '__all__'} onValueChange={(v) => setStatusFilter(v === '__all__' ? '' : v)}>
          <SelectTrigger className="w-56 bg-slate-800/50 border-slate-700/50 text-white text-xs"><SelectValue placeholder="الحالة" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__"><T>كل الحالات</T></SelectItem>
            {(['NOT_STARTED', 'PLANNED', 'IN_PROGRESS', 'BLOCKED', 'SUBMITTED_FOR_REVIEW', 'VERIFIED', 'CANCELLED'] as const).map((s) => (
              <SelectItem key={s} value={s}>{s}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {canCreate && (
          <Button size="sm" onClick={() => setCreating(true)} className="bg-brand-600 hover:bg-brand-700 text-white gap-1.5">
            <Plus className="size-4" /><T>إجراء جديد</T>
          </Button>
        )}
      </div>
      {isLoading ? <SectionLoading /> : isError || !data ? <ErrorBox onRetry={() => void refetch()} /> : (
        <div className="space-y-2.5">
          {data.data.map((a) => (
            <Card key={a.id} className="border-slate-700/40 bg-slate-800/30">
              <CardContent className="p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-slate-100">{a.title}</p>
                  <Badge variant="outline" className={a.status === 'VERIFIED' ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : 'border-slate-600/40 bg-slate-700/30 text-slate-400'}>{a.status}</Badge>
                </div>
                <div className="flex flex-wrap gap-x-3 text-[10px] text-slate-500">
                  <span><T>الأولوية: </T>{a.priority}</span>
                  {a.dueDate && <span className="tabular-nums"><T>الاستحقاق: </T>{a.dueDate}</span>}
                  {a.capaId && <span><T>كابا مرتبطة</T></span>}
                </div>
                {nextStatuses(a).length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {nextStatuses(a).map((s) => (
                      <Button key={s} size="sm" variant="outline" className="h-7 text-[11px]"
                        disabled={s === 'VERIFIED' ? !canApprove : !canUpdate}
                        onClick={() => void transition(a.id, s)}>
                        {s}
                      </Button>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      <CreateActionDialog open={creating} onClose={() => { setCreating(false); invalidate(); }} />
    </div>
  );
}

function CreateActionDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [form, setForm] = useState({ title: '', description: '', requirementId: '', assignedTo: '', dueDate: '', priority: 'medium' });
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    if (!form.title) return;
    setSaving(true);
    try {
      await apiFetch('/api/standards/actions', {
        method: 'POST',
        body: JSON.stringify({ ...form, requirementId: form.requirementId || null, assignedTo: form.assignedTo || null, dueDate: form.dueDate || null }),
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md bg-slate-900 border-slate-700">
        <DialogHeader><DialogTitle className="text-white"><T>إجراء تنفيذ جديد</T></DialogTitle></DialogHeader>
        <div className="space-y-2.5">
          <Input value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} placeholder="عنوان الإجراء" className="bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs" />
          <Input value={form.description} onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))} placeholder="الوصف" className="bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs" />
          <Input value={form.assignedTo} onChange={(e) => setForm((p) => ({ ...p, assignedTo: e.target.value }))} placeholder="معرف الموظف المسؤول (اختياري)" className="bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs" />
          <Input type="date" value={form.dueDate} onChange={(e) => setForm((p) => ({ ...p, dueDate: e.target.value }))} className="bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs" />
          <Select value={form.priority} onValueChange={(v) => setForm((p) => ({ ...p, priority: v }))}>
            <SelectTrigger className="bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              {(['low', 'medium', 'high', 'critical'] as const).map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <DialogFooter>
          <Button size="sm" onClick={submit} disabled={saving || !form.title} className="bg-brand-600 hover:bg-brand-700 text-white">
            {saving ? <Loader2 className="size-4 animate-spin" /> : <T>إنشاء</T>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ══════════════════════════════════════════════════════════════
//  AUDITS — audits + findings lifecycle
// ══════════════════════════════════════════════════════════════

function AuditsSection({ canManage, invalidate }: { canManage: boolean; invalidate: () => void }) {
  const { data, isLoading, isError, refetch } = useStandardsList<InternalAudit>('audits', '/api/standards/audits');
  const [creating, setCreating] = useState(false);
  const transition = async (id: string, body: Record<string, unknown>) => {
    await apiFetch(`/api/standards/audits/${id}`, { method: 'PUT', body: JSON.stringify(body) });
    invalidate();
    void refetch();
  };

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        {canManage && (
          <Button size="sm" onClick={() => setCreating(true)} className="bg-brand-600 hover:bg-brand-700 text-white gap-1.5">
            <Plus className="size-4" /><T>تدقيق جديد</T>
          </Button>
        )}
      </div>
      {isLoading ? <SectionLoading /> : isError || !data ? <ErrorBox onRetry={() => void refetch()} /> : (
        <div className="space-y-3">
          {data.data.map((audit) => (
            <Card key={audit.id} className="border-slate-700/40 bg-slate-800/30">
              <CardContent className="p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-bold text-slate-100">{audit.title}</p>
                  <Badge variant="outline" className={audit.status === 'completed' ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : 'border-slate-600/40 bg-slate-700/30 text-slate-400'}>{audit.status}</Badge>
                </div>
                <p className="text-[11px] text-slate-500"><T>البرنامج: </T>{audit.programName} · <T>النطاق: </T>{audit.scope || '—'}</p>
                {(audit.findings ?? []).length > 0 && (
                  <ul className="space-y-1">
                    {(audit.findings ?? []).map((f) => (
                      <li key={f.id} className="text-[11px] text-slate-300 flex items-start gap-2">
                        <Badge variant="outline" className="text-[9px] px-1 py-0">{f.type}</Badge>
                        <span className="flex-1">{f.description}</span>
                        <span className="text-slate-600 shrink-0">{f.status}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {canManage && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {audit.status === 'planned' && (
                      <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => void transition(audit.id, { status: 'in_progress' })}>
                        <T>بدء التدقيق</T>
                      </Button>
                    )}
                    {audit.status === 'in_progress' && (
                      <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => void transition(audit.id, { status: 'completed' })}>
                        <T>إكمال</T>
                      </Button>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      <CreateAuditDialog open={creating} onClose={() => { setCreating(false); invalidate(); }} />
    </div>
  );
}

function CreateAuditDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [form, setForm] = useState({ title: '', programName: '', scope: '', criteria: '', scheduledAt: '' });
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    if (!form.title) return;
    setSaving(true);
    try {
      const standards = await apiFetch<{ data: StandardRecord[] }>('/api/standards');
      const first = standards.data[0]?.id;
      await apiFetch('/api/standards/audits', {
        method: 'POST',
        body: JSON.stringify({ ...form, standardId: first, scheduledAt: form.scheduledAt || null }),
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md bg-slate-900 border-slate-700">
        <DialogHeader><DialogTitle className="text-white"><T>تدقيق داخلي جديد</T></DialogTitle></DialogHeader>
        <div className="space-y-2.5">
          <Input value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} placeholder="عنوان التدقيق" className="bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs" />
          <Input value={form.programName} onChange={(e) => setForm((p) => ({ ...p, programName: e.target.value }))} placeholder="اسم البرنامج" className="bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs" />
          <Input value={form.scope} onChange={(e) => setForm((p) => ({ ...p, scope: e.target.value }))} placeholder="النطاق" className="bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs" />
          <Input type="date" value={form.scheduledAt} onChange={(e) => setForm((p) => ({ ...p, scheduledAt: e.target.value }))} className="bg-slate-950/40 border-slate-700/60 text-slate-200 text-xs" />
        </div>
        <DialogFooter>
          <Button size="sm" onClick={submit} disabled={saving || !form.title} className="bg-brand-600 hover:bg-brand-700 text-white">
            {saving ? <Loader2 className="size-4 animate-spin" /> : <T>إنشاء</T>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
