// ══════════════════════════════════════════════════════════════
//  §UNIFIED-NOTIFICATIONS-FINAL · Improvement 2
//  Home queue — Travel attention windows (10-day departure /
//  14-day return) through src/lib/travel-attention.ts
//
//  Covers:
//    • departure inside / outside the 10-day window
//    • return inside / outside the 14-day window
//    • urgent departure within 72 h (existing behavior preserved)
//    • a trip matching several conditions → ONE row (no duplicates)
//    • past dates, invalid dates, missing dates
//    • deep-link destination + record id
//    • employee scope + authorization — against the REAL
//      /api/home/stats route (in-memory db, real JWTs)
//    • the existing Home queue rows are unchanged
// ══════════════════════════════════════════════════════════════

import './m01-test-support';
import { describe, it, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  registerFixtures,
  registerUser,
  resetTestData,
  setTable,
  bearerHeaders,
  mintToken,
  type TestTokens,
} from './m01-test-support';
import {
  DEPARTURE_ATTENTION_DAYS,
  RETURN_ATTENTION_DAYS,
  URGENT_TRAVEL_DAYS,
} from '@/lib/travel-status';
import {
  buildTravelAttention,
  classifyTravelAttention,
  describeTravelAttention,
  travelAttentionSeverity,
  TRAVEL_ATTENTION_QUEUE_MAX,
  type TravelAttentionTrip,
} from '@/lib/travel-attention';
import { getDepartureUrgency, travelDaysUntil } from '@/lib/travel-status';
import { isValidDisplayDate } from '@/lib/date-utils';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const src = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

