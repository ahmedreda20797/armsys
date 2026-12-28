// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Incident clustering (§5.6)
//
//  One incident = one underlying occurrence, counted once however
//  many records describe it.
//
//  MERGE rules, in the agreed priority:
//    1. Explicit stored relationships BETWEEN OCCURRENCE RECORDS —
//       follow-up ↔ deduction (relatedDeductionId).
//    2. Verified shared incident identifier — NOT AVAILABLE in the
//       data model (no such field exists; documented limitation).
//    3. Migration markers — a quality observation claims its legacy
//       deduction via clientRequestId / [source:<id>]; the deduction
//       becomes MIGRATED_DUPLICATE and joins the observation's cluster.
//    4. Nothing else. Records are NEVER merged for sharing employee,
//       category and calendar day — two independent incidents can
//       happen on one day. Unlinked coincidences are flagged
//       possibleOverlap instead.
//
//  CAPAs are ANALYSIS records, not occurrences (§5.6): a CAPA linked
//  to source records ATTACHES to each of their clusters and carries
//  attribution + modifier context — it never merges those sources
//  with each other (siblings feeding one CAPA stay separate incidents,
//  and the CAPA itself is never counted as an extra occurrence).
//  A CAPA with no linked source record IS its own occurrence.
// ══════════════════════════════════════════════════════════════

import type { Incident, NormalizedEvidence } from './types';

/** Deterministic verification strength (higher wins). */
const VERIFICATION_RANK: Record<string, number> = {
  RECORD_APPROVAL: 3,
  ENGINE_DETERMINATION: 3,
  RCA_RECORDED: 2,
  LEGACY_LIVE: 1,
};

function rankOf(item: NormalizedEvidence): number {
  return item.verification ? VERIFICATION_RANK[item.verification] ?? 0 : 0;
}

/** Rule 3 — mark legacy deductions claimed by a migrated observation. */
function markMigratedDuplicates(items: NormalizedEvidence[]): void {
  const claims = new Set<string>();
  for (const item of items) {
    if (item.source === 'observation' && item.migratedSourceKey) claims.add(item.migratedSourceKey);
  }
  if (claims.size === 0) return;
  for (const item of items) {
    if (item.source === 'qualityDeduction' && claims.has(item.key)) {
      item.state = 'EXCLUDED';
      item.stateReason = 'MIGRATED_DUPLICATE';
      item.verification = null;
      item.responsibility = 'UNDETERMINED';
      item.responsibilityBasis = 'NONE';
    }
  }
}

// ── Union-find over OCCURRENCE records only (CAPAs excluded) ──

function find(parent: Map<string, string>, key: string): string {
  let root = key;
  while (parent.get(root) !== root) root = parent.get(root)!;
  let cur = key;
  while (parent.get(cur) !== cur) {
    const next = parent.get(cur)!;
    parent.set(cur, root);
    cur = next;
  }
  return root;
}

function union(parent: Map<string, string>, a: string, b: string): void {
  const ra = find(parent, a);
  const rb = find(parent, b);
  if (ra !== rb) parent.set(rb, ra);
}

export interface IncidentBuildResult {
  items: NormalizedEvidence[];
  incidents: Incident[];
}

/**
 * Build incidents from normalized evidence. Items are mutated only
 * for migration-marker exclusion and post-attribution state updates
 * (attribution.ts) — callers own the array lifecycle.
 */
