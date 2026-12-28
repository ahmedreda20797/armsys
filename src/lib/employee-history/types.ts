// ══════════════════════════════════════════════════════════════
//  Employee History Intelligence — Type Layer (Phase 3 §4)
//
//  FULL available history for ONE employee: earliest recorded date →
//  current date, across the authoritative sources, with explicit
//  HISTORICAL COVERAGE (§4.3) — registration vs employment vs first
//  operational records, complete/partial/none months, and disclosed
//  limitations (historical org context only where snapshots carry
//  it — never assumed from the present).
//
//  HARD RULES (mirrors performance-intelligence):
//    • Canonical KPI values are consumed VERBATIM from monthSnapshots
//      (frozen-first); the live pipeline is used ONLY for the current
//      open month. Historical open months surface as unavailable —
//      they are never recomputed from today's data.
//    • Risk values are the canonical computeRisk over month-attributed
//      factor counts (lib/risk-intelligence/factors) — never a second
//      formula. The risk-v2 frame series (§11) rides beside it; the
//      matrix index is never averaged.
//    • Missing data is an explicit status — never zero, never silence.
//    • Every fact references its source record ids (traceability).
// ══════════════════════════════════════════════════════════════

import type { RiskAssessmentSummary } from '@/lib/risk-assessment/contract';

/** The authoritative sources the unified timeline consumes. */
export type HistorySourceModule =
  | 'followUps'
  | 'qualityObservations'
  | 'qualityDeductions'
  | 'hrDeductions'
  | 'complaints'
  | 'capaCases'
  | 'kpi'
  | 'attendance';

/** One unified timeline event (deduplicated across related modules). */
export interface HistoryTimelineEvent {
  /** Stable id: `${source}:${recordId}`. */
  id: string;
  source: HistorySourceModule;
  /** The owning record id (drill-down). */
  recordId: string;
  employeeId: string;
  /** Business date of the event (YYYY-MM-DD or ISO as stored). */
  date: string;
  /** Record creation timestamp where relevant (null when absent). */
  createdAt: string | null;
  /** Stored classification (type / category / priority — as stored). */
  classification: string | null;
  /** Stored status (as stored). */
  status: string | null;
  /** Result/measurement where the source carries one (points, days…). */
  measurement: string | null;
  /** Human summary line (Arabic, from stored fields only). */
  summary: string;
  /** Related record ids in OTHER modules (never duplicated as events). */
  relatedIds: Array<{ source: HistorySourceModule; recordId: string }>;
}

/** Per-source availability over the employee's loaded history. */
export interface SourceCoverage {
  source: HistorySourceModule;
  /** Earliest attributed business date (null = no records at all). */
  firstDate: string | null;
  lastDate: string | null;
  totalRecords: number;
  /** Months (YYYY-MM) with ≥1 attributed record — ascending. */
  monthsWithData: string[];
}

/** §4.3 — the historical coverage indicator. */
export interface HistoryCoverage {
  /** Employee record creation timestamp (registration). */
  employeeCreatedAt: string | null;
  /** Stored hire date (may be absent — employment start unknown). */
  hireDate: string | null;
  /** Earliest attributed date across ALL sources (null = no history). */
  firstRecordedDate: string | null;
  firstOperationalSource: HistorySourceModule | null;
  /** First month with a stored KPI snapshot entry for the employee. */
  firstKpiMonth: string | null;
  /** First month with a stored attendance result. */
  firstAttendanceMonth: string | null;
  /** Analysis window actually used (ascending YYYY-MM). */
  windowMonths: string[];
  perSource: SourceCoverage[];
  /** Months where NO source carries data (inside the window). */
  emptyMonths: string[];
  /**
   * Months whose ONLY data absence is the KPI snapshot (an open
   * historical month) — surfaced as partial, never zero-filled.
   */
  monthsWithoutKpi: string[];
  /** Reliability banner for the analysis (Arabic, rendered verbatim). */
  reliabilityNote: string;
  /**
   * True when the employee's CURRENT org attributes are the only org
   * context available (historical org changes are not stored) —
   * snapshot-carried historical departments are used where present.
   */
  orgContextIsCurrentOnly: boolean;
}

/** Bucket granularity for period aggregation (§4.4). */
export type HistoryGranularity = 'month' | 'quarter' | 'half' | 'annual' | 'full';

/** Canonical KPI slice inside a bucket month (frozen-first). */
export interface BucketKpiMonth {
  month: string;
  /** Frozen snapshot entry score (employeeScores) — null when absent. */
  frozenScore: number | null;
  /** Frozen framework weightedTotal (kpiResults) — null when absent. */
  frozenWeightedTotal: number | null;
  /** Snapshot status for the month (null = no snapshot doc). */
  snapshotStatus: 'open' | 'closed' | null;
}

