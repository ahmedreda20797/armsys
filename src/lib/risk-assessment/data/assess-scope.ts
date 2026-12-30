// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Scope assessment (server)
//
//  ONE canonical assessment per PERSON per frame (§9), and ONE
//  normalize + cluster + attribution pass for the WHOLE population —
//  so the list, trace, trend and organizational views can never
//  disagree.
//
//    1. load the unscoped evidence tables (data/tables);
//    2. normalize → cluster → attribute ONCE, globally;
//    3. collapse duplicate employee records into one identity;
//    4. give each identity the incidents and items concerning it;
//    5. run the pure engine (assessEmployeeFromEvidence) per identity.
//
//  The list, the trace and EVERY point of a trend go through the same
//  assessIdentity() — a frame's result never depends on which route or
//  which series position asked for it.
//
//  Nothing here knows who is asking: no permissions. The routes filter
//  the OUTPUT to the viewer's employee scope and project evidence
//  detail through the viewer's section gate.
//
//  Employee SCOPE (who may be assessed — M0.5) is the one thing the
//  routes hand in: a scope-restricted viewer's run reads ONLY records
//  owned by in-scope employee records, exactly the boundary the v1
//  route applies with filterRowsByEmployeeScope. Section-gate
//  PERMISSIONS never reach this module, so they can never change a
//  calculation. A restricted run equals the unrestricted one whenever
//  the person's records are not split across the scope boundary.
//
//  System-level facts (the monitored-department set) are population-
//  wide for the same reason — a narrower viewer must not change an
//  employee's confidence.
// ══════════════════════════════════════════════════════════════

import { attachEmployeeCompanyId, normalizeEmployeeStatus } from '@/lib/organization';
import {
  monthRangeOf,
  loadEmploymentEventIndex,
} from '@/lib/organization/population-server';
import {
  employmentOverlapsRange,
  foldEmploymentPeriods,
  type EmploymentEvent,
  type EmploymentPeriod,
} from '@/lib/organization/employment-periods';
import { loadOrgIndex, resolveEmployeeOrgLabelsMap } from '@/lib/reports/employee-org';
import {
  dedupeEmployeesByIdentity,
  employeeIdentityKey,
  type EmployeeIdentityIndex,
} from '@/lib/risk/employee-identity';
import { assessEmployeeFromEvidence, type AssessEmployeeResult } from '../assessment';
import { attributeIncidents } from '../attribution';
import { monthKeyOfRecord, SOURCE_MONTH_FIELDS } from '../evidence/util';
import { assessmentModeFor, frameFor, monthKeyOfDate } from '../frame';
import { buildIncidents } from '../incidents';
import { normalizeEvidenceAsOf } from '../normalize';
import type {
  AssessmentFrame,
  AssessmentMode,
  Incident,
  MonthlyKpiScore,
  NormalizedEvidence,
  RiskSource,
} from '../types';
import {
  earliestEvidenceMonth,
  loadRiskEvidenceTables,
  type RawRow,
  type RiskEvidenceTables,
  type SourceReadStatus,
} from './tables';

type EmployeeRow = RawRow & {
  id: string;
  code?: string | null;
  name: string;
  createdAt?: string | null;
  status?: string | null;
  companyId?: string | null;
};

export type OrgLabels = Map<string, { department: string | null; team: string | null }>;

export interface AssessScopeOptions {
  /** Frame END month YYYY-MM (current or selected). */
  now: Date;
  endMonth: string;
  /**
   * Lifecycle population mode (approved §1.3): 'current' (default)
   * assesses ACTIVE employees only — archived/inactive employees never
   * appear in current operational populations. 'historical' assesses
   * every identity the employment ledger places inside the frame
   * (archive-month inclusion; legacy rows without a reliable date are
   * INCLUDED and disclosed as uncertain — never silently dropped).
   */
  populationMode?: 'current' | 'historical';
  /**
   * Restrict the engine loop to these EMPLOYEE RECORD ids (each with
   * its whole identity). Omit to assess everyone in the population.
   */
  onlyEmployeeIds?: ReadonlyArray<string>;
  /**
   * The employee record ids inside the viewer's authorized scope. When
   * given, ONLY records owned by them are read (the M0.5 boundary). An
   * unrestricted viewer omits it and gets the whole population.
   */
  recordScope?: ReadonlySet<string>;
}

