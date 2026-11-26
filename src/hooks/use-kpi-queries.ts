'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-fetch';
import { invalidateDomain } from '@/lib/cache/invalidation';
import { parseAuditLogPayload } from '@/app/api/quality-audit-log/payload';
import type { MonthSnapshot, QualityObservation } from '@/types/quality-kpi';

// ═══════════════════════════════════════════════════
//  Query Key Factory — Quality KPI (Phase 1)
// ═══════════════════════════════════════════════════

export const kpiQueryKeys = {
  observations: ['kpi', 'observations'] as const,
  observation: (id: string) => ['kpi', 'observations', id] as const,
  categories: ['kpi', 'categories'] as const,
  templates: ['kpi', 'templates'] as const,
  templatesBySort: (sort: string) => ['kpi', 'templates', sort] as const,
  settings: ['kpi', 'settings'] as const,
  snapshots: ['kpi', 'snapshots'] as const,
  snapshot: (monthKey: string) => ['kpi', 'snapshots', monthKey] as const,
  dashboard: (range: string, extra?: string) => ['kpi', 'dashboard', range, extra ?? ''] as const,
  auditLog: (filters?: string) => ['kpi', 'auditLog', filters ?? 'all'] as const,
  schemes: ['kpi', 'schemes'] as const,
  employeeResult: (employeeId: string) => ['kpi', 'employeeResult', employeeId] as const,
};

// ═══════════════════════════════════════════════════
//  Observations
// ═══════════════════════════════════════════════════

export interface ObservationsParams {
  month?: string;
  status?: string;
  approvalStatus?: string;
  department?: string;
  employeeId?: string;
  categoryId?: string;
  isBonus?: string;
}

function buildQueryString(params: Record<string, string | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v) qs.set(k, v);
  }
  const str = qs.toString();
  return str ? `?${str}` : '';
}

export function useObservations(params: ObservationsParams = {}) {
  const qs = buildQueryString(params as Record<string, string | undefined>);
  return useQuery({
    queryKey: [...kpiQueryKeys.observations, qs],
    queryFn: () => apiFetch(`/api/quality-observations${qs}`),
    staleTime: 15_000,
  });
}

export function useObservation(id: string | null) {
  return useQuery({
    queryKey: id ? kpiQueryKeys.observation(id) : ['kpi', 'observations', 'none'],
    queryFn: () => apiFetch(`/api/quality-observations/${id}`),
    enabled: !!id,
  });
}

export function useCreateObservation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) =>
      apiFetch('/api/quality-observations', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    onSuccess: (data) => {
      // Targeted dependency map (§20): KPI surfaces + Home + risk +
      // this subject's Employee 360 — nothing else refetches.
      invalidateDomain(qc, 'qualityObservations', {
        employeeId: (data as Record<string, unknown>)?.employeeId as string | undefined,
      });
    },
  });
}

export function useUpdateObservation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) =>
      apiFetch(`/api/quality-observations/${id}`, {
        method: 'PUT',
        body: JSON.stringify(data),
      }),
    onSettled: (_res, _err, vars) => {
      invalidateDomain(qc, 'qualityObservations', {
        employeeId: vars?.data?.employeeId as string | undefined,
      });
    },
  });
}

