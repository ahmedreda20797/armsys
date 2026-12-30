// ══════════════════════════════════════════════════════════════
//  Unified Metric Definitions (Part 3.1 — Strategic Reporting Upgrade)
//
//  ONE authoritative definition per metric identifier. A report
//  declares a metricId; the business name, definition, calculation
//  source, unit, kind and availability semantics resolve from HERE.
//  Reports are CONSUMERS: no report component may define a metric's
//  meaning on its own, and two reports showing the same metricId are
//  guaranteed to mean the same thing.
//
//  This module is pure data + pure resolvers (no DB, no React). The
//  canonical ENGINES (KPI scoring, computeRisk, risk-v2 assessment)
//  stay the only places a value is computed — this layer documents
//  and names, it never calculates.
// ══════════════════════════════════════════════════════════════

import type {
  ReportColumnSpec,
  ReportMetricAvailability,
  ReportMetricDefinitionResolved,
  ReportMetricKind,
  ReportMetricOrigin,
  ReportMetricSpec,
} from './types';

export interface MetricDefinition {
  /** Business name (Arabic). */
  label: string;
  /** Business name (English). */
  labelEn: string;
  /** What the metric means, in business terms. */
  definition: string;
  definitionEn: string;
  /** The canonical source: engine/store + inputs + period basis. */
  calculation: string;
  calculationEn: string;
  kind: ReportMetricKind;
  unit: string | null;
  origin: ReportMetricOrigin;
  /**
   * When the metric has NO honest value this run, the availability
   * state it must be reported with (so "not measurable" never becomes
   * a bare 0). `null` = the metric always has a numeric value.
   */
  unavailableAs: ReportMetricAvailability | null;
}

// ─────────────────────────────────────────────────────────────
//  Follow-up metrics (Part 3.4 — precise, attributed to ONE employee)
// ─────────────────────────────────────────────────────────────

const FU = 'A follow-up is attributed to the employee the record is ABOUT (its employeeId) — never to the monitoring actor, the responsible person, or teammates.';

