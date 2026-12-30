// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Department / Process / Organizational risk (§10)
//
//  Domain C. Each incident has exactly ONE attribution, so it lands
//  in exactly ONE bucket:
//
//    EMPLOYEE            → employee assessment only (never here)
//    SHARED              → counted ONCE here, labelled shared
//    PROCESS/MANAGEMENT/ → counted once here
//    SYSTEM/EXTERNAL
//    UNDETERMINED        → unattributed queue — visible, never scored
//
//  One department per incident: the CAPA's stored department when a
//  CAPA is the analysis record, else the associated employee's
//  department label, else the explicit unassigned bucket.
//
//  Scenario machinery is shared with the employee assessment, but
//  likelihood is the BASE count scale — the R-modifiers are defined
//  on the employee's evidence set (§10: no averaging, same matrix).
// ══════════════════════════════════════════════════════════════

import { CONFIG_FINGERPRINT, RISK_METHODOLOGY_VERSION, likelihoodForCount } from './methodology.v2';
import { cellOf } from './matrix';
import type {
  AssessmentFrame,
  Incident,
  Likelihood,
  NormalizedEvidence,
  RiskClassification,
  RiskSource,
  ScenarioResult,
  Severity,
} from './types';

const UNASSIGNED = 'غير محدد';

export interface OrganizationalScenario extends ScenarioResult {
  department: string;
  shared: boolean;
}

export interface OrganizationalRiskAssessment {
  methodologyVersion: string;
  configFingerprint: string;
  frame: AssessmentFrame;
  computedAt: string;
  /** Department scenarios (one department per incident — no double counting). */
  departments: Array<{
    department: string;
    scenarios: OrganizationalScenario[];
    classification: RiskClassification | null;
    index: number | null;
  }>;
  /** Process view: organizational incidents by the CAPA issue category and root cause. */
  processView: Array<{
    category: string;
    /** Resolved business label of `category` — raw keys never render (§1.4). */
    categoryLabel?: string;
    rootCause: string | null;
    /** Resolved business label of `rootCause`. */
    rootCauseLabel?: string;
    responsibility: string;
    incidentCount: number;
    /** Evidence sources behind the group — the viewer projection joins on them (§9). */
    sources: RiskSource[];
    classification: RiskClassification;
    index: number;
  }>;
  /** Verified incidents whose party is unknown + pending/unlinked records. */
  unattributed: Array<{
    key: string;
    kind: 'UNDETERMINED_INCIDENT' | 'PENDING_RECORD' | 'UNLINKED_RECORD';
    category: string;
    department: string | null;
    isoDay: string | null;
    sources: RiskSource[];
  }>;
  undeterminedCount: number;
}

export interface AssessOrganizationalInput {
  /** Incidents built from the FULL scope-filtered evidence set. */
  incidents: ReadonlyArray<Incident>;
  /** The same run's items (for pending / unlinked visibility queues). */
  items: ReadonlyArray<NormalizedEvidence>;
  frame: AssessmentFrame;
  now: Date;
  /** Department label resolver for associated employees. */
  departmentOfEmployee: (employeeId: string) => string | null;
}

const ORG_RESPONSIBILITIES: ReadonlySet<string> = new Set([
  'PROCESS_RESPONSIBLE',
  'MANAGEMENT_RESPONSIBLE',
  'SYSTEM_RESPONSIBLE',
  'DEPARTMENT_RESPONSIBLE',
  'EXTERNAL_FACTOR',
  'SHARED_RESPONSIBILITY',
]);

