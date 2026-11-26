// ══════════════════════════════════════════════════════════════
//  Risk Intelligence — barrel export (Phase 3)
//
//  READ-ONLY analytical layer over the CANONICAL risk engine. This
//  layer never defines a risk formula, weight, cap or band — it only
//  derives factor counts (factors.ts), traceability evidence and
//  historical trends (trend.ts) from scope-filtered source records.
// ══════════════════════════════════════════════════════════════

export {
  buildRiskFactors,
  recordInMonth,
  RISK_MONTH_FIELDS,
  thirtyDaysAgoKey,
} from './factors';
export type {
  RiskSourceTables,
  IdentityKeyOf,
  RiskFactorRecords,
  EmployeeRiskFactors,
  BuildFactorsOptions,
} from './factors';

export {
  buildRiskTrend,
  trendMonthKeys,
} from './trend';
export type {
  RiskTrendMonth,
  RiskTrendSeries,
} from './trend';

export { RISK_FACTOR_AR, RISK_FACTOR_LABELS } from './labels';
