// ══════════════════════════════════════════════════════════════
//  Employee assessment classification — lifecycle companion
//
//  WHO is subject to the platform's employee assessment workflows
//  (Risk V2, KPI, performance / risk reports), stated EXPLICITLY on
//  the employee record — never inferred from a job title, a manager
//  role, missing activity, missing KPI records or missing results
//  (NO ACTIVITY ≠ NOT ASSESSED; a manager can be a genuine
//  operational employee).
//
//  DEFAULT-COMPATIBLE CONTRACT (same shape as employee-status.ts):
//    • Existing employees have NO field — they read as
//      'subject_to_assessment' everywhere (normalizeAssessmentClassification),
//      so no migration and no behaviour change for the current workforce.
//    • New employees are created subject to assessment.
//    • Only an explicit 'not_subject' classification excludes a person
//      from ordinary assessment reports — and that exclusion is a
//      POPULATION decision (they are outside the assessment
//      population), never a zero score.
// ══════════════════════════════════════════════════════════════

export type AssessmentClassification = 'subject_to_assessment' | 'not_subject';

/** Every value writable to employees.assessmentClassification. */
export const ASSESSMENT_CLASSIFICATIONS: readonly AssessmentClassification[] = [
  'subject_to_assessment',
  'not_subject',
] as const;

/** Creation-time default — existing write paths may stamp this. */
export const DEFAULT_ASSESSMENT_CLASSIFICATION: AssessmentClassification = 'subject_to_assessment';

/** Legacy employees (and absent/garbage fields) resolve to subject. */
export const LEGACY_EFFECTIVE_ASSESSMENT_CLASSIFICATION: AssessmentClassification = 'subject_to_assessment';

export const ASSESSMENT_CLASSIFICATION_LABELS_AR: Record<AssessmentClassification, string> = {
  subject_to_assessment: 'خاضع للتقييم',
  not_subject: 'غير خاضع للتقييم',
};

export const ASSESSMENT_CLASSIFICATION_LABELS_EN: Record<AssessmentClassification, string> = {
  subject_to_assessment: 'Subject to assessment',
  not_subject: 'Not subject to assessment',
};

/**
 * True when `value` is exactly one of the two classifications.
 * Arbitrary client strings never reach Firebase through this check.
 */
export function isValidAssessmentClassification(value: unknown): value is AssessmentClassification {
  return (
    typeof value === 'string'
    && (ASSESSMENT_CLASSIFICATIONS as readonly string[]).includes(value)
  );
}

/** Coerce any stored/client value into a valid classification (legacy → subject). */
export function normalizeAssessmentClassification(value: unknown): AssessmentClassification {
  return isValidAssessmentClassification(value)
    ? value
    : LEGACY_EFFECTIVE_ASSESSMENT_CLASSIFICATION;
}

/** True when the employee belongs in the ordinary assessment population. */
export function isSubjectToAssessment(employee: { assessmentClassification?: unknown } | null | undefined): boolean {
  if (!employee) return true; // no record → no explicit exclusion
  return normalizeAssessmentClassification(employee.assessmentClassification) === 'subject_to_assessment';
}

/** Filter a list down to the assessment population (explicitly classified only). */
export function filterSubjectToAssessment<T extends { assessmentClassification?: unknown }>(employees: T[]): T[] {
  return employees.filter(isSubjectToAssessment);
}

/**
 * The classification an employee-management write may store. The
 * client may ONLY send one of the two known values; anything else is
 * rejected so the server never persists a stray string that would
 * silently re-classify a person.
 */
export function resolveWritableAssessmentClassification(value: unknown): AssessmentClassification {
  if (!isValidAssessmentClassification(value)) {
    throw new Error('تصنيف التقييم غير صالح');
  }
  return value;
}