export const METRIC_DEFINITIONS: Record<string, MetricDefinition> = {
  // ── counts ──
  totalCount: {
    label: 'إجمالي المتابعات', labelEn: 'Total follow-ups',
    definition: `عدد سجلات المتابعة اليومية ضمن فترة التقرير ونطاق الموظفين المحدد. ${FU}`,
    definitionEn: `Number of Daily Follow-up records inside the report period and the selected employee scope. ${FU}`,
    calculation: 'COUNT of stored followUps records after population, scope, period and filter gates. Source store: followUps.',
    calculationEn: 'COUNT of stored followUps records after population, scope, period and filter gates. Source store: followUps.',
    kind: 'count', unit: 'count', origin: 'raw', unavailableAs: null,
  },
  openCount: {
    label: 'المتابعات المفتوحة', labelEn: 'Open follow-ups',
    definition: 'سجلات لم تُحل ولم تُغلق ولم تُلغَ (مفتوحة / قيد المراجعة / قيد المتابعة) ضمن نطاق التقرير.',
    definitionEn: 'Records that are neither resolved, closed nor cancelled (open / under review / under follow-up) within the report scope.',
    calculation: "COUNT where status ∈ {open, under_review, under_follow_up} — the canonical isActiveFollowUp predicate (lib/metrics/followUpMetrics).",
    calculationEn: "COUNT where status ∈ {open, under_review, under_follow_up} — the canonical isActiveFollowUp predicate (lib/metrics/followUpMetrics).",
    kind: 'count', unit: 'count', origin: 'canonical', unavailableAs: null,
  },
  closedCount: {
    label: 'المتابعات المحلولة/المغلقة', labelEn: 'Closed follow-ups',
    definition: 'سجلات انتقلت إلى «تم الحل» أو «مغلقة» ضمن نطاق التقرير. الملغاة لا تُحسب محلولة.',
    definitionEn: 'Records whose status is resolved or closed within the report scope. Cancelled records are not counted as closed.',
    calculation: "COUNT where status ∈ {resolved, closed}. Source store: followUps.",
    calculationEn: "COUNT where status ∈ {resolved, closed}. Source store: followUps.",
    kind: 'count', unit: 'count', origin: 'raw', unavailableAs: null,
  },
  overdueCount: {
    label: 'متابعات متأخرة', labelEn: 'Overdue follow-ups',
    definition: 'سجلات نشطة تجاوزت تاريخ متابعتها التالية المحدد ولم تُغلق بعده.',
    definitionEn: 'Active records whose own next-follow-up date has passed while the record is still open.',
    calculation: 'COUNT where the record is active AND nextFollowUpDate is a past day (< today). Records without a next-follow-up date are not overdue.',
    calculationEn: 'COUNT where the record is active AND nextFollowUpDate is a past day (< today). Records without a next-follow-up date are not overdue.',
    kind: 'count', unit: 'count', origin: 'raw', unavailableAs: null,
  },
  completionRate: {
    label: 'معدل إتمام المتابعات', labelEn: 'Follow-up completion rate',
    definition: 'نسبة السجلات المحلولة/المغلقة من إجمالي السجلات (باستثناء الملغاة) ضمن نطاق التقرير.',
    definitionEn: 'Share of resolved/closed records out of all non-cancelled records within the report scope.',
    calculation: 'closedCount ÷ (totalCount − cancelledCount) × 100. NOT_MEASURABLE when there are no non-cancelled records.',
    calculationEn: 'closedCount ÷ (totalCount − cancelledCount) × 100. NOT_MEASURABLE when there are no non-cancelled records.',
    kind: 'percent', unit: 'percent', origin: 'raw', unavailableAs: 'NOT_MEASURABLE',
  },
  avgResolutionDays: {
    label: 'متوسط مدة الحل (يوم)', labelEn: 'Average resolution time (days)',
    definition: 'متوسط الزمن بين إنشاء السجل وإغلاقه الفعلي، للسجلات التي لها طابع إغلاق حقيقي فقط. السجلات غير المحلولة لا تدخل في المتوسط.',
    definitionEn: 'Mean time from record creation to its actual closure, over records with a real closure stamp only. Unresolved records are excluded.',
    calculation: 'MEAN of (closedAt − createdAt) over measurable records, via the canonical followUpResolutionMs gate. NOT_MEASURABLE when no record is measurable — never 0.',
    calculationEn: 'MEAN of (closedAt − createdAt) over measurable records, via the canonical followUpResolutionMs gate. NOT_MEASURABLE when no record is measurable — never 0.',
    kind: 'duration', unit: 'days', origin: 'canonical', unavailableAs: 'NOT_MEASURABLE',
  },
  measurableResolutions: {
    label: 'حالات قابلة لقياس الحل', labelEn: 'Measurable resolutions',
    definition: 'عدد السجلات التي لها طابع إغلاق حقيقي يمكن قياس مدة الحل منها.',
    definitionEn: 'Number of records with a real closure stamp from which a resolution duration can be measured.',
    calculation: 'COUNT where followUpResolutionMs(record) !== null (status resolved/closed + real stamps + closedAt ≥ createdAt).',
    calculationEn: 'COUNT where followUpResolutionMs(record) !== null (status resolved/closed + real stamps + closedAt ≥ createdAt).',
    kind: 'count', unit: 'count', origin: 'canonical', unavailableAs: null,
  },
  measurableResolutionPct: {
    label: 'نسبة القابلية للقياس', labelEn: 'Measurable share',
    definition: 'نسبة السجلات القابلة لقياس مدة الحل من إجمالي السجلات.',
    definitionEn: 'Share of records whose resolution time can be measured, out of all records.',
    calculation: 'measurableResolutions ÷ totalCount × 100. NOT_MEASURABLE when totalCount is 0.',
    calculationEn: 'measurableResolutions ÷ totalCount × 100. NOT_MEASURABLE when totalCount is 0.',
    kind: 'percent', unit: 'percent', origin: 'raw', unavailableAs: 'NOT_MEASURABLE',
  },

  // ── population / structure counts ──
  employees: {
    label: 'الموظفون المشمولون', labelEn: 'Employees covered',
    definition: 'عدد الموظفين المختلفين الذين لديهم سجل واحد على الأقل ضمن نطاق التقرير.',
    definitionEn: 'Number of distinct employees with at least one record inside the report scope.',
    calculation: 'COUNT(DISTINCT employeeId) over the report rows.',
    calculationEn: 'COUNT(DISTINCT employeeId) over the report rows.',
    kind: 'count', unit: 'count', origin: 'raw', unavailableAs: null,
  },
  departments: {
    label: 'الأقسام الممثلة', labelEn: 'Departments represented',
    definition: 'عدد الأقسام المختلفة التي ينتمي إليها الموظفون المشمولون.',
    definitionEn: 'Number of distinct departments the covered employees belong to.',
    calculation: 'COUNT(DISTINCT department) over the report rows (org-tree label).',
    calculationEn: 'COUNT(DISTINCT department) over the report rows (org-tree label).',
    kind: 'count', unit: 'count', origin: 'raw', unavailableAs: null,
  },
  categories: {
    label: 'فئات المشكلات', labelEn: 'Issue categories',
    definition: 'عدد فئات المتابعة المختلفة الظاهرة في السجلات.',
    definitionEn: 'Number of distinct follow-up categories appearing in the records.',
    calculation: 'COUNT(DISTINCT followUpType) over the report rows.',
    calculationEn: 'COUNT(DISTINCT followUpType) over the report rows.',
    kind: 'count', unit: 'count', origin: 'raw', unavailableAs: null,
  },

  // ── quality deductions ──
  deductionCount: {
    label: 'عدد الخصومات', labelEn: 'Deduction count',
    definition: 'عدد سجلات خصومات الجودة المعتمدة ضمن فترة التقرير ونطاق الموظفين.',
    definitionEn: 'Number of approved quality-deduction records inside the report period and scope.',
    calculation: 'COUNT of qualityDeductions after the approval gate (effective records only by default).',
    calculationEn: 'COUNT of qualityDeductions after the approval gate (effective records only by default).',
    kind: 'count', unit: 'count', origin: 'raw', unavailableAs: null,
  },
  totalDeductionDays: {
    label: 'إجمالي أيام الخصم', labelEn: 'Total deducted days',
    definition: 'مجموع أيام الخصم المسجلة. الأيام هي الأثر الأساسي ولا تُشتق من المبلغ.',
    definitionEn: 'Sum of recorded deducted days. Days are the primary impact and are never derived from the amount.',
    calculation: 'SUM(deductionDays) over report rows. Source store: qualityDeductions.',
    calculationEn: 'SUM(deductionDays) over report rows. Source store: qualityDeductions.',
    kind: 'count', unit: 'days', origin: 'raw', unavailableAs: null,
  },
  totalMonetaryAmount: {
    label: 'إجمالي المبلغ المالي', labelEn: 'Total monetary amount',
    definition: 'مجموع المبالغ المالية الاختيارية المسجلة. الأثر المالي منفصل عن أثر الأداء.',
    definitionEn: 'Sum of the optional recorded monetary amounts. Financial impact is separate from performance impact.',
    calculation: 'SUM(deductionAmount) over report rows. Source store: qualityDeductions.',
    calculationEn: 'SUM(deductionAmount) over report rows. Source store: qualityDeductions.',
    kind: 'amount', unit: 'EGP', origin: 'raw', unavailableAs: null,
  },

  // ── KPI ──
  avgQualityScore: {
    label: 'متوسط درجة الجودة', labelEn: 'Average quality score',
    definition: 'متوسط درجة الجودة الخام للموظفين المؤهلين ذوي قيمة محسوبة. الموظفون بلا قيمة لا يدخلون في المتوسط ولا يُحتسبون صفراً.',
    definitionEn: 'Mean raw quality score over eligible employees who have a computed value. Employees without a value are excluded, never counted as zero.',
    calculation: 'MEAN of the canonical quality score (kpi-scoring) over rows with a non-null score.',
    calculationEn: 'MEAN of the canonical quality score (kpi-scoring) over rows with a non-null score.',
    kind: 'result', unit: 'percent', origin: 'canonical', unavailableAs: 'NOT_MEASURABLE',
  },

  // ── KPI eligibility / status counts (canonical final-kpi result per employee) ──
  eligibleEmployees: {
    label: 'الموظفون المؤهلون', labelEn: 'Eligible employees',
    definition: 'عدد الموظفين الذين لديهم مخطط KPI مطبَّق ضمن نطاق التقرير (بعد استبعاد المؤرشفين وغير الخاضعين للتقييم).',
    definitionEn: 'Employees who have a KPI scheme applied within the report scope (after excluding archived and non-assessed staff).',
    calculation: "COUNT of engine rows whose kpiStatus ∉ {NOT_ELIGIBLE, NO_SCHEME}. Source: kpi-reporting final-kpi.",
    calculationEn: "COUNT of engine rows whose kpiStatus ∉ {NOT_ELIGIBLE, NO_SCHEME}. Source: kpi-reporting final-kpi.",
    kind: 'count', unit: 'count', origin: 'canonical', unavailableAs: null,
  },
  availableKpi: {
    label: 'KPI متاح', labelEn: 'KPI available',
    definition: 'موظفون لديهم نتيجة KPI محسوبة قابلة للعرض.',
    definitionEn: 'Employees with a computed, presentable KPI result.',
    calculation: "COUNT where kpiStatus === 'AVAILABLE'.",
    calculationEn: "COUNT where kpiStatus === 'AVAILABLE'.",
    kind: 'count', unit: 'count', origin: 'canonical', unavailableAs: null,
  },
  pendingKpi: {
    label: 'KPI معلّق', labelEn: 'KPI pending',
    definition: 'موظفون لم تُحسم نتيجتهم بعد (الشهر غير مغلق أو التقييم معلّق). تُعرض كمعلّقة وليس كصفر.',
    definitionEn: 'Employees whose result is not settled yet (month not closed or evaluation pending). Shown as pending, never as zero.',
    calculation: "COUNT where kpiStatus === 'PENDING'.",
    calculationEn: "COUNT where kpiStatus === 'PENDING'.",
    kind: 'count', unit: 'count', origin: 'canonical', unavailableAs: null,
  },
  incompleteKpi: {
    label: 'KPI غير مكتمل', labelEn: 'KPI incomplete',
    definition: 'موظفون لديهم بعض مكونات KPI دون غيرها — لا تُعرض كدرجة نهائية.',
    definitionEn: 'Employees with some KPI components present and others missing — not presented as a final score.',
    calculation: "COUNT where kpiStatus === 'INCOMPLETE'.",
    calculationEn: "COUNT where kpiStatus === 'INCOMPLETE'.",
    kind: 'count', unit: 'count', origin: 'canonical', unavailableAs: null,
  },
  finalizedKpi: {
    label: 'KPI مجمّد', labelEn: 'KPI finalized',
    definition: 'موظفون نتيجتهم مجمّدة في لقطة الشهر المغلق (لا تتغير بإعادة الحساب).',
    definitionEn: 'Employees whose result is frozen in the closed-month snapshot (does not change on recalculation).',
    calculation: "COUNT where finalized === true. Source: monthSnapshots.",
    calculationEn: "COUNT where finalized === true. Source: monthSnapshots.",
    kind: 'count', unit: 'count', origin: 'canonical', unavailableAs: null,
  },
  zeroKpi: {
    label: 'نتيجة جودة صفر', labelEn: 'Zero quality results',
    definition: 'موظفون درجة الجودة المحسوبة لهم تساوي صفراً فعلياً — صفر محسوب، وليس بيانات مفقودة.',
    definitionEn: 'Employees whose computed quality score is an actual zero — a calculated zero, not missing data.',
    calculation: "COUNT where qualityStatus === 'ZERO'.",
    calculationEn: "COUNT where qualityStatus === 'ZERO'.",
    kind: 'count', unit: 'count', origin: 'canonical', unavailableAs: null,
  },
  avgQualityContribution: {
    label: 'متوسط مساهمة الجودة', labelEn: 'Average quality contribution',
    definition: 'متوسط مساهمة الجودة المرجّحة في الإجمالي الموزون، للموظفين ذوي قيمة محسوبة.',
    definitionEn: 'Mean weighted quality contribution to the weighted total, over employees with a computed value.',
    calculation: 'MEAN of qualityContribution (final-kpi) over rows with a non-null value. NOT_MEASURABLE when none.',
    calculationEn: 'MEAN of qualityContribution (final-kpi) over rows with a non-null value. NOT_MEASURABLE when none.',
    kind: 'result', unit: 'points', origin: 'canonical', unavailableAs: 'NOT_MEASURABLE',
  },
  highestQualityScore: {
    label: 'أعلى درجة', labelEn: 'Highest score',
    definition: 'أعلى درجة جودة خام فردية ضمن نطاق التقرير.',
    definitionEn: 'Highest individual raw quality score within the report scope.',
    calculation: 'MAX(qualityRawScore) over rows with a non-null score. NOT_MEASURABLE when none.',
    calculationEn: 'MAX(qualityRawScore) over rows with a non-null score. NOT_MEASURABLE when none.',
    kind: 'result', unit: 'percent', origin: 'canonical', unavailableAs: 'NOT_MEASURABLE',
  },
  lowestQualityScore: {
    label: 'أدنى درجة', labelEn: 'Lowest score',
    definition: 'أدنى درجة جودة خام فردية ضمن نطاق التقرير.',
    definitionEn: 'Lowest individual raw quality score within the report scope.',
    calculation: 'MIN(qualityRawScore) over rows with a non-null score. NOT_MEASURABLE when none.',
    calculationEn: 'MIN(qualityRawScore) over rows with a non-null score. NOT_MEASURABLE when none.',
    kind: 'result', unit: 'percent', origin: 'canonical', unavailableAs: 'NOT_MEASURABLE',
  },
  withDeductions: {
    label: 'موظفون بخصومات نقاط', labelEn: 'Employees with point deductions',
    definition: 'عدد الموظفين الذين لديهم خصم نقاط KPI واحد على الأقل خلال الفترة.',
    definitionEn: 'Employees with at least one KPI point deduction during the period.',
    calculation: 'COUNT(distinct employeeId) over rows with deductionCount > 0.',
    calculationEn: 'COUNT(distinct employeeId) over rows with deductionCount > 0.',
    kind: 'count', unit: 'count', origin: 'raw', unavailableAs: null,
  },
  totalDeductions: {
    label: 'إجمالي خصومات النقاط', labelEn: 'Total point deductions',
    definition: 'عدد عمليات خصم نقاط KPI (وليس خصومات الجودة المالية — تلك في تقريرها المستقل).',
    definitionEn: 'Number of KPI point-deduction events (not monetary quality deductions — those live in their own report).',
    calculation: 'SUM(deductionCount) over report rows.',
    calculationEn: 'SUM(deductionCount) over report rows.',
    kind: 'count', unit: 'count', origin: 'raw', unavailableAs: null,
  },
  totalPointsDeducted: {
    label: 'إجمالي النقاط المستقطعة', labelEn: 'Total points deducted',
    definition: 'مجموع نقاط KPI المستقطعة خلال الفترة.',
    definitionEn: 'Sum of KPI points deducted during the period.',
    calculation: 'SUM(pointsDeducted) over report rows.',
    calculationEn: 'SUM(pointsDeducted) over report rows.',
    kind: 'count', unit: 'points', origin: 'raw', unavailableAs: null,
  },

  // ── monitoring activity (process metrics — NOT employee quality) ──
  actors: {
    label: 'عدد الأطراف الراصدة', labelEn: 'Monitoring actors',
    definition: 'عدد منشئي السجلات أو المسؤولين عن المتابعة ضمن الفترة — مؤشر نشاط لا جودة.',
    definitionEn: 'Record creators or follow-up owners during the period — an activity indicator, not a quality one.',
    calculation: 'COUNT(distinct actor) over monitoring rows.',
    calculationEn: 'COUNT(distinct actor) over monitoring rows.',
    kind: 'count', unit: 'count', origin: 'raw', unavailableAs: null,
  },
  records: {
    label: 'إجمالي سجلات الرصد', labelEn: 'Total monitoring records',
    definition: 'إجمالي سجلات المتابعة المنشأة ضمن الفترة.',
    definitionEn: 'Total follow-up records created during the period.',
    calculation: 'SUM(recordsCreated) over monitoring rows.',
    calculationEn: 'SUM(recordsCreated) over monitoring rows.',
    kind: 'count', unit: 'count', origin: 'raw', unavailableAs: null,
  },
  closedRecords: {
    label: 'سجلات مغلقة', labelEn: 'Closed records',
    definition: 'سجلات انتقلت إلى حالة نهائية (محلولة/مغلقة) ضمن الفترة.',
    definitionEn: 'Records that reached a terminal state (resolved/closed) during the period.',
    calculation: 'SUM(closedRecords) over monitoring rows.',
    calculationEn: 'SUM(closedRecords) over monitoring rows.',
    kind: 'count', unit: 'count', origin: 'raw', unavailableAs: null,
  },
  overdueRecords: {
    label: 'سجلات متأخرة', labelEn: 'Overdue records',
    definition: 'سجلات نشطة تجاوزت موعد متابعتها التالي.',
    definitionEn: 'Active records that passed their next follow-up date.',
    calculation: 'SUM(overdueRecords) over monitoring rows.',
    calculationEn: 'SUM(overdueRecords) over monitoring rows.',
    kind: 'count', unit: 'count', origin: 'raw', unavailableAs: null,
  },
  monitoredEmployees: {
    label: 'موظفون تحت الرصد', labelEn: 'Monitored employees',
    definition: 'عدد الموظفين المختلفين الذين أُنشئ لهم سجل رصد واحد على الأقل.',
    definitionEn: 'Distinct employees with at least one monitoring record.',
    calculation: 'COUNT(distinct monitored employeeId).',
    calculationEn: 'COUNT(distinct monitored employeeId).',
    kind: 'count', unit: 'count', origin: 'raw', unavailableAs: null,
  },
  totalEmployees: {
    label: 'إجمالي الموظفين (النطاق)', labelEn: 'Employees in scope',
    definition: 'إجمالي الموظفين في المجتمع المؤهل لنطاق التقرير (بعد دورة الحياة والتصنيف).',
    definitionEn: 'Total employees in the eligible population for the report scope (after lifecycle and classification).',
    calculation: 'population.eligible (lib/reports/population).',
    calculationEn: 'population.eligible (lib/reports/population).',
    kind: 'count', unit: 'count', origin: 'raw', unavailableAs: null,
  },
  coveragePercent: {
    label: 'التغطية الرصدية %', labelEn: 'Monitoring coverage %',
    definition: 'نسبة الموظفين تحت الرصد من إجمالي موظفي النطاق.',
    definitionEn: 'Share of employees under monitoring out of all employees in scope.',
    calculation: 'monitoredEmployees ÷ totalEmployees × 100. NOT_MEASURABLE when totalEmployees is 0.',
    calculationEn: 'monitoredEmployees ÷ totalEmployees × 100. NOT_MEASURABLE when totalEmployees is 0.',
    kind: 'percent', unit: 'percent', origin: 'raw', unavailableAs: 'NOT_MEASURABLE',
  },
  recurringGroups: {
    label: 'ملاحظات متكررة (مجموعات)', labelEn: 'Recurring pattern groups',
    definition: 'عدد أنماط المشكلات المتكررة (الفئات التي تكررت لدى الموظف نفسه) — كل نمط مجموعة واحدة مهما تعددت سجلاته.',
    definitionEn: 'Number of recurring issue patterns (categories repeated for the same employee) — each pattern is ONE group regardless of how many records it has.',
    calculation: 'COUNT of (employeeId, category) pairs occurring more than once in the scope.',
    calculationEn: 'COUNT of (employeeId, category) pairs occurring more than once in the scope.',
    kind: 'count', unit: 'count', origin: 'raw', unavailableAs: null,
  },

  // ── performance history ──
  buckets: {
    label: 'عدد الفترات', labelEn: 'Period count',
    definition: 'عدد الفترات الزمنية (شهر/ربع/سنة) التي يغطيها التقرير.',
    definitionEn: 'Number of period buckets (month/quarter/year) the report covers.',
    calculation: 'COUNT of period rows.',
    calculationEn: 'COUNT of period rows.',
    kind: 'count', unit: 'count', origin: 'raw', unavailableAs: null,
  },
  bucketsWithData: {
    label: 'فترات ببيانات', labelEn: 'Periods with data',
    definition: 'عدد الفترات التي تحتوي بيانات مسجلة واحدة على الأقل.',
    definitionEn: 'Periods containing at least one recorded data point.',
    calculation: 'COUNT of period rows whose coverage flag is true.',
    calculationEn: 'COUNT of period rows whose coverage flag is true.',
    kind: 'count', unit: 'count', origin: 'raw', unavailableAs: null,
  },
  firstRecordedMonth: {
    label: 'أول شهر مسجل', labelEn: 'First recorded month',
    definition: 'أول شهر له سجل للموظف ضمن نطاق التقرير (قيمة نصية عند العرض).',
    definitionEn: 'Earliest month with a record for the employee in the report scope.',
    calculation: 'MIN(bucket monthKey) over rows with data.',
    calculationEn: 'MIN(bucket monthKey) over rows with data.',
    kind: 'count', unit: 'count', origin: 'raw', unavailableAs: null,
  },
  totalMonitoringRecords: {
    label: 'إجمالي سجلات الرصد', labelEn: 'Total monitoring records',
    definition: 'إجمالي سجلات المتابعة عبر كل الفترات.',
    definitionEn: 'Total follow-up records across all periods.',
    calculation: 'SUM(followUpsCount) over period rows.',
    calculationEn: 'SUM(followUpsCount) over period rows.',
    kind: 'count', unit: 'count', origin: 'raw', unavailableAs: null,
  },
  unmeasuredCount: {
    label: 'حالات غير قابلة للقياس', labelEn: 'Unmeasured cases',
    definition: 'سجلات نشطة أو غير مغلقة لا يمكن قياس مدة حلها.',
    definitionEn: 'Records still open/unresolved whose resolution time cannot be measured.',
    calculation: 'totalCount − measurableResolutions.',
    calculationEn: 'totalCount − measurableResolutions.',
    kind: 'count', unit: 'count', origin: 'raw', unavailableAs: null,
  },
};

