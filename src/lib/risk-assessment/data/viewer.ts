// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Route-level viewer + scope helpers
//
//  Bridges the canonical scope assessment to the HTTP layer:
//    • viewerSourceVisibility — the viewer's section gate → which
//      evidence sources they may see (§9). Permissions ONLY — no
//      data shapes the restrictedSources constant.
//    • scopedOrganizationalInput — the organizational rollup input
//      for one viewer: unrestricted scope sees the population;
//      a restricted scope sees records owned by in-scope people
//      (§10 visibility rule, documented in the methodology).
// ══════════════════════════════════════════════════════════════

import { resolveEmployee360SectionGate } from '@/lib/permissions/employee360-access';
import type { AssessScopeResult } from './assess-scope';
import type { Incident, NormalizedEvidence, RiskSource } from '../types';
import type { SourceVisibility } from '../projection';

/** The Employee 360 section gate → risk source visibility (§9). */
export function viewerSourceVisibility(permissions: unknown): {
  visibility: SourceVisibility;
  kpiVisible: boolean;
  restrictedSources: RiskSource[];
} {
  const gate = resolveEmployee360SectionGate(permissions as never);
  const visibility: SourceVisibility = {
    attendance: gate.attendance,
    observation: gate.observations,
    qualityDeduction: gate.quality,
    hrDeduction: gate.hrDeductions,
    followUp: gate.followUps,
    complaint: gate.complaints,
    capa: gate.capa,
  };
  const restrictedSources = (Object.entries(visibility) as Array<[RiskSource, boolean]>)
    .filter(([, visible]) => visible === false)
    .map(([source]) => source)
    .sort();
  return { visibility, kpiVisible: gate.performance, restrictedSources };
}

/**
 * The organizational input for ONE viewer. Unrestricted employee
 * scope → the whole population. A restricted scope → the incidents
 * and items owned by in-scope people; unowned records (no person at
 * all) require unrestricted scope — they belong to no department a
 * scoped viewer can be held accountable for.
 */
export function scopedOrganizationalInput(
  scope: AssessScopeResult,
  scopedEmployeeIds: ReadonlyArray<string>,
  unrestricted: boolean,
): { incidents: Incident[]; items: NormalizedEvidence[] } {
  if (unrestricted) {
    return { incidents: scope.global.incidents, items: scope.global.items };
  }
  const scopedIdentities = new Set<string>();
  for (const employeeId of scopedEmployeeIds) {
    const key = scope.identityOfRecord(employeeId);
    if (key) scopedIdentities.add(key);
  }
  const incidents = new Map<string, Incident>();
  const items = new Map<string, NormalizedEvidence>();
  for (const key of scopedIdentities) {
    for (const incident of scope.partitions.incidentsByIdentity.get(key) ?? []) {
      incidents.set(incident.key, incident);
    }
    for (const item of scope.partitions.itemsByIdentity.get(key) ?? []) {
      items.set(item.key, item);
    }
  }
  return { incidents: [...incidents.values()], items: [...items.values()] };
}
