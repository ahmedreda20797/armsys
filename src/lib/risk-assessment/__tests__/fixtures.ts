// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — realistic test fixtures
//
//  Shared by the engine test suites. Every factory returns a record
//  with the fields the engine actually reads, shaped like the stored
//  models. Defaults describe an UNREMARKABLE record so each test
//  overrides exactly the one thing it is about.
// ══════════════════════════════════════════════════════════════

import type {
  AttendanceResultRecord,
  CapaRecord,
  ComplaintRecord,
  FollowUpRecord,
  HrDeductionRecord,
  NormalizedEvidence,
  ObservationRecord,
  QualityDeductionRecord,
} from '../types';
import type { DayEvaluation } from '@/lib/attendance/types';
import { normalizeFollowUps } from '../evidence/follow-ups';
import { normalizeObservations } from '../evidence/observations';
import { normalizeQualityDeductions, normalizeHrDeductions } from '../evidence/deductions';
import { normalizeAttendanceResults } from '../evidence/attendance';
import { normalizeComplaints } from '../evidence/complaints';
import { normalizeCapaCases } from '../evidence/capa';

/** Normalize a record bundle exactly like assessEmployeeRisk does. */
export function normalizeRecords(records: {
  followUps?: FollowUpRecord[];
  observations?: ObservationRecord[];
  qualityDeductions?: QualityDeductionRecord[];
  hrDeductions?: HrDeductionRecord[];
  complaints?: ComplaintRecord[];
  capaCases?: CapaRecord[];
  attendanceResults?: AttendanceResultRecord[];
}): NormalizedEvidence[] {
  return [
    ...normalizeFollowUps(records.followUps ?? []),
    ...normalizeObservations(records.observations ?? []),
    ...normalizeQualityDeductions(records.qualityDeductions ?? []),
    ...normalizeHrDeductions(records.hrDeductions ?? []),
    ...normalizeAttendanceResults(records.attendanceResults ?? []),
    ...normalizeComplaints(records.complaints ?? []),
    ...normalizeCapaCases(records.capaCases ?? []),
  ];
}

export const EMP = 'emp-1';
export const OTHER_EMP = 'emp-2';
/** Frame under test: 2026-10 … 2026-12. */
export const END_MONTH = '2026-12';
export const NOW = new Date('2026-12-24T10:00:00.000Z');

// ─────────────────────────────────────────────────────────────
//  Daily Follow-up
// ─────────────────────────────────────────────────────────────

export function followUp(overrides: Partial<FollowUpRecord> & { id: string } ): FollowUpRecord {
  const { id, ...rest } = overrides;
  return {
    id,
    employeeId: EMP,
    date: '2026-12-10',
    followUpType: 'quality',
    subject: 'متابعة',
    detailedDescription: '',
    positiveNotes: '',
    negativeNotes: 'ملاحظة',
    rootCause: '',
    actionTaken: '',
    department: 'المبيعات',
    position: 'موظف',
    priorityLevel: 'medium',
    responsiblePerson: '',
    nextFollowUpDate: null,
    followUpRequired: false,
    status: 'open',
    score: 3,
    attachments: [],
    createdById: 'user-q',
    createdByName: 'Quality',
    relatedDeductionId: null,
    relatedCapaId: null,
    createdAt: '2026-12-10T08:00:00.000Z',
    updatedAt: '2026-12-10T08:00:00.000Z',
    ...rest,
  } as FollowUpRecord;
}

// ─────────────────────────────────────────────────────────────
//  Quality Observation (canonical KPI source)
// ─────────────────────────────────────────────────────────────