/** One aggregated period bucket. */
export interface HistoryBucket {
  /** Bucket label: month key, quarter (2026-Q4), half (2026-H2), year, or 'full'. */
  key: string;
  granularity: HistoryGranularity;
  months: string[];
  /** Months inside the bucket with any source data. */
  monthsWithData: number;
  /** 'complete' = every month has a KPI snapshot; 'partial' = some
   *  data but snapshot(s) missing; 'none' = no data at all. */
  coverage: 'complete' | 'partial' | 'none';

  // ── Canonical KPI (verbatim, frozen-first) ──
  kpi: {
    months: BucketKpiMonth[];
    /** Mean frozen quality score over months carrying one (null when none). */
    averageFrozenScore: number | null;
    /** Mean frozen framework total over months carrying one (null when none). */
    averageWeightedTotal: number | null;
  };

  // ── Canonical risk (computeRisk over month-attributed factors) ──
  risk: {
    /** Mean monthly score (null when no month carries any factor). */
    averageScore: number | null;
    maxScore: number;
    finalLevel: 'low' | 'medium' | 'high' | 'critical' | null;
    /** Months inside the bucket with zero monitoring records. */
    monitoringGapMonths: number;
    /**
     * The canonical risk-v2 assessment of the frame ENDING at the
     * bucket's last month (docs/RISK-METHODOLOGY.md §11). null =
     * unavailable or the frame is not assessed. Carried BESIDE the
     * legacy aggregates; the index is a matrix position and is never
     * averaged into the legacy score.
     */
    frameAssessment: RiskAssessmentSummary | null;
  };

  // ── Quality monitoring (internal followUps) ──
  monitoring: {
    total: number;
    active: number;
    terminal: number;
    overdueNow: number;
    byType: Array<{ type: string; count: number }>;
    /** Types occurring ≥2 times inside the bucket (recurring issues). */
    recurringTypes: Array<{ type: string; count: number }>;
    recordIds: string[];
  };

  // ── Other domains (counts + trace ids) ──
  observations: { total: number; approved: number; pending: number; recordIds: string[] };
  qualityDeductions: { total: number; totalDays: number; recordIds: string[] };
  hrDeductions: { total: number; recordIds: string[] };
  complaints: { total: number; open: number; recordIds: string[] };
  capa: { total: number; active: number; overdue: number; recordIds: string[] };
  attendance: {
    /** Stored monthly results found inside the bucket. */
    monthsWithResult: number;
    totalLateDays: number;
    totalAbsentDays: number;
    /** Mean compliance over stored results (null when none). */
    averageCompliance: number | null;
  };
}

/** Deterministic trend facts over bucket KPI averages. */
export interface HistoryTrend {
  /** Consecutive-bucket KPI deltas where BOTH sides carry a value. */
  deltas: Array<{ from: string; to: string; deltaPoints: number }>;
  direction: 'UP' | 'DOWN' | 'STABLE' | null;
  /** Buckets excluded from the trend because data was missing. */
  excludedBuckets: string[];
}

/** The full-history dataset (§4.2–§4.6). */
export interface EmployeeHistoryDataset {
  datasetKind: 'EMPLOYEE_HISTORY_INTELLIGENCE';
  employeeId: string;
  employeeName: string;
  employeeCode: string | null;
  department: string | null;
  team: string | null;
  position: string | null;
  employmentStatus: string | null;
  period: {
    fromMonth: string | null;
    toMonth: string;
    granularity: HistoryGranularity;
    /** True when the window starts at the earliest recorded month. */
    isFullHistory: boolean;
  };
  coverage: HistoryCoverage;
  buckets: HistoryBucket[];
  trend: HistoryTrend;
  timeline: HistoryTimelineEvent[];
  /**
   * risk-v2 per-frame series (docs/RISK-METHODOLOGY.md §11): one point
   * per window month, each the canonical assessment of the 3-month
   * frame ENDING there. The index is NEVER averaged — the legacy
   * bucket aggregates above remain the v1 view during validation.
   */
  riskFrameSeries: Array<{
    monthKey: string;
    status: RiskAssessmentSummary['status'];
    classification: RiskAssessmentSummary['classification'];
    index: number | null;
    confidence: RiskAssessmentSummary['confidence']['level'];
    assessmentMode: RiskAssessmentSummary['assessmentMode'];
  }>;
  /** The classification of the LATEST assessed frame (null when none). */
  riskClassificationLatest: RiskAssessmentSummary['classification'];
  /** The WORST classification over assessed frames (null when none). */
  riskClassificationWorst: RiskAssessmentSummary['classification'];
  /** Window months whose frame is not ASSESSED (null = the engine could not run). */
  riskNotAssessedMonths: number | null;
  dataQuality: {
    unattributedRecords: Array<{ collection: string; count: number }>;
    notes: string[];
  };
  generatedAt: string;
}