export interface AssessScopeResult {
  tables: RiskEvidenceTables;
  frame: AssessmentFrame;
  assessmentMode: AssessmentMode;
  identityIndex: EmployeeIdentityIndex<EmployeeRow>;
  /** Employee record id → department/team labels. */
  labels: OrgLabels;
  /** Canonical results keyed by identity key. */
  assessments: Map<string, AssessEmployeeResult>;
  /** The primary employee record of each assessed identity. */
  primariesByIdentity: Map<string, EmployeeRow>;
  /** Departments with ≥ 1 internal follow-up in the frame (population-wide). */
  monitoredDepartments: Set<string>;
  sourcesStatus: Partial<Record<RiskSource, SourceReadStatus>>;
  /** Global normalized evidence + incidents (the organizational rollup input). */
  global: { items: NormalizedEvidence[]; incidents: Incident[] };
  /** Per-identity owned items / incidents (route-level scope filtering). */
  partitions: {
    itemsByIdentity: Map<string, NormalizedEvidence[]>;
    incidentsByIdentity: Map<string, Incident[]>;
  };
  /** Identity key of an employee record id (never null for a non-empty id). */
  identityOfRecord: (employeeId: string) => string | null;
  /** The canonical result for an employee record id, or null. */
  assessmentFor: (employeeId: string) => AssessEmployeeResult | null;
}

// ─────────────────────────────────────────────────────────────
//  Population — everything the per-identity engine runs share
// ─────────────────────────────────────────────────────────────

interface Population {
  tables: RiskEvidenceTables;
  identityIndex: EmployeeIdentityIndex<EmployeeRow>;
  labels: OrgLabels;
  /** Employee record id → department label. */
  departments: Map<string, string | null>;
  /** Employee record id → row (lifecycle folding needs createdAt). */
  employeesById: Map<string, EmployeeRow>;
  /** The employment ledger, indexed by employee record id (empty for current mode). */
  employmentEvents: Map<string, EmploymentEvent[]>;
  /** Population-wide follow-ups + department labels — the monitored-department fact (§7.2) never narrows with the viewer. */
  monitoring: { followUps: RawRow[]; departments: Map<string, string | null> };
  /** Global normalized evidence + attributed incidents. */
  items: NormalizedEvidence[];
  incidents: Incident[];
  /** Identity key → every employee record id of that person. */
  idsByIdentity: Map<string, string[]>;
  /** Identity key → the primary employee record. */
  primariesByIdentity: Map<string, EmployeeRow>;
  itemsByIdentity: Map<string, NormalizedEvidence[]>;
  incidentsByIdentity: Map<string, Incident[]>;
  capaRowsByIdentity: Map<string, RawRow[]>;
  attendanceRowsByIdentity: Map<string, RawRow[]>;
  kpiScoresByIdentity: Map<string, MonthlyKpiScore[]>;
  identityOfRecord: (employeeId: string) => string | null;
}

const ownedBy = (recordScope: ReadonlySet<string>) => (id: unknown): boolean =>
  typeof id === 'string' && recordScope.has(id);

/**
 * Reduce the loaded tables to records owned by in-scope employee
 * records — the M0.5 read boundary, applied BEFORE normalization so
 * clustering and attribution never see an out-of-scope record:
 *   • employee-mandatory tables — the stored employeeId must be in scope;
 *   • CAPA — its employeeId or ANY relatedEmployeeIds entry in scope
 *     (the analysis record concerns every person it names);
 *   • complaint — its employeeId in scope, or no person and its CAPA kept;
 *   • attendance results / KPI scores — keyed by employee record id.
 * Unowned records (no person at all) belong to no department a scoped
 * viewer is accountable for and are dropped here.
 */
