// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Consumer loader (server)
//
//  The ONE way a consuming module (HR Decision, Performance Hub,
//  Employee History, reports) obtains the canonical assessment for a
//  set of employees:
//
//    • ONE population pass for the whole set (data/assess-scope) —
//      the same assessIdentity() the list, trace and trend use, so a
//      consumer can never disagree with the Risk Center;
//    • only the viewer-independent summary is returned (no evidence
//      detail — those surfaces need no projection);
//    • it NEVER throws: a v2 failure yields `available: false` and an
//      empty map, so the consumer keeps its legacy behaviour instead
//      of failing (missing is reported, never read as "no risk").
//
//  The caller MUST state the viewer's employee scope (M0.5): a
//  restricted viewer's run reads only in-scope-owned records.
// ══════════════════════════════════════════════════════════════

import { summarizeAssessment } from '../assessment';
import type { RiskAssessmentSummary } from '../contract';
import { isFutureMonth, isValidMonthKey, monthKeyOfDate } from '../frame';
import { RISK_METHODOLOGY_VERSION } from '../methodology.v2';
import type { AssessmentFrame, AssessmentMode } from '../types';
import { assessEmployeeScope } from './assess-scope';

/** The viewer's employee scope — see scopedOrganizationalInput. */
export type ConsumerRiskScope =
  | { unrestricted: true }
  | { employeeRecordIds: ReadonlySet<string> };

const isUnrestrictedScope = (scope: ConsumerRiskScope): scope is { unrestricted: true } =>
  'unrestricted' in scope;

export interface ConsumerRiskResult {
  /** false → the engine did not run; `byEmployeeId` is empty. */
  available: boolean;
  methodologyVersion: string;
  frame: AssessmentFrame | null;
  assessmentMode: AssessmentMode | null;
  /** Employee RECORD id → canonical summary (every record of a person maps to the same result). */
  byEmployeeId: Map<string, RiskAssessmentSummary>;
}

function unavailable(): ConsumerRiskResult {
  return {
    available: false,
    methodologyVersion: RISK_METHODOLOGY_VERSION,
    frame: null,
    assessmentMode: null,
    byEmployeeId: new Map(),
  };
}

/**
 * The canonical assessment summaries of `employeeIds` for the frame
 * ending at `endMonth`. Never throws.
 */
export async function loadConsumerRiskAssessments(options: {
  /** Frame END month YYYY-MM. */
  endMonth: string;
  now: Date;
  employeeIds: ReadonlyArray<string>;
  scope: ConsumerRiskScope;
  /** Where to log a failure (the consumer's own tag). */
  logTag?: string;
}): Promise<ConsumerRiskResult> {
  const ids = options.employeeIds.filter((id) => typeof id === 'string' && id !== '');
  if (ids.length === 0) return unavailable();
  if (!isValidMonthKey(options.endMonth) || isFutureMonth(options.endMonth, options.now)) return unavailable();

  try {
    const scopeAssessment = await assessEmployeeScope({
      endMonth: options.endMonth,
      now: options.now,
      onlyEmployeeIds: ids,
      recordScope: isUnrestrictedScope(options.scope) ? undefined : options.scope.employeeRecordIds,
      // Lifecycle population (approved §1.3): the current frame assesses
      // active employees; a retrospective frame assesses everyone the
      // employment ledger employed within it.
      populationMode: options.endMonth === monthKeyOfDate(options.now) ? 'current' : 'historical',
    });
    const byEmployeeId = new Map<string, RiskAssessmentSummary>();
    for (const employeeId of ids) {
      const result = scopeAssessment.assessmentFor(employeeId);
      if (result) byEmployeeId.set(employeeId, summarizeAssessment(result.assessment));
    }
    return {
      available: true,
      methodologyVersion: RISK_METHODOLOGY_VERSION,
      frame: scopeAssessment.frame,
      assessmentMode: scopeAssessment.assessmentMode,
      byEmployeeId,
    };
  } catch (error) {
    console.error(`[${options.logTag ?? 'risk-v2 consumer'}] assessment unavailable:`, error);
    return unavailable();
  }
}
