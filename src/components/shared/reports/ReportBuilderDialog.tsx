'use client';

// ══════════════════════════════════════════════════════════════
//  Report Builder — the pre-print configuration experience (§4B/§4C)
//
//  ONE reusable dialog on top of the EXISTING reporting architecture:
//  it composes a ReportRunRequest (registry vocabulary, /api/reports/run)
//  and previews the server-resolved population (lifecycle + eligibility,
//  §1.3/§1.2) through the run endpoint's previewOnly mode — no second
//  execution pipeline, no client-side security decisions.
//
//  Scope modes: all eligible / company / department / team /
//  individual multi-select (searchable, select-all-filtered, review).
//  The pre-print summary shows the SAME population the server will
//  compute over — eligible, excluded with reasons, uncertain verdicts,
//  period and organizational scope.
//
//  Server truth: the final selection is revalidated by the run route
//  (authorized scope ∩ selection ∩ resolved population); the dialog's
//  numbers are a preview, never the boundary.
// ══════════════════════════════════════════════════════════════

import { useMemo, useState } from 'react';
import { CheckSquare, ChevronDown, ChevronLeft, Loader2, RefreshCw, Search, Square, Users, XSquare } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { authFetch } from '@/lib/api-fetch';
import { generateMonthOptions } from '@/lib/date-utils';
import { useCurrentEmployees, useOrgNodesForAssignment } from '@/hooks/use-queries';
import { useReportFilterOptions } from '@/hooks/use-report-queries';
// §SCOPE-MANAGER (Part 2.1) — the manager/management-subtree scope reuses
// the canonical org-graph helpers (pure, client-safe): subtree membership
// is computed from the SAME node list the organization page uses; the
// server still revalidates the final selection against the authorized
// scope (client resolution is convenience, never the boundary).
import { buildOrgIndex, subtreeIds, ancestorIds } from '@/lib/organization/graph';
import type { OrgAssignmentNode } from '@/lib/organization/assignment';
import { useLanguage } from '@/lib/i18n/language-context';
import { T } from '@/lib/i18n/T';
import { translateUIText } from '@/lib/i18n/ui-text';
import { formatNumber } from '@/lib/i18n/format';
import type { CatalogReport } from '@/hooks/use-report-queries';
import type { ReportRunRequest } from '@/lib/reports/types';

type Row = Record<string, unknown>;

const ALL_VALUE = '__all__';

type ScopeMode = 'all' | 'company' | 'department' | 'team' | 'manager' | 'individual';

/** Node-type labels for the management-scope picker (§SCOPE-MANAGER). */
const ORG_NODE_TYPE_AR: Record<string, string> = {
  general_administration: 'إدارة عامة',
  company: 'شركة',
  department: 'قسم',
  team: 'فريق',
  subteam: 'فريق فرعي',
};

/** The preview payload the run endpoint's previewOnly mode returns. */
interface PopulationPreview {
  population: {
    mode: 'current' | 'historical';
    total: number;
    eligible: number;
    excludedByLifecycle: number;
    excludedByClassification: number;
    uncertain: number;
  };
  excluded: Array<{ id: string; name: string | null; code: string | null; reasonLabel: string }>;
  includeNotSubject: boolean;
}