export function observation(overrides: Partial<ObservationRecord> & { id: string }): ObservationRecord {
  const { id, ...rest } = overrides;
  return {
    id,
    schemaVersion: 1,
    employeeId: EMP,
    employeeName: 'الموظف',
    department: 'المبيعات',
    positionSnapshot: 'موظف',
    observerId: 'user-q',
    observerName: 'Quality',
    observationDate: '10/12/2026',
    month: '2026-12',
    type: 'deduction',
    severity: 'medium',
    categoryId: 'cat-late-followup',
    categoryName: 'تأخر متابعة',
    categoryWeight: 1,
    notes: '',
    evidence: '',
    status: 'open',
    relatedCapaId: null,
    correctiveAction: '',
    dueDate: null,
    resolvedDate: null,
    applyPointDeduction: true,
    points: 2,
    isBonus: false,
    approvalStatus: 'approved',
    approvalHistory: [],
    auditLog: [],
    createdById: 'user-q',
    createdByName: 'Quality',
    clientRequestId: null,
    createdAt: '2026-12-10T08:00:00.000Z',
    updatedAt: '2026-12-10T08:00:00.000Z',
    ...rest,
  } as ObservationRecord;
}

// ─────────────────────────────────────────────────────────────
//  Quality / HR deductions (legacy payroll records)
// ─────────────────────────────────────────────────────────────

export function qualityDeduction(overrides: Partial<QualityDeductionRecord> & { id: string }): QualityDeductionRecord {
  const { id, ...rest } = overrides;
  return {
    id,
    employeeId: EMP,
    date: '10/12/2026',
    type: 'quality_issue',
    description: '',
    deductionDays: 1,
    deductionAmount: 0,
    evidence: null,
    month: '2026-12',
    relatedCapaId: null,
    createdAt: '2026-12-10T08:00:00.000Z',
    approvalStatus: 'approved',
    ...rest,
  } as QualityDeductionRecord;
}

export function hrDeduction(overrides: Partial<HrDeductionRecord> & { id: string }): HrDeductionRecord {
  const { id, ...rest } = overrides;
  return {
    id,
    employeeId: EMP,
    type: 'policy_violation',
    amount: 1,
    unit: 'days',
    reason: '',
    status: 'approved',
    approvedBy: 'user-mgr',
    approvedAt: '2026-12-10T09:00:00.000Z',
    month: '2026-12',
    deductionDate: '2026-12-10',
    relatedCapaId: null,
    createdAt: '2026-12-10T08:00:00.000Z',
    updatedAt: '2026-12-10T09:00:00.000Z',
    ...rest,
  } as HrDeductionRecord;
}

// ─────────────────────────────────────────────────────────────
//  Customer complaint
// ─────────────────────────────────────────────────────────────

export function complaint(overrides: Partial<ComplaintRecord> & { id: string }): ComplaintRecord {
  const { id, ...rest } = overrides;
  return {
    id,
    customerName: 'عميل',
    customerContact: '',
    dealId: null,
    employeeId: EMP,
    complaintType: 'delay',
    description: '',
    severity: 'high',
    status: 'open',
    resolution: null,
    responsiblePerson: '',
    compensationProvided: null,
    createdAt: '2026-12-10T08:00:00.000Z',
    updatedAt: '2026-12-10T08:00:00.000Z',
    resolvedAt: null,
    relatedCapaIds: [],
    ...rest,
  } as ComplaintRecord;
}

// ─────────────────────────────────────────────────────────────
//  CAPA
// ─────────────────────────────────────────────────────────────

