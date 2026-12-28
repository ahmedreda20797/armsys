// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Attendance normalizer (§5.3, §6.2)
//
//  Source: the STORED canonical monthly attendance result
//  (attendanceResults) — the attendance engine's own determination
//  after approved leave, medical excuses, waivers and the free
//  absence allowance. Raw biometric/attendance rows are never read
//  (decided: canonical results only; months without a generated
//  result are UNAVAILABLE — never zero).
//
//  One DayEvaluation → at most one event:
//    ELIGIBLE  deduction > 0 on a decided day (lateness tier /
//              single fingerprint / confirmed unauthorized absence)
//    PENDING   excuse-pending · excuse-unknown · request-pending
//    EXCLUDED  no-record (data absence, not evidence) · waived ·
//              allowance · approved/exempt · present day
//
//  §6.2 severity from the engine's own tiers: late15→1, late30→2,
//  late60→3, single fingerprint→1, unauthorized absence→3.
// ══════════════════════════════════════════════════════════════

import {
  ATTENDANCE_TIER_SEVERITY,
  SINGLE_FINGERPRINT_SEVERITY,
  UNAUTHORIZED_ABSENCE_SEVERITY,
} from '../methodology.v2';
import type {
  AttendanceResultRecord,
  NormalizedEvidence,
  Severity,
} from '../types';
import { evidenceKey, isoDayOf } from './util';

/** DayEvaluation rules whose outcome is not final (§5.3 attendance). */
const PENDING_RULES: ReadonlySet<string> = new Set([
  'excuse-pending',
  'excuse-unknown',
  'request-pending',
]);

/** Approved / exempt outcomes — legitimate, never employee risk. */
const APPROVED_RULES: ReadonlySet<string> = new Set([
  'excuse-approved',
  'excuse-approved-exempt',
  'attendance-approved',
  'request-approved',
]);

export function normalizeAttendanceResults(
  records: ReadonlyArray<AttendanceResultRecord>,
): NormalizedEvidence[] {
  const out: NormalizedEvidence[] = [];
  for (const result of records) {
    if (!result || typeof result.id !== 'string' || result.id === '') continue;
    const employeeId = result.employeeId ?? result.employeeSnapshot?.employeeId ?? null;
    const monthKey = typeof result.month === 'string' ? result.month : null;
    if (!monthKey) continue; // unattributable result — never guessed

    const daily = Array.isArray(result.daily) ? result.daily : [];
    for (const day of daily) {
      if (!day || typeof day.date !== 'string') continue;
      const key = evidenceKey('attendance', `${result.id}#${day.date}`);
      const isoDay = isoDayOf(day.date);
      const rule = typeof day.ruleApplied === 'string' ? day.ruleApplied : '';

      const base = {
        source: 'attendance' as const,
        recordId: `${result.id}#${day.date}`,
        monthKey,
        isoDay,
        employeeId,
        departmentLabel: typeof result.employeeSnapshot?.department === 'string' ? result.employeeSnapshot.department : null,
        responsibility: 'EMPLOYEE_RESPONSIBLE' as const,
        responsibilityBasis: 'ENGINE_DETERMINATION' as const,
        verification: 'ENGINE_DETERMINATION' as const,
        links: [] as string[],
        migratedSourceKey: null,
        legacyNoApproval: false,
      };

      if (rule === 'no-record') {
        // The attendance engine marks a no-record day `unaccounted`:
        // its outcome is NOT final. When it still carries a deduction
        // (an absence beyond the free allowance) it is an unresolved
        // absence awaiting review — pending, never a confirmed
        // violation and never silently dropped.
        const deduction = typeof day.deductionDays === 'number' ? day.deductionDays : 0;
        if (deduction > 0) {
          out.push({ ...base, key, category: 'unauthorized_absence', dimension: 'attendance',
            state: 'PENDING', stateReason: 'AWAITING_FINALIZATION',
            severity: null, responsibility: 'UNDETERMINED', responsibilityBasis: 'NONE',
            verification: null });
        } else {
          out.push({ ...base, key, category: 'lateness', dimension: 'attendance',
            state: 'EXCLUDED', stateReason: 'NO_RECORD', severity: null });
        }
        continue;
      }
      if (day.waived === true) {
        out.push({ ...base, key, category: 'lateness', dimension: 'attendance',
          state: 'EXCLUDED', stateReason: 'WAIVED', severity: null });
        continue;
      }
      if (day.autoFree === true) {
        out.push({ ...base, key, category: 'unauthorized_absence', dimension: 'attendance',
          state: 'EXCLUDED', stateReason: 'ALLOWANCE', severity: null });
        continue;
      }
      if (PENDING_RULES.has(rule)) {
        out.push({ ...base, key, category: 'unauthorized_absence', dimension: 'attendance',
          state: 'PENDING', stateReason: 'AWAITING_FINALIZATION',
          severity: null, responsibility: 'UNDETERMINED', responsibilityBasis: 'NONE',
          verification: null });
        continue;
      }
      if (APPROVED_RULES.has(rule) || day.status === 'exempt') {
        out.push({ ...base, key, category: 'lateness', dimension: 'attendance',
          state: 'EXCLUDED', stateReason: 'APPROVED', severity: null });
        continue;
      }

      const absenceDays = typeof day.absenceDeductionDays === 'number' ? day.absenceDeductionDays : 0;
      const lateDays = typeof day.lateDeductionDays === 'number' ? day.lateDeductionDays : 0;
      const fingerprintDays = typeof day.singleFingerprintDeductionDays === 'number' ? day.singleFingerprintDeductionDays : 0;

      if (absenceDays > 0) {
        out.push({ ...base, key, category: 'unauthorized_absence', dimension: 'attendance',
          state: 'ELIGIBLE', stateReason: null,
          severity: { value: UNAUTHORIZED_ABSENCE_SEVERITY, verified: true } });
        continue;
      }
      if (lateDays > 0 || fingerprintDays > 0) {
        const tier = typeof day.lateTier === 'string' && day.lateTier
          ? ATTENDANCE_TIER_SEVERITY[day.lateTier]
          : undefined;
        const severity: Severity = tier ?? SINGLE_FINGERPRINT_SEVERITY;
        out.push({ ...base, key, category: 'lateness', dimension: 'attendance',
          state: 'ELIGIBLE', stateReason: null,
          severity: { value: severity, verified: true } });
        continue;
      }

      out.push({ ...base, key, category: 'lateness', dimension: 'attendance',
        state: 'EXCLUDED', stateReason: 'NON_EVENT', severity: null });
    }
  }
  return out;
}