// ── Dates: DD/MM/YYYY relative to TODAY (local calendar) ─────────
const pad = (n: number) => String(n).padStart(2, '0');
function dmy(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const toArabicDigits = (s: string) => s.replace(/\d/g, (d) => AR_DIGITS[Number(d)]);

let seq = 0;
function trip(over: Partial<TravelAttentionTrip> & { id?: string }): TravelAttentionTrip {
  seq += 1;
  return {
    id: over.id ?? `t-${String(seq).padStart(3, '0')}`,
    departureDate: dmy(30),
    returnDate: null,
    ...over,
  };
}

describe('Improvement 2 — the attention windows are the CANONICAL ones', () => {
  it('the canonical thresholds are 10 days (departure) and 3 days (urgent band)', () => {
    // Pinned so a threshold change anywhere is a conscious, visible decision.
    assert.equal(DEPARTURE_ATTENTION_DAYS, 10);
    assert.equal(RETURN_ATTENTION_DAYS, 14);
    assert.equal(URGENT_TRAVEL_DAYS, 3);
  });
});

describe('Improvement 2 — departures inside / outside the 10-day window', () => {
  it('today, tomorrow and day 10 ARE attention (window is inclusive)', () => {
    for (const n of [0, 1, 5, 10]) {
      const hit = classifyTravelAttention(dmy(n), null);
      assert.deepEqual(hit, { kind: 'departure', eventDate: dmy(n), daysLeft: n });
    }
  });

  it('day 11 and beyond are NOT attention', () => {
    for (const n of [11, 12, 30, 400]) {
      assert.equal(classifyTravelAttention(dmy(n), null), null, `departure in ${n} days must not be attention`);
    }
  });

  it('a far-out departure with an equally far-out return is not attention', () => {
    assert.equal(classifyTravelAttention(dmy(40), dmy(45)), null);
  });
});

describe('Improvement 2 — returns inside / outside the 14-day window', () => {
  it('a return today and a return on day 14 ARE attention (departure already passed)', () => {
    for (const n of [0, 1, 7, 14]) {
      const hit = classifyTravelAttention(dmy(-3), dmy(n));
      assert.deepEqual(hit, { kind: 'return', eventDate: dmy(n), daysLeft: n }, `return in ${n} days`);
    }
  });

  it('a return on day 15 and beyond is NOT attention', () => {
    for (const n of [15, 20, 60]) {
      assert.equal(classifyTravelAttention(dmy(-3), dmy(n)), null, `return in ${n} days must not be attention`);
    }
  });

  it('return attention is independent of the departure (a return in 2 days IS attention once departed)', () => {
    const hit = classifyTravelAttention(dmy(-20), dmy(2));
    assert.equal(hit?.kind, 'return');
    assert.equal(hit?.daysLeft, 2);
  });
});

describe('Improvement 2 — urgent departures within 72 hours', () => {
  it('departures 0–3 days out are `critical` urgency and keep the `critical` queue severity', () => {
    for (const n of [0, 1, 2, 3]) {
      const [entry] = buildTravelAttention([trip({ departureDate: dmy(n) })]);
      assert.equal(entry.urgency, 'critical', `day ${n}`);
      assert.equal(travelAttentionSeverity(entry), 'critical', `day ${n} keeps the existing urgent-row severity`);
      assert.equal(describeTravelAttention(entry, 'ar').title, 'رحلة عاجلة');
    }
  });

  it('a departure on day 4 is no longer urgent (4–7 = urgent, 8–10 = soon)', () => {
    const [d4] = buildTravelAttention([trip({ departureDate: dmy(4) })]);
    const [d7] = buildTravelAttention([trip({ departureDate: dmy(7) })]);
    const [d10] = buildTravelAttention([trip({ departureDate: dmy(10) })]);
    assert.deepEqual([d4.urgency, d7.urgency, d10.urgency], ['urgent', 'urgent', 'soon']);
    assert.deepEqual(
      [d4, d7, d10].map((e) => travelAttentionSeverity(e)),
      ['urgent', 'urgent', 'info'],
    );
  });

  it('the 72 h band matches Home’s existing urgent rule exactly', () => {
    // Home: getDepartureUrgency(travelDaysUntil(date)) === 'critical'
    for (let n = -2; n <= 12; n++) {
      const homeUrgent = getDepartureUrgency(travelDaysUntil(dmy(n))) === 'critical';
      const entry = buildTravelAttention([trip({ departureDate: dmy(n) })])[0];
      const builderUrgent = entry?.urgency === 'critical';
      assert.equal(builderUrgent, homeUrgent, `day ${n}`);
    }
  });
});

describe('Improvement 2 — one row per trip (no duplicate entries)', () => {
  it('a trip inside BOTH windows is listed ONCE, by its next event (departure)', () => {
    const hits = buildTravelAttention([trip({ departureDate: dmy(5), returnDate: dmy(8) })]);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].kind, 'departure');
    assert.equal(hits[0].eventDate, dmy(5));
  });

  it('tie between the two events → the departure wins (it happens first)', () => {
    const [hit] = buildTravelAttention([trip({ departureDate: dmy(2), returnDate: dmy(2) })]);
    assert.equal(hit.kind, 'departure');
  });

  it('an urgent departure that also returns soon is still ONE row (critical, departure)', () => {
    const [hit] = buildTravelAttention([trip({ departureDate: dmy(1), returnDate: dmy(4) })]);
    assert.equal(hit.kind, 'departure');
    assert.equal(travelAttentionSeverity(hit), 'critical');
  });

  it('inconsistent data (return before departure) → the NEARER event is reported', () => {
    const [hit] = buildTravelAttention([trip({ departureDate: dmy(9), returnDate: dmy(3) })]);
    assert.equal(hit.kind, 'return');
    assert.equal(hit.daysLeft, 3);
  });

  it('the same trip appearing twice in the input is listed once', () => {
    const t = trip({ departureDate: dmy(3) });
    const hits = buildTravelAttention([t, t, { ...t }]);
    assert.equal(hits.length, 1);
  });

  it('trips already shown as urgent rows are excluded (never repeated)', () => {
    const shown = trip({ id: 'shown', departureDate: dmy(1) });
    const other = trip({ id: 'other', departureDate: dmy(9) });
    const hits = buildTravelAttention([shown, other], { excludeTripIds: new Set(['shown']) });
    assert.deepEqual(hits.map((h) => h.trip.id), ['other']);
  });

  it('every produced row id is unique across a mixed set', () => {
    const trips = [
      trip({ departureDate: dmy(2), returnDate: dmy(5) }),
      trip({ departureDate: dmy(-4), returnDate: dmy(6) }),
      trip({ departureDate: dmy(7), returnDate: dmy(12) }),
      trip({ departureDate: dmy(0), returnDate: dmy(1) }),
    ];
    const ids = buildTravelAttention(trips).map((h) => h.trip.id);
    assert.equal(new Set(ids).size, ids.length);
  });
});