function restrictTables(
  tables: RiskEvidenceTables,
  recordScope: ReadonlySet<string>,
): RiskEvidenceTables {
  const inScope = ownedBy(recordScope);
  const personRow = (row: RawRow): boolean => !!row && inScope(row.employeeId);
  const capaRow = (row: RawRow): boolean =>
    !!row && (inScope(row.employeeId)
      || (Array.isArray(row.relatedEmployeeIds) && row.relatedEmployeeIds.some(inScope)));

  const capaCases = tables.capaCases.filter(capaRow);
  const keptCapaIds = new Set(capaCases.map((capa) => capa.id));
  const complaintRow = (row: RawRow): boolean => {
    if (!row) return false;
    if (row.employeeId) return inScope(row.employeeId);
    // Optionally linked (M0.4): no person — kept only through a kept CAPA.
    return Array.isArray(row.relatedCapaIds) && row.relatedCapaIds.some((id: unknown) => typeof id === 'string' && keptCapaIds.has(id));
  };

  return {
    ...tables,
    employees: tables.employees.filter((row) => !!row && inScope(row.id)),
    followUps: tables.followUps.filter(personRow),
    observations: tables.observations.filter(personRow),
    qualityDeductions: tables.qualityDeductions.filter(personRow),
    hrDeductions: tables.hrDeductions.filter(personRow),
    complaints: tables.complaints.filter(complaintRow),
    capaCases,
    attendanceResults: tables.attendanceResults.filter(
      (row) => !!row && inScope(row.employeeId ?? row.employeeSnapshot?.employeeId),
    ),
    kpiScores: new Map([...tables.kpiScores].filter(([employeeId]) => inScope(employeeId))),
  };
}

