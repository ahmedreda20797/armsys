// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Canonical evidence tables (server)
//
//  Loads EVERY source for the WHOLE population once, unscoped. The
//  canonical calculation must not depend on who is asking (§9), so
//  scope is applied to the OUTPUT in the route, never to this input.
//
//  Retrieval rules (spec §11, §17):
//    • one batched read for the record tables (cached in lib/db);
//    • attendance results are read per FRAME-WINDOW MONTH through the
//      indexed `month` query with bounded concurrency — never the
//      whole history — and slimmed to days that carry a decision;
//    • KPI scores come from frozen month snapshots (closed months);
//    • a source that cannot be read is reported `unavailable` — it is
//      never treated as empty (§5.2).
// ══════════════════════════════════════════════════════════════

import { getAll, getAllBatch, getAllByChildEqualTo, TTL } from '@/lib/db';
import type { SourceReadStatus } from '../contract';
import { frameFor, shiftMonth } from '../frame';
import { FRAME_MONTHS } from '../methodology.v2';
import type { MonthlyKpiScore, RiskSource } from '../types';

export type { SourceReadStatus };

/** Risk source → RTDB table (canonical names). */
export const SOURCE_TABLES = {
  followUp: 'followUps',
  observation: 'qualityObservations',
  qualityDeduction: 'qualityDeductions',
  hrDeduction: 'hrDeductions',
  complaint: 'complaints',
  capa: 'capaCases',
} as const;

export type SourceTableKey = keyof typeof SOURCE_TABLES;
export type RawRow = Record<string, any>;

/** The record tables the engine consumes, keyed by table name. */
export interface RawRiskTables {
  employees: RawRow[];
  followUps: RawRow[];
  observations: RawRow[];
  qualityDeductions: RawRow[];
  hrDeductions: RawRow[];
  complaints: RawRow[];
  capaCases: RawRow[];
  /** Window months only, slimmed to days that carry a decision. */
  attendanceResults: RawRow[];
}

export interface RiskEvidenceTables extends RawRiskTables {
  endMonth: string;
  frameMonths: string[];
  /** The months actually loaded, ascending: frame + the two preceding frames (9 months), extended backwards by `fromMonth`. */
  windowMonths: string[];
  /** Monthly KPI scores per EMPLOYEE RECORD id (frozen snapshots). */
  kpiScores: Map<string, MonthlyKpiScore[]>;
  sourcesStatus: Partial<Record<RiskSource, SourceReadStatus>>;
}

/** How many month reads of attendance results run at once. */
const ATTENDANCE_CONCURRENCY = 3;

/** Months of frozen KPI scores kept per employee — the signal's lookback. */
const KPI_LOOKBACK_MONTHS = 12;

/** frame + the two preceding frames (9 months). */
const WINDOW_MONTHS = FRAME_MONTHS * 3;

/** The earliest attendance month a frame's evidence needs. */
function windowStartMonth(endMonth: string): string {
  return shiftMonth(endMonth, -(WINDOW_MONTHS - 1))!;
}

/** The earliest KPI month a frame's evidence needs. */
function kpiStartMonth(endMonth: string): string {
  return shiftMonth(endMonth, -(KPI_LOOKBACK_MONTHS - 1))!;
}

/**
 * The earliest month the assessment of the frame ending at `endMonth`
 * reads. A trend over several frames loads back to this month of its
 * EARLIEST frame, so every frame in the series sees exactly the
 * evidence its own single-frame assessment would read — never a
 * truncated history that would read as "no data".
 */
export function earliestEvidenceMonth(endMonth: string): string {
  const windowStart = windowStartMonth(endMonth);
  const kpiStart = kpiStartMonth(endMonth);
  return windowStart < kpiStart ? windowStart : kpiStart;
}

/** Day rules that are plain presence or pure data absence — never a record. */
const PRESENCE_RULES: ReadonlySet<string> = new Set([
  'biometric-checkin',
  'attendance-present',
  'no-record',
]);

/**
 * Keep only days that carry a decision: a deduction, a pending
 * request, an approved leave, a waiver. Plain presence days and
 * no-record days without a deduction are dropped — they are not
 * records and the engine never counts them (§7.2).
 */
export function slimAttendanceResult(result: RawRow): RawRow {
  const daily = Array.isArray(result.daily) ? result.daily : [];
  return {
    ...result,
    daily: daily.filter(
      (day: RawRow) => !(day && day.deductionDays === 0 && PRESENCE_RULES.has(day.ruleApplied)),
    ),
  };
}

async function loadSourceTables(): Promise<{
  tables: Record<string, RawRow[]>;
  status: Partial<Record<RiskSource, SourceReadStatus>>;
}> {
  const names = Object.values(SOURCE_TABLES);
  try {
    const batch = await getAllBatch(names);
    const tables: Record<string, RawRow[]> = {};
    const status: Partial<Record<RiskSource, SourceReadStatus>> = {};
    for (const [source, table] of Object.entries(SOURCE_TABLES) as Array<[RiskSource, string]>) {
      tables[table] = (batch.get(table) ?? []) as RawRow[];
      status[source] = 'available';
    }
    return { tables, status };
  } catch {
    // Degrade per table: ONE failing source must not erase the others,
    // and it must be reported rather than read as "no records".
    const tables: Record<string, RawRow[]> = {};
    const status: Partial<Record<RiskSource, SourceReadStatus>> = {};
    await Promise.all(
      (Object.entries(SOURCE_TABLES) as Array<[RiskSource, string]>).map(async ([source, table]) => {
        try {
          tables[table] = (await getAll(table)) as RawRow[];
          status[source] = 'available';
        } catch {
          tables[table] = [];
          status[source] = 'unavailable';
        }
      }),
    );
    return { tables, status };
  }
}

