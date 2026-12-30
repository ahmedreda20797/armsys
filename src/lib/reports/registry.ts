// ══════════════════════════════════════════════════════════════
//  Report Registry & Catalog (Milestone 8)
//
//  ONE registry for every report in ARM ERP. Adding a report =
//  registering a ReportDefinition (+ a runner that consumes
//  canonical domain data). No new reporting foundation per report.
//
//  Admin future-proofing (spec §9): definitions are plain
//  serializable data. A stored admin overlay (enabled flags,
//  visibility, filters, columns, metrics, scopes, export formats)
//  can be merged over REPORT_REGISTRY at resolution time later —
//  the resolution functions below are the ONLY access paths, so
//  that switch changes no consumer.
//
//  Runners are the ONLY place a report touches data, and they are
//  forbidden from computing KPI values (see quality-deductions.ts).
// ══════════════════════════════════════════════════════════════

import type { ResolvedReportRequest } from './scope';
import type {
  ReportColumnSpec,
  ReportDefinition,
  ReportFilterSpec,
  ReportMetricSpec,
  ReportRunRequest,
  ReportRunnerResult,
} from './types';
import { runQualityDeductionsReport } from './runners/quality-deductions';
import { runKpiReport } from './runners/kpi-monthly';
import { runKpiMasterEmployeeReport } from './runners/kpi-master-employee';
import { groupQualityDeductionsByEmployee } from './grouping/quality-deductions-grouped';
import { runFollowUpsReport, runFollowUpsEmployeeReport } from './runners/follow-ups';
import { runFollowUpsMonitoringReport } from './runners/follow-ups-monitoring';
import { runEmployeePerformanceHistoryReport } from './runners/employee-history';
import { hasMetricDefinition } from './metric-definitions';

// ─────────────────────────────────────────────────────────────
//  Runner contract
// ─────────────────────────────────────────────────────────────

/** Context handed to a runner by the unified execution route. */
export interface ReportRunnerContext {
  request: ReportRunRequest;
  resolved: ResolvedReportRequest;
  /** Authenticated actor (from verifyPermission on the route). */
  actor: { userId: string; role: string };
  /**
   * §4E — the resolved population (lifecycle + eligibility gate, §1.3).
   * Every runner narrows its employee list through eligibleIds BEFORE
   * applyEmployeeScope, so rows, aggregates and exports all derive
   * from ONE population. Absent only for direct legacy invocations.
   */
  population?: {
    mode: 'current' | 'historical';
    eligibleIds: ReadonlySet<string>;
    summary: {
      total: number;
      eligible: number;
      excludedByLifecycle: number;
      excludedByClassification: number;
      uncertain: number;
    };
  };
}

/** A report's data executor. Generic in its row type. */
export type ReportRunner<TRow = Record<string, unknown>> = (
  ctx: ReportRunnerContext,
) => Promise<ReportRunnerResult<TRow>>;

/** A registered report: definition + runner. */
export interface RegisteredReport<TRow = Record<string, unknown>> {
  definition: ReportDefinition;
  run: ReportRunner<TRow>;
}

// ─────────────────────────────────────────────────────────────
//  Registered reports
// ─────────────────────────────────────────────────────────────

/**
 * Quality Deductions Report — the Milestone 8 REFERENCE report
 * (spec §10/§31 STEP 8). Day-first deductions, optional monetary
 * amount, operational date ranges + month scoping, full employee
 * scope, department filter, category filter. LIVE data mode.
 */
export const QUALITY_DEDUCTIONS_REPORT: RegisteredReport<Record<string, unknown>> = {
  definition: {
    reportId: 'quality-deductions',
    name: 'تقرير خصومات الجودة',
    description: 'خصومات الجودة المسجلة على الموظفين — أيام الخصم أساساً والمبلغ المالي اختياري (أثر مالي وأثر أداء منفصلان)',
    domain: 'quality-deductions',
    reportType: 'operational',
    enabled: true,
    permission: {
      // Existing page/action permission key — same grant the legacy
      // reports page uses; backend enforcement happens in the route.
      pageId: 'reports',
      action: 'view',
      allowedEmployeeScopeModes: ['single', 'multiple', 'all'],
    },
    timeMechanism: 'both',
    allowedScopes: ['selected_month', 'current_month', 'previous_month', 'last_3_months', 'last_6_months', 'current_year', 'custom_range'],
    allowedFilters: [
      { key: 'fromDate', label: 'من تاريخ', control: 'date', },
      { key: 'toDate', label: 'إلى تاريخ', control: 'date', },
      { key: 'monthKey', label: 'الشهر', control: 'month-select' },
      { key: 'employeeId', label: 'الموظف', control: 'employee-single' },
      { key: 'employeeIds', label: 'الموظفون', control: 'employee-multi' },
      { key: 'employeeScope', label: 'نطاق الموظفين', control: 'employee-scope' },
      { key: 'search', label: 'بحث باسم الموظف', control: 'text' },
      { key: 'department', label: 'القسم', control: 'department' },
      { key: 'team', label: 'الفريق', control: 'team' },
      { key: 'archived', label: 'حالة الخصم', control: 'select', options: [
        { value: 'active', label: 'الخصومات النشطة' },
        { value: 'archived', label: 'الخصومات المؤرشفة' },
        { value: 'all', label: 'الكل' },
      ] },
      { key: 'category', label: 'نوع الخصم', control: 'text' },
    ],
    visibleColumns: [
      { key: 'employeeName', label: 'الموظف', origin: 'raw' },
      { key: 'department', label: 'القسم', origin: 'raw' },
      { key: 'team', label: 'الفريق', origin: 'raw' },
      { key: 'category', label: 'نوع الخصم', origin: 'raw' },
      { key: 'description', label: 'الوصف', origin: 'raw', width: 36 },
      { key: 'date', label: 'التاريخ', origin: 'raw' },
      { key: 'month', label: 'الفترة', origin: 'raw' },
      { key: 'deductionDays', label: 'أيام الخصم', origin: 'raw', source: 'quality-deductions' },
      { key: 'monetaryAmount', label: 'المبلغ المالي (اختياري)', origin: 'raw', source: 'quality-deductions' },
      { key: 'status', label: 'حالة الاعتماد', origin: 'raw' },
      { key: 'evidence', label: 'الدليل / الرابط', origin: 'raw', width: 28 },
      // §TECHNICAL-IDENTIFIERS — the CAPA reference prints as a
      // readable "linked" label, never the raw database id (Part 6).
      { key: 'relatedCapaId', label: 'إجراء تصحيحي مرتبط', origin: 'raw', present: 'link-ref' },
    ],
    availableMetrics: [
      { metricId: 'deductionCount', label: 'عدد الخصومات', origin: 'raw', unit: 'count' },
      { metricId: 'totalDeductionDays', label: 'إجمالي أيام الخصم', origin: 'raw', source: 'quality-deductions', unit: 'days' },
      { metricId: 'totalMonetaryAmount', label: 'إجمالي المبلغ المالي', origin: 'raw', source: 'quality-deductions', unit: 'EGP' },
    ],
    exportFormats: ['view', 'print', 'excel'],
    dataMode: 'live',
  },
  run: async (ctx) => {
    const result = await runQualityDeductionsReport(ctx.resolved, ctx.population);
    return result as unknown as ReportRunnerResult<Record<string, unknown>>;
  },
};