export function buildIncidents(items: NormalizedEvidence[]): IncidentBuildResult {
  markMigratedDuplicates(items);

  const capaItems = items.filter((m) => m.source === 'capa');
  const sourceItems = items.filter((m) => m.source !== 'capa');
  const sourceKeys = new Set(sourceItems.map((m) => m.key));

  // ── Rule 1/3 direct edges between occurrence records ──
  const parent = new Map<string, string>();
  for (const item of sourceItems) parent.set(item.key, item.key);
  for (const item of sourceItems) {
    for (const link of item.links) {
      // CAPA keys are attach-only — never a merge edge between sources.
      if (link.startsWith('capa:')) continue;
      if (link !== item.key && sourceKeys.has(link)) union(parent, item.key, link);
    }
    // Rule 3: migration marker (observation → its legacy deduction).
    if (item.migratedSourceKey && sourceKeys.has(item.migratedSourceKey) && item.migratedSourceKey !== item.key) {
      union(parent, item.key, item.migratedSourceKey);
    }
  }

  const clusters = new Map<string, NormalizedEvidence[]>();
  for (const item of sourceItems) {
    const root = find(parent, item.key);
    const bucket = clusters.get(root);
    if (bucket) bucket.push(item);
    else clusters.set(root, [item]);
  }

  // ── CAPA attachment (analysis records, both link directions) ──
  // capa.links → occurrence keys, and occurrence.relatedCapaId → capa keys.
  const capasByCluster = new Map<string, NormalizedEvidence[]>();
  const attachedCapaKeys = new Set<string>();
  const attach = (capa: NormalizedEvidence, root: string): void => {
    const bucket = capasByCluster.get(root);
    if (bucket) {
      if (!bucket.some((c) => c.key === capa.key)) bucket.push(capa);
    } else {
      capasByCluster.set(root, [capa]);
    }
    attachedCapaKeys.add(capa.key);
  };
  const capaByKey = new Map(capaItems.map((c) => [c.key, c]));
  for (const item of sourceItems) {
    for (const link of item.links) {
      if (!link.startsWith('capa:')) continue;
      const capa = capaByKey.get(link);
      if (capa) attach(capa, find(parent, item.key));
    }
  }
  for (const capa of capaItems) {
    for (const link of capa.links) {
      if (!sourceKeys.has(link)) continue;
      attach(capa, find(parent, link));
    }
  }

  // ── Incidents ──
  const incidents: Incident[] = [];
  for (const [root, members] of clusters) {
    members.sort((a, b) => (a.key < b.key ? -1 : 1));
    const analysis = (capasByCluster.get(root) ?? []).sort((a, b) => (a.key < b.key ? -1 : 1));
    // Records that are not evidence of risk (non-incident types,
    // cancelled, approved leave, …) form no incident — they stay
    // visible through `items` in the trace only.
    if (![...members, ...analysis].some((m) => m.state !== 'EXCLUDED')) continue;
    incidents.push(buildIncident(root, members, analysis));
  }
  // Standalone CAPAs — an occurrence with no linked source record.
  for (const capa of capaItems) {
    if (attachedCapaKeys.has(capa.key)) continue;
    incidents.push(buildIncident(capa.key, [], [capa]));
  }

  // ── possibleOverlap — unlinked singletons sharing employee +
  //    category + calendar day. Flagged, NOT merged (§5.6). ──
  const byDayGroup = new Map<string, Incident[]>();
  for (const incident of incidents) {
    const sourceMembers = incident.members.filter((m) => m.source !== 'capa');
    if (sourceMembers.length !== 1 || incident.members.length !== 1) continue;
    const member = sourceMembers[0];
    const directLinks = member.links.filter((l) => !l.startsWith('capa:'));
    if (directLinks.length > 0 || member.migratedSourceKey || !incident.isoDay || !member.employeeId) continue;
    const groupKey = `${member.employeeId}|${incident.category}|${incident.isoDay}`;
    const bucket = byDayGroup.get(groupKey);
    if (bucket) bucket.push(incident);
    else byDayGroup.set(groupKey, [incident]);
  }
  for (const group of byDayGroup.values()) {
    if (group.length > 1) {
      for (const incident of group) incident.possibleOverlap = true;
    }
  }

  incidents.sort((a, b) => (a.key < b.key ? -1 : 1));
  return { items, incidents };
}

/** One incident from occurrence members + attached analysis records. */
function buildIncident(
  key: string,
  occurrences: NormalizedEvidence[],
  analysis: NormalizedEvidence[],
): Incident {
  const members = [...occurrences, ...analysis];

  // Category/dimension come from the OCCURRENCE — the record of what
  // happened. A CAPA is its analysis: it defines the category only
  // when it stands alone (no linked source record).
  const liveOccurrences = occurrences
    .filter((m) => m.state !== 'EXCLUDED')
    .sort((a, b) => rankOf(b) - rankOf(a) || (a.key < b.key ? -1 : 1));
  const scoringAnalysis = analysis
    .filter((m) => m.state === 'ELIGIBLE' || m.state === 'ORGANIZATIONAL')
    .sort((a, b) => rankOf(b) - rankOf(a) || (a.key < b.key ? -1 : 1));
  const defining = liveOccurrences[0] ?? occurrences[0] ?? scoringAnalysis[0] ?? analysis[0];

  // Severity: max VERIFIED severity among LIVE members — an excluded
  // record (e.g. a migrated duplicate) never raises the incident.
  // Unverified severities count only when nothing live is verified
  // (pending-only clusters — never scored anyway).
  const liveMembers = members.filter((m) => m.state !== 'EXCLUDED');
  const verifiedSeverities = liveMembers
    .filter((m) => m.severity?.verified === true)
    .map((m) => m.severity!.value);
  const allSeverities = liveMembers.filter((m) => m.severity).map((m) => m.severity!.value);
  const pool = verifiedSeverities.length > 0 ? verifiedSeverities : allSeverities;
  const severity = pool.length > 0
    ? { value: Math.max(...pool) as 1 | 2 | 3 | 4, verified: verifiedSeverities.length > 0 }
    : null;

  // Occurrence estimate: earliest business day among members, then
  // its month; fall back to stored month keys.
  const days = members.map((m) => m.isoDay).filter((d): d is string => !!d).sort();
  const isoDay = days[0] ?? null;
  const monthKeys = members.map((m) => m.monthKey).filter((m): m is string => !!m).sort();
  const monthKey = isoDay ? isoDay.slice(0, 7) : monthKeys[0] ?? null;

  const strongest = Math.max(...members.map((m) => rankOf(m)), 0);
  const verification = (Object.entries(VERIFICATION_RANK) as Array<[string, number]>)
    .filter(([, rank]) => rank === strongest)
    .map(([level]) => level)[0] as Incident['verification'] ?? null;

  return {
    key,
    members,
    category: defining.category,
    dimension: defining.dimension,
    severity,
    isoDay,
    monthKey,
    responsibility: 'UNDETERMINED',
    responsibilityBasis: 'NONE',
    verification,
    weight: 0,
    possibleOverlap: false,
  };
}
