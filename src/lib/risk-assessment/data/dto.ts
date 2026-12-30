// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Route DTO builders (server)
//
//  The ONE place that turns engine results into the JSON the three
//  Risk Center routes return under `riskAssessment`. The SHAPES live
//  in ../contract.ts (pure — shared with the client); this module
//  only fills them:
//
//    • a v2 engine failure becomes an explicit `available:false`
//      envelope — never a 500 of the legacy v1 fields;
//    • status / classification / index / confidence are passed through
//      canonical, evidence detail is projected through the viewer's
//      section gate (§9);
//    • nothing here computes a risk value — the engine already did.
//
//  No db, no clock: `now` and permissions are passed in by the route.
// ══════════════════════════════════════════════════════════════

import { compareAssessments, type AssessEmployeeResult } from '../assessment';
import {
  RESTRICTED_SOURCES_NOTICE,
  type SourceReadStatus,
  type TraceEvidence,
  type TraceExcludedItem,
  type TraceIncident,
  type TraceRecordSummaries,
  type V2CountSummary,
  type V2DimensionRow,
  type V2EmployeeRow,
  type V2EnvelopeBase,
  type V2ListAssessment,
  type V2TraceAssessment,
  type V2TrendComparison,
  type V2TrendComparisons,
  type V2TrendEmployeePoint,
  type V2TrendPopulationPoint,
  type V2TrendAssessment,
  type V2UnavailableReason,
} from '../contract';
import { assessmentModeFor, frameFor, isFutureMonth, isValidMonthKey, monthKeyOfDate, windowMonthsOf } from '../frame';
import { CONFIG_FINGERPRINT, FRAME_MONTHS, RISK_METHODOLOGY_VERSION } from '../methodology.v2';
import { categoryLabel, followUpTypeLabel, complaintTypeLabel, deductionTypeLabel, capaIssueCategoryLabel, capaRootCauseLabel, type PresentationLabels } from '../presentation';
import { dimensionDisplayRowsOf } from '../dimension-display';
import type { OrganizationalRiskAssessment } from '../organizational-risk';
import {
  projectAssessment,
  type ProjectionOptions,
  type SourceVisibility,
} from '../projection';
import type {
  AssessmentStatus,
  ConfidenceLevel,
  EvidenceReason,
  Incident,
  NormalizedEvidence,
  PendingItem,
  RiskCategory,
  RiskClassification,
  RiskSource,
  ScenarioResult,
} from '../types';

export {
  RESTRICTED_SOURCES_NOTICE,
  type SourceReadStatus,
  type TraceEvidence,
  type TraceExcludedItem,
  type TraceIncident,
  type TraceRecordSummaries,
  type V2CountSummary,
  type V2DimensionRow,
  type V2EmployeeRow,
  type V2EnvelopeBase,
  type V2ListAssessment,
  type V2TraceAssessment,
  type V2TrendComparison,
  type V2TrendComparisons,
  type V2TrendEmployeePoint,
  type V2TrendPopulationPoint,
  type V2TrendAssessment,
  type V2UnavailableReason,
} from '../contract';

// ─────────────────────────────────────────────────────────────
//  Frame end month + envelope
// ─────────────────────────────────────────────────────────────

/**
 * The v2 frame END month behind the legacy `month` parameter.
 * No month → the current month. A value that is not a real calendar
 * month, or a month that has not started yet, cannot be assessed and
 * is reported as invalid — the legacy fields keep their own handling.
 */
export function resolveFrameEndMonth(
  monthParam: string | null,
  now: Date,
): { endMonth: string; invalid: boolean } {
  if (monthParam === null) return { endMonth: monthKeyOfDate(now), invalid: false };
  if (!isValidMonthKey(monthParam) || isFutureMonth(monthParam, now) || !frameFor(monthParam)) {
    return { endMonth: '', invalid: true };
  }
  return { endMonth: monthParam, invalid: false };
}

interface EnvelopeContext {
  now: Date;
  restrictedSources: ReadonlyArray<RiskSource>;
}

