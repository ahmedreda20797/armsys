// ══════════════════════════════════════════════════════════════
//  Employee assessment classification + population resolution
//
//  Covers the approved §1.2 / §1.3 business rules:
//    • classification is EXPLICIT, default-compatible, never inferred
//    • current population = active employees (archived vanish at once)
//    • historical population = everyone the ledger employed in the
//      period (archive-month inclusion, restoration from its date,
//      multiple cycles)
//    • legacy rows with no reliable date → UNCERTAIN, never silently
//      classified
//    • excluded personnel are a POPULATION decision, never a zero
//
//  Run: npx tsx --test src/lib/organization/__tests__/population.test.ts
// ══════════════════════════════════════════════════════════════

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeAssessmentClassification,
  isSubjectToAssessment,
  filterSubjectToAssessment,
  isValidAssessmentClassification,
  DEFAULT_ASSESSMENT_CLASSIFICATION,
} from '../assessment-classification';
import {
  resolvePopulation,
  indexEmploymentEvents,
  currentAssessmentPopulation,
  type PopulationEmployee,
} from '../population';
import type { EmploymentEvent } from '../employment-periods';

// ── fixtures ──
const emp = (id: string, extra: Partial<PopulationEmployee> = {}): PopulationEmployee => ({
  id,
  createdAt: '2025-01-10T00:00:00.000Z',
  ...extra,
});
const ev = (employeeId: string, kind: 'archived' | 'restored', effectiveAt: string): EmploymentEvent => ({
  id: `${employeeId}-${kind}-${effectiveAt}`,
  employeeId,
  kind,
  effectiveAt,
  createdAt: effectiveAt,
});

describe('assessment classification', () => {
  it('legacy / missing / garbage resolves to subject_to_assessment', () => {
    assert.equal(normalizeAssessmentClassification(undefined), 'subject_to_assessment');
    assert.equal(normalizeAssessmentClassification(null), 'subject_to_assessment');
    assert.equal(normalizeAssessmentClassification('manager'), 'subject_to_assessment');
    assert.equal(normalizeAssessmentClassification(''), 'subject_to_assessment');
  });

  it('the two explicit values are preserved', () => {
    assert.equal(normalizeAssessmentClassification('subject_to_assessment'), 'subject_to_assessment');
    assert.equal(normalizeAssessmentClassification('not_subject'), 'not_subject');
  });

  it('validation accepts exactly the two values', () => {
    assert.equal(isValidAssessmentClassification('not_subject'), true);
    assert.equal(isValidAssessmentClassification('subject_to_assessment'), true);
    assert.equal(isValidAssessmentClassification('Manager'), false);
    assert.equal(isValidAssessmentClassification(undefined), false);
    assert.equal(isValidAssessmentClassification(42), false);
  });

  it('default is subject_to_assessment (existing workforce stays included)', () => {
    assert.equal(DEFAULT_ASSESSMENT_CLASSIFICATION, 'subject_to_assessment');
    assert.equal(isSubjectToAssessment(emp('a')), true);
    assert.equal(isSubjectToAssessment({ assessmentClassification: 'not_subject' }), false);
  });

  it('filter keeps only the explicitly classified population', () => {
    const list = [emp('a'), emp('b', { assessmentClassification: 'not_subject' }), emp('c')];
    assert.deepEqual(filterSubjectToAssessment(list).map((e) => e.id), ['a', 'c']);
  });

  it('a manager title is NEVER an exclusion signal', () => {
    // The resolver reads classification only — a "Manager" with no
    // explicit classification stays in the population.
    const manager = emp('m1', { status: 'active' }) as PopulationEmployee & { position: string };
    (manager as { position: string }).position = 'Operations Manager';
    assert.equal(isSubjectToAssessment(manager), true);
    const current = resolvePopulation([manager], new Map(), { mode: 'current' });
    assert.equal(current.eligible.length, 1);
  });
});