export function useDeleteObservation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/api/quality-observations/${id}`, { method: 'DELETE' }),
    onSettled: () => {
      invalidateDomain(qc, 'qualityObservations');
    },
  });
}

// ══════════════════════════════════════════════════════════════
//  §UX-STRUCTURE PART 10 — approval state must show IMMEDIATELY
//  after اعتماد/رفض. Both routes respond with the PERSISTED record
//  (projected status + append-only history), so the mutation feeds
//  that authoritative response straight into the cached lists
//  (setQueryData) before the invalidation refetch lands. The UI
//  never paints a local guess — and after a reload the same state
//  remains, because it came from the backend.
// ══════════════════════════════════════════════════════════════

type ObservationCacheUpdater = (record: QualityObservation) => void;

function useApplyObservationResponse(): ObservationCacheUpdater {
  const qc = useQueryClient();
  return (record: QualityObservation) => {
    // Every materialized list variant (status/month filters…) keyed
    // under ['kpi','observations', qs] gets the authoritative record.
    qc.setQueriesData({ queryKey: kpiQueryKeys.observations }, (old: unknown) =>
      Array.isArray(old)
        ? old.map((o) => (o && typeof o === 'object' && (o as QualityObservation).id === record.id ? { ...(o as QualityObservation), ...record } : o))
        : old,
    );
    qc.setQueryData(kpiQueryKeys.observation(record.id), (old: unknown) =>
      old && typeof old === 'object' ? { ...(old as QualityObservation), ...record } : old,
    );
  };
}

export function useApproveObservation() {
  const qc = useQueryClient();
  const applyResponse = useApplyObservationResponse();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: { notes?: string; points?: number } }) =>
      apiFetch<QualityObservation>(`/api/quality-observations/${id}/approve`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    onSuccess: (updated) => applyResponse(updated),
    onSettled: (updated) => {
      invalidateDomain(qc, 'qualityObservations', {
        employeeId: (updated as unknown as Record<string, unknown>)?.employeeId as string | undefined,
      });
    },
  });
}

export function useRejectObservation() {
  const qc = useQueryClient();
  const applyResponse = useApplyObservationResponse();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      apiFetch<QualityObservation>(`/api/quality-observations/${id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }),
    onSuccess: (updated) => applyResponse(updated),
    onSettled: (updated) => {
      invalidateDomain(qc, 'qualityObservations', {
        employeeId: (updated as unknown as Record<string, unknown>)?.employeeId as string | undefined,
      });
    },
  });
}

// ═══════════════════════════════════════════════════
//  Categories
// ═══════════════════════════════════════════════════

export function useObservationCategories() {
  return useQuery({
    queryKey: kpiQueryKeys.categories,
    queryFn: () => apiFetch('/api/observation-categories'),
    staleTime: 60_000,
  });
}

/**
 * Management-UI variant — the same canonical endpoint with
 * `withUsage=1`, which attaches `usageCount` (observations referencing
 * each category). Separate cache entry; invalidated together with the
 * base categories query by every mutation below.
 */
export function useObservationCategoriesWithUsage() {
  return useQuery({
    queryKey: [...kpiQueryKeys.categories, 'usage'],
    queryFn: () => apiFetch('/api/observation-categories?withUsage=1'),
    staleTime: 60_000,
  });
}

export function useCreateCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) =>
      apiFetch('/api/observation-categories', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: kpiQueryKeys.categories });
      qc.invalidateQueries({ queryKey: [...kpiQueryKeys.categories, 'usage'] });
    },
  });
}

export function useUpdateCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) =>
      apiFetch(`/api/observation-categories/${id}`, {
        method: 'PUT',
        body: JSON.stringify(data),
      }),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: kpiQueryKeys.categories });
      qc.invalidateQueries({ queryKey: [...kpiQueryKeys.categories, 'usage'] });
    },
  });
}

export function useDeleteCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/api/observation-categories/${id}`, { method: 'DELETE' }),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: kpiQueryKeys.categories });
      qc.invalidateQueries({ queryKey: [...kpiQueryKeys.categories, 'usage'] });
    },
  });
}

/** Master Data reorder — PUT { reorder: [id, …] } on the collection. */
export function useReorderCategories() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (orderedIds: string[]) =>
      apiFetch('/api/observation-categories', {
        method: 'PUT',
        body: JSON.stringify({ reorder: orderedIds }),
      }),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: kpiQueryKeys.categories });
      qc.invalidateQueries({ queryKey: [...kpiQueryKeys.categories, 'usage'] });
    },
  });
}

// ═══════════════════════════════════════════════════
//  Templates
// ═══════════════════════════════════════════════════

export function useObservationTemplates(sort?: string) {
  const qs = sort ? `?sort=${sort}` : '';
  return useQuery({
    queryKey: sort ? kpiQueryKeys.templatesBySort(sort) : kpiQueryKeys.templates,
    queryFn: () => apiFetch(`/api/observation-templates${qs}`),
    staleTime: 30_000,
  });
}

export function useCreateTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) =>
      apiFetch('/api/observation-templates', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: kpiQueryKeys.templates }),
  });
}

export function useDeleteTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/api/observation-templates/${id}`, { method: 'DELETE' }),
    onSettled: () => qc.invalidateQueries({ queryKey: kpiQueryKeys.templates }),
  });
}

