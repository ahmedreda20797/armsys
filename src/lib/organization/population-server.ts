// ══════════════════════════════════════════════════════════════
//  Employee population resolution — SERVER loader
//
//  The ONE db-bound entry point for population resolution. Routes
//  hand in the employees they ALREADY loaded (the batch read every
//  scoped route performs) and this module adds the single extra read
//  the ledger needs — cached (TTL.MEDIUM), shared by every consumer,
//  never per-employee (no N+1). All decisions are made by the pure
//  resolver in ./population.
//
//  Consumers that already hold a resolved EmployeeScopeContext apply
//  it BEFORE calling (scope ∩ population — scope is the authorization
//  boundary, population is the business rule; neither widens the other).
// ══════════════════════════════════════════════════════════════

import { getAll, TTL } from '@/lib/db';
import {
  indexEmploymentEvents,
  resolvePopulation,
  type PopulationEmployee,
  type PopulationOptions,
  type ResolvedPopulation,
} from './population';

/** Ledger row shape as stored (only the resolver's fields are read). */
interface EmploymentEventRow {
  employeeId?: unknown;
  kind?: unknown;
  effectiveAt?: unknown;
}

/**
 * Load the employment ledger once (cached) and index it by employee.
 * Exported so a route that resolves several populations in one
 * request reuses the SAME read (avoid repeated full-table reads).
 */
export async function loadEmploymentEventIndex(): Promise<Map<string, import('./employment-periods').EmploymentEvent[]>> {
  const rows = await getAll<EmploymentEventRow>('employmentEvents', TTL.MEDIUM);
  return indexEmploymentEvents(rows);
}

/**
 * Resolve a population against already-loaded employees. Accepts the
 * employees a route loaded for its own scope filtering so no second
 * employees read happens. Never throws — a ledger read failure
 * degrades to an EMPTY ledger (every employee then resolves through
 * status/archivedAt only), and the failure is logged by the caller's
 * envelope; the population is never silently widened beyond the input.
 */
export async function resolvePopulationFromDb<T extends PopulationEmployee>(
  employees: ReadonlyArray<T>,
  options: PopulationOptions,
): Promise<ResolvedPopulation<T>> {
  const events = await loadEmploymentEventIndex().catch(() => new Map<string, import('./employment-periods').EmploymentEvent[]>());
  return resolvePopulation(employees, events, options);
}

/** Month key → inclusive day range (first..last day). */
export function monthRangeOf(monthKey: string): { startDay: string; endDay: string } | null {
  if (!/^\d{4}-\d{2}$/.test(monthKey)) return null;
  const [year, month] = monthKey.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { startDay: `${monthKey}-01`, endDay: `${monthKey}-${String(lastDay).padStart(2, '0')}` };
}
