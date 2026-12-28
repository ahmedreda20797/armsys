// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Evidence normalization (§5.2–§5.3)
//
//  ONE entry point that turns a record bundle into normalized
//  evidence — used by the employee assessment and by the
//  organizational rollup so both read the sources identically.
// ══════════════════════════════════════════════════════════════

import type { AssessEmployeeInput } from './assessment';
import { isoDayOfDate } from './frame';
import { normalizeAttendanceResults } from './evidence/attendance';
import { normalizeCapaCases } from './evidence/capa';
import { normalizeComplaints } from './evidence/complaints';
import { normalizeHrDeductions, normalizeQualityDeductions } from './evidence/deductions';
import { normalizeFollowUps } from './evidence/follow-ups';
import { normalizeObservations } from './evidence/observations';
import type { NormalizedEvidence } from './types';

export type EvidenceRecords = AssessEmployeeInput['records'];

export function normalizeEvidence(records: EvidenceRecords): NormalizedEvidence[] {
  return [
    ...normalizeFollowUps(records.followUps),
    ...normalizeObservations(records.observations),
    ...normalizeQualityDeductions(records.qualityDeductions),
    ...normalizeHrDeductions(records.hrDeductions),
    ...normalizeAttendanceResults(records.attendanceResults),
    ...normalizeComplaints(records.complaints),
    ...normalizeCapaCases(records.capaCases),
  ];
}

/**
 * "Capped at today" (§6.1): a record dated after the assessment moment
 * is not evidence yet — a future-dated observation or deduction (data
 * entry, a scheduled date) must not raise a person's risk before the
 * day it describes has happened. It stays in the evidence set with its
 * reason so the trace can explain it; it never clusters, never scores.
 * Only the frame holding the current month can contain such records.
 */
export function normalizeEvidenceAsOf(records: EvidenceRecords, now: Date): NormalizedEvidence[] {
  const items = normalizeEvidence(records);
  const today = isoDayOfDate(now);
  for (const item of items) {
    if (item.state === 'EXCLUDED' || item.isoDay === null || item.isoDay <= today) continue;
    item.state = 'EXCLUDED';
    item.stateReason = 'FUTURE_DATED';
    item.verification = null;
    item.responsibility = 'UNDETERMINED';
    item.responsibilityBasis = 'NONE';
  }
  return items;
}