/**
 * §24/§25 FOLLOW-UPS REPORTS — deterministic reporting over the
 * canonical followUps store via the canonical metric predicates.
 * Filters: employee / team / department / month / date-range /
 * type / status / name-search. NO AI: patterns are arithmetic.
 */
const FOLLOW_UPS_FILTERS: ReportFilterSpec[] = [
  { key: 'fromDate', label: 'من تاريخ', control: 'date' },
  { key: 'toDate', label: 'إلى تاريخ', control: 'date' },
  { key: 'monthKey', label: 'الشهر', control: 'month-select' },
  { key: 'employeeId', label: 'الموظف', control: 'employee-single' },
  { key: 'employeeIds', label: 'اختيار الموظفين', control: 'employee-multi' },
  { key: 'employeeScope', label: 'نطاق الموظفين', control: 'employee-scope' },
  { key: 'search', label: 'بحث باسم الموظف', control: 'text' },
  { key: 'department', label: 'القسم', control: 'department' },
  { key: 'team', label: 'الفريق', control: 'team' },
  {
    key: 'type', label: 'نوع المتابعة', control: 'select',
    options: [
      { value: 'quality', label: 'جودة' },
      { value: 'behavior', label: 'سلوك' },
      { value: 'attendance', label: 'حضور' },
      { value: 'productivity', label: 'إنتاجية' },
      { value: 'training', label: 'تدريب' },
      { value: 'coaching', label: 'توجيه' },
      { value: 'complaint', label: 'شكوى' },
      { value: 'positive', label: 'إيجابي' },
      { value: 'improvement', label: 'تحسين' },
      { value: 'other', label: 'أخرى' },
    ],
  },
  {
    key: 'status', label: 'الحالة', control: 'select',
    options: [
      { value: 'open', label: 'مفتوحة' },
      { value: 'under_review', label: 'قيد المراجعة' },
      { value: 'under_follow_up', label: 'قيد المتابعة' },
      { value: 'resolved', label: 'تم الحل' },
      { value: 'closed', label: 'مغلقة' },
      { value: 'cancelled', label: 'ملغاة' },
    ],
  },
];

export const FOLLOW_UPS_REPORT: RegisteredReport<Record<string, unknown>> = {
  definition: {
    reportId: 'follow-ups',
    name: 'تقرير المتابعات التحليلي — تفصيلي',
    description: 'السجل التحليلي التفصيلي: كل متابعة في بطاقة مستقلة — وصف المشكلة والملاحظات المسجلة ومدة الحل وسياق مخاطر الموظف ضمن نطاق التقرير',
    domain: 'follow-ups',
    reportType: 'operational',
    enabled: true,
    permission: { pageId: 'followUps', action: 'view', allowedEmployeeScopeModes: ['single', 'multiple', 'all'] },
    timeMechanism: 'both',
    allowedScopes: ['selected_month', 'current_month', 'previous_month', 'last_3_months', 'last_6_months', 'current_year', 'custom_range'],
    allowedFilters: FOLLOW_UPS_FILTERS,
    visibleColumns: [
      { key: 'date', label: 'التاريخ', origin: 'raw' },
      { key: 'employeeName', label: 'الموظف', origin: 'raw' },
      { key: 'department', label: 'القسم', origin: 'raw' },
      { key: 'type', label: 'فئة المشكلة', origin: 'raw' },
      { key: 'team', label: 'الفريق', origin: 'raw' },
      // §RECORD-PRESENTATION (Part 5.1 / 9.2) — subject, description,
      // notes, root cause, corrective action, outcome, status and
      // evidence are SEPARATE columns. None duplicates another; raw
      // keys (typeKey/priorityKey/statusKey) are never printed.
      { key: 'subject', label: 'الموضوع', origin: 'raw', width: 24 },
      { key: 'description', label: 'وصف المشكلة', origin: 'raw', width: 36 },
      { key: 'positiveNotes', label: 'الإيجابيات', origin: 'raw', width: 24 },
      { key: 'negativeNotes', label: 'الملاحظات', origin: 'raw', width: 28 },
      { key: 'rootCause', label: 'السبب الجذري', origin: 'raw', width: 24 },
      { key: 'correctiveAction', label: 'الإجراء التصحيحي', origin: 'raw', width: 28 },
      { key: 'outcome', label: 'النتيجة', origin: 'raw' },
      // §REPORT-FIELDS (prior decision, test-pinned) — status stays an
      // internal field (statusKey/statusLabel) and is NOT a printed
      // column of this report; the outcome column carries the result.
      { key: 'priority', label: 'الأولوية', origin: 'raw' },
      { key: 'resolutionLabel', label: 'مدة الحل', origin: 'raw' },
      // §EVIDENCE-SEPARATION (Part 5.2) — a DEDICATED evidence column;
      // the printable text carries every item, never mixed into notes.
      { key: 'evidence', label: 'الأدلة المرفقة', origin: 'raw', width: 28 },
      { key: 'riskScore', label: 'مخاطر المتابعات', origin: 'canonical', source: 'risk-engine' },
      { key: 'riskLevel', label: 'مستوى المخاطر', origin: 'canonical', source: 'risk-engine' },
    ],
    availableMetrics: [
      { metricId: 'totalCount', label: 'إجمالي المتابعات', origin: 'raw', source: 'followUps', unit: 'count' },
      { metricId: 'openCount', label: 'المتابعات المفتوحة', origin: 'canonical', source: 'followUps', unit: 'count' },
      { metricId: 'closedCount', label: 'المتابعات المحلولة/المغلقة', origin: 'raw', source: 'followUps', unit: 'count' },
      { metricId: 'overdueCount', label: 'متابعات متأخرة', origin: 'raw', source: 'followUps', unit: 'count' },
      { metricId: 'completionRate', label: 'معدل إتمام المتابعات %', origin: 'raw', source: 'followUps', unit: 'percent' },
      { metricId: 'employees', label: 'الموظفون المشمولون', origin: 'raw', source: 'followUps', unit: 'count' },
      { metricId: 'departments', label: 'الأقسام الممثلة', origin: 'raw', source: 'followUps', unit: 'count' },
      { metricId: 'categories', label: 'فئات المشكلات', origin: 'raw', source: 'followUps', unit: 'count' },
      { metricId: 'measurableResolutions', label: 'حالات قابلة لقياس الحل', origin: 'raw', source: 'followUps', unit: 'count' },
      { metricId: 'unmeasuredCount', label: 'حالات غير قابلة للقياس', origin: 'raw', source: 'followUps', unit: 'count' },
      { metricId: 'measurableResolutionPct', label: 'نسبة القابلية للقياس %', origin: 'raw', source: 'followUps', unit: 'percent' },
      { metricId: 'avgResolutionDays', label: 'متوسط مدة الحل (يوم)', origin: 'canonical', source: 'closedAt-createdAt', unit: 'days' },
    ],
    exportFormats: ['view', 'print', 'excel'],
    dataMode: 'live',
  },
  run: async (ctx) => {
    const result = await runFollowUpsReport(ctx.resolved, ctx.population);
    return result as unknown as ReportRunnerResult<Record<string, unknown>>;
  },
};