export function assessOrganizationalRisk(input: AssessOrganizationalInput): OrganizationalRiskAssessment {
  const frameSet = new Set(input.frame.months);

  // ── Organizational incidents inside the frame ──
  // Fully employee-attributed incidents never appear here. Verified
  // incidents with weight < 1 are organizational (incl. shared) or —
  // when the party is still unknown — go to the unattributed queue.
  const orgIncidents = input.incidents.filter((incident) => {
    if (incident.weight >= 1) return false; // fully employee-attributed
    if (!incident.monthKey || !frameSet.has(incident.monthKey)) return false;
    if (incident.verification === null) return false; // unverified — a pending record
    return ORG_RESPONSIBILITIES.has(incident.responsibility) || incident.responsibility === 'UNDETERMINED';
  });

  const departmentOf = (incident: Incident): string => {
    const capaMember = incident.members.find((m) => m.source === 'capa' && m.departmentLabel);
    if (capaMember?.departmentLabel) return capaMember.departmentLabel;
    for (const member of incident.members) {
      if (member.employeeId) {
        const label = input.departmentOfEmployee(member.employeeId);
        if (label) return label;
      }
      if (member.departmentLabel) return member.departmentLabel;
    }
    return UNASSIGNED;
  };

  // ── (department, category) scenarios ──
  const groups = new Map<string, OrganizationalScenario>();
  for (const incident of orgIncidents) {
    if (incident.responsibility === 'UNDETERMINED') continue; // unattributed queue, never scored
    const department = departmentOf(incident);
    const groupKey = `${department}|${incident.category}`;
    const existing = groups.get(groupKey);
    if (existing) {
      existing.weightedCount += 1; // one incident, one count — no double counting
      existing.incidentCount += 1;
      existing.incidentKeys.push(incident.key);
      const severity = Math.max(existing.severity, incident.severity?.value ?? 1) as Severity;
      existing.severity = severity;
      existing.sources = [...new Set([...existing.sources, ...incident.members.map((m) => m.source)])].sort();
      existing.shared = existing.shared || incident.responsibility === 'SHARED_RESPONSIBILITY';
    } else {
      const severity = (incident.severity?.value ?? 1) as Severity;
      const weightedCount = 1;
      const baseLikelihood = likelihoodForCount(weightedCount) as Likelihood;
      const position = cellOf(severity, baseLikelihood);
      groups.set(groupKey, {
        category: incident.category,
        dimension: incident.dimension,
        department,
        shared: incident.responsibility === 'SHARED_RESPONSIBILITY',
        weightedCount,
        incidentCount: 1,
        incidentKeys: [incident.key],
        sources: [...new Set(incident.members.map((m) => m.source))].sort(),
        severity,
        baseLikelihood,
        appliedModifiers: [],
        likelihood: baseLikelihood,
        classification: position.classification,
        index: position.index,
        cell: position.cell,
      });
    }
  }
  // Recompute classification/index after severity accumulation.
  for (const scenario of groups.values()) {
    const baseLikelihood = likelihoodForCount(scenario.weightedCount) as Likelihood;
    scenario.baseLikelihood = baseLikelihood;
    scenario.likelihood = baseLikelihood;
    const position = cellOf(scenario.severity, baseLikelihood);
    scenario.classification = position.classification;
    scenario.index = position.index;
    scenario.cell = position.cell;
  }

  // ── Department rollup ──
  const byDepartment = new Map<string, OrganizationalScenario[]>();
  for (const scenario of groups.values()) {
    const bucket = byDepartment.get(scenario.department);
    if (bucket) bucket.push(scenario);
    else byDepartment.set(scenario.department, [scenario]);
  }
  const departments = [...byDepartment.entries()]
    .map(([department, scenarios]) => {
      const worst = scenarios.reduce((worst, s) => (s.index > worst.index ? s : worst), scenarios[0]);
      return {
        department,
        scenarios: scenarios.sort((a, b) => b.index - a.index),
        classification: worst.classification,
        index: worst.index,
      };
    })
    .sort((a, b) => (b.index ?? -1) - (a.index ?? -1));

  // ── Process view — grouped by the analysis CAPA's issue category
  //    and root cause (what is failing in the process), falling back
  //    to the occurrence category when no CAPA governs (§10). ──
  const governingCapaOf = (incident: Incident): NormalizedEvidence | null =>
    incident.members.find(
      (m) => m.source === 'capa' && m.verification === 'RCA_RECORDED' && m.responsibility === incident.responsibility,
    ) ?? null;

  const processGroups = new Map<string, {
    category: string;
    rootCause: string | null;
    responsibility: string;
    count: number;
    severity: Severity;
    sources: Set<RiskSource>;
  }>();
  for (const incident of orgIncidents) {
    if (incident.responsibility === 'UNDETERMINED') continue;
    const capaMember = governingCapaOf(incident);
    const category = capaMember?.category ?? incident.category;
    const rootCause = capaMember?.cause ?? null;
    const groupKey = `${category}|${rootCause ?? ''}`;
    const entry = processGroups.get(groupKey) ?? {
      category,
      rootCause,
      responsibility: incident.responsibility,
      count: 0,
      severity: 1 as Severity,
      sources: new Set<RiskSource>(),
    };
    entry.count += 1;
    entry.severity = Math.max(entry.severity, incident.severity?.value ?? 1) as Severity;
    for (const member of incident.members) entry.sources.add(member.source);
    processGroups.set(groupKey, entry);
  }
  const processView = [...processGroups.values()]
    .map((agg) => {
      const likelihood = likelihoodForCount(agg.count) as Likelihood;
      const position = cellOf(agg.severity, likelihood);
      return {
        category: agg.category,
        rootCause: agg.rootCause,
        responsibility: agg.responsibility,
        incidentCount: agg.count,
        sources: [...agg.sources].sort(),
        classification: position.classification,
        index: position.index,
      };
    })
    .sort((a, b) => b.index - a.index);

  // ── Unattributed queues — visible, never scored (§10) ──
  const unattributed: OrganizationalRiskAssessment['unattributed'] = [];
  for (const incident of orgIncidents) {
    if (incident.responsibility !== 'UNDETERMINED') continue;
    unattributed.push({
      key: incident.key,
      kind: 'UNDETERMINED_INCIDENT',
      category: incident.category,
      department: departmentOf(incident),
      isoDay: incident.isoDay,
      sources: [...new Set(incident.members.map((m) => m.source))].sort(),
    });
  }
  for (const item of input.items) {
    if (item.state === 'PENDING' && item.stateReason === 'ATTRIBUTION_UNDETERMINED') {
      unattributed.push({
        key: item.key,
        kind: 'PENDING_RECORD',
        category: item.category,
        department: item.departmentLabel,
        isoDay: item.isoDay,
        sources: [item.source],
      });
    }
    if (item.state === 'EXCLUDED' && item.stateReason === 'UNLINKED') {
      unattributed.push({
        key: item.key,
        kind: 'UNLINKED_RECORD',
        category: item.category,
        department: item.departmentLabel,
        isoDay: item.isoDay,
        sources: [item.source],
      });
    }
  }

  return {
    methodologyVersion: RISK_METHODOLOGY_VERSION,
    configFingerprint: CONFIG_FINGERPRINT,
    frame: input.frame,
    computedAt: input.now.toISOString(),
    departments,
    processView,
    unattributed,
    undeterminedCount: unattributed.filter((u) => u.kind === 'UNDETERMINED_INCIDENT').length,
  };
}
