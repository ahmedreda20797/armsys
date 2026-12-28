// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Quality Observation normalizer (§5.3)
//
//  Observations are the canonical KPI source. Approval workflow
//  verified from the route (§5.4): only a manager/admin can approve,
//  only point-deduction observations are approvable. Approval
//  therefore establishes the record and its PERSONAL point deduction
//  (RECORD_APPROVAL) — not a root-cause finding.
//
//  ELIGIBLE = approved AND applyPointDeduction AND not a bonus.
//  Bonus observations and point-free notes are EXCLUDED (they record
//  development or praise, not risk). Pending approvals stay PENDING.
//  A migrated observation carries its legacy deduction's id so the
//  deduction side can be marked MIGRATED_DUPLICATE (§5.6 rule 3).
// ══════════════════════════════════════════════════════════════

import {
  MIGRATION_CREATED_BY,
  MIGRATION_MARKER_PREFIX,
  dimensionOfCategory,
  severityOfScale,
} from '../methodology.v2';
import type { NormalizedEvidence, ObservationRecord } from '../types';
import { evidenceKey, isoDayOf, monthKeyOfRecord, SOURCE_MONTH_FIELDS } from './util';

/** Extract the legacy deduction id from a migration marker, when present. */
export function migratedSourceIdOf(obs: ObservationRecord): string | null {
  if (typeof obs.clientRequestId === 'string' && obs.clientRequestId.startsWith(MIGRATION_MARKER_PREFIX)) {
    const sourceId = obs.clientRequestId.slice(MIGRATION_MARKER_PREFIX.length).trim();
    if (sourceId) return sourceId;
  }
  // Legacy marker: createdByName sentinel with [source:<id>] in notes.
  if (obs.createdByName === MIGRATION_CREATED_BY && typeof obs.notes === 'string') {
    const match = /\[source:([^\]]+)\]/.exec(obs.notes);
    if (match?.[1]) return match[1];
  }
  return null;
}

export function normalizeObservations(records: ReadonlyArray<ObservationRecord>): NormalizedEvidence[] {
  const out: NormalizedEvidence[] = [];
  for (const obs of records) {
    if (!obs || typeof obs.id !== 'string' || obs.id === '') continue;
    const key = evidenceKey('observation', obs.id);
    const monthKey = monthKeyOfRecord(obs as unknown as Record<string, unknown>, SOURCE_MONTH_FIELDS.observation);
    const isoDay = isoDayOf(obs.observationDate);
    const category = `obs:${obs.categoryId || 'unknown'}`;
    const severity = severityOfScale(obs.severity);
    const migratedSourceId = migratedSourceIdOf(obs);
    const isBonus = obs.isBonus === true;
    const pointEligible = obs.applyPointDeduction === true;
    const approved = obs.approvalStatus === 'approved';
    const rejected = obs.approvalStatus === 'rejected';

    let state: NormalizedEvidence['state'];
    let reason: NormalizedEvidence['stateReason'];
    let verification: NormalizedEvidence['verification'] = null;
    if (isBonus) {
      state = 'EXCLUDED'; reason = 'BONUS';
    } else if (rejected) {
      state = 'EXCLUDED'; reason = 'REJECTED';
    } else if (!pointEligible) {
      state = 'EXCLUDED'; reason = 'NOT_A_DEDUCTION';
    } else if (approved) {
      state = 'ELIGIBLE'; reason = null; verification = 'RECORD_APPROVAL';
    } else {
      state = 'PENDING'; reason = 'AWAITING_APPROVAL';
    }

    out.push({
      key, source: 'observation', recordId: obs.id,
      category, dimension: dimensionOfCategory(category),
      state, stateReason: reason,
      severity: severity ? { value: severity, verified: state === 'ELIGIBLE' } : null,
      monthKey, isoDay,
      employeeId: obs.employeeId ?? null,
      departmentLabel: typeof obs.department === 'string' ? obs.department : null,
      responsibility: state === 'ELIGIBLE' ? 'EMPLOYEE_RESPONSIBLE' : 'UNDETERMINED',
      responsibilityBasis: state === 'ELIGIBLE' ? 'RECORD_APPROVAL' : 'NONE',
      verification,
      links: obs.relatedCapaId ? [evidenceKey('capa', obs.relatedCapaId)] : [],
      migratedSourceKey: migratedSourceId ? evidenceKey('qualityDeduction', migratedSourceId) : null,
      legacyNoApproval: false,
    });
  }
  return out;
}
