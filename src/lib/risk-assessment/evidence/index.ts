// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — evidence layer barrel
// ══════════════════════════════════════════════════════════════

export { normalizeFollowUps } from './follow-ups';
export { normalizeObservations, migratedSourceIdOf } from './observations';
export { normalizeQualityDeductions, normalizeHrDeductions } from './deductions';
export { normalizeAttendanceResults } from './attendance';
export { normalizeComplaints } from './complaints';
export { normalizeCapaCases, hasRecordedRootCause } from './capa';
export { evaluateKpiSignal } from './kpi';
export { evidenceKey, isoDayOf, monthKeyOfRecord, SOURCE_MONTH_FIELDS } from './util';