export function useToggleTemplateFavorite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/api/observation-templates/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'toggle_favorite' }),
      }),
    onSettled: () => qc.invalidateQueries({ queryKey: kpiQueryKeys.templates }),
  });
}

// ═══════════════════════════════════════════════════
//  KPI Settings
// ═══════════════════════════════════════════════════

export function useKpiSettings() {
  return useQuery({
    queryKey: kpiQueryKeys.settings,
    queryFn: () => apiFetch('/api/kpi-settings'),
    staleTime: 60_000,
  });
}

export function useUpdateKpiSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) =>
      apiFetch('/api/kpi-settings', {
        method: 'PUT',
        body: JSON.stringify(data),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: kpiQueryKeys.settings }),
  });
}

/** Update a KPI scheme (weight changes, etc.) */
export function useKpiSchemeUpdate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { id: string; components: Array<{ componentId: string; weight: number }> }) =>
      apiFetch(`/api/kpi-schemes/${data.id}`, {
        method: 'PUT',
        body: JSON.stringify({ components: data.components }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [...kpiQueryKeys.schemes, 'ACTIVE'] });
      qc.invalidateQueries({ queryKey: [...kpiQueryKeys.schemes, 'DRAFT'] });
      qc.invalidateQueries({ queryKey: [...kpiQueryKeys.schemes, 'ARCHIVED'] });
    },
  });
}

// ═══════════════════════════════════════════════════
//  Month Snapshots
// ══════════════════════════════════════════════════

export function useMonthSnapshots(status?: string) {
  const qs = status ? `?status=${status}` : '';
  return useQuery({
    queryKey: [...kpiQueryKeys.snapshots, qs],
    queryFn: () => apiFetch(`/api/month-snapshots${qs}`),
    staleTime: 30_000,
  });
}

export function useMonthSnapshot<T = MonthSnapshot>(monthKey: string | null) {
  return useQuery({
    queryKey: monthKey ? kpiQueryKeys.snapshot(monthKey) : ['kpi', 'snapshots', 'none'],
    queryFn: () => apiFetch<T>(`/api/month-snapshots/${monthKey}`),
    enabled: !!monthKey,
  });
}

export function useCloseMonth() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (monthKey: string) =>
      apiFetch(`/api/month-snapshots/${monthKey}/close`, { method: 'POST' }),
    onSuccess: (_data, monthKey) => {
      qc.invalidateQueries({ queryKey: kpiQueryKeys.snapshot(monthKey) });
      qc.invalidateQueries({ queryKey: kpiQueryKeys.snapshots });
      qc.invalidateQueries({ queryKey: ['kpi', 'dashboard'] });
    },
  });
}

export function useReopenMonth() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ monthKey, reason }: { monthKey: string; reason: string }) =>
      apiFetch(`/api/month-snapshots/${monthKey}/reopen`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }),
    onSuccess: (_data, { monthKey }) => {
      qc.invalidateQueries({ queryKey: kpiQueryKeys.snapshot(monthKey) });
      qc.invalidateQueries({ queryKey: kpiQueryKeys.snapshots });
      qc.invalidateQueries({ queryKey: ['kpi', 'dashboard'] });
    },
  });
}