export function v2Envelope(
  context: EnvelopeContext,
  fields: Pick<V2EnvelopeBase, 'assessmentMode' | 'frame' | 'sourcesStatus'>,
): V2EnvelopeBase {
  return {
    methodologyVersion: RISK_METHODOLOGY_VERSION,
    configFingerprint: CONFIG_FINGERPRINT,
    available: true,
    unavailableReason: null,
    ...fields,
    frameMonths: FRAME_MONTHS,
    computedAt: context.now.toISOString(),
    restrictedSources: [...context.restrictedSources],
    notice: context.restrictedSources.length > 0 ? RESTRICTED_SOURCES_NOTICE : null,
  };
}

export function v2UnavailableEnvelope(
  context: EnvelopeContext,
  reason: V2UnavailableReason,
): V2EnvelopeBase {
  return {
    methodologyVersion: RISK_METHODOLOGY_VERSION,
    configFingerprint: CONFIG_FINGERPRINT,
    available: false,
    unavailableReason: reason,
    assessmentMode: null,
    frame: null,
    frameMonths: FRAME_MONTHS,
    computedAt: context.now.toISOString(),
    restrictedSources: [...context.restrictedSources],
    notice: null,
    sourcesStatus: null,
  };
}

export function v2ListUnavailable(context: EnvelopeContext, reason: V2UnavailableReason): V2ListAssessment {
  return { ...v2UnavailableEnvelope(context, reason), employees: null, summary: null, organizationalRisk: null };
}

export function v2TraceUnavailable(context: EnvelopeContext, reason: V2UnavailableReason): V2TraceAssessment {
  return {
    ...v2UnavailableEnvelope(context, reason),
    employeeId: null,
    assessment: null,
    evidence: null,
    records: null,
  };
}

export function v2TrendUnavailable(context: EnvelopeContext, reason: V2UnavailableReason): V2TrendAssessment {
  return {
    ...v2UnavailableEnvelope(context, reason),
    mode: 'organization',
    employeeId: null,
    months: null,
    series: null,
    comparisons: null,
  };
}

const restrictedIn = (visibility: SourceVisibility) => (source: RiskSource): boolean =>
  visibility[source] === false;

// ─────────────────────────────────────────────────────────────
//  List row + counts
// ─────────────────────────────────────────────────────────────

const dimensionRows = (result: AssessEmployeeResult, options: ProjectionOptions): V2DimensionRow[] =>
  projectAssessment(result, options).dimensions.map((d) => ({
    dimension: d.dimension,
    classification: d.classification,
    index: d.index,
    scenarioCount: d.scenarios.length,
  }));

export function v2EmployeeRow(
  result: AssessEmployeeResult,
  options: ProjectionOptions,
): V2EmployeeRow {
  const projected = projectAssessment(result, options);
  return {
    employeeId: result.assessment.employeeId,
    status: projected.status,
    classification: projected.classification,
    index: projected.index,
    breadthRaised: projected.breadthRaised,
    confidence: projected.confidence,
    pendingCount: projected.pendingVerification.count,
    undeterminedCount: projected.undeterminedCount,
    dimensions: projected.dimensions.map((d) => ({
      dimension: d.dimension,
      classification: d.classification,
      index: d.index,
      scenarioCount: d.scenarios.length,
    })),
    // §1.1 — the complete five-dimension display set (derived display
    // rows; the canonical classification/index above are untouched).
    dimensionStates: dimensionDisplayRowsOf(projected),
    kpiSignal: projected.kpiSignal,
    correctiveEffectiveness: projected.correctiveEffectiveness,
  };
}

const ZERO_STATUS: Record<AssessmentStatus, number> = {
  ASSESSED: 0, NO_IDENTIFIED_RISK: 0, PENDING_VERIFICATION: 0, INSUFFICIENT_DATA: 0,
};
const ZERO_CLASS: Record<RiskClassification, number> = { low: 0, medium: 0, high: 0, critical: 0 };
const ZERO_CONF: Record<ConfidenceLevel, number> = { HIGH: 0, MEDIUM: 0, LOW: 0 };

