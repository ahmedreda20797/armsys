// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Complaint normalizer (§5.3, §5.7 A5)
//
//  A customer complaint is NOT proof of employee misconduct. The
//  stored model has no responsibility field — attribution can only
//  come from the analysis CAPA (rules A1/A2 via the linked cluster).
//
//    ELIGIBLE / ORGANIZATIONAL  decided at incident level by the
//                               linked CAPA's root cause
//    PENDING                    linked but unattributed
//                               (ATTRIBUTION_UNDETERMINED)
//    EXCLUDED                   unlinked to any person (UNLINKED) —
//                               the org view keeps it visible
//
//  Open-state predicate reused from the canonical complaint-status
//  module (fail-safe: unrecognized values are not proven closed).
//  Severity from the complaint's own field; category = complaintType
//  (stable master-data key — never the display label).
// ══════════════════════════════════════════════════════════════

import { isOpenComplaintStatus } from '@/lib/complaints/complaint-status';
import { dimensionOfCategory, severityOfScale } from '../methodology.v2';
import type { ComplaintRecord, NormalizedEvidence } from '../types';
import { evidenceKey, isoDayOf, monthKeyOfRecord, SOURCE_MONTH_FIELDS } from './util';

export function normalizeComplaints(records: ReadonlyArray<ComplaintRecord>): NormalizedEvidence[] {
  const out: NormalizedEvidence[] = [];
  for (const c of records) {
    if (!c || typeof c.id !== 'string' || c.id === '') continue;
    const key = evidenceKey('complaint', c.id);
    const monthKey = monthKeyOfRecord(c as unknown as Record<string, unknown>, SOURCE_MONTH_FIELDS.complaint);
    const isoDay = isoDayOf(c.createdAt);
    const category = typeof c.complaintType === 'string' && c.complaintType
      ? `cmp:${c.complaintType}`
      : 'customer_complaint';
    const severity = severityOfScale(c.severity);
    const links = Array.isArray(c.relatedCapaIds)
      ? c.relatedCapaIds.filter((id): id is string => typeof id === 'string' && id !== '').map((id) => evidenceKey('capa', id))
      : [];

    const closed = !isOpenComplaintStatus(c.status);
    const associated = typeof c.employeeId === 'string' && c.employeeId !== '';
    let state: NormalizedEvidence['state'];
    let reason: NormalizedEvidence['stateReason'];
    if (!associated && links.length === 0) {
      // No person and no analysis — an organizational record. It stays
      // visible in the organizational view (UNLINKED queue).
      state = 'EXCLUDED';
      reason = 'UNLINKED';
    } else if (closed) {
      // Resolved/closed: the outcome is recorded but responsibility is
      // still only knowable through a linked CAPA (resolved at incident
      // level). Never scored on its own.
      state = 'PENDING';
      reason = 'ATTRIBUTION_UNDETERMINED';
    } else {
      // An open or investigated complaint is an allegation, not proof.
      state = 'PENDING';
      reason = 'ATTRIBUTION_UNDETERMINED';
    }

    out.push({
      key, source: 'complaint', recordId: c.id,
      category, dimension: dimensionOfCategory(category),
      state, stateReason: reason,
      severity: severity ? { value: severity, verified: false } : null,
      monthKey, isoDay,
      employeeId: c.employeeId ?? null,
      departmentLabel: null,
      responsibility: 'UNDETERMINED', responsibilityBasis: 'NONE',
      verification: null,
      links, migratedSourceKey: null, legacyNoApproval: false,
    });
  }
  return out;
}