export const FOLLOW_UPS_EMPLOYEE_REPORT: RegisteredReport<Record<string, unknown>> = {
  definition: {
    reportId: 'follow-ups-employee',
    name: 'تقرير متابعات الموظفين — تحليلي مجمّع',
    description: 'تحليل إداري مجمّع: سجل واحد لكل موظف — عدد السجلات وأبرز فئات المشكلات ومؤشرات التكرار ومدة الحل ودرجة المخاطر (المحرك القانوني، نطاق التقرير)، مع لوحة تنفيذية وباريتو الفئات وتوزيع الأقسام وأولويات التحسين',
    domain: 'follow-ups',
    reportType: 'operational',
    enabled: true,
    permission: { pageId: 'followUps', action: 'view', allowedEmployeeScopeModes: ['single', 'multiple', 'all'] },
    timeMechanism: 'both',
    allowedScopes: ['selected_month', 'current_month', 'previous_month', 'last_3_months', 'last_6_months', 'current_year', 'custom_range'],
    allowedFilters: FOLLOW_UPS_FILTERS,
    visibleColumns: [
      { key: 'employeeName', label: 'الموظف', origin: 'raw' },
      { key: 'department', label: 'القسم', origin: 'raw' },
      { key: 'team', label: 'الفريق', origin: 'raw' },
      { key: 'followUpCount', label: 'عدد السجلات', origin: 'raw' },
      { key: 'mainCategories', label: 'أبرز فئات المشكلات', origin: 'raw', width: 28 },
      { key: 'repeatedIssues', label: 'أنماط متكررة', origin: 'raw' },
      { key: 'measurableResolutions', label: 'حالات مقيسة الحل', origin: 'raw' },
      { key: 'avgResolutionDays', label: 'متوسط الحل (يوم)', origin: 'canonical', source: 'closedAt-createdAt' },
      { key: 'riskScore', label: 'مخاطر المتابعات', origin: 'canonical', source: 'risk-engine' },
      { key: 'riskLevel', label: 'مستوى المخاطر', origin: 'canonical', source: 'risk-engine' },
    ],
    availableMetrics: [
      { metricId: 'employees', label: 'الموظفون المشمولون', origin: 'raw', unit: 'count' },
      { metricId: 'totalCount', label: 'إجمالي المتابعات', origin: 'raw', source: 'followUps', unit: 'count' },
      { metricId: 'departments', label: 'الأقسام الممثلة', origin: 'raw', source: 'followUps', unit: 'count' },
      { metricId: 'categories', label: 'فئات المشكلات', origin: 'raw', source: 'followUps', unit: 'count' },
      { metricId: 'measurableResolutions', label: 'حالات قابلة لقياس الحل', origin: 'raw', source: 'followUps', unit: 'count' },
      { metricId: 'avgResolutionDays', label: 'متوسط مدة الحل (يوم)', origin: 'canonical', source: 'closedAt-createdAt', unit: 'days' },
    ],
    exportFormats: ['view', 'print', 'excel'],
    dataMode: 'live',
  },
  run: async (ctx) => {
    const result = await runFollowUpsEmployeeReport(ctx.resolved, ctx.population);
    return result as unknown as ReportRunnerResult<Record<string, unknown>>;
  },
};

// ─────────────────────────────────────────────────────────────
//  KPI Reporting Layer (Phase 2) — Monthly / MTD / Historical
//
//  Three logically separated reports over ONE shared runner core
//  (runKpiReport) that consumes the kpi-reporting layer verbatim —
//  no KPI value is computed here. Excel export flows through the
//  existing definition-driven buildReportExcel; the exported rows
//  are the SAME verified rows shown on screen (spec §22).
// ─────────────────────────────────────────────────────────────

