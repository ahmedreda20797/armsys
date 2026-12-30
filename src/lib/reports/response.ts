// ══════════════════════════════════════════════════════════════
//  Report Response Envelope Builder (Milestone 8 — spec §22)
//
//  Pure assembly of the predictable ReportRunResponse structure:
//    metadata / period / filters / rows / summary / metrics /
//    generatedAt / dataMode / source / scope+permission echo.
//
//  One builder = one contract. Every registered report returns
//  through this function so consumers (UI, export, tests) can rely
//  on the shape without per-report glue.
// ══════════════════════════════════════════════════════════════

import type { ResolvedReportRequest } from './scope';
import { applyMetricAvailability, resolveMetricDefinition } from './metric-definitions';
import type {
  ReportDataModeInfo,
  ReportDefinition,
  ReportRunRequest,
  ReportRunResponse,
  ReportScopeInfo,
  ReportRunnerResult,
} from './types';

/**
 * Build the unified response envelope from a runner result.
 *
 * `summary` is intersected with the definition's declared
 * availableMetrics: a runner may never smuggle undeclared (or KPI-
 * valued) metrics into a report payload — the definition is the
 * contract.
 *
 * §METRIC-DEFINITIONS — a declared metric the runner could not
 * honestly compute is emitted as an explicit `null` with its
 * availability state (never dropped silently, never a bare 0). Every
 * declared metric also ships its authoritative definition so screen,
 * print and Excel explain it identically.
 */
export function buildReportRunResponse<TRow>(
  definition: ReportDefinition,
  request: ReportRunRequest,
  resolved: ResolvedReportRequest,
  runnerResult: ReportRunnerResult<TRow>,
  actor: { userId: string; role: string },
  options: { locale?: 'ar' | 'en' } = {},
): ReportRunResponse<TRow> {
  const declaredMetrics = new Set(definition.availableMetrics.map((m) => m.metricId));
  // Keep ONLY declared, finite values — the availability pass then
  // decides which of them is an honest null.
  const declaredSummary: Record<string, number> = {};
  for (const [metricId, value] of Object.entries(runnerResult.summary ?? {})) {
    if (declaredMetrics.has(metricId) && typeof value === 'number' && Number.isFinite(value)) {
      declaredSummary[metricId] = value;
    }
  }
  const { summary, metricAvailability } = applyMetricAvailability(declaredSummary, runnerResult.metricAvailability);

  // §METRIC-DEFINITIONS — one definition per declared metric.
  const locale = options.locale ?? 'ar';
  const metricDefinitions: ReportRunResponse<TRow>['metricDefinitions'] = {};
  for (const metric of definition.availableMetrics) {
    metricDefinitions[metric.metricId] = resolveMetricDefinition(metric, locale);
  }

  // §REPORT-IDENTITY — the runner may describe the subject it
  // actually computed over (e.g. the single employee's org context);
  // the route's resolved scope identity is the default.
  const scope: ReportScopeInfo = {
    employeeScope: resolved.employeeScope,
    department: resolved.department,
    grantedBy: {
      pageId: definition.permission.pageId,
      action: definition.permission.action ?? 'view',
    },
    // §4C/§6 — the resolved population summary rides with every
    // execution: the print header and the pre-print summary show the
    // SAME numbers the rows were computed over.
    ...(runnerResult.population ? { population: { ...runnerResult.population } } : {}),
    ...(runnerResult.identity ? { identity: runnerResult.identity } : {}),
  };

  return {
    meta: {
      reportId: definition.reportId,
      name: definition.name,
      domain: definition.domain,
      reportType: definition.reportType,
      period: runnerResult.dataMode.scopeLabel ?? resolved.period.label,
      monthKeys: resolved.period.monthKeys ?? undefined,
      range: resolved.period.range,
      dataMode: runnerResult.dataMode,
      generatedAt: new Date().toISOString(),
    },
    filters: {
      ...(request.filters ?? {}),
      ...(resolved.period.range ? { fromDate: resolved.period.range.fromDate, toDate: resolved.period.range.toDate } : {}),
      ...(request.monthKey ? { monthKey: request.monthKey } : {}),
    },
    hasData: runnerResult.hasData === true && runnerResult.rows.length > 0,
    rows: runnerResult.rows,
    summary,
    ...(Object.keys(metricAvailability).length > 0 ? { metricAvailability } : {}),
    metricDefinitions,
    scope,
    // §REPORT-ANALYTICS — verbatim passthrough (absent when the runner
    // produced none).
    ...(runnerResult.analytics ? { analytics: runnerResult.analytics } : {}),
  };
}

/** Empty-result helper: guarantees hasData=false flows (spec §23). */
export function buildEmptyReportResponse<TRow>(
  definition: ReportDefinition,
  request: ReportRunRequest,
  resolved: ResolvedReportRequest,
  dataMode: ReportDataModeInfo,
  actor: { userId: string; role: string },
): ReportRunResponse<TRow> {
  return buildReportRunResponse<TRow>(
    definition,
    request,
    resolved,
    { rows: [], summary: {}, hasData: false, dataMode },
    actor,
  );
}