export function v2CountSummary(
  rows: ReadonlyArray<Pick<V2EmployeeRow, 'status' | 'classification' | 'confidence' | 'breadthRaised' | 'pendingCount'>>,
): V2CountSummary {
  const summary: V2CountSummary = {
    employees: rows.length,
    byStatus: { ...ZERO_STATUS },
    byClassification: { ...ZERO_CLASS },
    byConfidence: { ...ZERO_CONF },
    breadthRaised: 0,
    pendingVerification: 0,
  };
  for (const row of rows) {
    summary.byStatus[row.status] += 1;
    summary.byConfidence[row.confidence.level] += 1;
    if (row.classification) summary.byClassification[row.classification] += 1;
    if (row.breadthRaised) summary.breadthRaised += 1;
    if (row.pendingCount > 0) summary.pendingVerification += 1;
  }
  return summary;
}

// ─────────────────────────────────────────────────────────────
//  Trace — evidence breakdown
// ─────────────────────────────────────────────────────────────

/** Upper bound on the excluded list — counts per reason stay complete. */
const MAX_EXCLUDED_ITEMS = 150;

export function buildTraceEvidence(
  result: AssessEmployeeResult,
  options: ProjectionOptions & { maxExcluded?: number; labels?: PresentationLabels },
): TraceEvidence {
  const { assessment, evidence } = result;
  const restricted = restrictedIn(options.visibility);
  const itemVisible = (item: NormalizedEvidence): boolean => !restricted(item.source);
  const incidentVisible = (incident: Incident): boolean => incident.members.some(itemVisible);

  const windowMonths = windowMonthsOf(assessment.frame).sort();
  const windowSet = new Set(windowMonths);
  const frameSet = new Set(assessment.frame.months);
  // A record with no attributable month is never hidden for that reason.
  const monthOf = (value: string | null): boolean => value === null || windowSet.has(value);

  const toTrace = (incident: Incident, scenarioCategory: RiskCategory | null): TraceIncident => ({
    key: incident.key,
    category: incident.category,
    // §1.4 — the business label resolves server-side, AFTER the
    // restricted-source projection: a hidden source can never leak a
    // label the viewer may not see.
    categoryLabel: categoryLabel(incident.category, 'ar', options.labels),
    dimension: incident.dimension,
    severity: incident.severity ? incident.severity.value : null,
    isoDay: incident.isoDay,
    monthKey: incident.monthKey,
    weight: incident.weight,
    responsibility: incident.responsibility,
    responsibilityBasis: incident.responsibilityBasis,
    verification: incident.verification,
    possibleOverlap: incident.possibleOverlap,
    scenarioCategory,
    members: incident.members.filter(itemVisible).map((member) => ({
      key: member.key,
      source: member.source,
      recordId: member.recordId,
      state: member.state,
      stateReason: member.stateReason,
      legacyNoApproval: member.legacyNoApproval,
    })),
  });
  const byDayDesc = (a: TraceIncident, b: TraceIncident): number =>
    (b.isoDay ?? '').localeCompare(a.isoDay ?? '') || a.key.localeCompare(b.key);

  // ── Included: exactly the incidents a VISIBLE scenario counts ──
  const scenarioOf = new Map<string, ScenarioResult>();
  for (const scenario of result.scenarios) {
    if (!scenario.sources.some((source) => !restricted(source))) continue;
    for (const key of scenario.incidentKeys) scenarioOf.set(key, scenario);
  }
  const included: TraceIncident[] = [];
  for (const incident of evidence.incidents) {
    const scenario = scenarioOf.get(incident.key);
    if (scenario && incidentVisible(incident)) included.push(toTrace(incident, scenario.category));
  }
  included.sort(byDayDesc);

  // ── History (R2 context) + organizational attribution ──
  const history: TraceIncident[] = [];
  const organizational: TraceIncident[] = [];
  for (const incident of evidence.incidents) {
    if (!monthOf(incident.monthKey) || !incidentVisible(incident)) continue;
    if (incident.weight > 0) {
      // Scored, but in one of the two preceding frames — not this one.
      if (!frameSet.has(incident.monthKey ?? '')) history.push(toTrace(incident, null));
    } else if (incident.responsibility !== 'UNDETERMINED') {
      organizational.push(toTrace(incident, null));
    }
  }
  history.sort(byDayDesc);
  organizational.sort(byDayDesc);

  // ── Items: pending / excluded / outside the window ──
  const pending: PendingItem[] = [...assessment.pendingVerification.items]
    .filter((item) => !restricted(item.source))
    .sort((a, b) => (b.isoDay ?? '').localeCompare(a.isoDay ?? '') || a.key.localeCompare(b.key));
  const excluded: TraceExcludedItem[] = [];
  const excludedByReason: Partial<Record<EvidenceReason, number>> = {};
  let outsideWindow = 0;
  const maxExcluded = options.maxExcluded ?? MAX_EXCLUDED_ITEMS;
  for (const item of evidence.items) {
    if (!itemVisible(item)) continue;
    if (!monthOf(item.monthKey)) {
      outsideWindow += 1;
      continue;
    }
    if (item.state !== 'EXCLUDED' || !item.stateReason) continue;
    excludedByReason[item.stateReason] = (excludedByReason[item.stateReason] ?? 0) + 1;
    excluded.push({
      key: item.key,
      source: item.source,
      recordId: item.recordId,
      reason: item.stateReason,
      isoDay: item.isoDay,
    });
  }
  excluded.sort(
    (a, b) => (b.isoDay ?? '').localeCompare(a.isoDay ?? '') || a.key.localeCompare(b.key),
  );
  if (excluded.length > maxExcluded) excluded.length = maxExcluded;

  return {
    included,
    history,
    organizational,
    pending,
    excluded,
    excludedByReason,
    outsideWindow,
    window: { from: windowMonths[0], to: windowMonths[windowMonths.length - 1] },
  };
}

