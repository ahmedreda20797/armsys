// ══════════════════════════════════════════════════════════════
//  Executive Insights — barrel export (Phase 3 §G)
// ══════════════════════════════════════════════════════════════

export {
  buildExecutiveInsights,
  INSIGHT_THRESHOLDS,
} from './engine';
export type { ExecutiveInsight, InsightKind, InsightLevel, InsightsInput } from './engine';

export {
  buildExecutiveInsightsForScope,
  insightsMonthWindow,
} from './service';
export type { ExecutiveInsightsResult, BuildExecutiveInsightsOptions } from './service';