// ═══════════════════════════════════════════════════
//  Dashboard
// ═══════════════════════════════════════════════════

export interface DashboardParams {
  range?: string;
  customMonths?: string;
  department?: string;
  employeeId?: string;
}

export function useKpiDashboard(params: DashboardParams = {}) {
  const range = params.range ?? 'current_month';
  const qs = buildQueryString({
    range: params.range,
    customMonths: params.customMonths,
    department: params.department,
    employeeId: params.employeeId,
  });
  return useQuery({
    queryKey: kpiQueryKeys.dashboard(range, qs),
    queryFn: () => apiFetch(`/api/kpi-dashboard${qs}`),
    staleTime: 30_000,
  });
}

// ═══════════════════════════════════════════════════
//  Audit Log
// ═══════════════════════════════════════════════════

export interface AuditLogParams {
  entityType?: string;
  entityId?: string;
  monthKey?: string;
  action?: string;
  actorId?: string;
  limit?: number;
}

export function useQualityAuditLog(params: AuditLogParams = {}) {
  const qs = buildQueryString({
    entityType: params.entityType,
    entityId: params.entityId,
    monthKey: params.monthKey,
    action: params.action,
    actorId: params.actorId,
    limit: params.limit?.toString(),
  });
  return useQuery({
    queryKey: [...kpiQueryKeys.auditLog(), qs],
    // The endpoint answers with the documented envelope
    // { data, total, limit, offset } — normalize it to the entries
    // array here (single contract module, unit-tested). Passing the
    // raw envelope through made the page's Array.isArray(data) guard
    // discard every record and render a permanently empty audit log.
    queryFn: async () => parseAuditLogPayload(await apiFetch<unknown>(`/api/quality-audit-log${qs}`)),
    staleTime: 15_000,
  });
}

// ═══════════════════════════════════════════════════
//  KPI Framework (Phase 1) — schemes & company-KPI results
// ═══════════════════════════════════════════════════

export function useKpiSchemes(status?: string) {
  const qs = status ? `?status=${status}` : '';
  return useQuery({
    queryKey: [...kpiQueryKeys.schemes, qs],
    queryFn: () => apiFetch(`/api/kpi-schemes${qs}`),
    staleTime: 60_000,
  });
}

export function useEmployeeKpiResult(employeeId: string | null, month: string | null) {
  const qs = buildQueryString({ employeeId: employeeId ?? undefined, month: month ?? undefined });
  return useQuery({
    queryKey: [...kpiQueryKeys.employeeResult(employeeId ?? 'none'), month],
    queryFn: () => apiFetch(`/api/kpi-framework/employee-result${qs}`),
    enabled: !!employeeId && !!month,
    staleTime: 30_000,
  });
}

export function useSetEmployeeKpiScheme() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ employeeId, schemeId }: { employeeId: string; schemeId: string | null }) =>
      apiFetch('/api/kpi-framework/employee-scheme', {
        method: 'PUT',
        body: JSON.stringify({ employeeId, schemeId }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: kpiQueryKeys.schemes });
      qc.invalidateQueries({ queryKey: ['kpi', 'employeeResult'] });
    },
  });
}

// ═══════════════════════════════════════════════════
//  KPI Reports (Phase 2) — reporting layer
// ═══════════════════════════════════════════════════

const reportsKey = (kind: string) => ['kpi', 'reports', kind] as const;

export interface KpiReportTableParams {
  employeeQuery?: string;
  department?: string;
  team?: string;
  status?: string;
  minScore?: string;
  maxScore?: string;
  sortBy?: string;
  sortDir?: string;
  /** §10 — archived employees are excluded by default; opt-in only. */
  includeArchived?: boolean;
}

function kpiReportQueryString(params: KpiReportTableParams, month?: string | null): string {
  const { includeArchived, ...rest } = params as KpiReportTableParams & Record<string, unknown>;
  return buildQueryString({
    ...(rest as Record<string, string | undefined>),
    ...(includeArchived ? { includeArchived: 'true' } : {}),
    month: month ?? undefined,
  });
}

