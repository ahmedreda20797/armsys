// ══════════════════════════════════════════════════════════════
//  partitionFollowUpAttention ≡ the two canonical predicates
//
//  The follow-ups list route scans the WHOLE table on every page
//  request. It used to run isOverdueFollowUp and isDueToday as two
//  separate passes (every due date parsed twice). partitionFollowUp-
//  Attention does it in one pass — this suite PROVES the result is
//  identical to `filter(isOverdueFollowUp)` + `filter(isDueToday)`:
//    • every status × due-date shape × several clocks (exhaustive),
//    • 20,000 randomized rows including timestamps and invalid input,
//    • order preservation inside each set,
//    • a row is never in both sets.
//  Pure — no db, no React.
// ══════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ALL_FOLLOWUP_STATUSES,
  isDueToday,
  isOverdueFollowUp,
  partitionFollowUpAttention,
} from '../followUpMetrics';

/** Local calendar key — the same convention the predicates parse with. */
function dayKey(d: Date, offsetDays = 0): string {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + offsetDays);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

function reference(rows: Array<Record<string, unknown>>, now: Date) {
  return {
    overdue: rows.filter((r) => isOverdueFollowUp(r as never, now)),
    dueToday: rows.filter((r) => isDueToday(r as never, now)),
  };
}

function assertSamePartition(rows: Array<Record<string, unknown>>, now: Date, label: string): void {
  const expected = reference(rows, now);
  const actual = partitionFollowUpAttention(rows as never, now);
  assert.deepEqual(actual.overdue, expected.overdue, `${label}: overdue set/order differs`);
  assert.deepEqual(actual.dueToday, expected.dueToday, `${label}: due-today set/order differs`);
  for (const r of actual.overdue) {
    assert.ok(!actual.dueToday.includes(r), `${label}: a row is in BOTH sets`);
  }
}

describe('partitionFollowUpAttention — equivalence with the canonical predicates', () => {
  const STATUSES = [...ALL_FOLLOWUP_STATUSES, '', 'unknown-status', undefined] as const;

  // Clocks that matter for a local-midnight rule: an ordinary instant,
  // the first and last minute of a local day, month/year boundaries.
  const CLOCKS: Array<[string, Date]> = [
    ['mid-day', new Date(2026, 8, 15, 12, 0, 0)],
    ['first minute of the day', new Date(2026, 8, 15, 0, 1, 0)],
    ['last minute of the day', new Date(2026, 8, 15, 23, 59, 0)],
    ['01:30 (the UTC-shift hour)', new Date(2026, 8, 15, 1, 30, 0)],
    ['new-year eve', new Date(2026, 11, 31, 10, 0, 0)],
    ['leap day', new Date(2028, 1, 29, 9, 0, 0)],
  ];

  it('exhaustive: every status × every due-date shape × every clock', () => {
    let cases = 0;
    for (const [clockLabel, now] of CLOCKS) {
      const dueDateShapes: unknown[] = [
        null,
        undefined,
        '',
        'not-a-date',
        dayKey(now, -60),
        dayKey(now, -1),
        dayKey(now, 0),
        dayKey(now, 1),
        dayKey(now, 40),
        // A timestamp at 00:00 today and at 23:59 today (non-midnight instants).
        `${dayKey(now)}T00:00:00.000`,
        `${dayKey(now)}T23:59:00.000`,
        `${dayKey(now, -1)}T23:59:00.000`,
        `${dayKey(now, 1)}T00:00:30.000`,
      ];
      const rows: Array<Record<string, unknown>> = [];
      let n = 0;
      for (const status of STATUSES) {
        for (const nextFollowUpDate of dueDateShapes) {
          rows.push({ id: `row-${n++}`, status, nextFollowUpDate });
        }
      }
      assertSamePartition(rows, now, clockLabel);
      cases += rows.length;
    }
    assert.ok(cases > 500, `exercise a real matrix (got ${cases} rows)`);
  });

  it('20,000 randomized rows under three clocks', () => {
    let seed = 0x5eed1234;
    const rnd = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const now = new Date(2026, 8, 15, 12, 0, 0);
    const rows = Array.from({ length: 20_000 }, (_, i) => {
      const roll = rnd();
      let nextFollowUpDate: unknown;
      if (roll < 0.05) nextFollowUpDate = null;
      else if (roll < 0.08) nextFollowUpDate = '';
      else if (roll < 0.11) nextFollowUpDate = 'garbage';
      else if (roll < 0.16) nextFollowUpDate = `${dayKey(now, Math.floor(rnd() * 30) - 15)}T${String(Math.floor(rnd() * 24)).padStart(2, '0')}:30:00`;
      else nextFollowUpDate = dayKey(now, Math.floor(rnd() * 40) - 20);
      return { id: `r-${i}`, status: STATUSES[Math.floor(rnd() * STATUSES.length)], nextFollowUpDate };
    });
    assertSamePartition(rows, now, 'randomized · mid-day');
    assertSamePartition(rows, new Date(2026, 8, 15, 0, 0, 0), 'randomized · exact midnight');
    assertSamePartition(rows, new Date(2026, 8, 16, 2, 15, 0), 'randomized · next day 02:15');
  });

  it('preserves input order inside each set (no reordering)', () => {
    const now = new Date(2026, 8, 15, 12, 0, 0);
    const rows = [
      { id: 'o-1', status: 'open', nextFollowUpDate: dayKey(now, -9) },
      { id: 'd-1', status: 'open', nextFollowUpDate: dayKey(now) },
      { id: 'o-2', status: 'under_follow_up', nextFollowUpDate: dayKey(now, -1) },
      { id: 'd-2', status: 'under_review', nextFollowUpDate: dayKey(now) },
      { id: 'o-3', status: 'open', nextFollowUpDate: dayKey(now, -40) },
    ];
    const out = partitionFollowUpAttention(rows as never, now);
    assert.deepEqual((out.overdue as Array<{ id: string }>).map((r) => r.id), ['o-1', 'o-2', 'o-3']);
    assert.deepEqual((out.dueToday as Array<{ id: string }>).map((r) => r.id), ['d-1', 'd-2']);
  });

  it('terminal follow-ups are never overdue, even with a past due date', () => {
    const now = new Date(2026, 8, 15, 12, 0, 0);
    const rows = ['resolved', 'closed', 'cancelled'].map((status, i) => ({
      id: `t-${i}`, status, nextFollowUpDate: dayKey(now, -5),
    }));
    const out = partitionFollowUpAttention(rows as never, now);
    assert.equal(out.overdue.length, 0);
    assert.equal(out.dueToday.length, 0);
  });

  it('an empty population yields two empty arrays', () => {
    const out = partitionFollowUpAttention([], new Date());
    assert.deepEqual(out, { overdue: [], dueToday: [] });
  });
});