async function loadPopulation(
  endMonth: string,
  now: Date,
  options: { fromMonth?: string; recordScope?: ReadonlySet<string>; populationMode?: 'current' | 'historical' } = {},
): Promise<Population> {
  const [loaded, orgIndex, employmentEvents] = await Promise.all([
    loadRiskEvidenceTables(endMonth, options.fromMonth ? { fromMonth: options.fromMonth } : {}),
    loadOrgIndex(),
    // The ledger is needed only when a HISTORICAL frame decides
    // employment from periods; one cached read shared by the whole run.
    options.populationMode === 'historical'
      ? loadEmploymentEventIndex()
      : Promise.resolve(new Map<string, EmploymentEvent[]>()),
  ]);
  const tables = options.recordScope ? restrictTables(loaded, options.recordScope) : loaded;

  const employees = tables.employees.filter(
    (row): row is EmployeeRow => !!row && typeof row.id === 'string' && row.id !== '',
  );
  const employeesById = new Map(employees.map((row) => [row.id, row]));
  // Identity is scoped to the employee's company bucket (codes repeat
  // across companies by design) — the same resolver the v1 route uses.
  const identityIndex = dedupeEmployeesByIdentity(
    attachEmployeeCompanyId(orgIndex, employees as unknown as Array<Record<string, unknown>>) as unknown as EmployeeRow[],
  );
  const resolvedLabels = resolveEmployeeOrgLabelsMap(orgIndex, employees as Array<{ id: string }>);
  const labels: OrgLabels = new Map(
    [...resolvedLabels.entries()].map(([id, value]) => [id, { department: value.department, team: value.team }]),
  );
  const departments = new Map<string, string | null>();
  for (const employee of employees) departments.set(employee.id, labels.get(employee.id)?.department ?? null);

  // The monitored-department fact is population-wide: resolve labels
  // for EVERY employee record of the loaded population.
  const monitoringLabels = resolveEmployeeOrgLabelsMap(orgIndex, loaded.employees as Array<{ id: string }>);
  const monitoringDepartments = new Map<string, string | null>();
  for (const employee of loaded.employees) {
    if (employee && typeof employee.id === 'string') {
      monitoringDepartments.set(employee.id, monitoringLabels.get(employee.id)?.department ?? null);
    }
  }

  const identityOfRecord = (employeeId: string): string | null =>
    employeeId ? identityIndex.identityOf(employeeId) ?? employeeIdentityKey({ code: null, name: employeeId }) : null;

  // ── Identity → every employee record id ──
  const idsByIdentity = new Map<string, string[]>();
  for (const employee of employees) {
    const key = identityOfRecord(employee.id);
    if (!key) continue;
    const bucket = idsByIdentity.get(key);
    if (bucket) bucket.push(employee.id);
    else idsByIdentity.set(key, [employee.id]);
  }
  const primariesByIdentity = new Map<string, EmployeeRow>();
  for (const primary of identityIndex.primaries) {
    const key = identityOfRecord(primary.id);
    if (key && !primariesByIdentity.has(key)) primariesByIdentity.set(key, primary as EmployeeRow);
  }

  // ── ONE global normalize → cluster → attribute pass ──
  const allRecords = {
    followUps: tables.followUps,
    observations: tables.observations,
    qualityDeductions: tables.qualityDeductions,
    hrDeductions: tables.hrDeductions,
    complaints: tables.complaints,
    capaCases: tables.capaCases,
    attendanceResults: tables.attendanceResults,
  };
  // The RTDB rows are the stored shapes read as-is (no fabrication);
  // the single cast here is the retrieval boundary — the engine and
  // everything above it stay typed.
  const items = normalizeEvidenceAsOf(allRecords as never, now);
  const { incidents } = buildIncidents(items);
  attributeIncidents(incidents);

  // ── Per-person subsets ──
  // CAPA ownership: the primary employee AND every relatedEmployeeIds
  // entry (the analysis concerns all of them). Attendance results are
  // indexed by id here; their per-person mapping happens below.
  const capaAssociatedIds = new Map<string, string[]>();
  const capaRowById = new Map<string, RawRow>();
  for (const capa of tables.capaCases) {
    if (!capa || typeof capa.id !== 'string') continue;
    capaRowById.set(capa.id, capa);
    const ids = new Set<string>();
    if (typeof capa.employeeId === 'string' && capa.employeeId) ids.add(capa.employeeId);
    if (Array.isArray(capa.relatedEmployeeIds)) {
      for (const id of capa.relatedEmployeeIds) if (typeof id === 'string' && id) ids.add(id);
    }
    capaAssociatedIds.set(capa.id, [...ids]);
  }

  const itemsByIdentity = new Map<string, NormalizedEvidence[]>();
  const incidentsByIdentity = new Map<string, Incident[]>();
  const capaRowsByIdentity = new Map<string, RawRow[]>();
  const attendanceRowsByIdentity = new Map<string, RawRow[]>();
  for (const key of idsByIdentity.keys()) {
    itemsByIdentity.set(key, []);
    incidentsByIdentity.set(key, []);
    capaRowsByIdentity.set(key, []);
    attendanceRowsByIdentity.set(key, []);
  }
  const ownerIdsOf = (item: NormalizedEvidence): string[] => {
    if (item.source === 'capa') return capaAssociatedIds.get(item.recordId) ?? [];
    return item.employeeId ? [item.employeeId] : [];
  };

  // Attendance result ROWS map by their own employee link — NOT
  // through day items: a clean month (all presence days slimmed away)
  // still carries coverage (§7.2), while a day item exists only when a
  // day carried a decision.
  for (const row of tables.attendanceResults) {
    const employeeId = row?.employeeId ?? row?.employeeSnapshot?.employeeId;
    const key = employeeId ? identityOfRecord(employeeId) : null;
    if (key) attendanceRowsByIdentity.get(key)?.push(row);
  }

  for (const item of items) {
    for (const employeeId of ownerIdsOf(item)) {
      const key = identityOfRecord(employeeId);
      if (!key) continue;
      itemsByIdentity.get(key)?.push(item);
      if (item.source === 'capa') {
        const row = capaRowById.get(item.recordId);
        if (row) capaRowsByIdentity.get(key)?.push(row);
      }
    }
  }
  for (const incident of incidents) {
    const keys = new Set<string>();
    for (const member of incident.members) {
      for (const employeeId of ownerIdsOf(member)) {
        const key = identityOfRecord(employeeId);
        if (key) keys.add(key);
      }
    }
    for (const key of keys) incidentsByIdentity.get(key)?.push(incident);
  }

  // ── Frozen KPI scores merged per person (duplicate records = one history) ──
  const kpiScoresByIdentity = new Map<string, MonthlyKpiScore[]>();
  for (const [key, memberIds] of idsByIdentity) {
    kpiScoresByIdentity.set(key, mergedKpiScores(memberIds, tables.kpiScores));
  }

  return {
    tables,
    identityIndex,
    labels,
    departments,
    employeesById,
    employmentEvents,
    monitoring: { followUps: loaded.followUps, departments: monitoringDepartments },
    items,
    incidents,
    idsByIdentity,
    primariesByIdentity,
    itemsByIdentity,
    incidentsByIdentity,
    capaRowsByIdentity,
    attendanceRowsByIdentity,
    kpiScoresByIdentity,
    identityOfRecord,
  };
}

