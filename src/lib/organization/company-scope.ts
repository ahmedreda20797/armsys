// ══════════════════════════════════════════════════════════════
//  §EMPLOYEE-COMPANY / §CODE-UNIQUE-PER-COMPANY — company-scoped
//  employee identity helpers (PURE — no Firebase, no import cycles)
//
//  The employee directory groups its tables PER COMPANY and enforces
//  code uniqueness PER COMPANY: two companies may both hold code "4";
//  one company may not. These helpers are the ONE definition of
//  "which company does this employee belong to" and of every scan
//  that must respect the rule — the API routes, the import, the org
//  transfer routes and the directory UI all consume them, so the
//  server rule and the visual grouping can never disagree:
//
//    • company = nearest ancestor (self → root) whose SEMANTIC level
//      is 'company' (§ORG-LEVELS) — a legacy company-typed General-
//      Administration root is NOT a company.
//    • unassigned / dangling / outside-any-company employees share
//      ONE bucket keyed null — the bucket the directory renders as
//      "بدون شركة". One bucket, one rule: a code is unique inside it.
//    • code comparison = trim + lowercase everywhere.
// ══════════════════════════════════════════════════════════════

import { subtreeIds, type OrgIndex } from './graph';
import { findAncestorAtLevel, resolveOrgNodeLevel } from './levels';
import type { OrgNode } from './types';
import { normalizeForSearch } from '@/lib/search/search-normalize';

/** Minimal employee slice company resolution + duplicate scans need. */
export interface EmployeeCompanyInput {
  id: string;
  code?: string | null;
  /** Display name — surfaced in the duplicate-code error message. */
  name?: string | null;
  orgNodeId?: string | null;
}

/** Code comparison key shared by every scan (trim + lowercase). */
function normalizedCodeKey(code: unknown): string {
  return typeof code === 'string' ? code.trim().toLowerCase() : '';
}

/**
 * Nearest COMPANY-level node for one employee, or null when the
 * employee is unassigned (no orgNodeId), dangling (missing node) or
 * sits outside any company-level subtree. Semantic level decides —
 * never the raw stored type.
 */
export function resolveEmployeeCompanyNode(
  index: OrgIndex,
  employee: Pick<EmployeeCompanyInput, 'orgNodeId'>,
): OrgNode | null {
  const nodeId = employee.orgNodeId ?? null;
  if (!nodeId || index.byId.size === 0) return null;
  return findAncestorAtLevel(index, nodeId, 'company');
}

/** Id variant of resolveEmployeeCompanyNode (the bucket key). */
export function resolveEmployeeCompanyNodeId(
  index: OrgIndex,
  employee: Pick<EmployeeCompanyInput, 'orgNodeId'>,
): string | null {
  return resolveEmployeeCompanyNode(index, employee)?.id ?? null;
}

/**
 * Bucket resolver for batch scans. Resolution is cached per orgNodeId
 * (a workforce spans a few hundred nodes at most), so a scan over
 * thousands of employees costs one tree walk per DISTINCT node.
 */
export function createCompanyIdResolver(index: OrgIndex): (employee: Pick<EmployeeCompanyInput, 'orgNodeId'>) => string | null {
  const cache = new Map<string, string | null>();
  return (employee) => {
    const nodeId = employee.orgNodeId ?? null;
    if (!nodeId) return null;
    if (!cache.has(nodeId)) cache.set(nodeId, resolveEmployeeCompanyNodeId(index, employee));
    return cache.get(nodeId) ?? null;
  };
}

/**
 * An import/assignment target that IS a company: the node exists, is
 * active and resolves to the company LEVEL. Anything else → null, so
 * a client can never park a workforce under a department by id.
 */
export function resolveActiveCompanyNode(index: OrgIndex, nodeId: string | null | undefined): OrgNode | null {
  if (!nodeId) return null;
  const node = index.byId.get(nodeId);
  if (!node || node.status !== 'active') return null;
  return resolveOrgNodeLevel(index, nodeId) === 'company' ? node : null;
}