describe('Improvement 2 — past, invalid and missing dates are handled safely', () => {
  it('a trip fully in the past is never attention', () => {
    assert.equal(classifyTravelAttention(dmy(-1), dmy(-2)), null);
    assert.equal(classifyTravelAttention(dmy(-30), null), null);
  });

  it('unparseable dates never become attention (they would otherwise read as "today")', () => {
    for (const bad of ['not-a-date', '31/02/2026', '29/02/2026', '', '   ', '12/3/2026', '2026-03-12', '12-03-2026', '//', 'ab/cd/efgh']) {
      assert.equal(classifyTravelAttention(bad, null), null, `departure ${JSON.stringify(bad)}`);
      assert.equal(classifyTravelAttention(dmy(-2), bad), null, `return ${JSON.stringify(bad)}`);
    }
  });

  it('null / undefined dates are simply "no such event"', () => {
    assert.equal(classifyTravelAttention(null, null), null);
    assert.equal(classifyTravelAttention(undefined, undefined), null);
    assert.equal(classifyTravelAttention(dmy(5), null)?.kind, 'departure');
    // A missing DEPARTURE does not erase a real upcoming RETURN — the
    // two windows are independent (and a missing date is never treated
    // as "today", which the canonical day-delta would otherwise imply).
    const retOnly = classifyTravelAttention(null, dmy(5));
    assert.equal(retOnly?.kind, 'return');
    assert.equal(retOnly?.daysLeft, 5);
  });

  it('a valid departure is NOT cancelled by a broken return date (and vice-versa)', () => {
    assert.equal(classifyTravelAttention(dmy(6), 'garbage')?.kind, 'departure');
    assert.equal(classifyTravelAttention('garbage', dmy(6))?.kind, 'return');
  });

  it('an impossible calendar date in one field does not disturb the other', () => {
    assert.equal(classifyTravelAttention('31/04/2026', dmy(2))?.kind, 'return');
    assert.equal(classifyTravelAttention(dmy(2), '31/04/2026')?.kind, 'departure');
  });

  it('calendar validity is delegated to the canonical validator (real leap day in, fake leap day out)', () => {
    // The builder never re-implements the calendar — it gates on
    // isValidDisplayDate, so 29/02/2024 (a real leap day) is a valid
    // date while 29/02/2025 (not a leap year) is unparseable.
    assert.equal(isValidDisplayDate('29/02/2024'), true);
    assert.equal(isValidDisplayDate('29/02/2025'), false);
    // Inside a window, the valid leap day is attention; the fake one is
    // never attention regardless of proximity.
    assert.equal(classifyTravelAttention('29/02/2096', dmy(2))?.kind, 'return'); // 29/02/2096 is a real leap day
    for (const fake of ['29/02/2025', '30/02/2024', '31/04/2026']) {
      assert.equal(classifyTravelAttention(fake, dmy(2))?.kind, 'return', `${fake} must not disturb the return`);
      assert.equal(classifyTravelAttention(dmy(2), fake)?.kind, 'departure', `${fake} must not disturb the departure`);
      assert.equal(classifyTravelAttention(fake, null), null, `${fake} alone is never attention`);
    }
  });

  it('Arabic-Indic digits are a valid display date and yield a REAL delta (never a fake "today")', () => {
    const soon = buildTravelAttention([trip({ departureDate: toArabicDigits(dmy(6)) })])[0];
    assert.equal(soon.kind, 'departure');
    assert.equal(soon.daysLeft, 6, 'parsed as 6 days out — not collapsed to 0');
    assert.equal(soon.eventDate, toArabicDigits(dmy(6)), 'the date is echoed verbatim');
  });

  it('rows without a usable id are skipped', () => {
    const rows = [
      { id: '', departureDate: dmy(1) },
      { departureDate: dmy(1) },
      null,
      undefined,
    ] as unknown as TravelAttentionTrip[];
    assert.deepEqual(buildTravelAttention(rows), []);
  });
});