/** Departments with ≥ 1 internal follow-up in the frame — population-wide. */
function monitoredDepartmentsOf(population: Population, frameMonths: ReadonlyArray<string>): Set<string> {
  const frameSet = new Set(frameMonths);
  const out = new Set<string>();
  for (const followUp of population.monitoring.followUps) {
    if (!followUp || typeof followUp.employeeId !== 'string') continue;
    const monthKey = monthKeyOfRecord(followUp, SOURCE_MONTH_FIELDS.followUp);
    if (!monthKey || !frameSet.has(monthKey)) continue;
    const department = population.monitoring.departments.get(followUp.employeeId);
    if (department) out.add(department);
  }
  return out;
}

/** Restrict the engine loop to the identities of `onlyEmployeeIds` (empty = everyone). */
function selectTargets(
  population: Population,
  onlyEmployeeIds?: ReadonlyArray<string>,
  lifecycleAllowed?: ReadonlySet<string>,
): string[] {
  let everyone = [...population.idsByIdentity.keys()];
  // Lifecycle population (approved §1.3) narrows WHO is assessed — it
  // never changes what any assessed person's result is.
  if (lifecycleAllowed) everyone = everyone.filter((key) => lifecycleAllowed.has(key));
  if (!onlyEmployeeIds || onlyEmployeeIds.length === 0) return everyone;
  const wanted = new Set<string>();
  for (const employeeId of onlyEmployeeIds) {
    const key = population.identityOfRecord(employeeId);
    if (key) wanted.add(key);
  }
  return everyone.filter((key) => wanted.has(key));
}

// ─────────────────────────────────────────────────────────────
//  Lifecycle population (approved §1.3) — WHO is assessed per frame
//
//  current      → identities whose PRIMARY record is active.
//  historical   → identities the employment ledger places inside the
//                 frame: union of the member records' folded periods
//                 overlaps the frame's day range. A legacy archived
//                 row with NO ledger event and NO parseable archivedAt
//                 has no reliable boundary — it is INCLUDED (history
//                 preserved) and reported uncertain; it is never
//                 silently classified employed or not employed.
// ─────────────────────────────────────────────────────────────

export interface LifecycleVerdict {
  allowed: Set<string>;
  /** Identity keys whose inclusion rests on an undocumented date. */
  uncertain: Set<string>;
}

function frameDayRange(frameMonths: ReadonlyArray<string>): { startDay: string; endDay: string } | null {
  if (frameMonths.length === 0) return null;
  const first = monthRangeOf(frameMonths[0]);
  const last = monthRangeOf(frameMonths[frameMonths.length - 1]);
  if (!first || !last) return null;
  return { startDay: first.startDay, endDay: last.endDay };
}

function lifecycleAllowedIdentities(
  population: Population,
  mode: 'current' | 'historical',
  frameMonths: ReadonlyArray<string>,
): LifecycleVerdict {
  const allowed = new Set<string>();
  const uncertain = new Set<string>();

  if (mode === 'current') {
    for (const [key, primary] of population.primariesByIdentity) {
      if (normalizeEmployeeStatus(primary.status) === 'active') allowed.add(key);
    }
    return { allowed, uncertain };
  }

  const range = frameDayRange(frameMonths);
  if (!range) {
    // No resolvable frame range → fall back to the current rule.
    return lifecycleAllowedIdentities(population, 'current', frameMonths);
  }

  for (const [key, memberIds] of population.idsByIdentity) {
    const primary = population.primariesByIdentity.get(key);
    if (!primary) continue;
    const events: EmploymentEvent[] = [];
    let earliestCreated: string | null = null;
    for (const id of memberIds) {
      for (const event of population.employmentEvents.get(id) ?? []) events.push(event);
      const created = population.employeesById.get(id)?.createdAt ?? null;
      if (created && (earliestCreated === null || created < earliestCreated)) earliestCreated = created;
    }

    if (events.length === 0) {
      // No ledger history. Active/inactive rows carry no boundary
      // (employed through the present). A legacy ARCHIVED row without
      // events has no reliable date — the archivedAt stamp is the only
      // possible boundary; without it the verdict is uncertain.
      const status = normalizeEmployeeStatus(primary.status);
      if (status === 'archived') {
        const archivedDay = primary.archivedAt ? primary.archivedAt.slice(0, 10) : null;
        const parseable = !!archivedDay && /^\d{4}-\d{2}-\d{2}$/.test(archivedDay);
        if (!parseable) {
          allowed.add(key);
          uncertain.add(key);
        } else if (archivedDay! >= range.startDay && archivedDay! <= range.endDay) {
          // Employed through the archive day — the archive month itself.
          allowed.add(key);
        }
        // archived before the frame → not employed in it (excluded).
      } else {
        allowed.add(key);
      }
      continue;
    }

    const periods: EmploymentPeriod[] = foldEmploymentPeriods(events, earliestCreated);
    if (employmentOverlapsRange(periods, range.startDay, range.endDay)) allowed.add(key);
  }
  return { allowed, uncertain };
}