const KPI_REPORT_COLUMNS: ReportColumnSpec[] = [
  { key: 'employeeName', label: 'الموظف', origin: 'raw' },
  { key: 'employeeCode', label: 'الرقم الوظيفي', origin: 'raw' },
  { key: 'department', label: 'القسم', origin: 'raw' },
  { key: 'team', label: 'الفريق', origin: 'raw' },
  { key: 'qualityRawScore', label: 'درجة الجودة (خام) %', origin: 'canonical', source: 'quality' },
  { key: 'qualityWeight', label: 'وزن الجودة %', origin: 'canonical', source: 'kpi-scheme' },
  { key: 'qualityContribution', label: 'مساهمة الجودة', origin: 'canonical', source: 'final-kpi' },
  { key: 'qualityStatus', label: 'حالة الجودة', origin: 'canonical', source: 'quality', localize: 'system' },
  { key: 'overallKpiStatus', label: 'حالة KPI الإجمالية', origin: 'canonical', source: 'final-kpi', localize: 'system' },
  { key: 'kpiStatus', label: 'حالة التقرير', origin: 'canonical', source: 'final-kpi', localize: 'system' },
  { key: 'valueBasis', label: 'أساس القيمة', origin: 'raw', localize: 'system' },
  // §TECHNICAL-IDENTIFIERS — booleans print as نعم/لا, the scheme
  // version as a business label; never `true`/`false`/a bare number.
  { key: 'finalized', label: 'مجمّد', origin: 'raw', present: 'boolean' },
  { key: 'schemeName', label: 'مخطط KPI', origin: 'raw' },
  { key: 'schemeVersion', label: 'إصدار المخطط', origin: 'raw', present: 'scheme-version' },
  { key: 'archived', label: 'مؤرشف (أهلية تاريخية)', origin: 'raw', present: 'boolean' },
];

const KPI_REPORT_METRICS: ReportMetricSpec[] = [
  { metricId: 'eligibleEmployees', label: 'الموظفون المؤهلون', origin: 'canonical', source: 'final-kpi', unit: 'count' },
  { metricId: 'availableKpi', label: 'KPI متاح', origin: 'canonical', source: 'final-kpi', unit: 'count' },
  { metricId: 'pendingKpi', label: 'KPI معلّق', origin: 'canonical', source: 'final-kpi', unit: 'count' },
  { metricId: 'incompleteKpi', label: 'KPI غير مكتمل', origin: 'canonical', source: 'final-kpi', unit: 'count' },
  { metricId: 'finalizedKpi', label: 'KPI مجمّد', origin: 'canonical', source: 'final-kpi', unit: 'count' },
  { metricId: 'zeroKpi', label: 'KPI صفر', origin: 'canonical', source: 'quality', unit: 'count' },
  { metricId: 'avgQualityScore', label: 'متوسط درجة الجودة', origin: 'canonical', source: 'quality', unit: 'percent' },
  { metricId: 'avgQualityContribution', label: 'متوسط مساهمة الجودة', origin: 'canonical', source: 'final-kpi', unit: 'points' },
  { metricId: 'highestQualityScore', label: 'أعلى درجة', origin: 'canonical', source: 'quality', unit: 'percent' },
  { metricId: 'lowestQualityScore', label: 'أدنى درجة', origin: 'canonical', source: 'quality', unit: 'percent' },
];

const KPI_REPORT_FILTERS: ReportFilterSpec[] = [
  { key: 'monthKey', label: 'الشهر', control: 'month-select' },
  { key: 'employeeId', label: 'الموظف', control: 'employee-single' },
  { key: 'employeeIds', label: 'الموظفون', control: 'employee-multi' },
  { key: 'employeeScope', label: 'نطاق الموظفين', control: 'employee-scope' },
  { key: 'department', label: 'القسم', control: 'department' },
  {
    key: 'status',
    label: 'الحالة',
    control: 'select',
    // §TECHNICAL-IDENTIFIERS — the option VALUE is the engine's status
    // key (never shown); the LABEL is the business wording (Part 6).
    options: [
      { value: 'AVAILABLE', label: 'متاح' },
      { value: 'PENDING', label: 'معلّق' },
      { value: 'INCOMPLETE', label: 'غير مكتمل' },
      { value: 'ZERO', label: 'صفر' },
      { value: 'FINALIZED', label: 'مجمّد' },
      { value: 'NOT_ELIGIBLE', label: 'غير مؤهل' },
      { value: 'NO_SCHEME', label: 'لا يوجد مخطط' },
    ],
  },
  { key: 'minScore', label: 'أدنى درجة خام', control: 'text' },
  { key: 'maxScore', label: 'أعلى درجة خام', control: 'text' },
];

const KPI_PERMISSION = {
  // The dedicated KPI reporting page key (existing permission system —
  // no parallel permission mechanism, spec §24).
  pageId: 'kpiReports',
  action: 'view' as const,
  allowedEmployeeScopeModes: ['single', 'multiple', 'all'] as const,
};

const KPI_MONTHLY_REPORT: RegisteredReport = {
  definition: {
    reportId: 'kpi-monthly',
    name: 'تقرير KPI الشهري (الجودة)',
    description: 'الدرجة الخام ووزن الجودة ومساهمتها لكل موظف مؤهل خلال شهر محدد — قيم مجمّدة للأشهر المغلقة وحية للشهر الحالي',
    domain: 'quality',
    reportType: 'performance',
    enabled: true,
    permission: KPI_PERMISSION,
    timeMechanism: 'month-scope',
    allowedScopes: ['selected_month', 'current_month', 'previous_month'],
    allowedFilters: KPI_REPORT_FILTERS,
    visibleColumns: KPI_REPORT_COLUMNS,
    availableMetrics: KPI_REPORT_METRICS,
    exportFormats: ['view', 'print', 'excel'],
    dataMode: 'hybrid',
  },
  run: async (ctx) => {
    const result = await runKpiReport(ctx.resolved, { kind: 'MONTHLY', population: ctx.population });
    return result as unknown as ReportRunnerResult<Record<string, unknown>>;
  },
};

