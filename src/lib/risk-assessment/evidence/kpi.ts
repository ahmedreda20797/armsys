// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — KPI supporting signal (§5.9)
//
//  The KPI engine is NEVER modified and KPI results never score on
//  their own. This module evaluates ONE pure rule over monthly
//  scores supplied by the data layer (frozen snapshots for closed
//  months + the live value for the open month):
//
//    SUSTAINED_DECLINE — ≥ KPI_DECLINING_STEPS (3) consecutive
//      strictly-declining steps across CALENDAR-ADJACENT scored
//      months, anchored at the latest scored month at or before the
//      frame end.
//    NONE — a scored streak of ≥ 3 months without a sustained decline.
//    INSUFFICIENT_DATA — the scored streak holding the anchor is
//      shorter than 3 months.
//
//  An unscored month (null score or no entry) breaks the streak —
//  continuity is never assumed. SUSTAINED_DECLINE only raises
//  likelihood (R4) when the assessment also holds a verified
//  employee-attributable incident in Quality or Operational; without
//  one it is reported as UNSUPPORTED_SIGNAL and changes nothing.
// ══════════════════════════════════════════════════════════════

import { shiftMonth } from '../frame';
import { KPI_DECLINING_STEPS } from '../methodology.v2';
import type { KpiSignal, MonthlyKpiScore } from '../types';

/** Bound on the backwards walk — the engine never loops on bad input. */
const MAX_LOOKBACK_MONTHS = 36;

export function evaluateKpiSignal(
  scores: ReadonlyArray<MonthlyKpiScore>,
  frameEndMonth: string,
): KpiSignal {
  const byMonth = new Map<string, number | null>();
  for (const entry of scores) {
    if (entry.monthKey <= frameEndMonth) byMonth.set(entry.monthKey, entry.score);
  }
  const scoredAt = (month: string | null): number | null => {
    if (!month) return null;
    const value = byMonth.get(month);
    return typeof value === 'number' ? value : null;
  };

  // ── Anchor: latest SCORED month at or before the frame end ──
  let anchor: string | null = null;
  let cursor: string | null = frameEndMonth;
  for (let i = 0; i <= MAX_LOOKBACK_MONTHS && cursor; i += 1) {
    if (scoredAt(cursor) !== null) {
      anchor = cursor;
      break;
    }
    cursor = shiftMonth(cursor, -1);
  }
  if (!anchor) return 'INSUFFICIENT_DATA';

  // ── Walk the scored streak backwards ──
  let streak = 1;
  let steps = 0;
  let stillDeclining = true;
  let currentMonth: string | null = anchor;
  for (let i = 0; i < MAX_LOOKBACK_MONTHS && currentMonth; i += 1) {
    const previousMonth = shiftMonth(currentMonth, -1);
    const current = scoredAt(currentMonth);
    const previous = scoredAt(previousMonth);
    if (current === null || previous === null) break; // unscored month ends the streak
    streak += 1;
    if (stillDeclining && current < previous) steps += 1;
    else stillDeclining = false;
    currentMonth = previousMonth;
  }

  if (streak < KPI_DECLINING_STEPS) return 'INSUFFICIENT_DATA';
  return steps >= KPI_DECLINING_STEPS ? 'SUSTAINED_DECLINE' : 'NONE';
}