/** Whether a declared metric resolves to one authoritative definition. */
export function hasMetricDefinition(spec: ReportMetricSpec): boolean {
  return !!METRIC_DEFINITIONS[spec.metricId] || !!(spec.definition && spec.definition.trim() !== '');
}

// ─────────────────────────────────────────────────────────────
//  §TECHNICAL-IDENTIFIERS (Part 6) — cell value presentation
//
//  ONE resolver for the `present` column hint. Screen, Excel and
//  print all call this, so a boolean never prints as `true`/`false`,
//  an internal record reference never prints as a database id, and a
//  scheme version prints as a business label. The runner row is not
//  touched — only what the user SEES.
// ─────────────────────────────────────────────────────────────

const YES_NO: Record<'ar' | 'en', [string, string]> = {
  ar: ['نعم', 'لا'],
  en: ['Yes', 'No'],
};

/**
 * Resolve the display value for a cell. Returns the original value
 * untouched when the column declares no `present` hint, so adding the
 * hint is purely additive.
 */
export function resolveCellDisplayValue(
  value: unknown,
  present: ReportColumnSpec['present'] | undefined,
  locale: 'ar' | 'en' = 'ar',
): unknown {
  if (!present) return value;
  switch (present) {
    case 'boolean': {
      if (value === null || value === undefined || value === '') return value;
      return value === true || value === 'true' || value === 1 ? YES_NO[locale][0] : YES_NO[locale][1];
    }
    case 'link-ref': {
      // An internal record reference: presence is a business fact
      // ("linked"), the id itself is never shown. Absent → empty.
      if (value === null || value === undefined || value === '') return value;
      return locale === 'en' ? 'Linked' : 'مرتبطة';
    }
    case 'scheme-version': {
      if (value === null || value === undefined || value === '') return value;
      return `v${String(value)}`;
    }
    default:
      return value;
  }
}

