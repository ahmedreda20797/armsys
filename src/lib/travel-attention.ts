// ══════════════════════════════════════════════════════════════
//  Travel attention — ONE isomorphic derivation of the Home queue's
//  travel attention rows
//  (§UNIFIED-NOTIFICATIONS-FINAL · Improvement 2)
//
//  The Travel page's alert bar (removed by the notifications cleanup)
//  used to list:
//     • departures within DEPARTURE_ATTENTION_DAYS (10)
//     • returns    within RETURN_ATTENTION_DAYS    (14)
//  Home's operational queue is the ONE centralized surface now. This
//  module derives those rows from the trips /api/home/stats ALREADY
//  delivers (`upcomingTravel`: the caller's authorized, scope-filtered
//  ACTIVE trips) — zero extra reads, zero payload change, and the
//  Travel API stays free of the removed `urgentTrips` payload.
//
//  Rules — every number comes from the canonical helpers, never a
//  competing date calculation:
//    • windows   → isDepartureAttention / isReturnAttention (travel-status)
//    • day delta → getDaysRemaining (date-utils: DD/MM/YYYY, local noon)
//    • urgency   → getDepartureUrgency (travel-status; ≤ 3 = critical)
//    • ONE row per trip: a trip inside BOTH windows is listed once, by
//      its NEXT event (smaller day delta; a tie goes to the departure).
//    • Invalid or missing dates are never attention. The canonical
//      day-delta returns 0 ("today") for unparseable input, so a
//      strict validity gate runs BEFORE the window predicates — a
//      malformed date can never surface as an urgent trip.
//    • Past dates are never attention (both windows are ≥ 0).
// ══════════════════════════════════════════════════════════════

import { getDaysRemaining, isValidDisplayDate, normalizeArabicDigits } from '@/lib/date-utils';
import {
  getDepartureUrgency,
  isDepartureAttention,
  isReturnAttention,
  URGENT_TRAVEL_DAYS,
  type DepartureUrgency,
} from '@/lib/travel-status';
import type { AttentionSeverity } from '@/components/shared/AttentionPanel';

export type TravelAttentionKind = 'departure' | 'return';

/** The slice of a trip this module needs (structure-only — no coupling to the Home payload). */
export interface TravelAttentionTrip {
  id: string;
  employeeId?: string | null;
  departureDate?: string | null;
  returnDate?: string | null;
}

export interface TravelAttentionEntry<T extends TravelAttentionTrip = TravelAttentionTrip> {
  /** The original trip object, by reference — callers read names/destinations from it. */
  trip: T;
  kind: TravelAttentionKind;
  /** The event date the attention is about (departure or return), verbatim. */
  eventDate: string;
  /** Days until that event — 0 … 14, never negative. */
  daysLeft: number;
  urgency: DepartureUrgency;
}

/** Home shows at most this many ADDITIONAL travel rows (the queue stays bounded). */
export const TRAVEL_ATTENTION_QUEUE_MAX = 4;

/**
 * Day delta for a STRICTLY valid display date, else null.
 * Digits are normalized first (Arabic-Indic input is a valid display
 * date) so the canonical helper always receives a parseable string.
 */
function validDayDelta(date: unknown): number | null {
  if (!isValidDisplayDate(date)) return null;
  return getDaysRemaining(normalizeArabicDigits(date.trim()));
}

/**
 * Which attention window a trip falls into — or none.
 * Pure: the same dates always classify identically within one day.
 */
export function classifyTravelAttention(
  departureDate: unknown,
  returnDate: unknown,
): { kind: TravelAttentionKind; eventDate: string; daysLeft: number } | null {
  const dep = validDayDelta(departureDate);
  const ret = validDayDelta(returnDate);
  const departureApplies = dep !== null && isDepartureAttention(dep);
  const returnApplies = ret !== null && isReturnAttention(ret);

  if (departureApplies && returnApplies) {
    // Both windows: ONE row, for the NEXT event (tie → departure).
    return dep! <= ret!
      ? { kind: 'departure', eventDate: departureDate as string, daysLeft: dep! }
      : { kind: 'return', eventDate: returnDate as string, daysLeft: ret! };
  }
  if (departureApplies) return { kind: 'departure', eventDate: departureDate as string, daysLeft: dep! };
  if (returnApplies) return { kind: 'return', eventDate: returnDate as string, daysLeft: ret! };
  return null;
}