/**
 * The ONE engine invocation for a person and a frame — the list, the
 * trace and every trend point call this, so the same person + frame
 * always yields the same assessment.
 */
function assessIdentity(
  population: Population,
  key: string,
  context: { endMonth: string; now: Date; monitoredDepartments: ReadonlySet<string> },
): AssessEmployeeResult | null {
  const memberIds = population.idsByIdentity.get(key) ?? [];
  const primary = population.primariesByIdentity.get(key);
  if (!primary || memberIds.length === 0) return null;

  const departmentMonitored = memberIds.some((memberId) => {
    const department = population.departments.get(memberId);
    return !!department && context.monitoredDepartments.has(department);
  });

  return assessEmployeeFromEvidence({
    employeeId: primary.id,
    items: population.itemsByIdentity.get(key) ?? [],
    incidents: population.incidentsByIdentity.get(key) ?? [],
    capaCases: (population.capaRowsByIdentity.get(key) ?? []) as never,
    attendanceResults: (population.attendanceRowsByIdentity.get(key) ?? []) as never,
    endMonth: context.endMonth,
    assessmentMode: assessmentModeFor(context.endMonth, context.now),
    now: context.now,
    kpiScores: population.kpiScoresByIdentity.get(key) ?? [],
    departmentMonitored,
    sourcesStatus: population.tables.sourcesStatus,
  });
}

// ─────────────────────────────────────────────────────────────
//  Single frame
// ─────────────────────────────────────────────────────────────

export async function assessEmployeeScope(options: AssessScopeOptions): Promise<AssessScopeResult> {
  const frame = frameFor(options.endMonth);
  if (!frame) throw new Error(`risk-v2: invalid endMonth ${options.endMonth}`);
  const populationMode = options.populationMode ?? 'current';

  const population = await loadPopulation(options.endMonth, options.now, {
    recordScope: options.recordScope,
    populationMode,
  });
  const monitoredDepartments = monitoredDepartmentsOf(population, frame.months);
  const lifecycle = lifecycleAllowedIdentities(population, populationMode, frame.months);

  const assessments = new Map<string, AssessEmployeeResult>();
  for (const key of selectTargets(population, options.onlyEmployeeIds, lifecycle.allowed)) {
    const result = assessIdentity(population, key, {
      endMonth: options.endMonth,
      now: options.now,
      monitoredDepartments,
    });
    if (result) assessments.set(key, result);
  }

  const assessmentFor = (employeeId: string): AssessEmployeeResult | null => {
    const key = population.identityOfRecord(employeeId);
    return key ? assessments.get(key) ?? null : null;
  };

  return {
    tables: population.tables,
    frame,
    assessmentMode: assessmentModeFor(options.endMonth, options.now),
    identityIndex: population.identityIndex,
    labels: population.labels,
    assessments,
    primariesByIdentity: population.primariesByIdentity,
    monitoredDepartments,
    sourcesStatus: population.tables.sourcesStatus,
    global: { items: population.items, incidents: population.incidents },
    partitions: {
      itemsByIdentity: population.itemsByIdentity,
      incidentsByIdentity: population.incidentsByIdentity,
    },
    identityOfRecord: population.identityOfRecord,
    assessmentFor,
  };
}

// ─────────────────────────────────────────────────────────────
//  Trend — several frames over ONE evidence pass
// ─────────────────────────────────────────────────────────────

export interface AssessFrameResult {
  /** The frame's END month YYYY-MM — the series key. */
  monthKey: string;
  frame: AssessmentFrame;
  assessmentMode: AssessmentMode;
  /** Canonical results keyed by identity key. */
  assessments: Map<string, AssessEmployeeResult>;
}