describe('population — current mode', () => {
  it('1. active employees are eligible; archived and inactive are excluded with reasons', () => {
    const pop = resolvePopulation(
      [emp('a', { status: 'active' }), emp('b', { status: 'archived' }), emp('c', { status: 'inactive' }), emp('d')],
      new Map(),
      { mode: 'current' },
    );
    assert.deepEqual(pop.eligible.map((e) => e.id), ['a', 'd']);
    assert.deepEqual(pop.excluded.map((x) => [x.employee.id, x.reason]), [['b', 'ARCHIVED'], ['c', 'INACTIVE']]);
    assert.equal(pop.summary.total, 4);
    assert.equal(pop.summary.eligible, 2);
    assert.equal(pop.summary.excludedByLifecycle, 2);
  });

  it('2. an archived employee disappears from the current population immediately', () => {
    const pop = resolvePopulation([emp('x', { status: 'archived', archivedAt: '2026-12-15T10:00:00Z' })], new Map(), { mode: 'current' });
    assert.equal(pop.eligible.length, 0);
    assert.equal(pop.summary.excludedByLifecycle, 1);
  });

  it('11. active counts exclude archived employees', () => {
    const pop = currentAssessmentPopulation([
      emp('a', { status: 'active' }),
      emp('b', { status: 'active' }),
      emp('c', { status: 'archived' }),
    ]);
    assert.equal(pop.summary.eligible, 2);
    assert.equal(pop.summary.total, 3);
  });

  it('not_subject is excluded by default and included on override — never scored zero', () => {
    const list = [emp('a'), emp('b', { assessmentClassification: 'not_subject' })];
    const def = resolvePopulation(list, new Map(), { mode: 'current' });
    assert.deepEqual(def.eligible.map((e) => e.id), ['a']);
    assert.deepEqual(def.excluded.map((x) => x.reason), ['NOT_SUBJECT_TO_ASSESSMENT']);
    assert.equal(def.summary.excludedByClassification, 1);
    const override = resolvePopulation(list, new Map(), { mode: 'current', includeNotSubject: true });
    assert.equal(override.eligible.length, 2);
  });

  it('lifecycle wins over classification — one reason per person', () => {
    const pop = resolvePopulation(
      [emp('a', { status: 'archived', assessmentClassification: 'not_subject' })],
      new Map(),
      { mode: 'current' },
    );
    assert.deepEqual(pop.excluded.map((x) => x.reason), ['ARCHIVED']);
    assert.equal(pop.summary.excludedByClassification, 0);
  });
});

describe('population — historical mode', () => {
  const NOV = { startDay: '2026-11-01', endDay: '2026-11-30' };
  const DEC = { startDay: '2026-12-01', endDay: '2026-12-31' };

  it('3. an employee archived during December stays eligible for December (archive month)', () => {
    const events = indexEmploymentEvents([ev('a', 'archived', '2026-12-20T09:00:00Z')]);
    const dec = resolvePopulation([emp('a', { status: 'archived', archivedAt: '2026-12-20T09:00:00Z' })], events, { mode: 'historical', period: DEC });
    assert.equal(dec.eligible.length, 1);
    assert.equal(dec.uncertain.length, 0);
  });

  it('4. the same employee is excluded from January (after the archive month)', () => {
    const events = indexEmploymentEvents([ev('a', 'archived', '2026-12-20T09:00:00Z')]);
    const jan = resolvePopulation([emp('a', { status: 'archived', archivedAt: '2026-12-20T09:00:00Z' })], events, {
      mode: 'historical',
      period: { startDay: '2027-01-01', endDay: '2027-01-31' },
    });
    assert.equal(jan.eligible.length, 0);
    assert.equal(jan.excluded[0].reason, 'NOT_EMPLOYED_IN_PERIOD');
  });

  it('5. and remains eligible for November (employed before the archive)', () => {
    const events = indexEmploymentEvents([ev('a', 'archived', '2026-12-20T09:00:00Z')]);
    const nov = resolvePopulation([emp('a', { status: 'archived', archivedAt: '2026-12-20T09:00:00Z' })], events, { mode: 'historical', period: NOV });
    assert.equal(nov.eligible.length, 1);
  });

  it('7. a restored employee returns from the restoration date (not before)', () => {
    const events = indexEmploymentEvents([
      ev('r', 'archived', '2026-10-05T00:00:00Z'),
      ev('r', 'restored', '2026-12-10T00:00:00Z'),
    ]);
    const row = emp('r', { status: 'active', archivedAt: '2026-10-05T00:00:00Z', restoredAt: '2026-12-10T00:00:00Z' });
    // October: employed Oct 1–5 → eligible.
    assert.equal(resolvePopulation([row], events, { mode: 'historical', period: { startDay: '2026-10-01', endDay: '2026-10-31' } }).eligible.length, 1);
    // November: fully inside the archive gap → excluded.
    assert.equal(resolvePopulation([row], events, { mode: 'historical', period: NOV }).eligible.length, 0);
    // December: restored on the 10th → eligible (overlaps).
    assert.equal(resolvePopulation([row], events, { mode: 'historical', period: DEC }).eligible.length, 1);
    // Current: active again.
    assert.equal(resolvePopulation([row], events, { mode: 'current' }).eligible.length, 1);
  });

  it('8. multiple archive/restore cycles follow the ledger exactly', () => {
    // Boundaries are day-granular and range-end INCLUSIVE (addendum §10,
    // the same doctrine the KPI engine uses): an employee archived on
    // the 15th is employed THROUGH the 15th, and restored from the 1st.
    const events = indexEmploymentEvents([
      ev('m', 'archived', '2026-03-15T00:00:00Z'),
      ev('m', 'restored', '2026-05-01T00:00:00Z'),
      ev('m', 'archived', '2026-06-15T00:00:00Z'),
      ev('m', 'restored', '2026-07-01T00:00:00Z'),
    ]);
    const row = emp('m', { status: 'active' });
    const feb = resolvePopulation([row], events, { mode: 'historical', period: { startDay: '2026-02-01', endDay: '2026-02-28' } });
    const mar = resolvePopulation([row], events, { mode: 'historical', period: { startDay: '2026-03-01', endDay: '2026-03-31' } });
    const apr = resolvePopulation([row], events, { mode: 'historical', period: { startDay: '2026-04-01', endDay: '2026-04-30' } });
    const may = resolvePopulation([row], events, { mode: 'historical', period: { startDay: '2026-05-01', endDay: '2026-05-31' } });
    const jun = resolvePopulation([row], events, { mode: 'historical', period: { startDay: '2026-06-01', endDay: '2026-06-30' } });
    const aug = resolvePopulation([row], events, { mode: 'historical', period: { startDay: '2026-08-01', endDay: '2026-08-31' } });
    assert.deepEqual(
      [feb, mar, apr, may, jun, aug].map((p) => p.eligible.length),
      [1, 1, 0, 1, 1, 1],
      'employed: Feb, through Mar 15, NOT April, from May 1, through Jun 15, and August',
    );
  });

  it('9. a legacy archived employee with NO reliable archive date is UNCERTAIN, never silently classified', () => {
    // No ledger events, no archivedAt → the boundary is unknown.
    const pop = resolvePopulation([emp('l', { status: 'archived' })], new Map(), { mode: 'historical', period: NOV });
    assert.equal(pop.uncertain.length, 1);
    assert.equal(pop.uncertain[0].reason, 'ARCHIVE_DATE_UNKNOWN');
    // Default historical fallback preserves history (include) but discloses.
    assert.equal(pop.eligible.length, 1);
    assert.equal(pop.summary.uncertain, 1);
    // An explicit 'exclude' fallback is honored and still disclosed as a decision.
    const strict = resolvePopulation([emp('l', { status: 'archived' })], new Map(), { mode: 'historical', period: NOV, uncertainFallback: 'exclude' });
    assert.equal(strict.eligible.length, 0);
    assert.equal(strict.excluded[0].reason, 'NOT_EMPLOYED_IN_PERIOD');
  });

  it('9b. a legacy archived employee WITH a parseable archivedAt uses it as the boundary', () => {
    const row = emp('l2', { status: 'archived', archivedAt: '2026-11-12T08:00:00Z' });
    const nov = resolvePopulation([row], new Map(), { mode: 'historical', period: NOV });
    const dec = resolvePopulation([row], new Map(), { mode: 'historical', period: DEC });
    assert.equal(nov.eligible.length, 1);
    assert.equal(dec.eligible.length, 0);
  });

  it('an active employee with no ledger history is employed for every period', () => {
    const pop = resolvePopulation([emp('a', { status: 'active' })], new Map(), { mode: 'historical', period: NOV });
    assert.equal(pop.eligible.length, 1);
    assert.equal(pop.uncertain.length, 0);
  });

  it('a restored-but-archived-again row resolves through the ledger, not the stale archivedAt stamp', () => {
    const events = indexEmploymentEvents([
      ev('z', 'archived', '2026-05-01T00:00:00Z'),
      ev('z', 'restored', '2026-09-01T00:00:00Z'),
      ev('z', 'archived', '2026-12-15T00:00:00Z'),
    ]);
    const row = emp('z', { status: 'archived', archivedAt: '2026-12-15T00:00:00Z' });
    const aug = resolvePopulation([row], events, { mode: 'historical', period: { startDay: '2026-08-01', endDay: '2026-08-31' } });
    const oct = resolvePopulation([row], events, { mode: 'historical', period: { startDay: '2026-10-01', endDay: '2026-10-31' } });
    assert.equal(aug.eligible.length, 0);
    assert.equal(oct.eligible.length, 1);
  });
});

