// ══════════════════════════════════════════════════════════════
//  report-request — the ONE request builder for definition-driven
//  report surfaces (ReportView + the Follow-ups reporting workspace)
//
//  Pure: definition's allowedFilters ∩ persisted filter values →
//  ReportRunRequest. Extracted from ReportView so the follow-ups
//  workspace shares the exact same server-request semantics (filters,
//  period mechanics, scope keys) instead of a second copy drifting.
// ══════════════════════════════════════════════════════════════

import type { ReportDefinition, ReportRunRequest } from '@/lib/reports/types';

/** The persisted filter shape every definition-driven surface keeps. */
export interface ReportFilterValues {
  monthKey: string;
  fromDate: string;
  toDate: string;
  useDateRange: boolean;
  employeeId: string;
  department: string;
  team: string;
  search: string;
  category: string;
  archived: string;
}

/** Sentinel "all" value for Select-based filters (Radix rejects ''). */
export const REPORT_ALL_VALUE = '__all__';

export function defaultReportFilterValues(currentMonth: string): ReportFilterValues {
  return {
    monthKey: currentMonth,
    fromDate: '',
    toDate: '',
    useDateRange: false,
    employeeId: '',
    department: '',
    team: '',
    search: '',
    category: '',
    archived: 'active',
  };
}

/** Is `key` declared by the definition? Guards the controls AND the payload. */
export function filterAllowed(definition: ReportDefinition, key: string): boolean {
  return definition.allowedFilters.some((f) => f.key === key);
}

/**
 * The run request for the current filter values, or null when the
 * definition has not loaded yet. Identical semantics to the builder
 * ReportView has always used — extracted verbatim.
 */
export function buildRunRequest(
  definition: ReportDefinition,
  filters: ReportFilterValues,
): ReportRunRequest | null {
  const base: ReportRunRequest = { reportId: definition.reportId };
  if (filters.useDateRange && filterAllowed(definition, 'fromDate') && filters.fromDate && filters.toDate) {
    base.fromDate = filters.fromDate;
    base.toDate = filters.toDate;
  } else if (filterAllowed(definition, 'monthKey') && filters.monthKey) {
    base.monthKey = filters.monthKey;
  }
  if (filters.employeeId) base.employeeId = filters.employeeId;
  if (filters.department.trim() && filterAllowed(definition, 'department')) base.department = filters.department.trim();
  if (filters.team.trim() && filterAllowed(definition, 'team')) base.team = filters.team.trim();
  if (filters.search.trim() && filterAllowed(definition, 'search')) base.search = filters.search.trim();
  const extra: Record<string, string> = {};
  if (filters.category.trim() && filterAllowed(definition, 'category')) extra.category = filters.category.trim();
  if (filters.archived && filterAllowed(definition, 'archived')) extra.archived = filters.archived;
  if (Object.keys(extra).length > 0) base.filters = extra;
  return base;
}