/**
 * Stamp every employee with its company bucket id — the bridge code-
 * keyed identity models (risk aggregation) use to scope a code by
 * company. New objects; the input records are never mutated.
 */
export function attachEmployeeCompanyId<T extends Pick<EmployeeCompanyInput, 'orgNodeId'>>(
  index: OrgIndex,
  employees: ReadonlyArray<T>,
): Array<T & { companyId: string | null }> {
  const companyIdOf = createCompanyIdResolver(index);
  return employees.map((emp) => ({ ...emp, companyId: companyIdOf(emp) }));
}

/** The duplicate hit: who holds the conflicting code inside the bucket. */
export type CompanyCodeDuplicate = EmployeeCompanyInput;

/**
 * The FIRST employee (if any) whose code equals `code` INSIDE the same
 * company bucket as `companyNodeId`. Null-company buckets compare
 * equal to each other, matching the directory's "بدون شركة" grouping.
 * Codes are scoped, not global: the same code in a DIFFERENT company
 * never conflicts.
 */
export function findCompanyScopedCodeDuplicate<T extends EmployeeCompanyInput>(
  employees: ReadonlyArray<T>,
  code: string | null | undefined,
  companyIdOf: (employee: T) => string | null,
  companyNodeId: string | null,
  excludeEmployeeId?: string,
): T | null {
  const key = normalizedCodeKey(code);
  if (!key) return null;
  for (const emp of employees) {
    if (excludeEmployeeId && emp.id === excludeEmployeeId) continue;
    if (normalizedCodeKey(emp.code) !== key) continue;
    if (companyIdOf(emp) === companyNodeId) return emp;
  }
  return null;
}

/**
 * All codes currently held inside ONE company bucket (or the null
 * "unassigned" bucket). The input for nextSequentialCode.
 */
export function collectCompanyScopedCodes<T extends EmployeeCompanyInput>(
  employees: ReadonlyArray<T>,
  companyIdOf: (employee: T) => string | null,
  companyNodeId: string | null,
): string[] {
  const out: string[] = [];
  for (const emp of employees) {
    if (companyIdOf(emp) !== companyNodeId) continue;
    const code = typeof emp.code === 'string' ? emp.code.trim() : '';
    if (code) out.push(code);
  }
  return out;
}

/**
 * Next sequential code from a set of existing codes — the legacy
 * "max numeric + 1" rule, preserving the largest code's prefix and
 * zero-padding ("EMP-007" → "EMP-008"). Empty set → "1".
 */
export function nextSequentialCode(codes: ReadonlyArray<string | null | undefined>): string {
  let maxCode = 0;
  let lastCodeStr = '';
  for (const raw0 of codes) {
    const raw = String(raw0 ?? '').trim();
    const num = parseInt(raw.replace(/\D/g, ''), 10);
    if (!isNaN(num) && num > maxCode) {
      maxCode = num;
      lastCodeStr = raw;
    }
  }
  if (lastCodeStr) {
    const match = lastCodeStr.match(/^(.*?)(\d+)$/);
    if (match) {
      const prefix = match[1]; // e.g. "EMP-"
      const digits = match[2].length; // e.g. 3
      return prefix + String(maxCode + 1).padStart(digits, '0');
    }
    return String(maxCode + 1);
  }
  return '1';
}

/** Two-or-more employees that a structural change pushed into one code. */
export interface CompanyCodeConflict {
  /** The code as stored on the first affected employee. */
  code: string;
  companyNodeId: string | null;
  employeeIds: string[];
}

/**
 * Code collisions a STRUCTURAL org change (a node moved under another
 * company, a node re-typed) would INTRODUCE: employees that end up in
 * one company bucket with the same code but did NOT share a bucket
 * before the change. Violations that already existed before the
 * change are not attributed to it (they surface in the directory).
 */