export interface AssessTrendResult {
  /** Ascending frame-end months. */
  endMonths: string[];
  frames: AssessFrameResult[];
  sourcesStatus: Partial<Record<RiskSource, SourceReadStatus>>;
  identityOfRecord: (employeeId: string) => string | null;
  /** The primary employee record of each assessed identity (record ids for consumers' evidence). */
  primariesByIdentity: Map<string, EmployeeRow>;
  /** The canonical result of an employee record id at a frame-end month, or null. */
  assessmentFor: (monthKey: string, employeeId: string) => AssessEmployeeResult | null;
}

/**
 * Monthly v2 series over ONE global evidence pass. Each frame-end
 * month is assessed through the same assessIdentity() as the list and
 * the trace, with the evidence window of the EARLIEST frame loaded —
 * so every point equals the corresponding single-frame assessment
 * (no reload, no re-cluster, no truncated history).
 */
export async function assessScopeTrend(options: {
  /** Ascending frame-end month keys (each frame ends at that month). */
  endMonths: ReadonlyArray<string>;
  now: Date;
  /** Restrict to these employee record ids (employee mode). Omit = population. */
  onlyEmployeeIds?: ReadonlyArray<string>;
  /** The viewer's authorized employee record ids — see AssessScopeOptions.recordScope. */
  recordScope?: ReadonlySet<string>;
}): Promise<AssessTrendResult> {
  const endMonths = [...options.endMonths];
  if (endMonths.length === 0) throw new Error('risk-v2: a trend needs at least one frame');
  const lastEnd = endMonths[endMonths.length - 1];
  if (!frameFor(lastEnd)) throw new Error(`risk-v2: invalid endMonth ${lastEnd}`);

  const population = await loadPopulation(lastEnd, options.now, {
    fromMonth: earliestEvidenceMonth(endMonths[0]),
    recordScope: options.recordScope,
    populationMode: 'historical',
  });

  const frames: AssessFrameResult[] = [];
  const currentMonth = monthKeyOfDate(options.now);
  for (const endMonth of endMonths) {
    const frame = frameFor(endMonth);
    if (!frame) throw new Error(`risk-v2: invalid endMonth ${endMonth}`);
    // Per-frame lifecycle: the current frame assesses active employees;
    // past frames assess everyone the ledger employed in the frame.
    const frameMode = frame.to === currentMonth ? 'current' : 'historical';
    const lifecycle = lifecycleAllowedIdentities(population, frameMode, frame.months);
    const monitoredDepartments = monitoredDepartmentsOf(population, frame.months);
    const assessments = new Map<string, AssessEmployeeResult>();
    for (const key of selectTargets(population, options.onlyEmployeeIds, lifecycle.allowed)) {
      const result = assessIdentity(population, key, {
        endMonth,
        now: options.now,
        monitoredDepartments,
      });
      if (result) assessments.set(key, result);
    }
    frames.push({
      monthKey: endMonth,
      frame,
      assessmentMode: assessmentModeFor(endMonth, options.now),
      assessments,
    });
  }

  const byMonth = new Map(frames.map((f) => [f.monthKey, f.assessments]));
  const assessmentFor = (monthKey: string, employeeId: string): AssessEmployeeResult | null => {
    const key = population.identityOfRecord(employeeId);
    return key ? byMonth.get(monthKey)?.get(key) ?? null : null;
  };

  return {
    endMonths,
    frames,
    sourcesStatus: population.tables.sourcesStatus,
    identityOfRecord: population.identityOfRecord,
    primariesByIdentity: population.primariesByIdentity,
    assessmentFor,
  };
}

/** Merge the frozen scores of a person's duplicate records, month by month. */
function mergedKpiScores(
  employeeIds: ReadonlyArray<string>,
  kpiScores: ReadonlyMap<string, MonthlyKpiScore[]>,
): MonthlyKpiScore[] {
  const byMonth = new Map<string, number | null>();
  for (const employeeId of employeeIds) {
    for (const entry of kpiScores.get(employeeId) ?? []) {
      const existing = byMonth.get(entry.monthKey);
      if (existing === undefined || (existing === null && entry.score !== null)) {
        byMonth.set(entry.monthKey, entry.score);
      }
    }
  }
  return [...byMonth.entries()]
    .map(([monthKey, score]) => ({ monthKey, score }))
    .sort((a, b) => (a.monthKey < b.monthKey ? -1 : 1));
}