/** Employee KPI report (spec §4/§5) — summary, components, evidence, trend. */
export function useKpiEmployeeReport(employeeId: string | null, month: string | null) {
  const qs = buildQueryString({ employeeId: employeeId ?? undefined, month: month ?? undefined });
  return useQuery({
    queryKey: [...reportsKey('employee'), employeeId ?? 'none', month ?? 'none'],
    queryFn: () => apiFetch(`/api/kpi-reports/employee${qs}`),
    enabled: !!employeeId && !!month,
    staleTime: 15_000,
  });
}

/**
 * KPI visibility diagnose (Phase 6.3 §33-§37) — READ-ONLY trace of
 * WHY an employee does (not) appear in the KPI reports for a month.
 * On-demand only (enabled by an explicit user action), never cached
 * long: the answer describes the CURRENT pipeline state.
 */
export function useKpiVisibilityDiagnose(employeeId: string | null, month: string | null) {
  const qs = buildQueryString({ employeeId: employeeId ?? undefined, month: month ?? undefined });
  return useQuery({
    queryKey: ['kpi-reports', 'diagnose', employeeId ?? 'none', month ?? 'none'],
    queryFn: () => apiFetch(`/api/kpi-reports/diagnose${qs}`),
    enabled: false, // manual trigger only (refetch())
    staleTime: 0,
  });
}

/**
 * Employee Performance Intelligence dataset (Phase 3) — deterministic
 * facts only (observations, repeated issues, deductions, complaints,
 * CAPA, follow-ups, deals, attendance context, evidence references).
 * Read-only service; no AI narrative is involved.
 */
export function usePerformanceIntelligence(employeeId: string | null, month: string | null) {
  const qs = buildQueryString({ employeeId: employeeId ?? undefined, month: month ?? undefined });
  return useQuery({
    queryKey: [...reportsKey('performance-intelligence'), employeeId ?? 'none', month ?? 'none'],
    queryFn: () => apiFetch(`/api/performance-intelligence${qs}`),
    enabled: !!employeeId && !!month,
    staleTime: 15_000,
  });
}

/**
 * Employee Performance Hub dataset (مركز أداء الموظف) — the
 * consumer/analysis layer over the canonical engines. Read-only
 * service; risk/HR blocks are server-gated by the employee360
 * section permissions, so a restricted role simply receives them
 * as null (the UI renders explicit restricted states).
 */
export function usePerformanceHub(employeeId: string | null, month: string | null) {
  const qs = buildQueryString({ employeeId: employeeId ?? undefined, month: month ?? undefined });
  return useQuery({
    queryKey: [...reportsKey('performance-hub'), employeeId ?? 'none', month ?? 'none'],
    queryFn: () => apiFetch(`/api/performance-hub${qs}`),
    enabled: !!employeeId && !!month,
    staleTime: 15_000,
  });
}

/**
 * Full-history employee performance intelligence (Phase 3 §4) —
 * earliest recorded month → current, bucketed by the requested
 * granularity, with the mandatory historical COVERAGE indicator and
 * disclosed limitations. Server-gated by employee360:view + scope
 * (fail-closed 404), so the query only runs when both the dialog is
 * open and an employee is selected.
 */
export function useEmployeeHistory(
  employeeId: string | null,
  granularity: 'month' | 'quarter' | 'half' | 'annual' | 'full',
  enabled: boolean,
) {
  const qs = buildQueryString({ employeeId: employeeId ?? undefined, granularity });
  return useQuery({
    queryKey: [...reportsKey('employee-history'), employeeId ?? 'none', granularity],
    queryFn: () => apiFetch(`/api/employee-history${qs}`),
    enabled: enabled && !!employeeId,
    staleTime: 60_000,
  });
}