export function findIntroducedCompanyCodeConflicts(
  indexBefore: OrgIndex,
  indexAfter: OrgIndex,
  employees: ReadonlyArray<EmployeeCompanyInput>,
): CompanyCodeConflict[] {
  const groups = new Map<string, CompanyCodeConflict & { beforeCompanies: Set<string> }>();
  for (const emp of employees) {
    const codeKey = normalizedCodeKey(emp.code);
    if (!codeKey) continue;
    const after = resolveEmployeeCompanyNodeId(indexAfter, emp);
    const before = resolveEmployeeCompanyNodeId(indexBefore, emp) ?? '';
    const groupKey = `${after ?? ''}\u0000${codeKey}`;
    const group = groups.get(groupKey) ?? {
      code: String(emp.code ?? '').trim(),
      companyNodeId: after,
      employeeIds: [],
      beforeCompanies: new Set<string>(),
    };
    group.employeeIds.push(emp.id);
    group.beforeCompanies.add(before);
    groups.set(groupKey, group);
  }
  const out: CompanyCodeConflict[] = [];
  for (const group of groups.values()) {
    if (group.employeeIds.length > 1 && group.beforeCompanies.size > 1) {
      out.push({ code: group.code, companyNodeId: group.companyNodeId, employeeIds: group.employeeIds });
    }
  }
  return out.sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }));
}

/**
 * The department node an import row names — an ACTIVE department
 * inside the target company whose name equals `name` (normalized
 * Arabic: alef variants, taa marbuta, diacritics). Only an UNAMBIGUOUS
 * match places the row; two same-named departments never guess.
 */
export function findDepartmentNodeByName(
  index: OrgIndex,
  companyNodeId: string | null,
  name: string | null | undefined,
): OrgNode | null {
  const wanted = name ? normalizeForSearch(name) : '';
  if (!companyNodeId || !wanted) return null;
  const matches: OrgNode[] = [];
  for (const id of subtreeIds(index, companyNodeId)) {
    const node = index.byId.get(id);
    if (node && node.type === 'department' && node.status === 'active' && normalizeForSearch(node.name) === wanted) {
      matches.push(node);
    }
  }
  return matches.length === 1 ? matches[0] : null;
}

/** Result of resolving an import row (no company column) to an employee. */
export type ImportRowEmployeeMatch<T> =
  | { ok: true; employee: T }
  | { ok: false; reason: 'ambiguous' | 'none' };

/**
 * Resolve an imported row that carries a code and/or a name but NO
 * company (attendance / biometric sheets). Under per-company codes a
 * code is unique inside ONE company only, so:
 *   • one code holder            → that employee (the code is still
 *                                  globally unique — legacy behavior);
 *   • several code holders       → only the one whose name equals
 *                                  the row's name; otherwise AMBIGUOUS
 *                                  — the row is never attached to an
 *                                  arbitrary holder;
 *   • code unknown / absent      → exact (trimmed) name match, first
 *                                  record — the legacy rule, unchanged.
 */
export function matchImportRowEmployee<T extends { id: string; code?: string | null; name?: string | null }>(
  employees: ReadonlyArray<T>,
  code: string | null | undefined,
  name: string | null | undefined,
): ImportRowEmployeeMatch<T> {
  const codeKey = normalizedCodeKey(code);
  const trimmedName = typeof name === 'string' ? name.trim() : '';
  if (codeKey) {
    const holders = employees.filter((e) => normalizedCodeKey(e.code) === codeKey);
    if (holders.length === 1) return { ok: true, employee: holders[0] };
    if (holders.length > 1) {
      const byName = holders.filter((e) => String(e.name ?? '').trim() === trimmedName);
      if (trimmedName && byName.length === 1) return { ok: true, employee: byName[0] };
      return { ok: false, reason: 'ambiguous' };
    }
  }
  if (trimmedName) {
    const byName = employees.find((e) => String(e.name ?? '').trim() === trimmedName);
    if (byName) return { ok: true, employee: byName };
  }
  return { ok: false, reason: 'none' };
}