describe('population — eligibility interplay', () => {
  it('D. an employee with no activity but no explicit exclusion stays in the population', () => {
    const pop = resolvePopulation([emp('quiet', { status: 'active' })], new Map(), { mode: 'current' });
    assert.equal(pop.eligible.length, 1);
  });

  it('excluded personnel never receive a score — the resolver returns people, not values', () => {
    const pop = resolvePopulation([emp('n', { assessmentClassification: 'not_subject' })], new Map(), { mode: 'current' });
    assert.equal(pop.eligible.length, 0);
    // The excluded entry carries the person + reason only; no score field exists.
    assert.deepEqual(Object.keys(pop.excluded[0]).sort(), ['employee', 'reason']);
  });

  it('eligibleIds gives O(1) membership for downstream filtering', () => {
    const pop = resolvePopulation([emp('a'), emp('b', { status: 'archived' })], new Map(), { mode: 'current' });
    assert.equal(pop.eligibleIds.has('a'), true);
    assert.equal(pop.eligibleIds.has('b'), false);
  });

  it('malformed rows (no id) are dropped, never crash', () => {
    const pop = resolvePopulation([{ id: '' }, null as unknown as PopulationEmployee, emp('ok')], new Map(), { mode: 'current' });
    assert.deepEqual(pop.eligible.map((e) => e.id), ['ok']);
    assert.equal(pop.summary.total, 1);
  });
});
