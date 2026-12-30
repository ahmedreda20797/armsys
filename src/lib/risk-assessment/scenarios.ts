// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Scenario analysis + modifiers (§6.3–§6.4)
//
//  One scenario per canonical category holding ≥ 1 weighted incident
//  inside the frame. Severity = max verified incident severity.
//  Likelihood = base band from the weighted count, then the fixed
//  modifier order R1 → R2 → R4 → R3 (clamped 1–4):
//
//    R1 +1  a dimension CAPA is reopened / verified not (partially)
//           effective / a verified dimension incident falls on or
//           after a completed corrective action
//    R2 +1  verified dimension incidents in EACH of the two preceding
//           frames (chronic across three consecutive quarters)
//    R4 +1  sustained KPI decline AND the dimension is Quality or
//           Operational (§5.9 — supporting signal, never standalone)
//    R3 −1  a dimension CAPA verified effective with NO later
//           verified incident (skipped entirely when R1 fired — the
//           conditions are mutually exclusive)
//
//  Modifiers act at DIMENSION level (§6.4): observation categories
//  are dynamic and never match the CAPA issue-category vocabulary.
// ══════════════════════════════════════════════════════════════

import { isoDayOf } from './evidence/util';
import {
  CAPA_ISSUE_CATEGORY,
  KPI_SIGNAL_DIMENSIONS,
  dimensionOfCategory,
  likelihoodForCount,
} from './methodology.v2';
import { cellOf } from './matrix';
import type {
  CapaRecord,
  Incident,
  KpiSignal,
  Likelihood,
  ModifierId,
  RiskDimension,
  ScenarioResult,
  Severity,
} from './types';

/** CAPA fallback date for "recurrence after the corrective action". */
export function capaActionReferenceDay(capa: CapaRecord): string | null {
  return isoDayOf(capa.closureDate) ?? isoDayOf(capa.closedAt) ?? isoDayOf(capa.correctiveDueDate);
}

export function dimensionOfCapa(capa: CapaRecord): RiskDimension {
  const category = CAPA_ISSUE_CATEGORY[capa.issueCategory ?? ''] ?? 'other';
  return dimensionOfCategory(category);
}

/** The dimension(s) a CAPA acts on: every dimension of an incident it is
 *  attached to (its analysis records), else its own issue category. */
export function capaDimensions(capa: CapaRecord, incidents: ReadonlyArray<Incident>): ReadonlySet<RiskDimension> {
  const key = `capa:${capa.id}`;
  const out = new Set<RiskDimension>();
  for (const incident of incidents) {
    if (incident.members.some((m) => m.key === key)) out.add(incident.dimension);
  }
  if (out.size === 0) out.add(dimensionOfCapa(capa));
  return out;
}

export interface ScenarioBuildOptions {
  /** The assessment frame months (3). */
  frameMonths: ReadonlyArray<string>;
  /** frame + the two preceding frames (9) — recurrence checks only. */
  windowMonths: ReadonlyArray<string>;
  /** Verified incident count per dimension in EACH preceding frame (2 entries). */
  previousFrameDimensionCounts: ReadonlyArray<ReadonlyMap<RiskDimension, number>>;
  /** CAPA records in this employee's evidence set (current state). */
  capaCases: ReadonlyArray<CapaRecord>;
  kpiSignal: KpiSignal;
}

export function buildScenarios(
  incidents: ReadonlyArray<Incident>,
  options: ScenarioBuildOptions,
): ScenarioResult[] {
  const frameSet = new Set(options.frameMonths);

  // Frame incidents that actually score for the employee.
  const scored = incidents.filter(
    (i) => i.weight > 0 && i.monthKey !== null && frameSet.has(i.monthKey),
  );
  // Window incidents (verified) for the R1/R3 recurrence checks.
  const windowSet = new Set(options.windowMonths);
  const windowIncidents = incidents.filter(
    (i) => i.weight > 0 && i.isoDay !== null && i.monthKey !== null && windowSet.has(i.monthKey),
  );

  // Group scored incidents by category.
  const byCategory = new Map<string, Incident[]>();
  for (const incident of scored) {
    const bucket = byCategory.get(incident.category);
    if (bucket) bucket.push(incident);
    else byCategory.set(incident.category, [incident]);
  }

  const results: ScenarioResult[] = [];
  for (const [category, categoryIncidents] of byCategory) {
    const dimension = categoryIncidents[0].dimension;
    const severity = Math.max(
      ...categoryIncidents.map((i) => i.severity?.value ?? 1),
    ) as Severity;
    const weightedCount = categoryIncidents.reduce((sum, i) => sum + i.weight, 0);
    const baseLikelihood = likelihoodForCount(weightedCount);

    const { likelihood, modifiers } = applyDimensionModifiers(dimension, baseLikelihood, {
      capaCases: options.capaCases.filter((c) => capaDimensions(c, incidents).has(dimension)),
      previousFrameDimensionCounts: options.previousFrameDimensionCounts,
      kpiSignal: options.kpiSignal,
      windowIncidents,
    });

    const position = cellOf(severity, likelihood);
    results.push({
      category,
      dimension,
      weightedCount,
      incidentCount: categoryIncidents.length,
      incidentKeys: categoryIncidents.map((i) => i.key),
      sources: [...new Set(categoryIncidents.flatMap((i) => i.members.map((m) => m.source)))].sort(),
      severity,
      baseLikelihood,
      appliedModifiers: modifiers,
      likelihood,
      classification: position.classification,
      index: position.index,
      cell: position.cell,
    });
  }

  results.sort((a, b) => b.index - a.index || (a.category < b.category ? -1 : 1));
  return results;
}