// ─────────────────────────────────────────────────────────────
//  Trace — record summaries (projection-only)
// ─────────────────────────────────────────────────────────────

type RawRow = Record<string, any>;
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const flag = (value: unknown): boolean | null => (typeof value === 'boolean' ? value : null);

/** Record-table sources — attendance is summarised per DAY below, not per row. */
type RecordSource = Exclude<RiskSource, 'attendance'>;

/** The summary table each record source's rows are looked up in. */
const SUMMARY_TABLE: Record<RecordSource, keyof Omit<TraceRecordSummaries, 'attendance'>> = {
  followUp: 'followUps',
  observation: 'observations',
  qualityDeduction: 'qualityDeductions',
  hrDeduction: 'hrDeductions',
  complaint: 'complaints',
  capa: 'capaCases',
};

/** Summaries carry presentation fields only — never a free-form payload. */
const SUMMARY_FIELDS: Record<RecordSource, (row: RawRow) => RawRow> = {
  followUp: (f) => ({
    id: f.id, date: text(f.date), subject: text(f.subject), type: text(f.followUpType),
    status: text(f.status), priorityLevel: text(f.priorityLevel),
    responsiblePersonName: text(f.responsiblePersonName), relatedCapaId: text(f.relatedCapaId) ?? null,
  }),
  observation: (o) => ({
    id: o.id, observationDate: text(o.observationDate), month: text(o.month),
    categoryId: text(o.categoryId), severity: text(o.severity),
    approvalStatus: text(o.approvalStatus), isBonus: flag(o.isBonus),
    applyPointDeduction: flag(o.applyPointDeduction), relatedCapaId: text(o.relatedCapaId) ?? null,
  }),
  qualityDeduction: (q) => ({
    id: q.id, date: text(q.date), type: text(q.type), description: text(q.description),
    approvalStatus: text(q.approvalStatus), deductionDays: typeof q.deductionDays === 'number' ? q.deductionDays : null,
    relatedCapaId: text(q.relatedCapaId) ?? null,
  }),
  hrDeduction: (h) => ({
    id: h.id, deductionDate: text(h.deductionDate), type: text(h.type), reason: text(h.reason),
    status: text(h.status), relatedCapaId: text(h.relatedCapaId) ?? null,
  }),
  complaint: (c) => ({
    id: c.id, createdAt: text(c.createdAt), status: text(c.status), title: text(c.title),
    complaintType: text(c.complaintType), severity: text(c.severity),
  }),
  capa: (c) => ({
    id: c.id, title: text(c.title), status: text(c.status), priority: text(c.priority),
    issueCategory: text(c.issueCategory), rootCauseCategory: text(c.rootCauseCategory),
    impactLevel: text(c.impactLevel), correctiveStatus: text(c.correctiveStatus),
    correctiveDueDate: text(c.correctiveDueDate), verificationResult: text(c.verificationResult),
    verificationDate: text(c.verificationDate), closedAt: text(c.closedAt), createdAt: text(c.createdAt),
  }),
};

