// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Incident attribution (§5.7 A1–A7)
//
//  Priority of bases, highest first:
//    A1/A2  RCA_RECORDED — a cluster member CAPA with a recorded
//           root cause governs the whole incident. When the cluster
//           also carries formally approved records, the basis is
//           labelled ANALYSIS_OVERRIDE (the analysis wins — §5.6 A2).
//    A3     RECORD_APPROVAL — approved personal deduction / point
//           deduction observation (formal attribution by workflow,
//           switchable via COUNT_FORMALLY_ATTRIBUTED_DEDUCTIONS —
//           already applied at normalization).
//    A4     ENGINE_DETERMINATION — the attendance engine's objective
//           determination.
//    A7     otherwise UNDETERMINED — never guessed.
//
//  Weight: EMPLOYEE 1 · SHARED 0.5 · everything else 0.
//  Member states are then synchronized with the incident outcome so
//  pending/unresolved counting (confidence §7.2) stays truthful:
//  a complaint or follow-up whose cluster resolved keeps its promoted
//  state; an undetermined cluster stays PENDING.
// ══════════════════════════════════════════════════════════════

import { SHARED_WEIGHT } from './methodology.v2';
import type { Incident, Responsibility, ResponsibilityBasis } from './types';

export function attributeIncidents(incidents: Incident[]): void {
  for (const incident of incidents) {
    const members = incident.members;

    // A1/A2 — a DETERMINED CAPA root cause governs when present. An
    // undetermined cause (e.g. "other") never strips a formal record
    // approval — it simply does not govern (no fabricated attribution).
    const capaMembers = members.filter(
      (m) => m.source === 'capa' && m.verification === 'RCA_RECORDED'
        && m.responsibility !== 'UNDETERMINED'
        && (m.state === 'ELIGIBLE' || m.state === 'ORGANIZATIONAL'),
    );
    const capa = capaMembers.sort((a, b) => (a.key < b.key ? -1 : 1))[0] ?? null;
    const hasFormalApproval = members.some(
      (m) => m.verification === 'RECORD_APPROVAL' || m.verification === 'LEGACY_LIVE',
    );

    if (capa) {
      incident.responsibility = capa.responsibility;
      // "Override" only when the analysis moves the incident AWAY from
      // the employee the approved record formally attributed it to.
      incident.responsibilityBasis = hasFormalApproval && capa.responsibility !== 'EMPLOYEE_RESPONSIBLE'
        ? 'ANALYSIS_OVERRIDE'
        : 'RCA_RECORDED';
    } else if (hasFormalApproval) {
      incident.responsibility = 'EMPLOYEE_RESPONSIBLE';
      incident.responsibilityBasis = 'RECORD_APPROVAL';
    } else if (members.some((m) => m.verification === 'ENGINE_DETERMINATION')) {
      incident.responsibility = 'EMPLOYEE_RESPONSIBLE';
      incident.responsibilityBasis = 'ENGINE_DETERMINATION';
    } else {
      incident.responsibility = 'UNDETERMINED';
      incident.responsibilityBasis = 'NONE';
    }

    incident.weight = incident.responsibility === 'EMPLOYEE_RESPONSIBLE'
      ? 1
      : incident.responsibility === 'SHARED_RESPONSIBILITY'
        ? SHARED_WEIGHT
        : 0;

    syncMemberStates(incident);
  }
}

/**
 * Synchronize member states with the incident outcome so pending /
 * resolved counting (confidence §7.2) and the trace stay truthful:
 *  • scoreable incident      → every member ELIGIBLE under the
 *                              incident's responsibility
 *  • attributed elsewhere     → every member ORGANIZATIONAL (an
 *                              approved deduction re-attributed to a
 *                              process by its CAPA leaves the
 *                              employee assessment — A2)
 *  • still undetermined       → members keep their normalized state
 *                              (PENDING stays PENDING)
 */
function syncMemberStates(incident: Incident): void {
  const scoreable = incident.weight > 0;
  const attributedElsewhere = !scoreable && incident.responsibility !== 'UNDETERMINED';
  if (!scoreable && !attributedElsewhere) return;

  const state: 'ELIGIBLE' | 'ORGANIZATIONAL' = scoreable ? 'ELIGIBLE' : 'ORGANIZATIONAL';
  for (const member of incident.members) {
    if (member.state === 'EXCLUDED') continue;
    member.state = state;
    member.responsibility = incident.responsibility;
    member.responsibilityBasis = incident.responsibilityBasis;
    if (member.verification === null) member.verification = incident.verification;
  }
}

/**
 * A VERIFIED incident whose party is still unknown (e.g. a CAPA whose
 * recorded cause is "other", or a complaint awaiting attribution).
 * Unverified lone records (an uncorroborated follow-up) are not
 * "undetermined incidents" — they are pending records.
 */
export function isUndeterminedIncident(incident: Incident): boolean {
  return incident.responsibility === 'UNDETERMINED' && incident.verification !== null;
}

export type { Responsibility, ResponsibilityBasis };