const KPI_MTD_REPORT: RegisteredReport = {
  definition: {
    reportId: 'kpi-mtd',
    name: 'تقرير KPI حتى تاريخه (MTD)',
    description: 'حساب الجودة حتى تاريخه (Month-To-Date) من بيانات الجودة الحية بقواعد الحساب الحالية — لا يُعرض كنهائي ما لم يُغلق الشهر',
    domain: 'quality',
    reportType: 'performance',
    enabled: true,
    permission: KPI_PERMISSION,
    timeMechanism: 'month-scope',
    allowedScopes: ['current_month', 'selected_month'],
    allowedFilters: KPI_REPORT_FILTERS,
    visibleColumns: KPI_REPORT_COLUMNS,
    availableMetrics: KPI_REPORT_METRICS,
    exportFormats: ['view', 'print', 'excel'],
    dataMode: 'live',
  },
  run: async (ctx) => {
    const result = await runKpiReport(ctx.resolved, { kind: 'MTD', population: ctx.population });
    return result as unknown as ReportRunnerResult<Record<string, unknown>>;
  },
};

const KPI_HISTORICAL_REPORT: RegisteredReport = {
  definition: {
    reportId: 'kpi-historical',
    name: 'تقرير KPI التاريخي (الجودة)',
    description: 'نتائج الأشهر المغلقة من اللقطات المجمّدة حرفيًا — مع هوية المخطط والإصدار ووزن الجودة المجمّد لأغراض التدقيق',
    domain: 'quality',
    reportType: 'performance',
    enabled: true,
    permission: KPI_PERMISSION,
    timeMechanism: 'month-scope',
    allowedScopes: ['selected_month', 'previous_month'],
    allowedFilters: KPI_REPORT_FILTERS,
    visibleColumns: KPI_REPORT_COLUMNS,
    availableMetrics: KPI_REPORT_METRICS,
    exportFormats: ['view', 'print', 'excel'],
    dataMode: 'snapshot',
  },
  run: async (ctx) => {
    const result = await runKpiReport(ctx.resolved, { kind: 'HISTORICAL', population: ctx.population });
    return result as unknown as ReportRunnerResult<Record<string, unknown>>;
  },
};

/**
 * §11 Quality Deductions — EMPLOYEE-GROUPED variant. ONE row per
 * employee (count · totals · chronological multi-line reasons cell)
 * with the deductions nested for on-screen expansion. Reads the SAME
 * verified flat rows as quality-deductions (one data path).
 */
export const QUALITY_DEDUCTIONS_GROUPED_REPORT: RegisteredReport<Record<string, unknown>> = {
  definition: {
    reportId: 'quality-deductions-grouped',
    name: 'تقرير خصومات الجودة — مجمّع حسب الموظف',
    description: 'صف واحد لكل موظف: عدد الخصومات وإجمالي الأيام والمبلغ مع تفاصيل الخصومات مرتبة زمنياً داخل الصف',
    domain: 'quality-deductions',
    reportType: 'operational',
    enabled: true,
    permission: {
      pageId: 'reports',
      action: 'view',
      allowedEmployeeScopeModes: ['single', 'multiple', 'all'],
    },
    timeMechanism: 'both',
    allowedScopes: ['selected_month', 'current_month', 'previous_month', 'last_3_months', 'last_6_months', 'current_year', 'custom_range'],
    allowedFilters: QUALITY_DEDUCTIONS_REPORT.definition.allowedFilters,
    visibleColumns: [
      { key: 'employeeName', label: 'الموظف', origin: 'raw' },
      { key: 'department', label: 'القسم', origin: 'raw' },
      { key: 'team', label: 'الفريق', origin: 'raw' },
      { key: 'deductionCount', label: 'عدد الخصومات', origin: 'raw' },
      { key: 'totalDeductionDays', label: 'إجمالي أيام الخصم', origin: 'raw' },
      { key: 'totalMonetaryAmount', label: 'إجمالي المبلغ (ج.م)', origin: 'raw' },
      { key: 'reasons', label: 'تفاصيل الخصومات', origin: 'raw', width: 60 },
    ],
    availableMetrics: [
      { metricId: 'employees', label: 'عدد الموظفين', origin: 'raw', unit: 'count' },
      { metricId: 'deductionCount', label: 'عدد الخصومات', origin: 'raw', unit: 'count' },
      { metricId: 'totalDeductionDays', label: 'إجمالي أيام الخصم', origin: 'raw', unit: 'days' },
      { metricId: 'totalMonetaryAmount', label: 'إجمالي المبلغ المالي', origin: 'raw', unit: 'EGP' },
    ],
    exportFormats: ['view', 'print', 'excel'],
    dataMode: 'live',
  },
  run: async (ctx) => {
    const flat = await runQualityDeductionsReport(ctx.resolved, ctx.population);
    const groups = groupQualityDeductionsByEmployee(
      flat.rows as unknown as Parameters<typeof groupQualityDeductionsByEmployee>[0],
    );
    return {
      rows: groups as unknown as Record<string, unknown>[],
      summary: {
        employees: groups.length,
        deductionCount: flat.summary.deductionCount,
        totalDeductionDays: flat.summary.totalDeductionDays,
        totalMonetaryAmount: flat.summary.totalMonetaryAmount,
      },
      hasData: groups.length > 0,
      dataMode: flat.dataMode,
    } as unknown as ReportRunnerResult<Record<string, unknown>>;
  },
};

/**
 * §10 MASTER EMPLOYEE REPORT — one row per employee with quality
 * scores, KPI point-deduction count/reasons (bulleted multi-line cell
 * with the real human-readable reasons) and the ACTUAL evidence
 * (URL/text). §SEPARATION: KPI points only — payroll quality
 * discounts live in the quality-deductions reports, never here.
 */
