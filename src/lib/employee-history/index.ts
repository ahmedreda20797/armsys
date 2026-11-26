// ══════════════════════════════════════════════════════════════
//  Employee History Intelligence — barrel export (Phase 3 §4)
// ══════════════════════════════════════════════════════════════

export type {
  HistorySourceModule,
  HistoryTimelineEvent,
  SourceCoverage,
  HistoryCoverage,
  HistoryGranularity,
  BucketKpiMonth,
  HistoryBucket,
  HistoryTrend,
  EmployeeHistoryDataset,
} from './types';

export {
  bucketKeyOfMonth,
  groupMonthsIntoBuckets,
  buildCoverage,
  buildTimeline,
  buildBuckets,
  buildHistoryTrend,
} from './build';
export type { CoverageInput, CoverageSourceInput, TimelineRecords, BucketRecords } from './build';

export { buildEmployeeHistory } from './service';
export type { BuildEmployeeHistoryInput } from './service';