export function capa(overrides: Partial<CapaRecord> & { id: string }): CapaRecord {
  const { id, ...rest } = overrides;
  return {
    id,
    capaId: `CAPA-2026-${id}`,
    title: 'حالة',
    department: 'المبيعات',
    employeeId: EMP,
    relatedFollowUpId: null,
    relatedRiskId: null,
    relatedComplaintId: null,
    relatedQualityDeductionId: null,
    relatedHrDeductionId: null,
    createdBy: 'user-q',
    issueCategory: 'quality_issue',
    problemDescription: '',
    impactLevel: 'medium',
    impactDescription: '',
    rootCauseCategory: 'human_error',
    rootCauseDescription: '',
    rootCauseVerification: '',
    correctiveAction: '',
    correctiveAssignedTo: '',
    correctiveDueDate: '',
    correctiveStatus: 'not_started',
    correctiveEvidence: '',
    preventiveAction: '',
    preventiveAssignedTo: '',
    preventiveDueDate: '',
    preventiveStatus: 'not_started',
    preventiveVerificationMethod: '',
    verificationDate: '',
    verifiedBy: '',
    verificationResult: '',
    verificationNotes: '',
    status: 'closed',
    priority: 'medium',
    assignedTo: '',
    closureDate: '',
    closedBy: '',
    finalComments: '',
    relatedEmployeeIds: [],
    source: 'manual',
    createdAt: '2026-12-10T08:00:00.000Z',
    updatedAt: '2026-12-12T08:00:00.000Z',
    closedAt: null,
    timeline: [],
    attachments: [],
    lessonsLearned: '',
    slaDays: 7,
    overdueDays: 0,
    ...rest,
  } as CapaRecord;
}

// ─────────────────────────────────────────────────────────────
//  Attendance — stored canonical monthly result
// ─────────────────────────────────────────────────────────────

/** Dates are DD/MM/YYYY (the attendance engine's canonical format). */
function day(
  iso: string,
  overrides: Partial<DayEvaluation> = {},
): DayEvaluation {
  const [y, m, d] = iso.split('-');
  return {
    date: `${d}/${m}/${y}`,
    status: 'present',
    ruleApplied: 'biometric-checkin',
    excuseCategory: null,
    lateTier: null,
    minutesLate: 0,
    lateDeductionDays: 0,
    absenceDeductionDays: 0,
    singleFingerprintDeductionDays: 0,
    deductionDays: 0,
    waived: false,
    waivedTypes: [],
    autoFree: false,
    unaccounted: false,
    pendingFinalization: false,
    ...overrides,
  };
}

export { day as attendanceDay };

/** A full, unremarkable month: 22 present working days (weekdays). */
function presentDays(month: string): DayEvaluation[] {
  const out: DayEvaluation[] = [];
  for (let d = 1; d <= 31; d += 1) {
    const iso = `${month}-${String(d).padStart(2, '0')}`;
    const date = new Date(`${iso}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) continue;
    const weekday = date.getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    out.push(day(iso));
  }
  return out;
}

export function attendanceResult(
  overrides: Partial<AttendanceResultRecord> & { id?: string } = {},
): AttendanceResultRecord {
  const month = overrides.month ?? '2026-12';
  const employeeId = overrides.employeeId ?? EMP;
  const daily = overrides.daily ?? presentDays(month);
  return {
    id: overrides.id ?? `${month}_${employeeId}`,
    schemaVersion: 1,
    employeeId,
    month,
    employeeSnapshot: { employeeId, employeeName: 'الموظف', department: 'المبيعات', position: 'موظف' },
    policySnapshot: {} as AttendanceResultRecord['policySnapshot'],
    policyFingerprint: 'test',
    engineVersion: 'attendance-v1',
    generatedAt: '2026-12-20T00:00:00.000Z',
    generatedBy: { id: 'user-hr', name: 'HR' },
    workDays: daily.length,
    presentDays: daily.filter((d) => d.status === 'present').length,
    lateDays: daily.filter((d) => d.status === 'late').length,
    absentDays: daily.filter((d) => d.status === 'absent').length,
    exemptDays: daily.filter((d) => d.status === 'exempt').length,
    unaccountedDays: daily.filter((d) => d.unaccounted).length,
    totalMinutesLate: 0,
    lateDeductionDays: 0,
    absenceDeductionDays: 0,
    attendanceDeductionDays: 0,
    autoExemptDays: 0,
    bonusDays: 0,
    effectiveWorkingDays: daily.length,
    compliance: 100,
    daily,
    ...overrides,
    // `daily` must win over the spread when both are given.
    ...(overrides.daily ? { daily: overrides.daily } : {}),
  } as AttendanceResultRecord;
}