export const KPI_MASTER_EMPLOYEE_REPORT: RegisteredReport<Record<string, unknown>> = {
  definition: {
    reportId: 'kpi-master-employee',
    name: 'التقرير الشامل لكل الموظفين (KPI)',
    description: 'صف واحد لكل موظف: الدرجات والحالة وخصومات النقاط (KPI) وأسبابها الحقيقية مع الأدلة — خصومات الجودة المالية في تقريرها المستقل',
    domain: 'quality',
    reportType: 'comprehensive',
    enabled: true,
    permission: KPI_PERMISSION,
    timeMechanism: 'month-scope',
    allowedScopes: ['selected_month', 'current_month', 'previous_month'],
    allowedFilters: [
      { key: 'monthKey', label: 'الشهر', control: 'month-select' },
      { key: 'employeeId', label: 'الموظف', control: 'employee-single' },
      { key: 'employeeIds', label: 'اختيار الموظفين', control: 'employee-multi' },
      { key: 'employeeScope', label: 'نطاق الموظفين', control: 'employee-scope' },
      { key: 'department', label: 'القسم', control: 'department' },
      {
        key: 'includeArchived',
        label: 'تضمين المؤرشفين',
        control: 'select',
        options: [
          { value: 'false', label: 'بدون المؤرشفين (افتراضي)' },
          { value: 'true', label: 'تضمين المؤرشفين' },
        ],
      },
    ],
    visibleColumns: [
      { key: 'employeeName', label: 'الموظف', origin: 'raw' },
      { key: 'employeeCode', label: 'الرقم الوظيفي', origin: 'raw' },
      { key: 'department', label: 'القسم', origin: 'raw' },
      { key: 'period', label: 'الفترة', origin: 'raw' },
      { key: 'qualityScore', label: 'درجة الجودة %', origin: 'canonical', source: 'quality' },
      { key: 'qualityWeight', label: 'وزن الجودة %', origin: 'canonical', source: 'kpi-scheme' },
      { key: 'qualityContribution', label: 'مساهمة الجودة', origin: 'canonical', source: 'final-kpi' },
      { key: 'weightedTotal', label: 'الإجمالي الموزون', origin: 'canonical', source: 'final-kpi' },
      { key: 'qualityStatus', label: 'حالة الجودة', origin: 'canonical', source: 'quality' },
      { key: 'kpiStatus', label: 'حالة التقرير', origin: 'canonical', source: 'final-kpi' },
      { key: 'deductionCount', label: 'عدد خصومات النقاط', origin: 'raw' },
      { key: 'pointsDeducted', label: 'النقاط المستقطعة', origin: 'raw' },
      { key: 'deductionReasons', label: 'أسباب خصم النقاط (KPI)', origin: 'raw', width: 60 },
      { key: 'evidenceRefs', label: 'الأدلة / الروابط', origin: 'raw', width: 28 },
      { key: 'summary', label: 'الملخص', origin: 'raw', width: 44 },
      { key: 'archived', label: 'مؤرشف', origin: 'raw', present: 'boolean' },
    ],
    availableMetrics: [
      { metricId: 'employees', label: 'عدد الموظفين', origin: 'raw', unit: 'count' },
      { metricId: 'withDeductions', label: 'موظفون بخصومات نقاط', origin: 'raw', unit: 'count' },
      { metricId: 'totalDeductions', label: 'إجمالي خصومات النقاط', origin: 'raw', unit: 'count' },
      { metricId: 'totalPointsDeducted', label: 'إجمالي النقاط المستقطعة', origin: 'raw', unit: 'points' },
      { metricId: 'avgQualityScore', label: 'متوسط درجة الجودة', origin: 'canonical', source: 'quality', unit: 'percent' },
    ],
    exportFormats: ['view', 'print', 'excel'],
    dataMode: 'hybrid',
  },
  run: async (ctx) => {
    const result = await runKpiMasterEmployeeReport(ctx.resolved, ctx.population);
    return result as unknown as ReportRunnerResult<Record<string, unknown>>;
  },
};

/**
 * §5.5 Phase 3 — FOLLOW-UPS MONITORING ACTIVITY report. One row per
 * monitoring actor (Quality-team creator, or the assigned responsible
 * person via the actorRole filter) with explicit ACTIVITY definitions:
 * volumes, closure rate, closure days, overdue, monitoring coverage.
 * Volume is NOT monitoring quality — the description says so and the
 * UI renders the basis banner. Internal employee quality monitoring
 * ONLY — never Sales customer follow-up.
 */
export const FOLLOW_UPS_MONITORING_REPORT: RegisteredReport<Record<string, unknown>> = {
  definition: {
    reportId: 'follow-ups-monitoring',
    name: 'تقرير نشاط الرصد — فريق الجودة',
    description: 'نشاط الرصد الداخلي لفريق الجودة: أحجام السجلات ومعدل الإغلاق وزمن الإغلاق والتغطية الرصدية لكل مُنشئ سجل أو مسؤول متابعة — مؤشرات نشاط لا مؤشرات جودة، وحجم السجلات ليس هدفاً بحد ذاته',
    domain: 'follow-ups',
    reportType: 'operational',
    enabled: true,
    permission: { pageId: 'followUps', action: 'view', allowedEmployeeScopeModes: ['single', 'multiple', 'all'] },
    timeMechanism: 'both',
    allowedScopes: ['selected_month', 'current_month', 'previous_month', 'last_3_months', 'last_6_months', 'current_year', 'custom_range'],
    allowedFilters: [
      ...FOLLOW_UPS_FILTERS,
      {
        key: 'actorRole', label: 'دور الطرف الراصد', control: 'select',
        options: [
          { value: 'creator', label: 'فريق الجودة (مُنشئ السجل)' },
          { value: 'responsible', label: 'مسؤول المتابعة' },
        ],
      },
    ],
    visibleColumns: [
      { key: 'actorName', label: 'الطرف الراصد', origin: 'raw' },
      { key: 'role', label: 'الدور', origin: 'raw' },
      { key: 'recordsCreated', label: 'عدد السجلات', origin: 'raw' },
      { key: 'distinctEmployees', label: 'موظفون تحت الرصد', origin: 'raw' },
      { key: 'activeRecords', label: 'سجلات نشطة', origin: 'raw' },
      { key: 'closedRecords', label: 'سجلات مغلقة', origin: 'raw' },
      { key: 'closureRate', label: 'معدل الإغلاق %', origin: 'raw' },
      { key: 'avgClosureDays', label: 'متوسط زمن الإغلاق (يوم)', origin: 'raw' },
      { key: 'overdueRecords', label: 'سجلات متأخرة', origin: 'raw' },
    ],
    availableMetrics: [
      { metricId: 'actors', label: 'عدد الأطراف الراصدة', origin: 'raw', unit: 'count' },
      { metricId: 'records', label: 'إجمالي سجلات الرصد', origin: 'raw', source: 'followUps', unit: 'count' },
      { metricId: 'closedRecords', label: 'سجلات مغلقة', origin: 'raw', source: 'followUps', unit: 'count' },
      { metricId: 'overdueRecords', label: 'سجلات متأخرة', origin: 'raw', source: 'followUps', unit: 'count' },
      { metricId: 'monitoredEmployees', label: 'موظفون تحت الرصد', origin: 'raw', unit: 'count' },
      { metricId: 'totalEmployees', label: 'إجمالي الموظفين (النطاق)', origin: 'raw', unit: 'count' },
      { metricId: 'coveragePercent', label: 'التغطية الرصدية %', origin: 'raw', unit: 'percent' },
      { metricId: 'recurringGroups', label: 'ملاحظات متكررة (مجموعات)', origin: 'raw', unit: 'count' },
    ],
    exportFormats: ['view', 'print', 'excel'],
    dataMode: 'live',
  },
  run: async (ctx) => {
    const result = await runFollowUpsMonitoringReport(ctx.resolved, ctx.population);
    return result as unknown as ReportRunnerResult<Record<string, unknown>>;
  },
};

