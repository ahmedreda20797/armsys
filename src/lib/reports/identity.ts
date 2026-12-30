// ══════════════════════════════════════════════════════════════
//  Report Scope Identity (Part 7 — Strategic Reporting Upgrade)
//
//  ONE resolved identity per report execution: who/what the report is
//  about, resolved SERVER-SIDE from the same resolved request the
//  runner consumes. The SAME object drives:
//    • the response envelope (scope.identity),
//    • the printed header (PrintReportDocument identity block),
//    • the browser print title / PDF document title,
//    • the Excel banner and the download filename.
//  No surface may re-derive the subject independently — that is how
//  report titles, filenames and content used to contradict.
//
//  §CLIENT-SAFE — this module is PURE (type-only imports, no db): the
//  client imports the filename/subject helpers directly. The DB-bound
//  resolver lives in identity-server.ts (route-only). Authorization is
//  NOT this module's concern: the run route has already intersected
//  the requested scope with the authorized one before identity
//  resolution runs.
// ══════════════════════════════════════════════════════════════

import type { EmployeeOrgRef } from './employee-org';
import type { ResolvedReportRequest } from './scope';
import type { ReportScopeIdentity } from './types';

/**
 * Pure derivation over ALREADY-RESOLVED inputs: the validated request,
 * the annotated employee refs (org labels) and the resolved population.
 * The subject is computed from the FINAL population — the rows were
 * computed over `population.eligible` ∩ request selection, so the
 * identity must reflect exactly that (a selected employee the
 * lifecycle excluded is not the report's subject).
 */
export function deriveReportScopeIdentity(
  resolved: ResolvedReportRequest,
  orgRefs: ReadonlyArray<EmployeeOrgRef>,
  eligibleIds: ReadonlySet<string>,
  options: { company?: string | null } = {},
): ReportScopeIdentity {
  const byId = new Map(orgRefs.map((e) => [e.id, e]));
  const selectedInPopulation = (scopeEmployeeIds: readonly string[]): string[] =>
    scopeEmployeeIds.filter((id) => eligibleIds.has(id));

  const singleId =
    resolved.employeeScope.mode === 'single'
      ? resolved.employeeScope.employeeId
      : null;
  const multipleIds =
    resolved.employeeScope.mode === 'multiple'
      ? selectedInPopulation(resolved.employeeScope.employeeIds)
      : null;

  // The FINAL employee set the runner computes over (for counts).
  const finalIds = new Set<string>();
  if (singleId) {
    if (eligibleIds.has(singleId)) finalIds.add(singleId);
  } else if (multipleIds) {
    for (const id of multipleIds) finalIds.add(id);
  } else {
    for (const id of eligibleIds) finalIds.add(id);
    if (resolved.department) {
      for (const id of [...finalIds]) {
        if (byId.get(id)?.department !== resolved.department) finalIds.delete(id);
      }
    }
    if (resolved.team) {
      for (const id of [...finalIds]) {
        if (byId.get(id)?.team !== resolved.team) finalIds.delete(id);
      }
    }
  }

  // ── Subject ──
  // single → the employee (with org context); otherwise the named
  // group when a department/team narrows the scope; a multi-selection
  // is its own subject; everything else is the company population.
  if (singleId && finalIds.size === 1) {
    const emp = byId.get(singleId);
    return {
      kind: 'employee',
      single: true,
      name: emp?.name ?? null,
      code: emp?.code ?? null,
      department: emp?.department ?? null,
      team: emp?.team ?? null,
      company: options.company ?? null,
      employeeCount: 1,
    };
  }

  if (resolved.employeeScope.mode === 'multiple' && multipleIds) {
    // A multi-selection spanning one department keeps that label;
    // otherwise it is its own named selection.
    const depts = new Set(
      multipleIds.map((id) => byId.get(id)?.department ?? null).filter((d): d is string => !!d),
    );
    return {
      kind: depts.size === 1 ? 'department' : 'selection',
      single: false,
      name: depts.size === 1 ? [...depts][0] : null,
      department: depts.size === 1 ? [...depts][0] : null,
      company: options.company ?? null,
      employeeCount: finalIds.size,
    };
  }

  if (resolved.team) {
    return {
      kind: 'team',
      single: false,
      name: resolved.team,
      department: resolved.department,
      team: resolved.team,
      company: options.company ?? null,
      employeeCount: finalIds.size,
    };
  }

  if (resolved.department) {
    return {
      kind: 'department',
      single: false,
      name: resolved.department,
      department: resolved.department,
      company: options.company ?? null,
      employeeCount: finalIds.size,
    };
  }

  return {
    kind: 'company',
    single: false,
    name: options.company ?? null,
    company: options.company ?? null,
    employeeCount: finalIds.size,
  };
}