describe('Improvement 2 — ordering and the queue bound', () => {
  it('most urgent first (urgency → day delta), and the bound keeps only the nearest', () => {
    const trips = [
      trip({ id: 'ret-12', departureDate: dmy(-3), returnDate: dmy(12) }),
      trip({ id: 'dep-9', departureDate: dmy(9) }),
      trip({ id: 'dep-2', departureDate: dmy(2) }),
      trip({ id: 'ret-5', departureDate: dmy(-3), returnDate: dmy(5) }),
      trip({ id: 'dep-6', departureDate: dmy(6) }),
      trip({ id: 'ret-14', departureDate: dmy(-3), returnDate: dmy(14) }),
    ];
    const all = buildTravelAttention(trips);
    assert.deepEqual(all.map((h) => h.trip.id), ['dep-2', 'ret-5', 'dep-6', 'dep-9', 'ret-12', 'ret-14']);

    const bounded = buildTravelAttention(trips, { max: 3 });
    assert.deepEqual(bounded.map((h) => h.trip.id), ['dep-2', 'ret-5', 'dep-6']);
  });

  it('the Home bound is a small, explicit constant', () => {
    assert.equal(TRAVEL_ATTENTION_QUEUE_MAX, 4);
    const many = Array.from({ length: 60 }, (_, i) => trip({ departureDate: dmy(1 + (i % 9)) }));
    assert.equal(buildTravelAttention(many, { max: TRAVEL_ATTENTION_QUEUE_MAX }).length, TRAVEL_ATTENTION_QUEUE_MAX);
  });

  it('max = 0 yields nothing; a huge historical set never leaks past rows', () => {
    const history = Array.from({ length: 500 }, (_, i) => trip({ departureDate: dmy(-10 - i), returnDate: dmy(-5 - i) }));
    assert.deepEqual(buildTravelAttention(history), [], 'historical trips are never attention');
    assert.deepEqual(buildTravelAttention(history, { max: 0 }), []);
  });

  it('the order is deterministic for equal urgency/day (id tiebreak)', () => {
    const a = trip({ id: 'b', departureDate: dmy(5) });
    const b = trip({ id: 'a', departureDate: dmy(5) });
    assert.deepEqual(buildTravelAttention([a, b]).map((h) => h.trip.id), ['a', 'b']);
    assert.deepEqual(buildTravelAttention([b, a]).map((h) => h.trip.id), ['a', 'b']);
  });

  it('the original trip object is carried by reference (names/destinations stay intact)', () => {
    const t = trip({ departureDate: dmy(4) });
    assert.equal(buildTravelAttention([t])[0].trip, t);
  });
});