/** Stored status vocabularies that appear as a summary's secondary text. */
const STATUS_AR: Record<string, string> = {
  // follow-ups
  open: 'مفتوحة', under_review: 'قيد المراجعة', under_follow_up: 'قيد المتابعة',
  resolved: 'منتهية', cancelled: 'ملغاة', closed: 'مغلقة', done: 'منجزة',
  // approvals / deductions
  draft: 'مسودة', pending: 'بانتظار الاعتماد', approved: 'معتمد', rejected: 'مرفوض',
  // complaints
  new: 'جديدة', in_progress: 'قيد المعالجة', resolved_accepted: 'تم قبول الحل', closed_no_action: 'أُغلقت دون إجراء',
  // CAPA
  investigation: 'تحقيق', root_cause_analysis: 'تحليل السبب الجذري', corrective_action: 'الإجراء التصحيحي',
  preventive_action: 'الإجراء الوقائي', verification: 'التحقق', reopened: 'أُعيد فتحها',
};

/** Arabic status label for a summary row — unknown keys stay readable. */
function statusAr(value: string | null): string | null {
  if (!value) return null;
  return STATUS_AR[value] ?? value;
}

/**
 * §1.4 — resolved business labels for exactly the fields that render.
 * Applied per summary AFTER the restricted-source projection, with
 * master-data maps the caller loaded (never a second read here).
 */
function withSummaryLabels(
  source: RecordSource,
  summary: RawRow,
  labels?: PresentationLabels,
): RawRow {
  switch (source) {
    case 'followUp':
      return { ...summary, typeLabel: followUpTypeLabel(summary.type as string | null, 'ar', labels), statusLabel: statusAr(summary.status as string | null) };
    case 'observation':
      return { ...summary, categoryLabel: categoryLabel(summary.categoryId ? `obs:${summary.categoryId}` : null, 'ar', labels) };
    case 'qualityDeduction':
      return { ...summary, typeLabel: deductionTypeLabel(summary.type as string | null, 'ar'), statusLabel: statusAr(summary.approvalStatus as string | null) };
    case 'hrDeduction':
      return { ...summary, typeLabel: deductionTypeLabel(summary.type as string | null, 'ar'), statusLabel: statusAr(summary.status as string | null) };
    case 'complaint':
      return { ...summary, complaintTypeLabel: complaintTypeLabel(summary.complaintType as string | null, 'ar', labels), statusLabel: statusAr(summary.status as string | null) };
    case 'capa':
      return {
        ...summary,
        issueCategoryLabel: capaIssueCategoryLabel(summary.issueCategory as string | null, 'ar'),
        rootCauseLabel: capaRootCauseLabel(summary.rootCauseCategory as string | null, 'ar'),
        statusLabel: statusAr(summary.status as string | null),
      };
    default:
      return summary;
  }
}