/**
 * Deterministic analytics for one employee + period (Phase 5.3 —
 * TypeScript engine, in-process on the server).
 * Analytics layer ONLY — never a KPI source. The server responds
 * 200 with explicit ANALYTICS_UNAVAILABLE / ANALYTICS_ERROR
 * statuses when the analytics run fails, so this query never
 * breaks the report (spec §27/§28). Long staleTime: results are
 * content-keyed and cached server-side as well.
 */
export function useEmployeeAnalytics(employeeId: string | null, month: string | null) {
  const qs = buildQueryString({ employeeId: employeeId ?? undefined, month: month ?? undefined });
  return useQuery({
    queryKey: [...reportsKey('analytics'), employeeId ?? 'none', month ?? 'none'],
    queryFn: () => apiFetch(`/api/analytics/employee-performance${qs}`),
    enabled: !!employeeId && !!month,
    staleTime: 60_000,
    retry: 1,
  });
}

/** Monthly Quality KPI report (spec §6). */
export function useKpiMonthlyReport(month: string | null, params: KpiReportTableParams = {}) {
  const qs = kpiReportQueryString(params, month);
  return useQuery({
    queryKey: [...reportsKey('monthly'), month ?? 'none', qs],
    queryFn: () => apiFetch(`/api/kpi-reports/monthly?${qs.startsWith('?') ? qs.slice(1) : qs}`),
    enabled: !!month,
    staleTime: 15_000,
  });
}

/**
 * HR Monthly Employee Performance Report — the audience-sanitized
 * view (/api/reports/hr-performance). The server resolves the
 * audience + scope and projects the CANONICAL monthly report; the
 * response never carries technical evidence fields.
 */
export function useHrPerformanceReport(month: string | null, params: KpiReportTableParams = {}) {
  const qs = kpiReportQueryString(params, month);
  return useQuery({
    queryKey: [...reportsKey('hr-performance'), month ?? 'none', qs],
    queryFn: () => apiFetch(`/api/reports/hr-performance?${qs.startsWith('?') ? qs.slice(1) : qs}`),
    enabled: !!month,
    staleTime: 15_000,
  });
}

/** MTD report (spec §7/§8) — month optional (defaults server-side). */
export function useKpiMtdReport(month: string | null, params: KpiReportTableParams = {}) {
  const qs = kpiReportQueryString(params, month);
  return useQuery({
    queryKey: [...reportsKey('mtd'), month ?? 'current', qs],
    queryFn: () => apiFetch(`/api/kpi-reports/mtd${qs ? `?${qs.startsWith('?') ? qs.slice(1) : qs}` : ''}`),
    staleTime: 15_000,
  });
}

/** Historical report (spec §9) — frozen snapshots for closed months. */
export function useKpiHistoricalReport(month: string | null, params: KpiReportTableParams = {}) {
  const qs = kpiReportQueryString(params, month);
  return useQuery({
    queryKey: [...reportsKey('historical'), month ?? 'none', qs],
    queryFn: () => apiFetch(`/api/kpi-reports/historical?${qs.startsWith('?') ? qs.slice(1) : qs}`),
    enabled: !!month,
    staleTime: 30_000,
  });
}

/** Management summary (spec §15) — QUALITY KPI statistics. */
export function useKpiManagementSummary(month: string | null) {
  return useQuery({
    queryKey: [...reportsKey('summary'), month ?? 'none'],
    queryFn: () => apiFetch(`/api/kpi-reports/summary?month=${month}`),
    enabled: !!month,
    staleTime: 15_000,
  });
}

/**
 * Cross-domain management report (Milestone 7, Phase A) — the engine's
 * quality summary beside scoped operational counts (complaints · CAPA ·
 * follow-ups · HR deductions). Server applies permissions + scope.
 */
export function useManagementReport(month: string | null) {
  return useQuery({
    queryKey: [...reportsKey('management'), month ?? 'none'],
    queryFn: () => apiFetch(`/api/reports/management?month=${month}`),
    enabled: !!month,
    staleTime: 15_000,
  });
}