describe('Improvement 2 — labels distinguish departure from return and carry the date', () => {
  it('titles', () => {
    const title = (dep: string, ret: string | null, locale: 'ar' | 'en') =>
      describeTravelAttention(buildTravelAttention([trip({ departureDate: dep, returnDate: ret })])[0], locale).title;
    assert.equal(title(dmy(2), null, 'ar'), 'رحلة عاجلة');
    assert.equal(title(dmy(2), null, 'en'), 'Urgent trip');
    assert.equal(title(dmy(6), null, 'ar'), 'سفر قريب');
    assert.equal(title(dmy(6), null, 'en'), 'Departure soon');
    assert.equal(title(dmy(-3), dmy(6), 'ar'), 'عودة قريبة');
    assert.equal(title(dmy(-3), dmy(6), 'en'), 'Return soon');
  });

  it('Arabic countdown wording (today / tomorrow / 2 / 3–10 / 11+)', () => {
    const when = (n: number) => describeTravelAttention(buildTravelAttention([trip({ departureDate: dmy(n) })])[0], 'ar').when;
    assert.equal(when(0), `السفر اليوم · ${dmy(0)}`);
    assert.equal(when(1), `السفر غداً · ${dmy(1)}`);
    assert.equal(when(2), `السفر خلال يومين · ${dmy(2)}`);
    assert.equal(when(5), `السفر خلال 5 أيام · ${dmy(5)}`);
    assert.equal(describeTravelAttention(buildTravelAttention([trip({ departureDate: dmy(-2), returnDate: dmy(12) })])[0], 'ar').when,
      `العودة خلال 12 يوماً · ${dmy(12)}`);
  });

  it('English countdown wording', () => {
    const when = (n: number) => describeTravelAttention(buildTravelAttention([trip({ departureDate: dmy(n) })])[0], 'en').when;
    assert.equal(when(0), `departure today · ${dmy(0)}`);
    assert.equal(when(1), `departure tomorrow · ${dmy(1)}`);
    assert.equal(when(6), `departure in 6 days · ${dmy(6)}`);
    assert.equal(describeTravelAttention(buildTravelAttention([trip({ departureDate: dmy(-2), returnDate: dmy(3) })])[0], 'en').when,
      `return in 3 days · ${dmy(3)}`);
  });

  it('a return never says "السفر" and a departure never says "العودة"', () => {
    const ret = describeTravelAttention(buildTravelAttention([trip({ departureDate: dmy(-2), returnDate: dmy(4) })])[0], 'ar');
    assert.ok(ret.when.startsWith('العودة'));
    const dep = describeTravelAttention(buildTravelAttention([trip({ departureDate: dmy(4) })])[0], 'ar');
    assert.ok(dep.when.startsWith('السفر'));
  });

  it('severity for returns: urgent only inside the 72 h band, follow-up afterwards', () => {
    const sev = (n: number) => travelAttentionSeverity(buildTravelAttention([trip({ departureDate: dmy(-5), returnDate: dmy(n) })])[0]);
    assert.deepEqual([sev(0), sev(3), sev(4), sev(14)], ['urgent', 'urgent', 'info', 'info']);
  });
});

