// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — CAPA normalizer (§5.3, §5.4, §5.7 A1)
//
//  Verified from the CAPA module: there is NO root-cause approval —
//  rootCauseCategory / rootCauseVerification are analyst free entry
//  and status transitions are not validated. The employee field is
//  labelled "الموظف المرتبط" (ASSOCIATED), not "responsible".
//
//  Therefore:
//    • A root cause past the analysis stage verifies the INCIDENT
//      (RCA_RECORDED) and attributes it as RECORDED — never "proven".
//    • human_error / lack_of_training with an associated employee →
//      EMPLOYEE (weight 1). With NO associated employee the cause
//      names nobody → UNDETERMINED (NO_ASSOCIATED_EMPLOYEE).
//    • communication_failure → SHARED (0.5). poor_process /
//      missing_procedure → PROCESS · workload / management_issue →
//      MANAGEMENT · system_limitation → SYSTEM.
//    • Root cause not yet recorded / still in analysis → PENDING
//      (RCA_PENDING). Rejected CAPAs → EXCLUDED.
//    • Empty/unknown root cause falls back to issueCategory
//      (process_failure → PROCESS, system_error → SYSTEM,
//      training_issue → MANAGEMENT) flagged as fallback.
// ══════════════════════════════════════════════════════════════

import { isTerminalCAPA } from '@/lib/metrics/capaMetrics';
import {
  CAPA_ISSUE_CATEGORY,
  ISSUE_CATEGORY_FALLBACK,
  ROOT_CAUSE_RESPONSIBILITY,
  dimensionOfCategory,
  severityOfScale,
} from '../methodology.v2';
import type { CapaRecord, NormalizedEvidence, Responsibility } from '../types';
import { evidenceKey, isoDayOf, monthKeyOfRecord, SOURCE_MONTH_FIELDS } from './util';

/** CAPA workflow statuses at or before root-cause analysis (§5.3 CAPA). */
const PRE_ANALYSIS_STATUSES: ReadonlySet<string> = new Set([
  'open',
  'investigation',
  'root_cause_analysis',
]);

/** Does the CAPA carry a recorded analysis past the RCA stage? */
export function hasRecordedRootCause(capa: CapaRecord): boolean {
  if (PRE_ANALYSIS_STATUSES.has(capa.status)) return false;
  const rootCause = typeof capa.rootCauseCategory === 'string' ? capa.rootCauseCategory.trim() : '';
  const verification = typeof capa.rootCauseVerification === 'string' ? capa.rootCauseVerification.trim() : '';
  return rootCause !== '' || verification !== '';
}

export function normalizeCapaCases(records: ReadonlyArray<CapaRecord>): NormalizedEvidence[] {
  const out: NormalizedEvidence[] = [];
  for (const capa of records) {
    if (!capa || typeof capa.id !== 'string' || capa.id === '') continue;
    const key = evidenceKey('capa', capa.id);
    const monthKey = monthKeyOfRecord(capa as unknown as Record<string, unknown>, SOURCE_MONTH_FIELDS.capa);
    const isoDay = isoDayOf(capa.createdAt);
    const issueCategory = typeof capa.issueCategory === 'string' && capa.issueCategory
      ? capa.issueCategory
      : 'other';
    const category = CAPA_ISSUE_CATEGORY[issueCategory] ?? 'other';
    const severity = severityOfScale(capa.impactLevel);

    // The analysis hub links its source records (reverse edges — §5.6 rule 1).
    const links: string[] = [];
    if (capa.relatedFollowUpId) links.push(evidenceKey('followUp', capa.relatedFollowUpId));
    if (capa.relatedComplaintId) links.push(evidenceKey('complaint', capa.relatedComplaintId));
    if (capa.relatedQualityDeductionId) links.push(evidenceKey('qualityDeduction', capa.relatedQualityDeductionId));
    if (capa.relatedHrDeductionId) links.push(evidenceKey('hrDeduction', capa.relatedHrDeductionId));
    if (Array.isArray(capa.relatedEmployeeIds)) {
      // relatedEmployeeIds is a person list, not a record link — kept
      // out of `links` so it can never merge two employees' evidence.
    }

    if (isTerminalCAPA(capa) && capa.status === 'rejected') {
      out.push({
        key, source: 'capa', recordId: capa.id,
        category, dimension: dimensionOfCategory(category),
        state: 'EXCLUDED', stateReason: 'REJECTED',
        severity: null, monthKey, isoDay,
        employeeId: capa.employeeId ?? null,
        departmentLabel: typeof capa.department === 'string' ? capa.department : null,
        responsibility: 'UNDETERMINED', responsibilityBasis: 'NONE',
        verification: null,
        links, migratedSourceKey: null, legacyNoApproval: false,
      });
      continue;
    }

    if (!hasRecordedRootCause(capa)) {
      out.push({
        key, source: 'capa', recordId: capa.id,
        category, dimension: dimensionOfCategory(category),
        state: 'PENDING', stateReason: 'RCA_PENDING',
        severity: null, monthKey, isoDay,
        employeeId: capa.employeeId ?? null,
        departmentLabel: typeof capa.department === 'string' ? capa.department : null,
        responsibility: 'UNDETERMINED', responsibilityBasis: 'NONE',
        verification: null,
        links, migratedSourceKey: null, legacyNoApproval: false,
      });
      continue;
    }

    const rootCause = (capa.rootCauseCategory || '').trim();
    let responsibility: Responsibility = ROOT_CAUSE_RESPONSIBILITY[rootCause] ?? 'UNDETERMINED';
    const rcaFallback = !ROOT_CAUSE_RESPONSIBILITY[rootCause]
      && ISSUE_CATEGORY_FALLBACK[issueCategory] !== undefined;
    if (rcaFallback) responsibility = ISSUE_CATEGORY_FALLBACK[issueCategory];

    const associatedIds = new Set<string>();
    if (capa.employeeId) associatedIds.add(capa.employeeId);
    if (Array.isArray(capa.relatedEmployeeIds)) {
      for (const id of capa.relatedEmployeeIds) if (typeof id === 'string' && id) associatedIds.add(id);
    }

    let state: NormalizedEvidence['state'];
    let reason: NormalizedEvidence['stateReason'];
    if (responsibility === 'EMPLOYEE_RESPONSIBLE' || responsibility === 'SHARED_RESPONSIBILITY') {
      if (associatedIds.size > 0) {
        // Shared scores for the employee at half weight AND counts once
        // in the organizational view (§10).
        state = 'ELIGIBLE'; reason = null;
      } else {
        // The cause names a person but nobody is associated — unresolved.
        state = 'PENDING'; reason = 'NO_ASSOCIATED_EMPLOYEE';
        responsibility = 'UNDETERMINED';
      }
    } else if (responsibility === 'UNDETERMINED') {
      state = 'PENDING'; reason = 'ATTRIBUTION_UNDETERMINED';
    } else {
      state = 'ORGANIZATIONAL'; reason = null;
    }

    out.push({
      key, source: 'capa', recordId: capa.id,
      category, dimension: dimensionOfCategory(category),
      state, stateReason: reason,
      severity: severity ? { value: severity, verified: true } : null,
      monthKey, isoDay,
      employeeId: capa.employeeId ?? null,
      departmentLabel: typeof capa.department === 'string' ? capa.department : null,
      responsibility, responsibilityBasis: 'RCA_RECORDED',
      verification: 'RCA_RECORDED',
      links, migratedSourceKey: null, legacyNoApproval: false,
      cause: rootCause || null,
    });
  }
  return out;
}