/**
 * §4.6 Phase 3 — EMPLOYEE PERFORMANCE HISTORY report. One row per
 * period bucket (month/quarter/half-year/year) for ONE employee:
 * canonical KPI (frozen-first), canonical risk (month-attributed),
 * quality-monitoring counts, observations, deductions, attendance
 * context, and per-bucket data coverage. Historical coverage and
 * missing data are explicit — never fabricated, never zero-filled.
 */
export const EMPLOYEE_PERFORMANCE_HISTORY_REPORT: RegisteredReport<Record<string, unknown>> = {
  definition: {
    reportId: 'employee-performance-history',
    name: 'التقرير التاريخي الشامل لأداء الموظف',
    description: 'صف لكل فترة (شهري/ربع/نصف سنوي/سنوي): نتيجة KPI القانونية وأساسها، درجة الخطر القانونية، نشاط الرصد والملاحظات والخصومات والحضور، مع تغطية البيانات لكل فترة — التاريخ الكامل المتاح للموظف',
    domain: 'comprehensive',
    reportType: 'comprehensive',
    enabled: true,
    permission: { pageId: 'employee360', action: 'view', allowedEmployeeScopeModes: ['single'] },
    timeMechanism: 'month-scope',
    allowedScopes: ['last_3_months', 'last_6_months', 'current_year', 'career'],
    allowedFilters: [
      { key: 'employeeId', label: 'الموظف', control: 'employee-single' },
      {
        key: 'granularity', label: 'تفصيل الفترات', control: 'select',
        options: [
          { value: 'month', label: 'شهري' },
          { value: 'quarter', label: 'ربع سنوي' },
          { value: 'half', label: 'نصف سنوي' },
          { value: 'annual', label: 'سنوي' },
        ],
      },
      {
        key: 'includeTimeline', label: 'تضمين تفاصيل السجلات', control: 'select',
        options: [
          { value: 'false', label: 'بدون تفاصيل السجلات (افتراضي)' },
          { value: 'true', label: 'مع تفاصيل السجلات' },
        ],
      },
    ],
    visibleColumns: [
      { key: 'bucket', label: 'الفترة', origin: 'raw' },
      { key: 'employeeName', label: 'الموظف', origin: 'raw' },
      { key: 'department', label: 'القسم', origin: 'raw' },
      { key: 'kpiScore', label: 'درجة KPI', origin: 'canonical', source: 'final-kpi' },
      { key: 'kpiBasis', label: 'أساس القيمة', origin: 'canonical', source: 'final-kpi', localize: 'system' },
      { key: 'riskScore', label: 'درجة الخطر', origin: 'canonical', source: 'risk' },
      { key: 'riskLevel', label: 'مستوى الخطر', origin: 'canonical', source: 'risk', localize: 'system' },
      // risk-v2 (docs/RISK-METHODOLOGY.md §11) — the canonical frame assessment
      // beside the legacy aggregates: مؤشر الخطر (a matrix position, never
      // averaged), تصنيف الخطر and حالة التقييم.
      { key: 'riskIndex', label: 'مؤشر الخطر', origin: 'canonical', source: 'risk' },
      { key: 'riskClassification', label: 'تصنيف الخطر', origin: 'canonical', source: 'risk' },
      { key: 'riskStatus', label: 'حالة التقييم', origin: 'canonical', source: 'risk' },
      { key: 'followUpsCount', label: 'سجلات الرصد', origin: 'raw' },
      { key: 'observationsCount', label: 'ملاحظات الجودة', origin: 'raw' },
      { key: 'deductionsCount', label: 'خصومات الجودة', origin: 'raw' },
      { key: 'attendanceDays', label: 'أيام خصم الحضور', origin: 'canonical', source: 'attendance' },
      { key: 'capaCount', label: 'حالات كابا', origin: 'raw' },
      { key: 'coverage', label: 'تغطية الفترة', origin: 'raw' },
    ],
    availableMetrics: [
      { metricId: 'buckets', label: 'عدد الفترات', origin: 'raw', unit: 'count' },
      { metricId: 'bucketsWithData', label: 'فترات ببيانات', origin: 'raw', unit: 'count' },
      { metricId: 'firstRecordedMonth', label: 'أول شهر مسجل', origin: 'raw' },
      { metricId: 'totalMonitoringRecords', label: 'إجمالي سجلات الرصد', origin: 'raw', source: 'followUps', unit: 'count' },
    ],
    exportFormats: ['view', 'print', 'excel'],
    dataMode: 'hybrid',
  },
  run: async (ctx) => {
    const result = await runEmployeePerformanceHistoryReport(ctx.resolved, ctx.population);
    return result as unknown as ReportRunnerResult<Record<string, unknown>>;
  },
};