/**
 * Resolve the authoritative definition for a declared metric. Falls
 * back to the report's own label (so an undeclared metric still has a
 * name) but NEVER invents a definition — `definition` is empty and
 * callers should surface that as " undocumented" in dev, not to users.
 */
export function resolveMetricDefinition(spec: ReportMetricSpec, locale: 'ar' | 'en' = 'ar'): ReportMetricDefinitionResolved {
  const def = METRIC_DEFINITIONS[spec.metricId];
  const en = locale === 'en';
  return {
    label: def ? (en ? def.labelEn : def.label) : spec.label,
    definition: def ? (en ? def.definitionEn : def.definition) : (spec.definition ?? ''),
    kind: def?.kind ?? spec.kind ?? 'count',
    unit: def?.unit ?? spec.unit ?? null,
    calculation: def ? (en ? def.calculationEn : def.calculation) : (spec.calculation ?? null),
    origin: def?.origin ?? spec.origin,
  };
}

/** The availability a metric must be reported with when it has no value. */
export function unavailableAs(metricId: string, spec?: ReportMetricSpec): ReportMetricAvailability {
  return METRIC_DEFINITIONS[metricId]?.unavailableAs
    ?? (spec?.unit === 'percent' || spec?.unit === 'days' ? 'NOT_MEASURABLE' : 'NOT_APPLICABLE');
}

