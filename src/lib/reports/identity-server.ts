// ══════════════════════════════════════════════════════════════
//  Report Scope Identity — SERVER-BOUND resolver (Part 7)
//
//  The DB half of lib/reports/identity.ts (which stays PURE and
//  client-safe: ReportView/FollowUpsReportWorkspace import the
//  filename/subject helpers directly and must never pull the data
//  layer into the client bundle). Only server routes import THIS
//  module.
// ══════════════════════════════════════════════════════════════

import { loadEmployeeOrgRefs } from './employee-org';
import { deriveReportScopeIdentity } from './identity';
import type { ResolvedReportRequest } from './scope';
import type { ReportPopulation } from './population';
import type { ReportScopeIdentity } from './types';

/** Loads the org-annotated refs (cached reads) and derives the identity. */
export async function resolveReportScopeIdentity(
  resolved: ResolvedReportRequest,
  population: Pick<ReportPopulation, 'eligibleIds'>,
  options: { company?: string | null } = {},
): Promise<ReportScopeIdentity> {
  const orgRefs = await loadEmployeeOrgRefs();
  return deriveReportScopeIdentity(resolved, orgRefs, population.eligibleIds, options);
}