/** The registry. Future reports append here — nothing else changes. */
const REGISTRY: RegisteredReport[] = [
  QUALITY_DEDUCTIONS_REPORT as RegisteredReport,
  QUALITY_DEDUCTIONS_GROUPED_REPORT as RegisteredReport,
  FOLLOW_UPS_REPORT as RegisteredReport,
  FOLLOW_UPS_EMPLOYEE_REPORT as RegisteredReport,
  FOLLOW_UPS_MONITORING_REPORT as RegisteredReport,
  KPI_MONTHLY_REPORT as RegisteredReport,
  KPI_MTD_REPORT as RegisteredReport,
  KPI_HISTORICAL_REPORT as RegisteredReport,
  KPI_MASTER_EMPLOYEE_REPORT as RegisteredReport,
  EMPLOYEE_PERFORMANCE_HISTORY_REPORT as RegisteredReport,
];

// ─────────────────────────────────────────────────────────────
//  Resolution
// ─────────────────────────────────────────────────────────────

/** All registered definitions (catalog listing; runners stripped). */
export function listReportDefinitions(): ReportDefinition[] {
  return REGISTRY.map((r) => r.definition);
}

/** Look up a registered report. Disabled/unknown → null. */
export function getRegisteredReport(reportId: string): RegisteredReport | null {
  const found = REGISTRY.find((r) => r.definition.reportId === reportId);
  if (!found || !found.definition.enabled) return null;
  return found;
}

/** Definition-only lookup (catalog consumers). */
export function getReportDefinition(reportId: string): ReportDefinition | null {
  return getRegisteredReport(reportId)?.definition ?? null;
}

// ─────────────────────────────────────────────────────────────
//  Structural validation (focused-test target)
// ─────────────────────────────────────────────────────────────

/**
 * Validate a report definition against the contract invariants.
 * Returns the first violation as an Arabic-free machine message, or
 * null when valid. Used by tests to pin the contract and by the
 * registry to fail fast on developer mistakes.
 */
export function validateReportDefinition(def: ReportDefinition): string | null {
  if (!def.reportId || typeof def.reportId !== 'string') return 'reportId required';
  if (!def.name) return 'name required';
  if (!def.permission?.pageId) return 'permission.pageId required';
  if (!['operational', 'performance', 'comprehensive'].includes(def.reportType)) {
    return `invalid reportType: ${String(def.reportType)}`;
  }
  if (!['live', 'snapshot', 'hybrid'].includes(def.dataMode)) {
    return `invalid dataMode: ${String(def.dataMode)}`;
  }
  if (!['date-range', 'month-scope', 'both'].includes(def.timeMechanism)) {
    return `invalid timeMechanism: ${String(def.timeMechanism)}`;
  }
  if (def.timeMechanism !== 'date-range' && (!def.allowedScopes || def.allowedScopes.length === 0)) {
    return 'month-capable reports must declare allowedScopes';
  }
  if (!def.exportFormats.includes('view')) return 'view must be an export format';
  const filterKeys = new Set(def.allowedFilters.map((f) => f.key as string));
  if (def.timeMechanism === 'date-range' && (!filterKeys.has('fromDate') || !filterKeys.has('toDate'))) {
    return 'date-range reports must expose fromDate/toDate filters';
  }
  if (def.timeMechanism === 'both' && !filterKeys.has('monthKey')) {
    return 'both-mechanism reports must expose monthKey';
  }
  for (const col of def.visibleColumns) {
    if (col.origin === 'canonical' && !col.source) {
      return `canonical column missing source: ${col.key}`;
    }
  }
  for (const metric of def.availableMetrics) {
    if (metric.origin === 'canonical' && !metric.source) {
      return `canonical metric missing source: ${metric.metricId}`;
    }
  }
  // §METRIC-DEFINITIONS — every declared metric must resolve to ONE
  // authoritative definition (central table or inline). A metric with
  // no definition anywhere is a contract violation: two reports could
  // then present the same id with different meanings.
  for (const metric of def.availableMetrics) {
    if (!hasMetricDefinition(metric)) {
      return `metric missing authoritative definition: ${metric.metricId} (${def.reportId})`;
    }
  }
  return null;
}

/** Validate every registered definition (used by the test suite). */
export function validateRegistry(): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const r of REGISTRY) {
    const err = validateReportDefinition(r.definition);
    if (err) errors.push(`${r.definition.reportId}: ${err}`);
    if (seen.has(r.definition.reportId)) errors.push(`duplicate reportId: ${r.definition.reportId}`);
    seen.add(r.definition.reportId);
  }
  return errors;
}

// ─────────────────────────────────────────────────────────────
//  Permission-aware visibility (spec §8)
// ─────────────────────────────────────────────────────────────

/**
 * Permission checker shape — matches what both the client
 * (usePermissions.getPermission) and server (PermissionsMap) can
 * supply without importing React or Next here.
 */
export interface ReportPermissionChecker {
  isAdmin: boolean;
  /** Effective PagePermission for a page permission key. */
  getPermission: (pageId: string) => { level: string; actions?: Record<string, boolean> };
}

/**
 * Whether a user may SEE a report in a catalog. Mirrors the
 * server-side action semantics of verifyPermission: 'view'/no-action
 * → level !== 'none'. Frontend visibility is a UX concern ONLY —
 * the API route independently enforces the same rule server-side.
 */
export function canSeeReport(def: ReportDefinition, checker: ReportPermissionChecker): boolean {
  if (!def.enabled) return false;
  if (checker.isAdmin) return true;
  const perm = checker.getPermission(def.permission.pageId);
  return perm.level !== 'none';
}

/**
 * Whether a user may EXPORT a report (excel action gated by the
 * existing 'export' ActionKey on the report's page).
 */
export function canExportReport(def: ReportDefinition, checker: ReportPermissionChecker): boolean {
  if (!def.exportFormats.includes('excel')) return false;
  if (!canSeeReport(def, checker)) return false;
  if (checker.isAdmin) return true;
  const perm = checker.getPermission(def.permission.pageId);
  if (perm.level !== 'edit') return false;
  return perm.actions?.export === true;
}

/** Definitions visible to a user (permission-filtered catalog). */
export function listVisibleReports(checker: ReportPermissionChecker): ReportDefinition[] {
  return listReportDefinitions().filter((d) => canSeeReport(d, checker));
}