async function loadAttendanceResults(
  windowMonths: ReadonlyArray<string>,
): Promise<{ results: RawRow[]; status: SourceReadStatus }> {
  const results: RawRow[] = [];
  let unavailable = false;
  const queue = [...windowMonths];
  const worker = async (): Promise<void> => {
    for (let month = queue.shift(); month !== undefined; month = queue.shift()) {
      try {
        const rows = await getAllByChildEqualTo<RawRow>('attendanceResults', 'month', month, {
          ttl: TTL.STATIC,
        });
        for (const row of rows) results.push(slimAttendanceResult(row));
      } catch {
        unavailable = true;
      }
    }
  };
  await Promise.all(Array.from({ length: ATTENDANCE_CONCURRENCY }, () => worker()));
  return { results, status: unavailable ? 'unavailable' : 'available' };
}

function frozenScore(entry: unknown): number | null {
  if (!entry || typeof entry !== 'object') return null;
  const score = (entry as { score?: unknown }).score;
  return typeof score === 'number' && Number.isFinite(score) ? score : null;
}

/**
 * Monthly KPI scores per employee from the frozen month snapshots.
 * Every snapshot month in range yields one entry per known employee —
 * `null` when that month holds no score — so an unscored month breaks
 * a decline streak instead of being skipped.
 */
export function extractKpiScores(
  snapshots: ReadonlyArray<RawRow>,
  endMonth: string,
  fromMonth: string = kpiStartMonth(endMonth),
): Map<string, MonthlyKpiScore[]> {
  const out = new Map<string, MonthlyKpiScore[]>();
  const minMonth = fromMonth;
  if (!minMonth) return out;

  const inRange = snapshots
    .map((snapshot) => {
      const monthKey = typeof snapshot.monthKey === 'string'
        ? snapshot.monthKey
        : typeof snapshot.id === 'string' ? snapshot.id : null;
      return { monthKey, scores: snapshot.employeeScores as Record<string, unknown> | undefined };
    })
    .filter((s): s is { monthKey: string; scores: Record<string, unknown> | undefined } =>
      !!s.monthKey && s.monthKey >= minMonth && s.monthKey <= endMonth)
    .sort((a, b) => (a.monthKey < b.monthKey ? -1 : 1));

  const employeeIds = new Set<string>();
  for (const snapshot of inRange) {
    for (const id of Object.keys(snapshot.scores ?? {})) employeeIds.add(id);
  }
  for (const employeeId of employeeIds) {
    out.set(
      employeeId,
      inRange.map((snapshot) => ({ monthKey: snapshot.monthKey, score: frozenScore(snapshot.scores?.[employeeId]) })),
    );
  }
  return out;
}

/** Without employees there is nobody to assess — surface, never fake. */
async function loadEmployees(): Promise<RawRow[]> {
  try {
    return (await getAll('employees')) as RawRow[];
  } catch {
    throw new Error('risk-v2: employees table unavailable');
  }
}

export interface LoadEvidenceOptions {
  /**
   * Extend the loaded window back to this month `YYYY-MM` — used by a
   * multi-frame trend (see earliestEvidenceMonth). Never later than the
   * default window: passing a later month cannot shrink it.
   */
  fromMonth?: string;
}

/** Load every canonical evidence table for the frame ending at `endMonth`. */
export async function loadRiskEvidenceTables(
  endMonth: string,
  options: LoadEvidenceOptions = {},
): Promise<RiskEvidenceTables> {
  const frame = frameFor(endMonth);
  if (!frame) throw new Error(`risk-v2: invalid endMonth ${endMonth}`);

  const defaultStart = earliestEvidenceMonth(endMonth);
  const fromMonth = options.fromMonth && options.fromMonth < defaultStart
    ? options.fromMonth
    : defaultStart;
  const windowMonths: string[] = [];
  for (let cursor: string | null = fromMonth; cursor && cursor <= endMonth; cursor = shiftMonth(cursor, 1)) {
    windowMonths.push(cursor);
  }
  // Attendance is only ever read inside the recurrence window.
  const attendanceMonths = windowMonths.filter((month) => month >= windowStartMonth(endMonth));

  const [sources, attendance, snapshots, employees] = await Promise.all([
    loadSourceTables(),
    loadAttendanceResults(attendanceMonths),
    // The KPI signal is supporting only — a snapshot read failure leaves
    // it unscored rather than failing the whole assessment.
    getAll<RawRow>('monthSnapshots').catch(() => [] as RawRow[]),
    loadEmployees(),
  ]);

  return {
    employees,
    followUps: sources.tables.followUps ?? [],
    observations: sources.tables.qualityObservations ?? [],
    qualityDeductions: sources.tables.qualityDeductions ?? [],
    hrDeductions: sources.tables.hrDeductions ?? [],
    complaints: sources.tables.complaints ?? [],
    capaCases: sources.tables.capaCases ?? [],
    attendanceResults: attendance.results,
    endMonth,
    frameMonths: [...frame.months],
    /** Ascending, oldest first — the months actually loaded. */
    windowMonths,
    kpiScores: extractKpiScores(snapshots, endMonth, fromMonth),
    sourcesStatus: { ...sources.status, attendance: attendance.status },
  };
}
