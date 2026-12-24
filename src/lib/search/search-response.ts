// ══════════════════════════════════════════════════════════════
//  Global Search — response sanitizer (§SEARCH-CONTAINMENT)
//
//  The client renders ONLY what this module returns. Every group and
//  result is re-validated against the strict Phase 6.1 contract before
//  it can reach React, so an unexpected response shape (proxy, stale
//  chunk, corrupted payload, older server) degrades to fewer results —
//  never to a render exception. Three concrete crash paths this closes:
//    • group.results used with .length/.forEach without being an array;
//    • result.matchedFields accessed without being an array;
//    • buildSearchNavigation on a domain outside the registry.
//  Pure and client-safe — unit-testable without a DOM.
// ══════════════════════════════════════════════════════════════

import { isSearchDomain, SEARCH_DOMAINS } from './search-domains';
import type { SearchApiResponse, SearchDomain, SearchResult, SearchResultGroup } from './types';

type Rec = Record<string, unknown>;

/** Non-empty string field — anything else (missing, empty, wrong type) → null. */
function strField(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Re-validate ONE result against the lightweight display contract. */
function sanitizeResult(raw: unknown, domain: SearchDomain, recordType: string): SearchResult | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Rec;
  const recordId = strField(r.recordId);
  const title = strField(r.title);
  // A result without its navigation id or headline can never be shown
  // or opened — dropped outright.
  if (!recordId || title === null) return null;
  const result: SearchResult = {
    recordId,
    domain,
    recordType,
    title,
    matchedFields: Array.isArray(r.matchedFields)
      ? r.matchedFields.filter((f): f is string => typeof f === 'string')
      : [],
  };
  const subtitle = strField(r.subtitle);
  if (subtitle) result.subtitle = subtitle;
  if (Array.isArray(r.metadata)) {
    const metadata = r.metadata.filter((m): m is string => typeof m === 'string');
    if (metadata.length > 0) result.metadata = metadata;
  }
  for (const key of ['date', 'status', 'statusValue', 'month'] as const) {
    const value = strField(r[key]);
    if (value) result[key] = value;
  }
  return result;
}

/**
 * Re-validate a /api/search payload into the strict response contract.
 * Unknown shapes produce the structurally-valid EMPTY response — the
 * UI shows «no results», never a crash.
 */
export function sanitizeSearchApiResponse(data: unknown): SearchApiResponse {
  const query =
    data && typeof data === 'object' && !Array.isArray(data) && typeof (data as Rec).query === 'string'
      ? ((data as Rec).query as string)
      : '';
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { query, groups: [] };
  }
  const groupsField: unknown = (data as Rec).groups;
  const rawGroups = Array.isArray(groupsField) ? groupsField : [];
  const groups: SearchResultGroup[] = [];
  for (const rawGroup of rawGroups) {
    if (!rawGroup || typeof rawGroup !== 'object' || Array.isArray(rawGroup)) continue;
    const g = rawGroup as Rec;
    // An unknown domain can never be rendered or navigated (the icon
    // map and buildSearchNavigation would throw) — the group is dropped.
    if (!isSearchDomain(g.domain)) continue;
    const domain = g.domain as SearchDomain;
    const descriptor = SEARCH_DOMAINS[domain];
    const rawResults = Array.isArray(g.results) ? g.results : [];
    const results = rawResults
      .map((r) => sanitizeResult(r, domain, descriptor.recordType))
      .filter((r): r is SearchResult => r !== null);
    if (results.length === 0) continue;
    const total =
      typeof g.total === 'number' && Number.isFinite(g.total) && g.total >= results.length
        ? g.total
        : results.length;
    groups.push({
      domain,
      label: strField(g.label) ?? descriptor.label,
      results,
      total,
      truncated: g.truncated === true && total > results.length,
    });
  }
  return { query, groups };
}