function hasVerifiedIncidentOnOrAfter(
  dimension: RiskDimension,
  day: string | null,
  windowIncidents: ReadonlyArray<Incident>,
): boolean {
  if (!day) return false;
  return windowIncidents.some(
    (i) => i.isoDay !== null && i.isoDay >= day && i.dimension === dimension,
  );
}

function applyDimensionModifiers(
  dimension: RiskDimension,
  baseLikelihood: Likelihood,
  context: {
    /** CAPA records acting on this dimension (pre-filtered via capaDimensions). */
    capaCases: ReadonlyArray<CapaRecord>;
    previousFrameDimensionCounts: ReadonlyArray<ReadonlyMap<RiskDimension, number>>;
    kpiSignal: KpiSignal;
    windowIncidents: ReadonlyArray<Incident>;
  },
): { likelihood: Likelihood; modifiers: ScenarioResult['appliedModifiers'] } {
  const modifiers: ScenarioResult['appliedModifiers'] = [];
  let likelihood = baseLikelihood;

  const dimensionCapas = context.capaCases;

  // R1 — failed corrective action.
  const r1 = dimensionCapas.find((c) =>
    c.status === 'reopened'
    || c.verificationResult === 'not_effective'
    || c.verificationResult === 'partially_effective'
    || (c.correctiveStatus === 'completed'
      && hasVerifiedIncidentOnOrAfter(dimension, capaActionReferenceDay(c), context.windowIncidents)));
  if (r1) {
    likelihood += 1;
    const why = r1.status === 'reopened'
      ? 'إعادة فتح'
      : (r1.verificationResult === 'not_effective' || r1.verificationResult === 'partially_effective')
        ? 'فحص فعالية غير فعّال'
        : 'تكرار بعد إجراء مكتمل';
    // Business-facing text carries NO record ids (approved §1.4) — the
    // CAPA identity rides in `capaIds` for internal traceability.
    modifiers.push({ id: 'R1', effect: 1, detail: `فشل الإجراء التصحيحي (${why})`, capaIds: [r1.id] });
  }

  // R2 — chronic recurrence across the two preceding frames.
  const chronic = context.previousFrameDimensionCounts.length > 0
    && context.previousFrameDimensionCounts.every((counts) => (counts.get(dimension) ?? 0) >= 1);
  if (chronic) {
    likelihood += 1;
    modifiers.push({ id: 'R2', effect: 1, detail: 'تكرار مزمن — حوادث موثقة في كل من الإطارين السابقين' });
  }

  // R4 — sustained KPI decline in a signal dimension.
  if (context.kpiSignal === 'SUSTAINED_DECLINE' && KPI_SIGNAL_DIMENSIONS.includes(dimension)) {
    likelihood += 1;
    modifiers.push({ id: 'R4', effect: 1, detail: 'تراجع مستمر في نتائج الأداء يدعم البعد' });
  }

  // R3 — controlled (only when R1 did not fire — mutually exclusive).
  if (!r1) {
    const controlled = dimensionCapas.find((c) =>
      c.verificationResult === 'effective'
      && typeof c.verificationDate === 'string' && c.verificationDate !== ''
      && !hasVerifiedIncidentOnOrAfter(dimension, isoDayOf(c.verificationDate), context.windowIncidents));
    if (controlled) {
      likelihood -= 1;
      modifiers.push({ id: 'R3', effect: -1, detail: 'إجراء فعّال مُتحقق منه دون تكرار لاحق', capaIds: [controlled.id] });
    }
  }

  const clamped = Math.min(4, Math.max(1, likelihood)) as Likelihood;
  return { likelihood: clamped, modifiers };
}