/** One summary per attendance DAY — the evidence unit. */
function attendanceDaySummary(result: RawRow, date: string): RawRow {
  const day = (Array.isArray(result.daily) ? result.daily : []).find(
    (d: RawRow) => d && d.date === date,
  );
  const number = (value: unknown): number | null => (typeof value === 'number' ? value : null);
  return {
    resultId: result.id ?? null,
    month: text(result.month),
    date,
    status: day ? text(day.status) : null,
    ruleApplied: day ? text(day.ruleApplied) : null,
    lateTier: day ? text(day.lateTier) : null,
    deductionDays: day ? number(day.deductionDays) : null,
    lateDeductionDays: day ? number(day.lateDeductionDays) : null,
    absenceDeductionDays: day ? number(day.absenceDeductionDays) : null,
    singleFingerprintDeductionDays: day ? number(day.singleFingerprintDeductionDays) : null,
    waived: day ? flag(day.waived) : null,
    autoFree: day ? flag(day.autoFree) : null,
  };
}

export interface TraceRecordsInput {
  /** Raw source rows, ALREADY reduced to the employee's own records and to the viewer's scope. */
  rows: {
    followUps: RawRow[];
    observations: RawRow[];
    qualityDeductions: RawRow[];
    hrDeductions: RawRow[];
    complaints: RawRow[];
    capaCases: RawRow[];
    attendanceResults: RawRow[];
  };
}

/**
 * Presentation summaries for exactly the record ids the trace lists
 * and the viewer may see. A record that is not listed, or whose source
 * is restricted, is never summarised.
 */
export function buildTraceRecords(
  evidence: TraceEvidence,
  records: TraceRecordsInput,
  visibility: SourceVisibility,
  labels?: PresentationLabels,
): TraceRecordSummaries {
  const restricted = restrictedIn(visibility);
  const wanted = new Map<RiskSource, Set<string>>();
  const want = (source: RiskSource, recordId: string): void => {
    if (restricted(source)) return;
    let set = wanted.get(source);
    if (!set) {
      set = new Set();
      wanted.set(source, set);
    }
    set.add(recordId);
  };
  for (const incident of [...evidence.included, ...evidence.history, ...evidence.organizational]) {
    for (const member of incident.members) want(member.source, member.recordId);
  }
  for (const item of evidence.pending) want(item.source, item.recordId);
  for (const item of evidence.excluded) want(item.source, item.recordId);

  const out: TraceRecordSummaries = {
    followUps: [],
    observations: [],
    qualityDeductions: [],
    hrDeductions: [],
    complaints: [],
    capaCases: [],
    attendance: [],
  };
  const ids = (source: RiskSource): Set<string> => wanted.get(source) ?? new Set();
  for (const source of Object.keys(SUMMARY_TABLE) as RecordSource[]) {
    if (restricted(source)) continue;
    const table = SUMMARY_TABLE[source];
    const rowById = new Map(records.rows[table].map((row) => [row.id as string, row]));
    for (const id of ids(source)) {
      const row = rowById.get(id);
      if (row) out[table].push(withSummaryLabels(source, SUMMARY_FIELDS[source](row), labels));
    }
  }
  // Attendance record ids are `${resultId}#${date}`.
  const resultById = new Map(records.rows.attendanceResults.map((row) => [row.id as string, row]));
  for (const id of ids('attendance')) {
    const hash = id.lastIndexOf('#');
    const result = resultById.get(id.slice(0, hash));
    if (result && hash > 0) out.attendance.push(attendanceDaySummary(result, id.slice(hash + 1)));
  }
  return out;
}

// ─────────────────────────────────────────────────────────────
//  Trend — per-frame points and comparisons
// ─────────────────────────────────────────────────────────────