/** Urgency rank for ordering: critical → urgent → soon → normal. */
const URGENCY_RANK: Record<DepartureUrgency, number> = { critical: 0, urgent: 1, soon: 2, normal: 3 };

export interface BuildTravelAttentionOptions {
  /** Trips already shown elsewhere in the queue (never duplicated). */
  excludeTripIds?: ReadonlySet<string>;
  /** Keep only the nearest `max` rows (after urgency ordering). */
  max?: number;
}

/**
 * Attention entries for a set of trips: one per trip, most urgent
 * first (urgency, then day delta, then id for a deterministic order).
 */
export function buildTravelAttention<T extends TravelAttentionTrip>(
  trips: readonly T[],
  options: BuildTravelAttentionOptions = {},
): Array<TravelAttentionEntry<T>> {
  const out: Array<TravelAttentionEntry<T>> = [];
  const seen = new Set<string>();
  for (const trip of trips) {
    if (!trip || typeof trip.id !== 'string' || !trip.id) continue;
    if (options.excludeTripIds?.has(trip.id)) continue;
    if (seen.has(trip.id)) continue; // a trip is never listed twice
    const hit = classifyTravelAttention(trip.departureDate, trip.returnDate);
    if (!hit) continue;
    seen.add(trip.id);
    out.push({ trip, ...hit, urgency: getDepartureUrgency(hit.daysLeft) });
  }
  out.sort((a, b) =>
    URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency]
    || a.daysLeft - b.daysLeft
    || a.trip.id.localeCompare(b.trip.id));
  return typeof options.max === 'number' ? out.slice(0, Math.max(0, options.max)) : out;
}

/**
 * Queue severity for an entry. Urgent departures (≤ 72 h) stay
 * `critical` — exactly the severity the existing urgent-travel rows
 * carry — so the queue's severity roll-up is unchanged for them.
 */
export function travelAttentionSeverity(
  entry: Pick<TravelAttentionEntry, 'kind' | 'urgency' | 'daysLeft'>,
): AttentionSeverity {
  if (entry.kind === 'departure') {
    if (entry.urgency === 'critical') return 'critical';
    if (entry.urgency === 'urgent') return 'urgent';
    return 'info';
  }
  // Returns: the canonical urgency ramp is a departure countdown, so a
  // return is "urgent" only inside the same 72 h band; later is
  // follow-up (the 14-day window extends past the ramp).
  return entry.daysLeft <= URGENT_TRAVEL_DAYS ? 'urgent' : 'info';
}

/** Arabic day plurality for "within N days". */
function arabicDays(n: number): string {
  if (n === 2) return 'يومين';
  if (n >= 3 && n <= 10) return `${n} أيام`;
  return `${n} يوماً`;
}

export interface TravelAttentionDescription {
  /** Row title without the destination — the caller appends "— {destination}". */
  title: string;
  /** "السفر خلال 5 أيام · 12/03/2026" / "departure in 5 days · 12/03/2026". */
  when: string;
}

/** Bilingual labels: WHAT (departure vs return) + WHEN (date + countdown). */
export function describeTravelAttention(
  entry: Pick<TravelAttentionEntry, 'kind' | 'eventDate' | 'daysLeft' | 'urgency'>,
  locale: 'ar' | 'en' = 'ar',
): TravelAttentionDescription {
  const ar = locale !== 'en';
  const title = entry.kind === 'return'
    ? (ar ? 'عودة قريبة' : 'Return soon')
    : entry.urgency === 'critical'
      ? (ar ? 'رحلة عاجلة' : 'Urgent trip')
      : (ar ? 'سفر قريب' : 'Departure soon');
  const event = entry.kind === 'return' ? (ar ? 'العودة' : 'return') : (ar ? 'السفر' : 'departure');
  const when = entry.daysLeft === 0
    ? (ar ? 'اليوم' : 'today')
    : entry.daysLeft === 1
      ? (ar ? 'غداً' : 'tomorrow')
      : ar ? `خلال ${arabicDays(entry.daysLeft)}` : `in ${entry.daysLeft} day${entry.daysLeft === 1 ? '' : 's'}`;
  return { title, when: ar ? `${event} ${when} · ${entry.eventDate}` : `${event} ${when} · ${entry.eventDate}` };
}