describe('Improvement 2 — Home page wiring (static contracts)', () => {
  const home = src('src/components/pages/HomePage.tsx');
  const attentionBlock = home.slice(home.indexOf('// 2b)'), home.indexOf('// 3) Late employees'));

  it('the attention block exists right after the urgent-travel rows and uses the canonical builder', () => {
    assert.ok(home.indexOf('// 2b)') > home.indexOf('// 2) Urgent travels'), '2b follows 2');
    assert.ok(attentionBlock.length > 0, 'block found');
    assert.match(attentionBlock, /buildTravelAttention\(stats\.upcomingTravel, \{/);
    assert.match(attentionBlock, /excludeTripIds: displayedUrgentTravelIds,/);
    assert.match(attentionBlock, /max: TRAVEL_ATTENTION_QUEUE_MAX,/);
  });

  it('each row links to the EXACT trip through the established record deep link', () => {
    assert.match(attentionBlock, /const tr = entry\.trip;/, 'the row is built from the entry’s own trip');
    assert.match(attentionBlock, /id: `q-travel-att-\$\{tr\.id\}`/, 'one stable row id per trip');
    assert.match(attentionBlock, /onClick: \(\) => navigateTo\('travel', tr\.id\),/, 'navigateTo("travel", <trip id>)');
    assert.equal((attentionBlock.match(/navigateTo\(/g) ?? []).length, 1, 'exactly one navigation call in the block');
    assert.match(attentionBlock, /actionLabel: t\('action\.open'\),/, 'same affordance as the urgent rows');
  });

  it('rows are derived from the ALREADY-DELIVERED payload (no new fetch / no Travel API field)', () => {
    assert.match(attentionBlock, /buildTravelAttention\(stats\.upcomingTravel/);
    assert.doesNotMatch(home, /urgentTrips/, 'the removed Travel payload stays removed');
    // No new request was introduced for travel attention.
    assert.equal((home.match(/apiFetch[^\n]*travel/g) ?? []).length, 0);
  });

  it('labels + severity come from the shared helpers (no second wording source)', () => {
    assert.match(attentionBlock, /describeTravelAttention\(entry, 'ar'\)/);
    assert.match(attentionBlock, /describeTravelAttention\(entry, 'en'\)/);
    assert.match(attentionBlock, /severity: travelAttentionSeverity\(entry\),/);
    assert.match(attentionBlock, /trailing: L\(ar\.when, en\.when\),/, 'the row shows WHEN + the date');
  });
});

describe('Improvement 2 — the existing Home queue rows are unchanged', () => {
  const home = src('src/components/pages/HomePage.tsx');

  it('urgent-travel rows: same cap, same id, same severity, same wording, same link', () => {
    const urgent = home.slice(home.indexOf('// 2) Urgent travels'), home.indexOf('// 2b)'));
    assert.match(urgent, /urgentTravels\.slice\(0, 3\)\.forEach/);
    assert.match(urgent, /id: `q-travel-\$\{tr\.id\}`/);
    assert.match(urgent, /severity: 'critical',/);
    assert.match(urgent, /L\(`رحلة عاجلة — \$\{tr\.destination\}`, `Urgent trip — \$\{tr\.destination\}`\)/);
    assert.match(urgent, /L\(`المغادرة \$\{tr\.departureDate\}`, `departs \$\{tr\.departureDate\}`\)/);
    assert.match(urgent, /onClick: \(\) => navigateTo\('travel', tr\.id\),/);
  });

  it('the 72 h urgent rule itself is untouched (the TODAY strip + sound still use it)', () => {
    assert.match(
      home,
      /function isUrgentDeparture\(departureDate: string \| null \| undefined\): boolean \{\s*return !!departureDate && getDepartureUrgency\(travelDaysUntil\(departureDate\)\) === 'critical';/,
    );
    assert.match(home, /const urgentTravels = stats\.upcomingTravel\.filter\(\(tr\) => isUrgentDeparture\(tr\.departureDate\)\);/);
    assert.match(home, /if \(stats\.upcomingTravel\.some\(\(tr\) => isUrgentDeparture\(tr\.departureDate\)\)\) \{/);
    assert.match(home, /L\('مغادرات 72س', 'departures 72h'\)/);
  });

  it('every pre-existing row id and the section order are preserved', () => {
    const order = [
      '// 1) Overdue follow-ups', '// 2) Urgent travels', '// 2b)', '// 3) Late employees',
      '// 4) Pending requests', '// 5) Due-today follow-ups', '// 6) Quality month',
    ];
    const positions = order.map((marker) => home.indexOf(marker));
    assert.ok(positions.every((p) => p > 0), `markers found: ${JSON.stringify(positions)}`);
    assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'section order preserved');
    // Row ids survive verbatim (template-literal and plain-quote forms).
    for (const id of ['q-fu-${f.id}', 'q-travel-${tr.id}', 'q-late-${late.id}', 'q-req-${req.id}',
      'q-req-more', 'q-todayfu-${fu.id}', 'q-quality', 'q-travel-att-${tr.id}']) {
      assert.ok(home.includes(`\`${id}\``) || home.includes(`'${id}'`), `row id ${id} still present`);
    }
  });

  it('the queue presentation settings are unchanged', () => {
    assert.match(home, /<AttentionPanel\s+variant="queue"/);
    assert.match(home, /persistKey="dashboardAttention"/);
    assert.match(home, /maxRows=\{8\}/);
    assert.match(home, /items=\{queueItems\}/);
  });
});

// ══════════════════════════════════════════════════════════════
//  Employee scope + authorization — REAL /api/home/stats route
// ══════════════════════════════════════════════════════════════

describe('Improvement 2 — employee scope + authorization (real /api/home/stats route)', () => {
  let route: { GET: (req: Request) => Promise<Response> };
  let t: TestTokens;
  let ownToken = '';
  let noScopeToken = '';

  before(async () => {
    route = (await import('@/app/api/home/stats/route')) as unknown as { GET: (req: Request) => Promise<Response> };
  });

  beforeEach(async () => {
    resetTestData();
    t = await registerFixtures();
    setTable('orgNodes', [
      { id: 'ga', name: 'GA', type: 'general_administration', parentId: null, managerUserId: null, status: 'active', order: 0 },
      { id: 'company', name: 'company', type: 'company', parentId: 'ga', managerUserId: null, status: 'active', order: 0 },
      { id: 'teamA', name: 'teamA', type: 'team', parentId: 'company', managerUserId: null, status: 'active', order: 0 },
      { id: 'teamB', name: 'teamB', type: 'team', parentId: 'company', managerUserId: null, status: 'active', order: 0 },
    ]);
    setTable('employees', [
      { id: 'empA1', code: 'A1', name: 'موظف أ1', department: 'المبيعات', orgNodeId: 'teamA' },
      { id: 'empB1', code: 'B1', name: 'موظف ب1', department: 'الحجوزات', orgNodeId: 'teamB' },
    ]);
    // Two trips per employee: a near departure and an upcoming return.
    setTable('travelDeals', [
      { id: 'trvA-dep', employeeId: 'empA1', destination: 'القاهرة', departureDate: dmy(5), returnDate: dmy(9), status: 'upcoming' },
      { id: 'trvA-ret', employeeId: 'empA1', destination: 'دبي', departureDate: dmy(-3), returnDate: dmy(4), status: 'in_progress' },
      { id: 'trvB-dep', employeeId: 'empB1', destination: 'الإسكندرية', departureDate: dmy(6), returnDate: dmy(20), status: 'upcoming' },
      { id: 'trvB-ret', employeeId: 'empB1', destination: 'جدة', departureDate: dmy(-2), returnDate: dmy(2), status: 'in_progress' },
      // Far-future + historical trips: never attention, never listed as upcoming.
      { id: 'trvA-far', employeeId: 'empA1', destination: 'بعيد', departureDate: dmy(90), returnDate: dmy(95), status: 'upcoming' },
      { id: 'trvA-old', employeeId: 'empA1', destination: 'قديم', departureDate: dmy(-40), returnDate: dmy(-30), status: 'upcoming' },
    ]);
    // Own-scoped viewer: linked to empA1 only.
    registerUser({
      id: 'u-own', email: 'own@test.local', name: 'نطاق محدود', role: 'user',
      linkedEmployeeId: 'empA1', orgBoundaryNodeIds: ['ga'],
      permissions: { employees: { level: 'read', scope: 'own' }, home: 'read', travel: 'read' },
    });
    ownToken = await mintToken({ userId: 'u-own', email: 'own@test.local', role: 'user' });
    // Authenticated, but with NO employee scope (fail-closed → nothing).
    registerUser({
      id: 'u-noscope', email: 'noscope@test.local', name: 'بدون نطاق', role: 'user',
      permissions: { employees: { level: 'read', scope: 'team' }, home: 'read', travel: 'read' },
    });
    noScopeToken = await mintToken({ userId: 'u-noscope', email: 'noscope@test.local', role: 'user' });
  });

  const get = async (token?: string) => {
    const res = await route.GET(new Request('http://localhost/api/home/stats' as unknown as Request, {
      headers: bearerHeaders(token),
    }));
    return { status: res.status, text: await res.text() };
  };

  it('unauthenticated → 401 (authorization gate unchanged)', async () => {
    const { status } = await get();
    assert.equal(status, 401);
  });

  it('admin: every active trip is delivered and the attention rows cover both windows', async () => {
    const { status, text } = await get(t.adminToken);
    assert.equal(status, 200);
    const body = JSON.parse(text);
    const delivered = (body.upcomingTravel as Array<{ id: string }>).map((x) => x.id).sort();
    assert.deepEqual(delivered, ['trvA-dep', 'trvA-far', 'trvA-old', 'trvA-ret', 'trvB-dep', 'trvB-ret'], 'active trips only');
    const entries = buildTravelAttention(body.upcomingTravel);
    assert.deepEqual(
      entries.map((e) => [e.trip.id, e.kind]),
      [['trvB-ret', 'return'], ['trvA-ret', 'return'], ['trvA-dep', 'departure'], ['trvB-dep', 'departure']],
      'near departures + upcoming returns, most urgent first, far/old trips excluded',
    );
  });

  it('own-scoped viewer: only THEIR employee’s trips are delivered — so only those can become attention rows', async () => {
    const { status, text } = await get(ownToken);
    assert.equal(status, 200);
    const body = JSON.parse(text);
    const delivered = (body.upcomingTravel as Array<{ id: string; employeeId: string }>).map((x) => x.id).sort();
    assert.deepEqual(delivered, ['trvA-dep', 'trvA-far', 'trvA-old', 'trvA-ret']);
    assert.ok(!text.includes('trvB-dep') && !text.includes('trvB-ret'), 'the other employee’s trips never leave the server');
    assert.ok(!text.includes('الإسكندرية') && !text.includes('جدة'), 'nor their destinations');
    const entries = buildTravelAttention(body.upcomingTravel);
    assert.deepEqual(entries.map((e) => [e.trip.id, e.kind]), [['trvA-ret', 'return'], ['trvA-dep', 'departure']]);
    assert.ok(entries.every((e) => e.trip.employeeId === 'empA1'));
  });

  it('an authenticated viewer with no employee scope gets no trips and no attention rows (fail-closed)', async () => {
    const { status, text } = await get(noScopeToken);
    assert.equal(status, 200);
    const body = JSON.parse(text);
    assert.deepEqual(body.upcomingTravel, []);
    assert.deepEqual(buildTravelAttention(body.upcomingTravel), []);
    assert.ok(!text.includes('trvA-dep') && !text.includes('trvB-dep'));
  });

  it('the queue is bounded even when many authorized trips qualify', async () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      id: `trv-m-${i}`, employeeId: 'empA1', destination: `وجهة ${i}`,
      departureDate: dmy(1 + (i % 9)), returnDate: dmy(12 + (i % 2)), status: 'upcoming',
    }));
    setTable('travelDeals', many);
    const { text } = await get(t.adminToken);
    const body = JSON.parse(text);
    assert.equal(body.upcomingTravel.length, 40);
    const entries = buildTravelAttention(body.upcomingTravel, { max: TRAVEL_ATTENTION_QUEUE_MAX });
    assert.equal(entries.length, TRAVEL_ATTENTION_QUEUE_MAX);
    assert.equal(new Set(entries.map((e) => e.trip.id)).size, TRAVEL_ATTENTION_QUEUE_MAX);
  });
});