/** One frame of the per-employee series. */
export function v2TrendEmployeePoint(
  monthKey: string,
  result: AssessEmployeeResult,
  options: ProjectionOptions,
  now: Date,
): V2TrendEmployeePoint {
  const projected = projectAssessment(result, options);
  return {
    monthKey,
    frame: result.assessment.frame,
    assessmentMode: assessmentModeFor(result.assessment.frame.to, now),
    status: projected.status,
    classification: projected.classification,
    index: projected.index,
    breadthRaised: projected.breadthRaised,
    confidence: projected.confidence,
    dimensions: dimensionRows(result, options),
    kpiSignal: projected.kpiSignal,
    correctiveEffectiveness: projected.correctiveEffectiveness,
    pendingCount: projected.pendingVerification.count,
  };
}

/**
 * One frame of the population series — COUNTS per classification,
 * never an average of an ordinal index (§10, §11).
 */
export function v2TrendPopulationPoint(
  monthKey: string,
  results: ReadonlyArray<AssessEmployeeResult>,
  options: ProjectionOptions,
  now: Date,
): V2TrendPopulationPoint {
  const rows = results.map((result) => v2EmployeeRow(result, options));
  return {
    monthKey,
    frame: frameFor(monthKey)!,
    assessmentMode: assessmentModeFor(monthKey, now),
    ...v2CountSummary(rows),
  };
}

function comparison(
  current: AssessEmployeeResult,
  previous: AssessEmployeeResult,
): V2TrendComparison {
  return {
    ...compareAssessments(current.assessment, previous.assessment),
    fromMonthKey: previous.assessment.frame.to,
    toMonthKey: current.assessment.frame.to,
  };
}

/**
 * Last frame against the first frame of the window and against the
 * frame before it. null when the window holds fewer than two frames —
 * a single frame has nothing to be compared with.
 */
export function v2TrendComparisons(
  series: ReadonlyArray<{ monthKey: string; result: AssessEmployeeResult }>,
): V2TrendComparisons {
  if (series.length < 2) return { vsFirst: null, vsPrevious: null };
  const first = series[0];
  const previous = series[series.length - 2];
  const last = series[series.length - 1];
  return {
    vsFirst: comparison(last.result, first.result),
    vsPrevious: comparison(last.result, previous.result),
  };
}

// ─────────────────────────────────────────────────────────────
//  Organizational projection (§9 applied to domain C)
// ─────────────────────────────────────────────────────────────

/**
 * Project the organizational rollup for one viewer. Department and
 * process classification/index stay CANONICAL aggregates (like an
 * employee's overall classification); only the scenario and queue
 * entries whose evidence comes exclusively from restricted sources are
 * omitted — never zeroed, never replaced by a placeholder.
 */
export function projectOrganizationalRisk(
  org: OrganizationalRiskAssessment,
  visibility: SourceVisibility,
  labels?: PresentationLabels,
): OrganizationalRiskAssessment {
  const restricted = restrictedIn(visibility);
  const visible = (sources: ReadonlyArray<RiskSource>): boolean =>
    sources.length > 0 && sources.some((source) => !restricted(source));

  const departments = org.departments
    .map((department) => ({
      ...department,
      scenarios: department.scenarios.filter((scenario) => visible(scenario.sources)),
    }))
    .filter((department) => department.scenarios.length > 0);

  const processView = org.processView
    .filter((group) => visible(group.sources))
    .map((group) => ({
      ...group,
      // §1.4 — labels resolve AFTER the visibility filter (nothing
      // reveals a hidden group by its label). Process-view categories
      // may be dynamic (obs:/cmp: when no CAPA governs) — the general
      // resolver covers both vocabularies.
      categoryLabel: categoryLabel(group.category, 'ar', labels),
      rootCauseLabel: group.rootCause ? capaRootCauseLabel(group.rootCause, 'ar') : undefined,
    }));
  const unattributed = org.unattributed.filter((entry) => visible(entry.sources));

  return {
    ...org,
    departments,
    processView,
    unattributed,
    undeterminedCount: unattributed.filter((entry) => entry.kind === 'UNDETERMINED_INCIDENT').length,
  };
}