// ─────────────────────────────────────────────────────────────
//  §REPORT-IDENTITY — filename + display-line derivation (Part 7.1)
// ─────────────────────────────────────────────────────────────

/**
 * The subject line that appears in print headers, Excel banners,
 * document titles and filenames — ONE composition, every surface.
 * Arabic-labeled (the report surfaces are Arabic-first).
 */
export function reportSubjectLine(identity: ReportScopeIdentity, locale: 'ar' | 'en' = 'ar'): string {
  if (identity.kind === 'employee') {
    const parts = [identity.name, identity.code].filter((p): p is string => !!p && p.trim() !== '');
    return parts.join(' — ');
  }
  if (identity.kind === 'department' || identity.kind === 'team' || identity.kind === 'manager') {
    return identity.name ?? '';
  }
  if (identity.kind === 'selection') {
    return locale === 'en'
      ? `Selected employees (${identity.employeeCount ?? 0})`
      : `موظفون محددون (${identity.employeeCount ?? 0})`;
  }
  return identity.name ?? (locale === 'en' ? 'Entire company' : 'الشركة بالكامل');
}

/** Windows-forbidden characters + control characters, for filenames. */
const FILENAME_UNSAFE = /[<>:"/\\|?*\u0000-\u001f]/g;

/**
 * The professional download name (Part 7.1):
 *   "{Report name} - {Subject} - {Period}.xlsx"
 * Arabic is preserved; filesystem-unsafe characters are stripped and
 * runs of whitespace collapse. Empty segments are dropped, so a
 * report without a resolved subject never prints a dangling dash.
 */
export function reportFileName(
  reportName: string,
  identity: ReportScopeIdentity | null,
  period: string,
  extension: 'xlsx' | 'pdf' = 'xlsx',
): string {
  const subject = identity ? reportSubjectLine(identity) : '';
  const segments = [reportName, subject, period]
    .map((s) => s.replace(FILENAME_UNSAFE, ' ').replace(/\s+/g, ' ').trim())
    .filter((s) => s.length > 0);
  const base = segments.join(' - ') || 'report';
  return `${base}.${extension}`;
}

/**
 * RFC 5987 Content-Disposition value: an ASCII fallback filename plus
 * the UTF-8 encoded one, so Arabic names survive every browser and
 * no header injection is possible (unsafe chars already stripped).
 */
export function contentDispositionFor(fileName: string): string {
  const asciiFallback =
    fileName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '') || 'report';
  const encoded = encodeURIComponent(fileName).replace(/['()]/g, escape);
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

/**
 * Client-side counterpart: extract the download name from a
 * Content-Disposition header, preferring the RFC 5987 `filename*`
 * (UTF-8, e.g. Arabic) over the ASCII fallback. Null when absent.
 */
export function fileNameFromDisposition(disposition: string | null): string | null {
  if (!disposition) return null;
  const utf8 = /filename\*=(?:UTF-8'')?([^;]+)/i.exec(disposition);
  if (utf8?.[1]) {
    try {
      return decodeURIComponent(utf8[1].replace(/^"+|"+$/g, ''));
    } catch {
      /* malformed encoding → fall through */
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(disposition);
  return plain?.[1] ?? null;
}
