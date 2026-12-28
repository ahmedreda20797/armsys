// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Deduction normalizers (§5.3, §5.4)
//
//  Quality and HR deductions. Both workflows verified from their
//  routes: created pending, decided only by an authorized approver
//  inside scope; approval makes the PERSONAL consequence effective
//  (payroll / KPI points). That is formal attribution by the
//  organization's own workflow (RECORD_APPROVAL / rule A3) — not a
//  root-cause finding. A linked CAPA's analysis overrides it (A2).
//
//  Gates reused verbatim from the canonical domain modules so v2
//  agrees with every existing aggregation:
//    • isEffectiveDeduction (quality-deductions/domain)
//    • isEffectiveHrDeduction (hr-deductions/domain)
//  Legacy records without a status project to effective — flagged
//  LEGACY_LIVE ("no approval event on record").
// ══════════════════════════════════════════════════════════════

import { isEffectiveDeduction } from '@/lib/quality-deductions/domain';
import { isEffectiveHrDeduction } from '@/lib/hr-deductions/domain';
import {
  COUNT_FORMALLY_ATTRIBUTED_DEDUCTIONS,
  DEDUCTION_TYPE_SEVERITY,
  HR_DEDUCTION_SEVERITY,
  dimensionOfCategory,
} from '../methodology.v2';
import type {
  HrDeductionRecord,
  NormalizedEvidence,
  QualityDeductionRecord,
} from '../types';
import { evidenceKey, isoDayOf, monthKeyOfRecord, SOURCE_MONTH_FIELDS } from './util';

export function normalizeQualityDeductions(records: ReadonlyArray<QualityDeductionRecord>): NormalizedEvidence[] {
  const out: NormalizedEvidence[] = [];
  for (const q of records) {
    if (!q || typeof q.id !== 'string' || q.id === '') continue;
    const key = evidenceKey('qualityDeduction', q.id);
    const monthKey = monthKeyOfRecord(q as unknown as Record<string, unknown>, SOURCE_MONTH_FIELDS.qualityDeduction);
    const isoDay = isoDayOf(q.date);
    const type = typeof q.type === 'string' && q.type ? q.type : 'quality_issue';
    const category = type; // quality_issue / compliance / safety (§5.8)
    const severity = DEDUCTION_TYPE_SEVERITY[type] ?? 2;
    const legacy = !q.approvalStatus;
    const effective = isEffectiveDeduction(q) && COUNT_FORMALLY_ATTRIBUTED_DEDUCTIONS;

    let state: NormalizedEvidence['state'];
    let reason: NormalizedEvidence['stateReason'];
    let verification: NormalizedEvidence['verification'] = null;
    if (q.archived === true) {
      state = 'EXCLUDED'; reason = 'ARCHIVED';
    } else if (!effective) {
      // draft / pending → awaiting; rejected → excluded.
      state = q.approvalStatus === 'rejected' ? 'EXCLUDED' : 'PENDING';
      reason = q.approvalStatus === 'rejected' ? 'REJECTED' : 'AWAITING_APPROVAL';
    } else {
      state = 'ELIGIBLE'; reason = null;
      verification = legacy ? 'LEGACY_LIVE' : 'RECORD_APPROVAL';
    }

    out.push({
      key, source: 'qualityDeduction', recordId: q.id,
      category, dimension: dimensionOfCategory(category),
      state, stateReason: reason,
      severity: { value: severity, verified: state === 'ELIGIBLE' },
      monthKey, isoDay,
      employeeId: q.employeeId ?? null,
      departmentLabel: null,
      responsibility: state === 'ELIGIBLE' ? 'EMPLOYEE_RESPONSIBLE' : 'UNDETERMINED',
      responsibilityBasis: state === 'ELIGIBLE' ? 'RECORD_APPROVAL' : 'NONE',
      verification,
      links: q.relatedCapaId ? [evidenceKey('capa', q.relatedCapaId)] : [],
      migratedSourceKey: null, legacyNoApproval: legacy,
    });
  }
  return out;
}

export function normalizeHrDeductions(records: ReadonlyArray<HrDeductionRecord>): NormalizedEvidence[] {
  const out: NormalizedEvidence[] = [];
  for (const h of records) {
    if (!h || typeof h.id !== 'string' || h.id === '') continue;
    const key = evidenceKey('hrDeduction', h.id);
    const monthKey = monthKeyOfRecord(h as unknown as Record<string, unknown>, SOURCE_MONTH_FIELDS.hrDeduction);
    const isoDay = isoDayOf(h.deductionDate);
    const category = 'policy_violation';
    const legacy = !h.status;
    const effective = isEffectiveHrDeduction(h) && COUNT_FORMALLY_ATTRIBUTED_DEDUCTIONS;

    let state: NormalizedEvidence['state'];
    let reason: NormalizedEvidence['stateReason'];
    let verification: NormalizedEvidence['verification'] = null;
    if (h.archived === true) {
      state = 'EXCLUDED'; reason = 'ARCHIVED';
    } else if (!effective) {
      state = h.status === 'rejected' ? 'EXCLUDED' : 'PENDING';
      reason = h.status === 'rejected' ? 'REJECTED' : 'AWAITING_APPROVAL';
    } else {
      state = 'ELIGIBLE'; reason = null;
      verification = legacy ? 'LEGACY_LIVE' : 'RECORD_APPROVAL';
    }

    out.push({
      key, source: 'hrDeduction', recordId: h.id,
      category, dimension: dimensionOfCategory(category),
      state, stateReason: reason,
      // No severity field exists — documented limitation, all Moderate.
      severity: { value: HR_DEDUCTION_SEVERITY, verified: state === 'ELIGIBLE' },
      monthKey, isoDay,
      employeeId: h.employeeId ?? null,
      departmentLabel: null,
      responsibility: state === 'ELIGIBLE' ? 'EMPLOYEE_RESPONSIBLE' : 'UNDETERMINED',
      responsibilityBasis: state === 'ELIGIBLE' ? 'RECORD_APPROVAL' : 'NONE',
      verification,
      links: h.relatedCapaId ? [evidenceKey('capa', h.relatedCapaId)] : [],
      migratedSourceKey: null, legacyNoApproval: legacy,
    });
  }
  return out;
}
