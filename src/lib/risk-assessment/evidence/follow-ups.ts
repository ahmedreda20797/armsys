// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Daily Follow-up normalizer (§5.3.1)
//
//  A follow-up has NO approval workflow — it is one Quality team
//  member's record and cannot verify itself. An incident-type follow-up
//  is PENDING until the same incident cluster contains a VERIFIED
//  record (approved deduction/observation, attributable CAPA, or a
//  confirmed attendance determination). Corroboration is resolved at
//  incident level. The SCORE consequence is unchanged: a lone follow-up
//  never contributes risk points.
//
//  §4 RECORD-DOCTRINE (Strategic Reporting Upgrade, Part 4) — the
//  PENDING REASON is now precise and conceptually correct. A follow-up
//  is itself a documented INTERNAL record; the absence of an external
//  attachment is never a reason to call it undocumented. The three
//  separate concepts are:
//    A. Documentation   — does the internal record exist with enough
//                         information? (checked here, from the record)
//    B. Evidence        — supporting attachments (NOT a condition;
//                         surfaced separately, never in the reason)
//    C. Eligibility     — has the incident met the methodology's
//                         verification/attribution requirements?
//                         (resolved by the incident/attribution stage)
//
//  Non-incident types (positive / training / coaching / improvement)
//  and cancelled follow-ups are EXCLUDED. Severity from the follow-up's
//  own priority is flagged UNVERIFIED — an unreviewed priority never
//  raises an incident's severity (§6.2).
// ══════════════════════════════════════════════════════════════

import { FOLLOW_UP_CATEGORY, NON_INCIDENT_FOLLOW_UP_TYPES } from '../methodology.v2';
import { dimensionOfCategory } from '../methodology.v2';
import { severityOfScale } from '../methodology.v2';
import type { EvidenceReason, FollowUpRecord, NormalizedEvidence, RiskCategory } from '../types';
import { evidenceKey, isoDayOf, monthKeyOfRecord, SOURCE_MONTH_FIELDS } from './util';

/**
 * §4 — the precise pending reason for an incident-type follow-up,
 * derived ONLY from the record's own data (never guessed):
 *   • no employee on the record        → MISSING_EMPLOYEE_ATTRIBUTION
 *   • no subject AND no description    → INSUFFICIENT_INCIDENT_DETAILS
 *   • otherwise (a complete record)    → INTERNAL_PENDING_VERIFICATION
 *     "Internal follow-up recorded — awaiting verification." The
 *     record exists and is documented; what is pending is the
 *     verification/attribution step, not its documentation.
 */
export function followUpPendingReason(
  f: Pick<FollowUpRecord, 'employeeId' | 'subject' | 'detailedDescription'>,
): EvidenceReason {
  if (typeof f.employeeId !== 'string' || f.employeeId === '') return 'MISSING_EMPLOYEE_ATTRIBUTION';
  const subject = typeof f.subject === 'string' ? f.subject.trim() : '';
  const description = typeof f.detailedDescription === 'string' ? f.detailedDescription.trim() : '';
  if (subject === '' && description === '') return 'INSUFFICIENT_INCIDENT_DETAILS';
  return 'INTERNAL_PENDING_VERIFICATION';
}

export function normalizeFollowUps(records: ReadonlyArray<FollowUpRecord>): NormalizedEvidence[] {
  const out: NormalizedEvidence[] = [];
  for (const f of records) {
    if (!f || typeof f.id !== 'string' || f.id === '') continue;
    const key = evidenceKey('followUp', f.id);
    const monthKey = monthKeyOfRecord(f as unknown as Record<string, unknown>, SOURCE_MONTH_FIELDS.followUp);
    const isoDay = isoDayOf(f.date);

    if (f.status === 'cancelled') {
      out.push({
        key, source: 'followUp', recordId: f.id,
        category: 'other', dimension: dimensionOfCategory('other'),
        state: 'EXCLUDED', stateReason: 'CANCELLED',
        severity: null, monthKey, isoDay,
        employeeId: f.employeeId ?? null,
        departmentLabel: typeof f.department === 'string' ? f.department : null,
        responsibility: 'UNDETERMINED', responsibilityBasis: 'NONE',
        verification: null,
        links: [], migratedSourceKey: null, legacyNoApproval: false,
      });
      continue;
    }

    const type: string = typeof f.followUpType === 'string' ? f.followUpType : '';
    if (NON_INCIDENT_FOLLOW_UP_TYPES.includes(type)) {
      out.push({
        key, source: 'followUp', recordId: f.id,
        category: type, dimension: dimensionOfCategory(type),
        state: 'EXCLUDED', stateReason: 'NON_INCIDENT_TYPE',
        severity: null, monthKey, isoDay,
        employeeId: f.employeeId ?? null,
        departmentLabel: typeof f.department === 'string' ? f.department : null,
        responsibility: 'UNDETERMINED', responsibilityBasis: 'NONE',
        verification: null,
        links: [], migratedSourceKey: null, legacyNoApproval: false,
      });
      continue;
    }

    // Incident-type follow-up — category via the shared vocabulary
    // (dynamic keys keep their own `fu:<key>` category).
    const category: RiskCategory = FOLLOW_UP_CATEGORY[type] ?? (type ? `fu:${type}` : 'other');
    const severity = severityOfScale(f.priorityLevel);
    const links: string[] = [];
    if (typeof f.relatedCapaId === 'string' && f.relatedCapaId) links.push(evidenceKey('capa', f.relatedCapaId));
    if (typeof f.relatedDeductionId === 'string' && f.relatedDeductionId) {
      // The follow-up stores one id that may target either deduction table.
      links.push(evidenceKey('qualityDeduction', f.relatedDeductionId));
      links.push(evidenceKey('hrDeduction', f.relatedDeductionId));
    }

    out.push({
      key, source: 'followUp', recordId: f.id,
      category, dimension: dimensionOfCategory(category),
      // PENDING here; attribution/incident stage may promote it to
      // ELIGIBLE when a verified member shares the cluster. The reason
      // states the ACTUAL pending cause (§4) — never "undocumented".
      state: 'PENDING', stateReason: followUpPendingReason(f),
      severity: severity ? { value: severity, verified: false } : null,
      monthKey, isoDay,
      employeeId: f.employeeId ?? null,
      departmentLabel: typeof f.department === 'string' ? f.department : null,
      responsibility: 'UNDETERMINED', responsibilityBasis: 'NONE',
      verification: null,
      links, migratedSourceKey: null, legacyNoApproval: false,
    });
  }
  return out;
}
