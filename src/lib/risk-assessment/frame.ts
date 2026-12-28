// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Calendar frame helpers (§6.1)
//
//  One frame length for every mode: FRAME_MONTHS calendar months
//  ending at the END month (current or selected).
// ══════════════════════════════════════════════════════════════

import { FRAME_MONTHS } from './methodology.v2';
import type { AssessmentFrame, AssessmentMode } from './types';

export function isValidMonthKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  if (!match) return false;
  const month = Number(match[2]);
  return month >= 1 && month <= 12;
}

/** `YYYY-MM` of a date in LOCAL time — the same key `@/lib/time-scope`'s toMonthKey produces. */
export function monthKeyOfDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

/** `YYYY-MM-DD` of a date in LOCAL time — the business day keys are stored in. */
export function isoDayOfDate(date: Date): string {
  return `${monthKeyOfDate(date)}-${String(date.getDate()).padStart(2, '0')}`;
}

/**
 * The mode of a frame (§8) is a property of the FRAME, never of how it
 * was selected: a frame ending at the current month is CURRENT wherever
 * it is requested (default view or an explicit `month` equal to it);
 * any other frame is a RETROSPECTIVE reconstruction from today's records.
 */
export function assessmentModeFor(frameEndMonth: string, now: Date): AssessmentMode {
  return frameEndMonth === monthKeyOfDate(now) ? 'CURRENT' : 'RETROSPECTIVE';
}

/** A frame that has not started yet cannot be assessed (§6.1 "capped at today"). */
export function isFutureMonth(monthKey: string, now: Date): boolean {
  return monthKey > monthKeyOfDate(now);
}

/** YYYY-MM shifted by `delta` months (negative = back). null for invalid input. */
export function shiftMonth(monthKey: string, delta: number): string | null {
  if (!isValidMonthKey(monthKey)) return null;
  const year = Number(monthKey.slice(0, 4));
  const month = Number(monthKey.slice(5, 7));
  const d = new Date(Date.UTC(year, month - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** The frame: FRAME_MONTHS calendar months ending at `endMonth`. */
export function frameFor(endMonth: string): AssessmentFrame | null {
  const months: string[] = [];
  for (let i = FRAME_MONTHS - 1; i >= 0; i -= 1) {
    const key = shiftMonth(endMonth, -i);
    if (!key) return null;
    months.push(key);
  }
  return { months, from: months[0], to: months[months.length - 1] };
}

/** The two frames preceding `frame` (oldest first) — R2 recurrence only. */
export function precedingFrames(frame: AssessmentFrame): string[][] {
  const out: string[][] = [];
  for (let f = 2; f >= 1; f -= 1) {
    const months: string[] = [];
    for (let j = FRAME_MONTHS - 1; j >= 0; j -= 1) {
      const key = shiftMonth(frame.to, -f * FRAME_MONTHS - j);
      if (key) months.push(key);
    }
    out.push(months);
  }
  return out;
}

/** frame + the two preceding frames (9 months) — recurrence checks. */
export function windowMonthsOf(frame: AssessmentFrame): string[] {
  return [...frame.months, ...precedingFrames(frame).flat()];
}