export type KpiReportTableKind = 'monthly' | 'mtd' | 'historical';

/** Kind-switching table report hook (one active query per tab). */
export function useKpiReportTable(
  kind: KpiReportTableKind,
  month: string | null,
  params: KpiReportTableParams = {},
) {
  const qs = kpiReportQueryString(params, month);
  const clean = qs.startsWith('?') ? qs.slice(1) : qs;
  return useQuery({
    queryKey: [...reportsKey(kind), month ?? (kind === 'mtd' ? 'current' : 'none'), clean],
    queryFn: () => {
      if (kind === 'mtd') {
        return apiFetch(`/api/kpi-reports/mtd${clean ? `?${clean}` : ''}`);
      }
      return apiFetch(`/api/kpi-reports/${kind}?${clean}`);
    },
    enabled: !!month || kind === 'mtd',
    staleTime: 15_000,
  });
}

/** Extra params for the HR decision-support endpoints. */
export interface HrDecisionReportParams extends KpiReportTableParams {
  decisionStatus?: string;
}

/**
 * HR Decision-Support Team Report — deterministic statuses + the
 * factors behind them (/api/reports/hr-performance/decision). The
 * server resolves audience + scope; the response carries the
 * HR-safe projection only (no technical evidence exists on it).
 */
export function useHrDecisionReport(month: string | null, params: HrDecisionReportParams = {}) {
  const qs = kpiReportQueryString(params, month);
  return useQuery({
    queryKey: [...reportsKey('hr-decision'), month ?? 'none', qs],
    queryFn: () => apiFetch(`/api/reports/hr-performance/decision${qs.startsWith('?') ? qs.slice(1) : qs}`),
    enabled: !!month,
    staleTime: 15_000,
    retry: 1,
  });
}

/** One employee's HR decision-support report (the team-row drill-down). */
export function useHrDecisionEmployeeReport(
  month: string | null,
  employeeId: string | null,
) {
  const qs = buildQueryString({ month: month ?? undefined, employeeId: employeeId ?? undefined });
  return useQuery({
    queryKey: [...reportsKey('hr-decision-employee'), month ?? 'none', employeeId ?? 'none'],
    queryFn: () => apiFetch(`/api/reports/hr-performance/decision/employee${qs}`),
    enabled: !!month && !!employeeId,
    staleTime: 15_000,
    retry: 1,
  });
}

// ═══════════════════════════════════════════════════
//  KPI Reports 2.0 — insights workspace
// ═══════════════════════════════════════════════════

/** The insights query identity: period + scope + selected ids + filters. */
export interface KpiInsightsParams {
  /** Selected employee ids (presentation narrowing — the server
   *  intersects them with the authorized scope). */
  employeeIds?: ReadonlyArray<string>;
  /** Selected team/department org-node ids (canonical tree). */
  orgNodeIds?: ReadonlyArray<string>;
  includeArchived?: boolean;
  /** Fetch gate (e.g. skip when the HR-only report type is active). */
  enabled?: boolean;
}

/**
 * Operational insights workspace payload (one canonical assembly:
 * monthly rows + quality intelligence + signals + opportunities).
 * The query key carries the FULL selection identity so distinct
 * report contexts cache distinctly (spec §29) — no cache clearing.
 */
export function useKpiInsights(month: string | null, params: KpiInsightsParams = {}) {
  const employeeIdsKey = params.employeeIds?.length ? [...params.employeeIds].sort().join(',') : '';
  const orgNodesKey = params.orgNodeIds?.length ? [...params.orgNodeIds].sort().join(',') : '';
  const qs = buildQueryString({
    month: month ?? undefined,
    employees: employeeIdsKey || undefined,
    orgNodes: orgNodesKey || undefined,
    includeArchived: params.includeArchived ? 'true' : undefined,
  });
  return useQuery({
    queryKey: [...reportsKey('insights'), month ?? 'none', employeeIdsKey, orgNodesKey, params.includeArchived ? 'archived' : 'active'],
    queryFn: () => apiFetch(`/api/kpi-reports/insights${qs}`),
    enabled: !!month && (params.enabled ?? true),
    staleTime: 15_000,
  });
}