export function ReportBuilderDialog({
  definition,
  open,
  onOpenChange,
  onConfirm,
}: {
  definition: CatalogReport;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Composed request → the caller runs it through its own pipeline. */
  onConfirm: (request: ReportRunRequest) => void;
}) {
  const { locale } = useLanguage();
  const employeesQuery = useCurrentEmployees(open);
  const filterOptions = useReportFilterOptions();

  const hasFilter = (key: string) => !!definition.allowedFilters.some((f) => f.key === key);

  // ── Period (per the report's time mechanism) ──
  const supportsMonth = definition.timeMechanism !== 'date-range';
  const supportsRange = definition.timeMechanism === 'date-range' || definition.timeMechanism === 'both';
  const now = new Date();
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const [monthKey, setMonthKey] = useState(currentMonth);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  // ── Scope ──
  const [scopeMode, setScopeMode] = useState<ScopeMode>('all');
  const [company, setCompany] = useState('');
  const [department, setDepartment] = useState('');
  const [team, setTeam] = useState('');
  const [managerNode, setManagerNode] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [includeNotSubject, setIncludeNotSubject] = useState(false);
  const [preview, setPreview] = useState<PopulationPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const employees = employeesQuery.data ?? [];

  // ── §SCOPE-MANAGER — the org tree (lazy: loaded when the dialog is
  //    open AND the management scope is active) ──
  const orgNodesQuery = useOrgNodesForAssignment(open && scopeMode === 'manager');
  const orgNodes = (orgNodesQuery.data?.nodes ?? []) as OrgAssignmentNode[];
  const managerIndex = useMemo(() => buildOrgIndex(orgNodes as never), [orgNodes]);

  /** Employee ids grouped by their assigned org node. */
  const employeesByNode = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const e of employees) {
      const nodeId = (e as Row).orgNodeId;
      if (typeof nodeId === 'string' && nodeId) {
        const bucket = map.get(nodeId);
        if (bucket) bucket.push(e.id);
        else map.set(nodeId, [e.id]);
      }
    }
    return map;
  }, [employees]);

  /**
   * Management nodes a user can meaningfully pick: nodes holding
   * employees PLUS their ancestor chains (so a manager's parent
   * department is selectable even when it directly holds no one).
   */
  const managerOptions = useMemo(() => {
    const meaningful = new Set<string>();
    for (const nodeId of employeesByNode.keys()) {
      if (!managerIndex.byId.has(nodeId)) continue;
      meaningful.add(nodeId);
      for (const anc of ancestorIds(managerIndex, nodeId)) meaningful.add(anc);
    }
    return orgNodes
      .filter((n) => meaningful.has(n.id) && n.status !== 'inactive')
      .sort((a, b) => a.order - b.order);
  }, [orgNodes, employeesByNode, managerIndex]);

  /**
   * The management subtree's employees (direct + indirect reports) —
   * computed from the same employees list the dialog reviews, so what
   * the user sees is exactly what gets sent.
   */
  const managerSubtreeEmployeeIds = useMemo(() => {
    if (!managerNode) return [] as string[];
    const subtree = subtreeIds(managerIndex, managerNode);
    return employees
      .filter((e) => {
        const nodeId = (e as Row).orgNodeId;
        return typeof nodeId === 'string' && subtree.has(nodeId);
      })
      .map((e) => e.id);
  }, [managerNode, managerIndex, employees]);

  // §SCOPE-COMPANY — the company selection resolves to the employees
  // of that company (ids), not a department-slot string.
  const companyEmployeeIds = useMemo(() => {
    if (!company) return [] as string[];
    return employees.filter((e) => (e as Row).companyId === company).map((e) => e.id);
  }, [company, employees]);

  // ── §ACTIVE-SCOPE — one human-readable line for the current scope ──
  // (placed after `companies` — it reads that list for the company label)

  const companies = useMemo(() => {
    const set = new Map<string, string>();
    for (const e of employees) {
      const id = (e as Row).companyId;
      const name = (e as Row).company;
      if (typeof id === 'string' && id && typeof name === 'string') set.set(id, name);
    }
    return [...set.entries()].map(([value, label]) => ({ value, label }));
  }, [employees]);

  const activeScopeLabel = useMemo(() => {
    const node = managerNode ? managerIndex.byId.get(managerNode) : null;
    switch (scopeMode) {
      case 'all': return translateUIText('كل الموظفين المؤهلين', locale);
      case 'company': {
        const label = companies.find((c) => c.value === company)?.label;
        return label ?? translateUIText('شركة محددة', locale);
      }
      case 'department': return department || translateUIText('قسم محدد', locale);
      case 'team': return team || translateUIText('فريق محدد', locale);
      case 'manager': return node ? node.name : translateUIText('نطاق إداري', locale);
      case 'individual': return translateUIText(`اختيار فردي (${selected.size})`, locale);
    }
  }, [scopeMode, company, department, team, managerNode, managerIndex, companies, selected, locale]);

  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    // §SCOPE-MANAGER — the review list IS the management subtree
    // (direct + indirect reports); search narrows it for review.
    const base = employees.filter((e) => {
      if (scopeMode === 'manager') {
        return managerSubtreeEmployeeIds.includes(e.id);
      }
      if (scopeMode === 'company' && company && (e as Row).companyId !== company) return false;
      if (scopeMode === 'department' && department && e.department !== department) return false;
      if (scopeMode === 'team' && team && (e as Row).team !== team) return false;
      return true;
    });
    if (!q) return base;
    return base.filter((e) =>
      e.name?.toLowerCase().includes(q) || String(e.code ?? '').toLowerCase().includes(q));
  }, [employees, search, scopeMode, company, department, team, managerSubtreeEmployeeIds]);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllFiltered = () => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const e of filteredEmployees) next.add(e.id);
      return next;
    });
  };

  /** §SCOPE — explicit deselect-all for the individual/manager review. */
  const deselectAll = () => setSelected(new Set());

  /**
   * §SCOPE-MANAGER — picking a node selects its whole reporting
   * subtree at once (the user then narrows by deselecting); picking a
   * different node replaces the selection with the new subtree.
   */
  const chooseManagerNode = (nodeId: string) => {
    setManagerNode(nodeId === ALL_VALUE ? '' : nodeId);
    setPreview(null);
    if (nodeId && nodeId !== ALL_VALUE) {
      const subtree = subtreeIds(managerIndex, nodeId);
      setSelected(new Set(
        employees
          .filter((e) => {
            const id = (e as Row).orgNodeId;
            return typeof id === 'string' && subtree.has(id);
          })
          .map((e) => e.id),
      ));
    } else {
      setSelected(new Set());
    }
  };

  // ── Request composition (the registry's own vocabulary) ──
  // §SCOPE — narrowing modes resolve to explicit employee ids wherever
  // the data supports it (individual, manager subtree, company), so the
  // FINAL population is computed over the selection at the data level.
  // Department/team remain server-side label filters (org-authoritative).
  const buildRequest = (extra: Record<string, unknown> = {}): ReportRunRequest => {
    const request: ReportRunRequest = { reportId: definition.reportId };
    if (supportsRange && fromDate && toDate) {
      request.fromDate = fromDate;
      request.toDate = toDate;
    } else if (supportsMonth && monthKey) {
      request.monthKey = monthKey;
    }
    if (scopeMode === 'company') {
      // §SCOPE-COMPANY — explicit ids (the old path sent the company id
      // in the department slot, which could never match an org label).
      if (companyEmployeeIds.length > 0) request.employeeIds = companyEmployeeIds;
      else if (company) request.department = company; // empty company: honest 0 rows, never a silent widen
      else request.employeeScope = 'all';
    } else if (scopeMode === 'manager') {
      if (selected.size > 0) request.employeeIds = [...selected];
      // empty subtree + no node → all; empty subtree + chosen node is
      // blocked at the button (below) so it can never silently widen.
      else if (!managerNode) request.employeeScope = 'all';
    } else if (scopeMode === 'individual' && selected.size > 0) {
      request.employeeIds = [...selected];
    } else {
      request.employeeScope = 'all';
      if (scopeMode === 'department' && department) request.department = department;
      if (scopeMode === 'team' && team) request.team = team;
    }
    if (includeNotSubject) request.includeNotSubject = true;
    return { ...request, ...extra };
  };

  /**
   * §SCOPE — a narrowing mode that resolved to ZERO people must not
   * generate (it would fall through to an 'all' run and contradict the
   * visible scope). The user fixes the scope or picks another.
   */
  const emptyNarrowScope =
    (scopeMode === 'company' && !!company && companyEmployeeIds.length === 0)
    || (scopeMode === 'manager' && !!managerNode && managerSubtreeEmployeeIds.length === 0);

  const loadPreview = async () => {
    setPreviewLoading(true);
    try {
      const res = await authFetch('/api/reports/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildRequest({ previewOnly: true })),
      });
      if (res.ok) {
        const data = (await res.json()) as PopulationPreview;
        setPreview(data);
      }
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleConfirm = () => {
    onConfirm(buildRequest());
    onOpenChange(false);
  };

  const employeeNameById = useMemo(() => new Map(employees.map((e) => [e.id, e.name] as const)), [employees]);
  const selectedCount = selected.size;
  const fmt = (n: number) => formatNumber(n, { locale });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto bg-slate-900 border-slate-700">
        <DialogHeader>
          <DialogTitle className="text-white flex items-center gap-2">
            <Users className="size-4 text-brand-400" />
            <T>إعداد التقرير قبل الطباعة</T>
            <span className="text-[11px] font-normal text-slate-400">{definition.name}</span>
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {/* ── Period ── */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {supportsMonth && (
              <div className="space-y-1.5">
                <label className="text-slate-300 text-xs"><T>الفترة</T></label>
                <Select value={monthKey} onValueChange={(v) => { setMonthKey(v); setPreview(null); }}>
                  <SelectTrigger className="bg-slate-800 border-slate-600 text-white"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {generateMonthOptions().map((m) => (
                      <SelectItem key={m} value={m} className="text-white">{m}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {supportsRange && (
              <div className="space-y-1.5">
                <label className="text-slate-300 text-xs"><T>نطاق التاريخ</T></label>
                <div className="flex gap-2">
                  <Input type="date" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setPreview(null); }} className="bg-slate-800 border-slate-600 text-white" />
                  <Input type="date" value={toDate} onChange={(e) => { setToDate(e.target.value); setPreview(null); }} className="bg-slate-800 border-slate-600 text-white" />
                </div>
              </div>
            )}
          </div>

          {/* ── Scope ── */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-slate-300 text-xs"><T>النطاق التنظيمي</T></label>
              <Select value={scopeMode} onValueChange={(v) => {
                setScopeMode(v as ScopeMode);
                setCompany(''); setDepartment(''); setTeam(''); setManagerNode('');
                if (v !== 'individual' && v !== 'manager') setSelected(new Set());
                setPreview(null);
              }}>
                <SelectTrigger className="bg-slate-800 border-slate-600 text-white"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all" className="text-white"><T>كل الموظفين المؤهلين</T></SelectItem>
                  {companies.length > 0 && <SelectItem value="company" className="text-white"><T>شركة محددة</T></SelectItem>}
                  <SelectItem value="department" className="text-white"><T>قسم محدد</T></SelectItem>
                  <SelectItem value="team" className="text-white"><T>فريق محدد</T></SelectItem>
                  {/* §SCOPE-MANAGER (Part 2.1) — the manager's reporting
                      subtree as one selectable scope. */}
                  <SelectItem value="manager" className="text-white"><T>نطاق إداري (المرؤوسون)</T></SelectItem>
                  <SelectItem value="individual" className="text-white"><T>اختيار فردي</T></SelectItem>
                </SelectContent>
              </Select>
            </div>
            {scopeMode === 'company' && (
              <div className="space-y-1.5">
                <label className="text-slate-300 text-xs"><T>الشركة</T></label>
                <Select value={company || ALL_VALUE} onValueChange={(v) => { setCompany(v === ALL_VALUE ? '' : v); setPreview(null); }}>
                  <SelectTrigger className="bg-slate-800 border-slate-600 text-white"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL_VALUE} className="text-white"><T>الكل</T></SelectItem>
                    {companies.map((c) => (
                      <SelectItem key={c.value} value={c.value} className="text-white">{c.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {scopeMode === 'department' && (
              <div className="space-y-1.5">
                <label className="text-slate-300 text-xs"><T>القسم</T></label>
                <Select value={department || ALL_VALUE} onValueChange={(v) => { setDepartment(v === ALL_VALUE ? '' : v); setPreview(null); }}>
                  <SelectTrigger className="bg-slate-800 border-slate-600 text-white"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL_VALUE} className="text-white"><T>الكل</T></SelectItem>
                    {(filterOptions.data?.departments ?? []).map((d) => (
                      <SelectItem key={d} value={d} className="text-white">{d}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {scopeMode === 'team' && (
              <div className="space-y-1.5">
                <label className="text-slate-300 text-xs"><T>الفريق</T></label>
                <Select value={team || ALL_VALUE} onValueChange={(v) => { setTeam(v === ALL_VALUE ? '' : v); setPreview(null); }}>
                  <SelectTrigger className="bg-slate-800 border-slate-600 text-white"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL_VALUE} className="text-white"><T>الكل</T></SelectItem>
                    {(filterOptions.data?.teams ?? []).map((t) => (
                      <SelectItem key={t} value={t} className="text-white">{t}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {scopeMode === 'manager' && (
              <div className="space-y-1.5">
                <label className="text-slate-300 text-xs"><T>الوحدة الإدارية</T></label>
                <Select value={managerNode || ALL_VALUE} onValueChange={chooseManagerNode}>
                  <SelectTrigger className="bg-slate-800 border-slate-600 text-white"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL_VALUE} className="text-white"><T>الكل</T></SelectItem>
                    {managerOptions.map((n) => (
                      <SelectItem key={n.id} value={n.id} className="text-white">
                        {`${n.name}${ORG_NODE_TYPE_AR[n.type] ? ` — ${ORG_NODE_TYPE_AR[n.type]}` : ''}`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {orgNodesQuery.isLoading && (
                  <p className="text-[10px] text-slate-500"><T>جارٍ تحميل الهيكل التنظيمي…</T></p>
                )}
              </div>
            )}
          </div>

          {/* ── §ACTIVE-SCOPE — the resolved scope, always visible ── */}
          <div className="flex items-center gap-2 text-[11px]">
            <span className="text-slate-500"><T>النطاق النشط:</T></span>
            <Badge variant="outline" className="bg-slate-800/60 border-slate-600/50 text-slate-200 text-[10px]">
              {activeScopeLabel}
            </Badge>
          </div>

          {/* ── Individual / manager-subtree selection review ── */}
          {(scopeMode === 'individual' || scopeMode === 'manager') && (
            <div className="space-y-2">
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="size-3.5 absolute right-2.5 top-2.5 text-slate-500" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={translateUIText('بحث باسم الموظف أو الرقم الوظيفي', locale)}
                    className="bg-slate-800 border-slate-600 text-white pr-8"
                  />
                </div>
                <Button variant="outline" size="sm" onClick={selectAllFiltered} className="border-slate-600 text-slate-300 text-xs">
                  <CheckSquare className="size-3.5 ml-1" />
                  <T>تحديد كل النتائج</T>
                </Button>
                {/* §SCOPE — explicit deselect-all (Part 2.1). */}
                <Button variant="outline" size="sm" onClick={deselectAll} disabled={selectedCount === 0} className="border-slate-600 text-slate-300 text-xs">
                  <XSquare className="size-3.5 ml-1" />
                  <T>إلغاء تحديد الكل</T>
                </Button>
              </div>
              {scopeMode === 'manager' && (
                <p className="text-[10px] text-slate-400">
                  {managerNode
                    ? translateUIText('الاختيار يبدأ بكل مرؤوسي الوحدة الإدارية المختارة (مباشرين وغير مباشرين) — يمكنك إلغاء أي فرد.', locale)
                    : translateUIText('اختر وحدة إدارية لتحديد مرؤوسيها ضمن النطاق.', locale)}
                </p>
              )}
              <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-700/50 divide-y divide-slate-800">
                {filteredEmployees.slice(0, 100).map((e) => (
                  <label key={e.id} className="flex items-center gap-2 px-3 py-1.5 hover:bg-slate-800/60 cursor-pointer text-xs">
                    {selected.has(e.id)
                      ? <CheckSquare className="size-3.5 text-brand-400" />
                      : <Square className="size-3.5 text-slate-600" />}
                    <input type="checkbox" className="hidden" checked={selected.has(e.id)} onChange={() => toggle(e.id)} />
                    <span className="text-slate-200 flex-1 truncate">{e.name}</span>
                    <span className="text-slate-500 text-[10px]">{e.code ?? ''}</span>
                  </label>
                ))}
                {filteredEmployees.length === 0 && (
                  <p className="text-slate-500 text-xs px-3 py-3"><T>لا يوجد موظفون مطابقون</T></p>
                )}
                {filteredEmployees.length > 100 && (
                  <p className="text-slate-500 text-[10px] px-3 py-1.5">
                    <T>يُعرض أول 100 — استخدم البحث للتضييق</T>
                  </p>
                )}
              </div>
              {selectedCount > 0 && (
                <div className="flex flex-wrap gap-1">
                  {[...selected].slice(0, 12).map((id) => (
                    <Badge key={id} variant="outline" className="text-[10px] bg-slate-800/60 border-slate-600/50 text-slate-300">
                      {employeeNameById.get(id) ?? '…'}
                      <button type="button" onClick={() => toggle(id)} className="text-slate-500 hover:text-slate-300">✕</button>
                    </Badge>
                  ))}
                  {selectedCount > 12 && (
                    <span className="text-[10px] text-slate-500 self-center">+{fmt(selectedCount - 12)}</span>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ── Eligibility override (§1.2) — the server revalidates ── */}
          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={includeNotSubject}
              onChange={(e) => { setIncludeNotSubject(e.target.checked); setPreview(null); }}
              className="accent-brand-500"
            />
            <T>تضمين الموظفين غير الخاضعين للتقييم (يتطلب صلاحية)</T>
          </label>

          {/* ── Pre-print population summary (§4C) ── */}
          <div className="rounded-xl border border-slate-700/50 bg-slate-800/40 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-slate-300 text-xs font-medium"><T>ملخص المجتمع قبل التوليد</T></span>
              <Button variant="outline" size="sm" onClick={loadPreview} disabled={previewLoading}
                className="border-slate-600 text-slate-300 text-xs h-7">
                {previewLoading ? <Loader2 className="size-3 animate-spin ml-1" /> : <RefreshCw className="size-3 ml-1" />}
                <T>تحديث المعاينة</T>
              </Button>
            </div>
            {!preview && !previewLoading && (
              <p className="text-slate-500 text-[11px]">
                <T>اضغط «تحديث المعاينة» لحساب المجتمع الفعلي (قواعد الأرشفة والتصنيف) من الخادم.</T>
              </p>
            )}
            {preview && (
              <div className="space-y-1.5">
                <div className="flex flex-wrap gap-1.5 text-[10px]">
                  <Badge variant="outline" className="bg-slate-800/60 border-slate-600/50 text-slate-300">
                    <T>في النطاق الأصلي</T>: {fmt(preview.population.total)}
                  </Badge>
                  <Badge variant="outline" className="bg-emerald-500/10 border-emerald-500/30 text-emerald-300">
                    <T>مؤهلون</T>: {fmt(preview.population.eligible)}
                  </Badge>
                  <Badge variant="outline" className="bg-amber-500/10 border-amber-500/30 text-amber-300">
                    <T>مستبعدون (دورة حياة)</T>: {fmt(preview.population.excludedByLifecycle)}
                  </Badge>
                  <Badge variant="outline" className="bg-amber-500/10 border-amber-500/30 text-amber-300">
                    <T>مستبعدون (تصنيف)</T>: {fmt(preview.population.excludedByClassification)}
                  </Badge>
                  {preview.population.uncertain > 0 && (
                    <Badge variant="outline" className="bg-orange-500/10 border-orange-500/30 text-orange-300">
                      <T>تواريخ توظيف غير محددة</T>: {fmt(preview.population.uncertain)}
                    </Badge>
                  )}
                  {(scopeMode === 'individual' || scopeMode === 'manager') && (
                    <Badge variant="outline" className="bg-brand-500/10 border-brand-500/30 text-brand-300">
                      <T>المختارون</T>: {fmt(selectedCount)}
                    </Badge>
                  )}
                </div>
                <p className="text-[10px] text-slate-500">
                  {preview.population.mode === 'current'
                    ? <T>الوضع: الحالي — الموظفون النشطون فقط (المؤرشفون غادروا فوراً)</T>
                    : <T>الوضع: تاريخي — حسب سجل التوظيف للفترة المختارة</T>}
                </p>
                {preview.excluded.length > 0 && (
                  <div className="max-h-28 overflow-y-auto rounded-lg border border-slate-800 divide-y divide-slate-800/60">
                    {preview.excluded.slice(0, 30).map((x) => (
                      <div key={x.id} className="flex items-center justify-between px-2.5 py-1 text-[10px]">
                        <span className="text-slate-300 truncate">{x.name ?? x.code ?? '—'}</span>
                        <span className="text-amber-300/80 shrink-0">{x.reasonLabel}</span>
                      </div>
                    ))}
                    {preview.excluded.length > 30 && (
                      <p className="text-slate-600 text-[9px] px-2.5 py-1">+{fmt(preview.excluded.length - 30)}</p>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <DialogFooter>
          {emptyNarrowScope && (
            <p className="text-[11px] text-amber-300 self-center">
              <T>النطاق المحدد لا يحتوي موظفين — عدّل النطاق قبل التوليد.</T>
            </p>
          )}
          <Button variant="outline" onClick={() => onOpenChange(false)} className="border-slate-600 text-slate-300">
            <T>إلغاء</T>
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={emptyNarrowScope}
            className="bg-linear-to-r from-brand-600 to-brand-700 text-white"
          >
            <T>توليد التقرير</T>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