/**
 * Apply the unified rule to a runner summary: strip any metric the
 * runner could not honestly compute and record WHY. A runner that
 * still writes `0` for a NOT_MEASURABLE-by-definition metric with an
 * explicit availability entry gets corrected here — the single choke
 * point that guarantees missing ≠ zero on every surface.
 */
export function applyMetricAvailability(
  summary: Record<string, number>,
  availability: Partial<Record<string, ReportMetricAvailability>> | undefined,
): { summary: Record<string, number | null>; metricAvailability: Partial<Record<string, ReportMetricAvailability>> } {
  const out: Record<string, number | null> = {};
  const why: Partial<Record<string, ReportMetricAvailability>> = {};
  // Union of BOTH sources: a metric the runner could not compute may be
  // absent from the summary entirely and declared only in availability —
  // it must still surface as an explicit null on the wire.
  const metricIds = new Set([...Object.keys(summary), ...Object.keys(availability ?? {})]);
  for (const metricId of metricIds) {
    const declared = availability?.[metricId];
    const value = summary[metricId];
    if (declared && declared !== 'AVAILABLE') {
      out[metricId] = null;
      why[metricId] = declared;
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      out[metricId] = value;
    } else {
      out[metricId] = null;
      why[metricId] = 'NOT_MEASURABLE';
    }
  }
  return { summary: out, metricAvailability: why };
}