// ═════════════════════════════════════════════════════════════
//  §FLEX-PERIODS — flexible-period insights workspace
// ═════════════════════════════════════════════════════════════

export interface FlexibleInsightsParams {
  /** Serialized FlexiblePeriodSpec (query-key identity component). */
  periodKey: string;
  periodSpecJson: string;
  comparisonKey: string;
  comparisonSpecJson: string;
  employeeIds?: ReadonlyArray<string>;
  orgNodeIds?: ReadonlyArray<string>;
  includeArchived?: boolean;
  enabled?: boolean;
}

export function useFlexibleKpiInsights(params: FlexibleInsightsParams) {
  const qs = buildQueryString({
    period: params.periodSpecJson,
    comparison: params.comparisonSpecJson,
    employees: params.employeeIds?.length ? [...params.employeeIds].sort().join(',') : undefined,
    orgNodes: params.orgNodeIds?.length ? [...params.orgNodeIds].sort().join(',') : undefined,
    includeArchived: params.includeArchived ? 'true' : undefined,
  });
  return useQuery({
    queryKey: [
      ...reportsKey('insights-flexible'),
      params.periodKey,
      params.comparisonKey,
      params.employeeIds?.length ? [...params.employeeIds].sort().join(',') : '',
      params.orgNodeIds?.length ? [...params.orgNodeIds].sort().join(',') : '',
      params.includeArchived ? 'archived' : 'active',
    ],
    queryFn: () => apiFetch(`/api/kpi-reports/insights-flexible${qs}`),
    enabled: params.enabled ?? true,
    staleTime: 15_000,
    retry: 1,
  });
}

// ═════════════════════════════════════════════════════════════
//  Employee Performance Hub — GROUP REPORT (§GROUP-REPORTING)
// ═════════════════════════════════════════════════════════════

/** §CUSTOM-SELECTION — arbitrary mix of employees + org subtrees. */
export interface PerformanceGroupSelection {
  employeeIds: ReadonlyArray<string>;
  orgNodeIds: ReadonlyArray<string>;
}

/** POST /api/performance-hub/group params */
export interface PerformanceGroupReportParams {
  month: string | null;
  selection: PerformanceGroupSelection;
  compare?: boolean;
  limit?: number;
  enabled?: boolean;
}

export function usePerformanceGroupReport(params: PerformanceGroupReportParams) {
  const { month, selection, compare, limit } = params;
  const employeeIdsKey = selection.employeeIds?.length ? [...selection.employeeIds].sort().join(',') : '';
  const orgNodesKey = selection.orgNodeIds?.length ? [...selection.orgNodeIds].sort().join(',') : '';
  const qs = buildQueryString({
    month: month ?? undefined,
    employees: employeeIdsKey || undefined,
    orgNodes: orgNodesKey || undefined,
    compare: compare ? 'true' : 'false',
    limit: limit?.toString() ?? undefined,
  });
  return useQuery({
    queryKey: [...reportsKey('performance-hub-group'), month ?? 'none', employeeIdsKey, orgNodesKey, compare ? 'cmp' : 'no-cmp'],
    queryFn: () => apiFetch(`/api/performance-hub/group${qs}`, { method: 'POST', body: JSON.stringify({ month, employeeIds: selection.employeeIds, orgNodeIds: selection.orgNodeIds, compare, limit }) }),
    enabled: !!month && (selection.employeeIds?.length ?? 0) + (selection.orgNodeIds?.length ?? 0) > 0 && (params.enabled ?? true),
    staleTime: 15_000,
  });
}
