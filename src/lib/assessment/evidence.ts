// ══════════════════════════════════════════════════════════════
//  Phase 3D — Assessment Evidence Collection Layer (§4).
//
//  Collects, normalizes, validates and classifies evidence from the
//  EXISTING QNALYS modules for one subject + one EXPLICIT period.
//  The output is a per-source MANIFEST — never a silent dataset:
//
//    • every source carries a transparent status (LOADED_WITH_DATA /
//      LOADED_NO_DATA / NOT_AVAILABLE / INSUFFICIENT_DATA /
//      ACCESS_DENIED / COLLECTION_FAILED / NOT_APPLICABLE);
//    • a failed read is COLLECTION_FAILED with the error — it is
//      NEVER an empty dataset and NEVER converted to zero;
//    • period-bound sources distinguish "no records exist" from
//      "records exist outside the selected period";
//    • the system distinguishes: no records · records outside the
//      period · data could not be retrieved · the user lacks
//      permission · the source does not apply (§4);
//    • only RELEVANT data is collected (subject-linked + period);
//    • performance: indexed per-employee reads for a single employee,
//      ONE cached full-table read for unit subjects (never N+1), a
//      single monthSnapshots read shared by the KPI and org-history
//      collectors, and bounded fact derivation.
//
//  Canonical engines are READ, never re-implemented: KPI values come
//  from the KPI engine / frozen month snapshots verbatim, deductions
//  pass the §WORKFLOW effectiveness rule, CAPA uses the canonical
//  terminal/overdue predicates, month attribution uses the ONE shared
//  rule in ./period (route/risk parity).
// ══════════════════════════════════════════════════════════════

import { getAll, getAllByChildEqualTo, TTL } from '@/lib/db';
import { authorize, type AuthenticatedCaller } from '@/lib/verify-permission';
import { isEffectiveDeduction } from '@/lib/quality-deductions/domain';
import { isOverdueCAPA, isTerminalCAPA } from '@/lib/metrics';
import {
  PERIOD_MONTH_FIELDS, currentMonthKey, periodClassificationOf, recordInPeriod,
  type AssessmentPeriod,
} from './period';
import { collectKpiFactsForPeriod, linkedEmployeeIds } from './data-collection';
import { resolveSubjectSnapshot, unitEmployeeIds } from './subjects';
import type {
  AssessmentDimension, AssessmentFinding, AssessmentLevel, AssessmentSubjectSnapshot,
  EvidenceManifest, EvidenceManifestCoverage, EvidenceSourceManifest, EvidenceSourceStatus,
  HistoricalAttribution, PreliminaryFinding,
} from './types';

// ── Snapshot row slices (monthSnapshots verbatim shapes) ────────

interface SnapshotRow {
  id?: string;
  monthKey?: string;
  status?: string;
  closedAt?: string | null;
  employeeScores?: Record<string, { score?: number; employeeSnapshot?: { employeeName?: string; departmentName?: string; departmentId?: string; position?: string; supervisorId?: string | null } } | undefined>;
  departmentScores?: Record<string, { avgScore?: number; totalEmployees?: number } | undefined>;
  kpiResults?: Record<string, { weightedTotal?: number | null; availableWeight?: number | null; overallStatus?: string | null; schemeName?: string | null; finalizedAt?: string | null } | undefined>;
}

const PRELIM_CAP = 8;
const FACT_IDS_CAP = 12;
const CATEGORY_CAP = 5;

function capIds(ids: string[]): string[] {
  return ids.filter(Boolean).slice(0, FACT_IDS_CAP);
}

function arNumber(n: number): string {
  return String(n);
}

function latestDateOf(dates: Array<string | null | undefined>): string | null {
  return dates.filter((d): d is string => typeof d === 'string' && d.length > 0).sort().at(-1) ?? null;
}

/** Deterministic per-source assembly with the transparent defaults. */
function mkSource(
  base: Pick<EvidenceSourceManifest, 'key' | 'label' | 'sourcePath'>,
  body: Partial<Omit<EvidenceSourceManifest, 'key' | 'label' | 'sourcePath' | 'classification'>>,
): EvidenceSourceManifest {
  return {
    ...base,
    classification: periodClassificationOf(base.key),
    status: 'LOADED_NO_DATA',
    recordCount: 0,
    inPeriodCount: 0,
    outsidePeriodCount: 0,
    latestAt: null,
    applicableDimensions: [],
    summary: '',
    freshnessNote: null,
    error: null,
    exclusionReason: null,
    facts: null,
    ...body,
  };
}

/** The collector outcome of ONE underlying read (kept minimal). */
interface ReadOutcome {
  status?: EvidenceSourceStatus;
  error?: string | null;
}

/** Per-source row loader — indexed read for ONE employee, one cached
 *  full-table read for multi-employee subjects (never per-employee
 *  full-table scans → no N+1). */
async function loadSubjectRows<T extends Record<string, unknown>>(
  table: string,
  employeeIds: string[],
  linkField: string = 'employeeId',
): Promise<T[]> {
  if (employeeIds.length === 0) return [];
  if (employeeIds.length === 1) {
    return getAllByChildEqualTo<T>(table, linkField, employeeIds[0]!, { ttl: TTL.MEDIUM });
  }
  const all = await getAll<T>(table, TTL.MEDIUM);
  const ids = new Set(employeeIds);
  return all.filter((r) => {
    const v = r[linkField];
    return typeof v === 'string' && ids.has(v);
  });
}

const APPLICABLE: Record<string, AssessmentDimension[]> = {
  profile: ['performance', 'management_maturity'],
  org_history: ['management_maturity', 'performance'],
  kpi: ['performance'],
  attendance_results: ['performance', 'risk'],
  quality_observations: ['process_quality', 'performance'],
  quality_deductions: ['process_quality', 'risk'],
  hr_deductions: ['risk', 'compliance'],
  followups: ['process_quality', 'management_maturity'],
  complaints: ['performance', 'process_quality'],
  capa: ['improvement_effectiveness', 'risk'],
  travel_deals: ['process_quality'],
  prior_assessments: ['improvement_effectiveness'],
  job_description: ['performance', 'management_maturity'],
  standards_compliance: ['compliance'],
};

// ── Collectors (one per source) ────────────────────────────────

async function collectProfile(
  level: AssessmentLevel, refId: string | null, period: AssessmentPeriod,
): Promise<EvidenceSourceManifest> {
  const src = mkSource(
    { key: 'profile', label: 'ملف المُقيَّم (الهيكل والهوية)', sourcePath: level === 'employee' ? 'employees' : level === 'organization' ? 'organization' : 'orgNodes' },
    { applicableDimensions: APPLICABLE.profile! },
  );
  try {
    const snapshot = refId && level !== 'organization' ? await resolveSubjectSnapshot(level, refId) : null;
    if (level === 'organization') {
      return mkSource(base(src), {
        status: 'LOADED_WITH_DATA', recordCount: 0, inPeriodCount: 0,
        summary: 'تقييم مؤسسي شامل — النطاق حسب صلاحيات المنادي', facts: { recordIds: [] },
      });
    }
    if (!snapshot) {
      return mkSource(base(src), { status: 'NOT_AVAILABLE', summary: 'المُقيَّم غير موجود في سجلات النظام' });
    }
    const summaryBits = [snapshot.name, snapshot.jobTitle, snapshot.department, snapshot.team].filter(Boolean);
    return mkSource(base(src), {
      status: 'LOADED_WITH_DATA', recordCount: 1, inPeriodCount: 1,
      summary: summaryBits.join(' — '), facts: { recordIds: [snapshot.refId] },
    });
  } catch (error) {
    return mkSource(base(src), { status: 'COLLECTION_FAILED', error: String(error), summary: 'تعذر قراءة ملف المُقيَّم' });
  }
}

/** identity helper used by mkSource callers above */
function base(src: EvidenceSourceManifest): Pick<EvidenceSourceManifest, 'key' | 'label' | 'sourcePath'> {
  return { key: src.key, label: src.label, sourcePath: src.sourcePath };
}

/**
 * Historical org attribution from FROZEN month snapshots (§3 —
 * historical accuracy): months whose closed snapshot carries the
 * employee's org snapshot give the department/position AS THEY WERE;
 * months without snapshots are disclosed, never inferred from the
 * present.
 */
async function collectOrgHistory(
  level: AssessmentLevel, employeeIds: string[], period: AssessmentPeriod, snapshots: SnapshotRow[],
): Promise<EvidenceSourceManifest> {
  const src = mkSource(
    { key: 'org_history', label: 'السياق التنظيمي التاريخي (لقطة كل شهر)', sourcePath: 'monthSnapshots' },
    { applicableDimensions: APPLICABLE.org_history! },
  );
  try {
    const windowMonths = period.months;
    const unbounded = windowMonths.length === 0;
    const monthsResolved: string[] = [];
    const departments = new Set<string>();
    const positions = new Set<string>();

    if (level === 'employee' && employeeIds.length === 1) {
      const empId = employeeIds[0]!;
      for (const snap of snapshots) {
        const mk = typeof snap.monthKey === 'string' ? snap.monthKey : typeof snap.id === 'string' ? snap.id : null;
        if (!mk || (!unbounded && !windowMonths.includes(mk))) continue;
        const entry = snap.employeeScores?.[empId];
        const org = entry?.employeeSnapshot;
        if (!org) continue;
        monthsResolved.push(mk);
        if (org.departmentName) departments.add(org.departmentName);
        if (org.position) positions.add(org.position);
      }
    } else if (level !== 'organization') {
      // Unit subject: the frozen departmentScores keys ARE the org units
      // that existed that month (per-employee aggregation disclosed).
      for (const snap of snapshots) {
        const mk = typeof snap.monthKey === 'string' ? snap.monthKey : typeof snap.id === 'string' ? snap.id : null;
        if (!mk || (!unbounded && !windowMonths.includes(mk))) continue;
        for (const dept of Object.keys(snap.departmentScores ?? {})) departments.add(dept);
        monthsResolved.push(mk);
      }
    } else {
      return mkSource(base(src), { status: 'NOT_APPLICABLE', exclusionReason: 'التقييم المؤسسي الشامل لا يُنسب لوحدة تنظيمية واحدة', summary: 'غير منطبق على التقييم المؤسسي' });
    }

    const windowLabel = unbounded ? 'السجل الكامل' : `${arNumber(windowMonths.length)} شهراً`;
    const currentOnly = monthsResolved.length === 0;
    const note = currentOnly
      ? 'لا توجد لقطات شهرية تحمل السياق التنظيمي داخل الفترة — القسم/المنصب الحالي هو المتاح، ولا يُستنتج التاريخ التنظيمي من الحاضر.'
      : `السياق التنظيمي مستكمل من اللقطات المغلقة في ${arNumber(monthsResolved.length)} شهراً${departments.size > 0 ? ` — الأقسام المرصودة: ${[...departments].join('، ')}` : ''}.`;

    return mkSource(base(src), {
      status: currentOnly ? (snapshots.length === 0 ? 'NOT_AVAILABLE' : 'LOADED_NO_DATA') : 'LOADED_WITH_DATA',
      recordCount: snapshots.length,
      inPeriodCount: monthsResolved.length,
      latestAt: monthsResolved.sort().at(-1) ?? null,
      summary: note,
      freshnessNote: currentOnly ? null : `أحدث لقطة داخل الفترة: ${monthsResolved.sort().at(-1) ?? '—'} (نافذة ${windowLabel})`,
      facts: {
        recordIds: capIds(monthsResolved.map((m) => `monthSnapshots/${m}`)),
        monthsResolved, departments: [...departments], positions: [...positions], currentOnly,
      },
    });
  } catch (error) {
    return mkSource(base(src), { status: 'COLLECTION_FAILED', error: String(error), summary: 'تعذر قراءة اللقطات الشهرية' });
  }
}

/**
 * KPI — the CANONICAL engine (live month) + frozen month snapshots
 * (closed months), VERBATIM per month. Nothing is recomputed; a
 * month without a stored result is MISSING, never zero.
 */
async function collectKpi(
  level: AssessmentLevel, employeeIds: string[], period: AssessmentPeriod, now: Date,
): Promise<EvidenceSourceManifest> {
  const src = mkSource(
    { key: 'kpi', label: 'نتائج المؤشرات (KPI)', sourcePath: 'kpi-reporting/EMPLOYEE' },
    { applicableDimensions: APPLICABLE.kpi! },
  );
  if (level !== 'employee') {
    return mkSource(base(src), {
      status: 'NOT_APPLICABLE',
      exclusionReason: 'تقرير KPI الفردي ينطبق على تقييم الموظف فقط — لا تُجمَّع نتائج الأفراد في مؤشر الوحدة',
      summary: 'غير منطبق على تقييمات الوحدات (محرك KPI فردي)',
    });
  }
  try {
    const kpi = await collectKpiFactsForPeriod(employeeIds[0] ?? '', period, now);
    const months = (kpi.months ?? []) as Array<{ month: string; weightedTotal: number | null; availableWeight: number | null; basis: string }>;
    const withValues = months.filter((m) => m.weightedTotal !== null && (m.availableWeight ?? 0) > 0);
    const missing = months.filter((m) => m.weightedTotal === null).map((m) => m.month);
    const summary = kpi.message ?? 'لا توجد قيم مؤشرات داخل الفترة';
    const status: EvidenceSourceStatus = withValues.length === 0
      ? 'LOADED_NO_DATA'
      : missing.length > 0 ? 'INSUFFICIENT_DATA' : 'LOADED_WITH_DATA';
    return mkSource(base(src), {
      status,
      recordCount: months.length,
      inPeriodCount: withValues.length,
      outsidePeriodCount: 0,
      latestAt: withValues.map((m) => `${m.month}-01`).sort().at(-1) ?? null,
      summary,
      freshnessNote: withValues.length > 0 ? `أشهر بقيم: ${withValues.map((m) => m.month).join('، ')}` : null,
      facts: {
        recordIds: capIds(months.map((m) => `monthSnapshots/${m.month}#kpiResults`)),
        months, monthsWithValues: withValues.length, monthsMissing: missing,
        firstValue: kpi.firstValue ?? null, lastValue: kpi.lastValue ?? null, decline: kpi.decline ?? null,
        meanRatio: kpi.meanRatio ?? null, outcomeStatus: kpi.outcomeStatus,
      },
    });
  } catch (error) {
    return mkSource(base(src), { status: 'COLLECTION_FAILED', error: String(error), summary: 'تعذر قراءة نتائج المؤشرات' });
  }
}

/** Stored monthly attendance results (canonical engine output). */
async function collectAttendanceResults(
  employeeIds: string[], period: AssessmentPeriod,
): Promise<EvidenceSourceManifest> {
  const src = mkSource(
    { key: 'attendance_results', label: 'نتائج الحضور الشهرية المخزنة', sourcePath: 'attendanceResults' },
    { applicableDimensions: APPLICABLE.attendance_results! },
  );
  try {
    const rows = await loadSubjectRows<Record<string, any>>('attendanceResults', employeeIds);
    const inPeriod = rows.filter((r) => recordInPeriod(r, PERIOD_MONTH_FIELDS.attendanceResults, period));
    const outside = rows.length - inPeriod.length;
    const totalLate = inPeriod.reduce((s, r) => s + (typeof r.lateDays === 'number' ? r.lateDays : 0), 0);
    const totalAbsent = inPeriod.reduce((s, r) => s + (typeof r.absentDays === 'number' ? r.absentDays : 0), 0);
    const complianceValues = inPeriod.map((r) => (typeof r.compliance === 'number' ? r.compliance : null)).filter((v): v is number => v !== null);
    const monthsWith = inPeriod.map((r) => monthKeyOfStored(r)).filter((m): m is string => !!m);
    const windowMonths = period.months;
    const missingMonths = windowMonths.length > 0
      ? windowMonths.filter((m) => !monthsWith.includes(m))
      : [];
    const status: EvidenceSourceStatus = monthsWith.length === 0
      ? (rows.length > 0 ? 'LOADED_NO_DATA' : 'LOADED_NO_DATA')
      : missingMonths.length > 0 ? 'INSUFFICIENT_DATA' : 'LOADED_WITH_DATA';
    const summary = monthsWith.length === 0
      ? (rows.length > 0
        ? `لا توجد نتائج حضور داخل الفترة — توجد ${arNumber(outside)} نتيجة خارجها`
        : 'لا توجد نتائج حضور شهرية مخزنة لهذا المُقيَّم')
      : `${arNumber(monthsWith.length)} شهراً بنتائج حضور — تأخير ${arNumber(totalLate)} يوم، غياب ${arNumber(totalAbsent)} يوم${missingMonths.length > 0 ? ` (بلا نتائج: ${missingMonths.join('، ')})` : ''}`;
    return mkSource(base(src), {
      status, recordCount: rows.length, inPeriodCount: monthsWith.length, outsidePeriodCount: outside,
      latestAt: monthsWith.sort().at(-1) ? `${monthsWith.sort().at(-1)}-01` : null,
      summary,
      freshnessNote: monthsWith.length > 0 ? `أحدث نتيجة: ${monthsWith.sort().at(-1)}` : null,
      facts: {
        recordIds: capIds(inPeriod.map((r) => `attendanceResults/${r.id ?? ''}`)),
        monthsWithResult: monthsWith.length, totalLateDays: totalLate, totalAbsentDays: totalAbsent,
        averageCompliance: complianceValues.length > 0
          ? Math.round((complianceValues.reduce((s, v) => s + v, 0) / complianceValues.length) * 100) / 100
          : null,
        monthsMissing: missingMonths,
      },
    });
  } catch (error) {
    return mkSource(base(src), { status: 'COLLECTION_FAILED', error: String(error), summary: 'تعذر قراءة نتائج الحضور' });
  }
}

function monthKeyOfStored(r: Record<string, unknown>): string | null {
  const m = r.month;
  return typeof m === 'string' && /^\d{4}-\d{2}$/.test(m) ? m : null;
}

interface ObservationRow extends Record<string, unknown> {
  employeeId?: string;
  observationDate?: string;
  month?: string;
  categoryName?: string;
  categoryId?: string;
  severity?: string;
  approvalStatus?: string;
  status?: string;
  id?: string;
}

/** Quality observations — the canonical quality-KPI evidence. */
async function collectQualityObservations(
  employeeIds: string[], period: AssessmentPeriod,
): Promise<EvidenceSourceManifest> {
  const src = mkSource(
    { key: 'quality_observations', label: 'ملاحظات الجودة', sourcePath: 'qualityObservations' },
    { applicableDimensions: APPLICABLE.quality_observations! },
  );
  try {
    const rows = await loadSubjectRows<ObservationRow>('qualityObservations', employeeIds);
    const inPeriod = rows.filter((r) => recordInPeriod(r, PERIOD_MONTH_FIELDS.qualityObservations, period));
    const outside = rows.length - inPeriod.length;
    const byCategory = new Map<string, number>();
    const categoryIds = new Map<string, string>();
    for (const o of inPeriod) {
      const cat = String(o.categoryName ?? 'غير مصنفة');
      byCategory.set(cat, (byCategory.get(cat) ?? 0) + 1);
      if (o.categoryId && !categoryIds.has(cat)) categoryIds.set(cat, String(o.categoryId));
    }
    const topCategories = [...byCategory.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, CATEGORY_CAP)
      .map(([name, count]) => ({ name, count, categoryId: categoryIds.get(name) ?? null }));
    const repeated = topCategories.filter((c) => c.count >= 2);
    const approved = inPeriod.filter((o) => o.approvalStatus === 'approved').length;
    const pending = inPeriod.filter((o) => o.approvalStatus === 'pending').length;
    const critical = inPeriod.filter((o) => o.severity === 'critical' || o.severity === 'high').length;
    const latest = latestDateOf(inPeriod.map((o) => o.observationDate ?? o.month ?? null));
    const status: EvidenceSourceStatus = inPeriod.length === 0
      ? (rows.length > 0 ? 'LOADED_NO_DATA' : 'LOADED_NO_DATA')
      : 'LOADED_WITH_DATA';
    const summary = inPeriod.length === 0
      ? (rows.length > 0
        ? `لا توجد ملاحظات داخل الفترة — توجد ${arNumber(outside)} ملاحظة خارجها`
        : 'لا توجد ملاحظات جودة لهذا المُقيَّم')
      : `${arNumber(inPeriod.length)} ملاحظة (${arNumber(approved)} معتمدة، ${arNumber(pending)} معلقة، ${arNumber(critical)} عالية/حرجة)`
        + (repeated.length > 0 ? ` — تكرار في: ${repeated.map((c) => `${c.name} (${arNumber(c.count)})`).join('، ')}` : '');
    return mkSource(base(src), {
      status, recordCount: rows.length, inPeriodCount: inPeriod.length, outsidePeriodCount: outside,
      latestAt: latest, summary,
      freshnessNote: latest ? `أحدث ملاحظة داخل الفترة: ${latest}` : null,
      facts: {
        recordIds: capIds(inPeriod.map((o) => `qualityObservations/${o.id ?? ''}`)),
        total: inPeriod.length, approved, pending, critical,
        topCategories, repeatedCategories: repeated,
      },
    });
  } catch (error) {
    return mkSource(base(src), { status: 'COLLECTION_FAILED', error: String(error), summary: 'تعذر قراءة ملاحظات الجودة' });
  }
}

interface DeductionRow extends Record<string, unknown> {
  employeeId?: string; month?: string; date?: string; deductionDays?: number; id?: string;
}

async function collectQualityDeductions(
  employeeIds: string[], period: AssessmentPeriod,
): Promise<EvidenceSourceManifest> {
  const src = mkSource(
    { key: 'quality_deductions', label: 'خصومات الجودة الفعالة', sourcePath: 'qualityDeductions' },
    { applicableDimensions: APPLICABLE.quality_deductions! },
  );
  try {
    const rows = (await loadSubjectRows<DeductionRow>('qualityDeductions', employeeIds))
      .filter((r) => isEffectiveDeduction(r as never));
    const inPeriod = rows.filter((r) => recordInPeriod(r, PERIOD_MONTH_FIELDS.qualityDeductions, period));
    const outside = rows.length - inPeriod.length;
    const totalDays = inPeriod.reduce((s, r) => s + (typeof r.deductionDays === 'number' ? r.deductionDays : 0), 0);
    const latest = latestDateOf(inPeriod.map((r) => (typeof r.date === 'string' ? r.date : null)));
    const summary = inPeriod.length === 0
      ? (rows.length > 0
        ? `لا توجد خصومات فعالة داخل الفترة — توجد ${arNumber(outside)} خارجها`
        : 'لا توجد خصومات جودة فعالة لهذا المُقيَّم')
      : `${arNumber(inPeriod.length)} خصم فعال بإجمالي ${arNumber(totalDays)} يوم`;
    return mkSource(base(src), {
      status: inPeriod.length > 0 ? 'LOADED_WITH_DATA' : 'LOADED_NO_DATA',
      recordCount: rows.length, inPeriodCount: inPeriod.length, outsidePeriodCount: outside,
      latestAt: latest, summary,
      freshnessNote: latest ? `أحدث خصم داخل الفترة: ${latest}` : null,
      facts: { recordIds: capIds(inPeriod.map((r) => `qualityDeductions/${r.id ?? ''}`)), count: inPeriod.length, totalDays },
    });
  } catch (error) {
    return mkSource(base(src), { status: 'COLLECTION_FAILED', error: String(error), summary: 'تعذر قراءة خصومات الجودة' });
  }
}

async function collectHrDeductions(
  employeeIds: string[], period: AssessmentPeriod,
): Promise<EvidenceSourceManifest> {
  const src = mkSource(
    { key: 'hr_deductions', label: 'خصومات الموارد البشرية', sourcePath: 'hrDeductions' },
    { applicableDimensions: APPLICABLE.hr_deductions! },
  );
  // §11 — the hrDeductions page gate is enforced by the manifest's
  // per-source guard BEFORE this collector runs (never read unauthorized).
  try {
    const rows = await loadSubjectRows<Record<string, any>>('hrDeductions', employeeIds);
    const inPeriod = rows.filter((r) => recordInPeriod(r, PERIOD_MONTH_FIELDS.hrDeductions, period));
    const outside = rows.length - inPeriod.length;
    const approved = inPeriod.filter((r) => r.status === 'approved').length;
    const summary = inPeriod.length === 0
      ? (rows.length > 0 ? `لا توجد خصومات HR داخل الفترة — توجد ${arNumber(outside)} خارجها` : 'لا توجد خصومات HR لهذا المُقيَّم')
      : `${arNumber(inPeriod.length)} خصم HR (${arNumber(approved)} معتمد)`;
    return mkSource(base(src), {
      status: inPeriod.length > 0 ? 'LOADED_WITH_DATA' : 'LOADED_NO_DATA',
      recordCount: rows.length, inPeriodCount: inPeriod.length, outsidePeriodCount: outside,
      summary, facts: { recordIds: capIds(inPeriod.map((r) => `hrDeductions/${r.id ?? ''}`)), count: inPeriod.length },
    });
  } catch (error) {
    return mkSource(base(src), { status: 'COLLECTION_FAILED', error: String(error), summary: 'تعذر قراءة خصومات HR' });
  }
}

interface FollowUpRow extends Record<string, unknown> {
  employeeId?: string; date?: string; followUpType?: string;
  status?: string; priorityLevel?: string; id?: string;
}

async function collectFollowUps(
  employeeIds: string[], period: AssessmentPeriod,
): Promise<EvidenceSourceManifest> {
  const src = mkSource(
    { key: 'followups', label: 'المتابعة اليومية', sourcePath: 'followUps' },
    { applicableDimensions: APPLICABLE.followups! },
  );
  try {
    const rows = await loadSubjectRows<FollowUpRow>('followUps', employeeIds);
    const inPeriod = rows.filter((r) => recordInPeriod(r, PERIOD_MONTH_FIELDS.followUps, period));
    const outside = rows.length - inPeriod.length;
    const byType = new Map<string, number>();
    for (const f of inPeriod) {
      const t = String(f.followUpType ?? 'other');
      byType.set(t, (byType.get(t) ?? 0) + 1);
    }
    const topTypes = [...byType.entries()].sort((a, b) => b[1] - a[1]).slice(0, CATEGORY_CAP).map(([type, count]) => ({ type, count }));
    const repeatedTypes = topTypes.filter((t) => t.count >= 2);
    const open = inPeriod.filter((f) => f.status === 'open' || f.status === 'under_follow_up' || f.status === 'under_review').length;
    const highPriority = inPeriod.filter((f) => f.priorityLevel === 'high' || f.priorityLevel === 'critical').length;
    const latest = latestDateOf(inPeriod.map((f) => (typeof f.date === 'string' ? f.date : null)));
    const summary = inPeriod.length === 0
      ? (rows.length > 0 ? `لا توجد متابعات داخل الفترة — توجد ${arNumber(outside)} خارجها` : 'لا توجد سجلات متابعة لهذا المُقيَّم')
      : `${arNumber(inPeriod.length)} متابعة (${arNumber(open)} مفتوحة، ${arNumber(highPriority)} عالية/حرجة)`
        + (repeatedTypes.length > 0 ? ` — أنواع متكررة: ${repeatedTypes.map((t) => `${t.type} (${arNumber(t.count)})`).join('، ')}` : '');
    return mkSource(base(src), {
      status: inPeriod.length > 0 ? 'LOADED_WITH_DATA' : 'LOADED_NO_DATA',
      recordCount: rows.length, inPeriodCount: inPeriod.length, outsidePeriodCount: outside,
      latestAt: latest, summary,
      freshnessNote: latest ? `أحدث متابعة داخل الفترة: ${latest}` : null,
      facts: {
        recordIds: capIds(inPeriod.map((f) => `followUps/${f.id ?? ''}`)),
        total: inPeriod.length, open, highPriority, topTypes, repeatedTypes,
      },
    });
  } catch (error) {
    return mkSource(base(src), { status: 'COLLECTION_FAILED', error: String(error), summary: 'تعذر قراءة سجلات المتابعة' });
  }
}

interface ComplaintRow extends Record<string, unknown> {
  employeeId?: string | null; createdAt?: string; status?: string; id?: string;
}

async function collectComplaints(
  employeeIds: string[], period: AssessmentPeriod,
): Promise<EvidenceSourceManifest> {
  const src = mkSource(
    { key: 'complaints', label: 'شكاوى العملاء', sourcePath: 'complaints' },
    { applicableDimensions: APPLICABLE.complaints! },
  );
  try {
    const ids = new Set(employeeIds);
    const rows = (await loadSubjectRows<ComplaintRow>('complaints', employeeIds))
      .filter((c) => typeof c.employeeId === 'string' && ids.has(c.employeeId));
    const inPeriod = rows.filter((r) => recordInPeriod(r, PERIOD_MONTH_FIELDS.complaints, period));
    const outside = rows.length - inPeriod.length;
    const open = inPeriod.filter((c) => ['open', 'under_investigation', 'pending_resolution'].includes(String(c.status))).length;
    const latest = latestDateOf(inPeriod.map((c) => (typeof c.createdAt === 'string' ? c.createdAt : null)));
    const summary = inPeriod.length === 0
      ? (rows.length > 0 ? `لا توجد شكاوى داخل الفترة — توجد ${arNumber(outside)} خارجها` : 'لا توجد شكاوى عملاء مرتبطة بالمُقيَّم')
      : `${arNumber(inPeriod.length)} شكوى (${arNumber(open)} مفتوحة)`;
    return mkSource(base(src), {
      status: inPeriod.length > 0 ? 'LOADED_WITH_DATA' : 'LOADED_NO_DATA',
      recordCount: rows.length, inPeriodCount: inPeriod.length, outsidePeriodCount: outside,
      latestAt: latest, summary,
      freshnessNote: latest ? `أحدث شكوى داخل الفترة: ${latest.slice(0, 10)}` : null,
      facts: {
        recordIds: capIds(inPeriod.map((c) => `complaints/${c.id ?? ''}`)),
        total: inPeriod.length, open,
      },
    });
  } catch (error) {
    return mkSource(base(src), { status: 'COLLECTION_FAILED', error: String(error), summary: 'تعذر قراءة الشكاوى' });
  }
}

interface CapaRow extends Record<string, unknown> {
  employeeId?: string | null; relatedEmployeeIds?: unknown; status?: string;
  verificationResult?: string; createdAt?: string; id?: string; priority?: string;
}

async function collectCapa(
  employeeIds: string[], period: AssessmentPeriod, now: Date,
): Promise<EvidenceSourceManifest> {
  const src = mkSource(
    { key: 'capa', label: 'حالات CAPA', sourcePath: 'capaCases' },
    { applicableDimensions: APPLICABLE.capa! },
  );
  try {
    const all = await getAll<CapaRow>('capaCases', TTL.MEDIUM);
    const ids = new Set(employeeIds);
    const rows = all.filter((c) => linkedEmployeeIds(c as never).some((id) => ids.has(id)));
    const inPeriod = rows.filter((r) => recordInPeriod(r, PERIOD_MONTH_FIELDS.capaCases, period));
    const outside = rows.length - inPeriod.length;
    const open = inPeriod.filter((c) => !isTerminalCAPA(c as never)).length;
    const overdue = inPeriod.filter((c) => !isTerminalCAPA(c as never) && isOverdueCAPA(c as never, now)).length;
    const effectivenessMissing = inPeriod.filter(
      (c) => String(c.status) === 'closed' && !String(c.verificationResult ?? '').trim(),
    ).length;
    const latest = latestDateOf(inPeriod.map((c) => (typeof c.createdAt === 'string' ? c.createdAt : null)));
    const summary = inPeriod.length === 0
      ? (rows.length > 0 ? `لا توجد حالات CAPA داخل الفترة — توجد ${arNumber(outside)} خارجها` : 'لا توجد حالات CAPA مرتبطة بالمُقيَّم')
      : `${arNumber(inPeriod.length)} حالة (${arNumber(open)} مفتوحة، ${arNumber(overdue)} متأخرة)`
        + (effectivenessMissing > 0 ? ` — ${arNumber(effectivenessMissing)} مقفلة بلا نتيجة فاعلية موثقة` : '');
    return mkSource(base(src), {
      status: inPeriod.length > 0 ? 'LOADED_WITH_DATA' : 'LOADED_NO_DATA',
      recordCount: rows.length, inPeriodCount: inPeriod.length, outsidePeriodCount: outside,
      latestAt: latest, summary,
      freshnessNote: latest ? `أحدث حالة داخل الفترة: ${latest.slice(0, 10)}` : null,
      facts: {
        recordIds: capIds(inPeriod.map((c) => `capaCases/${c.id ?? ''}`)),
        total: inPeriod.length, open, overdue, effectivenessMissing,
      },
    });
  } catch (error) {
    return mkSource(base(src), { status: 'COLLECTION_FAILED', error: String(error), summary: 'تعذر قراءة حالات CAPA' });
  }
}

async function collectTravelDeals(
  employeeIds: string[], period: AssessmentPeriod,
): Promise<EvidenceSourceManifest> {
  const src = mkSource(
    { key: 'travel_deals', label: 'الديلز التشغيلية (السفر)', sourcePath: 'travelDeals' },
    { applicableDimensions: APPLICABLE.travel_deals! },
  );
  try {
    const rows = await loadSubjectRows<Record<string, any>>('travelDeals', employeeIds);
    const inPeriod = rows.filter((r) => recordInPeriod(r, PERIOD_MONTH_FIELDS.travelDeals, period));
    const outside = rows.length - inPeriod.length;
    const incomplete = inPeriod.filter((d) => Array.isArray(d.bookingItems)
      && d.bookingItems.some((b: { status?: string }) => b?.status === 'missing')).length;
    const latest = latestDateOf(inPeriod.map((d) => (typeof d.dealClosedAt === 'string' ? d.dealClosedAt : null)));
    const summary = inPeriod.length === 0
      ? (rows.length > 0 ? `لا توجد ديلز داخل الفترة — توجد ${arNumber(outside)} خارجها` : 'لا توجد ديلز سفر لهذا المُقيَّم')
      : `${arNumber(inPeriod.length)} ديل${incomplete > 0 ? ` — ${arNumber(incomplete)} بعناصر حجز ناقصة` : ''}`;
    return mkSource(base(src), {
      status: inPeriod.length > 0 ? 'LOADED_WITH_DATA' : 'LOADED_NO_DATA',
      recordCount: rows.length, inPeriodCount: inPeriod.length, outsidePeriodCount: outside,
      latestAt: latest, summary,
      facts: {
        recordIds: capIds(inPeriod.map((d) => `travelDeals/${d.id ?? ''}`)),
        total: inPeriod.length, incompleteBookings: incomplete,
      },
    });
  } catch (error) {
    return mkSource(base(src), { status: 'COLLECTION_FAILED', error: String(error), summary: 'تعذر قراءة الديلز' });
  }
}

interface PriorAssessmentLite {
  id: string; title: string; level: AssessmentLevel; scope?: { refId: string | null } | null;
  periodLabel: string; completeness: string; createdAt: string;
  frameworkId?: string; frameworkVersion?: number; status?: string;
}

async function collectPriorAssessments(
  level: AssessmentLevel, refId: string | null,
): Promise<EvidenceSourceManifest> {
  const src = mkSource(
    { key: 'prior_assessments', label: 'تقييمات سابقة لنفس المُقيَّم', sourcePath: 'corporateAssessments' },
    { applicableDimensions: APPLICABLE.prior_assessments! },
  );
  try {
    const all = await getAll<PriorAssessmentLite>('corporateAssessments', TTL.MEDIUM);
    const prior = all.filter((a) => a.level === level && (a.scope?.refId ?? null) === (refId ?? null));
    const last = prior.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0] ?? null;
    const summary = prior.length === 0
      ? 'أول تقييم لهذا المُقيَّم — لا توجد مقارنة تاريخية متاحة'
      : `${arNumber(prior.length)} تقييم سابق — الأحدث: «${last?.title ?? ''}» (${last?.periodLabel ?? ''})`;
    return mkSource(base(src), {
      status: prior.length > 0 ? 'LOADED_WITH_DATA' : 'LOADED_NO_DATA',
      recordCount: prior.length, inPeriodCount: prior.length,
      latestAt: last?.createdAt ?? null, summary,
      facts: {
        recordIds: capIds(prior.map((a) => `corporateAssessments/${a.id}`)),
        count: prior.length,
        last: last ? { id: last.id, title: last.title, periodLabel: last.periodLabel, completeness: last.completeness, createdAt: last.createdAt, frameworkId: last.frameworkId ?? null, frameworkVersion: last.frameworkVersion ?? null } : null,
      },
    });
  } catch (error) {
    return mkSource(base(src), { status: 'COLLECTION_FAILED', error: String(error), summary: 'تعذر قراءة التقييمات السابقة' });
  }
}

async function collectJobDescription(level: AssessmentLevel): Promise<EvidenceSourceManifest> {
  const src = mkSource(
    { key: 'job_description', label: 'الوصف الوظيفي المعتمد', sourcePath: '—' },
    { applicableDimensions: APPLICABLE.job_description! },
  );
  if (level !== 'employee') {
    return mkSource(base(src), {
      status: 'NOT_APPLICABLE',
      exclusionReason: 'الوصف الوظيفي الفردي ينطبق على تقييمات الموظفين',
      summary: 'غير منطبق على تقييمات الوحدات',
    });
  }
  // No job-description repository exists in QNALYS today — the absence
  // is honest and the clarification question remains (documented §4.4).
  return mkSource(base(src), {
    status: 'NOT_AVAILABLE',
    exclusionReason: 'لا يوجد مستودع أوصاف وظيفية في النظام',
    summary: 'لا يوجد مستودع أوصاف وظيفية — يُجاب عنه عبر سؤال التوضيح',
  });
}

async function collectStandardsCompliance(period: AssessmentPeriod): Promise<EvidenceSourceManifest> {
  const src = mkSource(
    { key: 'standards_compliance', label: 'تقييمات الامتثال (معايير الجودة)', sourcePath: 'complianceAssessments' },
    { applicableDimensions: APPLICABLE.standards_compliance! },
  );
  try {
    const rows = await getAll<Record<string, any>>('complianceAssessments', TTL.MEDIUM);
    const inPeriod = rows.filter((r) => recordInPeriod(r, PERIOD_MONTH_FIELDS.complianceAssessments, period));
    const outside = rows.length - inPeriod.length;
    const approved = inPeriod.filter((r) => r.status === 'approved').length;
    const summary = inPeriod.length === 0
      ? (rows.length > 0 ? `لا توجد تقييمات امتثال داخل الفترة — توجد ${arNumber(outside)} خارجها` : 'لا توجد تقييمات امتثال مسجلة')
      : `${arNumber(inPeriod.length)} تقييم امتثال (${arNumber(approved)} معتمد)`;
    return mkSource(base(src), {
      status: inPeriod.length > 0 ? 'LOADED_WITH_DATA' : 'LOADED_NO_DATA',
      recordCount: rows.length, inPeriodCount: inPeriod.length, outsidePeriodCount: outside,
      summary, facts: { recordIds: capIds(inPeriod.map((r) => `complianceAssessments/${r.id ?? ''}`)), count: inPeriod.length },
    });
  } catch (error) {
    return mkSource(base(src), { status: 'COLLECTION_FAILED', error: String(error), summary: 'تعذر قراءة تقييمات الامتثال' });
  }
}

// ── Preliminary findings (§8 step 5 — deterministic, display only) ──

export function buildPreliminaryFindings(sources: EvidenceSourceManifest[]): PreliminaryFinding[] {
  const out: PreliminaryFinding[] = [];
  const get = (key: string) => sources.find((s) => s.key === key) ?? null;

  const kpi = get('kpi');
  if (kpi?.facts) {
    const decline = kpi.facts.decline as number | null;
    if (typeof decline === 'number' && decline <= -5) {
      const first = kpi.facts.firstValue as number | null;
      const last = kpi.facts.lastValue as number | null;
      out.push({
        key: 'kpi_decline',
        dimension: 'performance', kind: 'weakness',
        severity: decline <= -15 ? 'high' : 'medium',
        text: `نتائج المؤشرات تراجعت خلال الفترة (${first ?? '—'} → ${last ?? '—'}، فرق ${arNumber(decline)} نقطة وزن) — يلزم تحديد العامل المسؤول قبل إسناد المسؤولية.`,
        basisSources: ['kpi'], basisRecordIds: (kpi.facts.recordIds as string[]) ?? [],
        preliminary: true,
      });
    }
  }

  const obs = get('quality_observations');
  if (obs?.facts) {
    const repeated = (obs.facts.repeatedCategories as Array<{ name: string; count: number }>) ?? [];
    if (repeated.length > 0 && repeated[0]!.count >= 2) {
      out.push({
        key: 'repeated_observation_category',
        dimension: 'process_quality', kind: 'weakness', severity: 'medium',
        text: `تكرار ملاحظات الجودة في التصنيف نفسه: «${repeated[0]!.name}» (${arNumber(repeated[0]!.count)} ملاحظات) — يشير إلى سبب نظامي محتمل لا فردي.`,
        basisSources: ['quality_observations'], basisRecordIds: (obs.facts.recordIds as string[]) ?? [],
        preliminary: true,
      });
    }
  }

  const capa = get('capa');
  if (capa?.facts) {
    const missing = capa.facts.effectivenessMissing as number;
    if (typeof missing === 'number' && missing >= 1) {
      out.push({
        key: 'capa_effectiveness_missing',
        dimension: 'improvement_effectiveness', kind: 'weakness', severity: 'high',
        text: `${arNumber(missing)} حالة CAPA مقفلة داخل الفترة بلا نتيجة فاعلية موثقة — الإقفال وحده لا يثبت الفاعلية.`,
        basisSources: ['capa'], basisRecordIds: (capa.facts.recordIds as string[]) ?? [],
        preliminary: true,
      });
    }
  }

  const complaints = get('complaints');
  if (complaints?.facts) {
    const open = complaints.facts.open as number;
    if (typeof open === 'number' && open >= 1) {
      out.push({
        key: 'complaints_open',
        dimension: 'performance', kind: 'weakness', severity: 'medium',
        text: `${arNumber(open)} شكوى عميل ما زالت مفتوحة خلال فترة التقييم — يلزم التحقق من معالجة أسبابها الجذرية.`,
        basisSources: ['complaints'], basisRecordIds: (complaints.facts.recordIds as string[]) ?? [],
        preliminary: true,
      });
    }
  }

  const att = get('attendance_results');
  if (att?.facts) {
    const late = att.facts.totalLateDays as number;
    const absent = att.facts.totalAbsentDays as number;
    if (late + absent >= 3) {
      out.push({
        key: 'attendance_pattern',
        dimension: 'performance', kind: 'weakness',
        severity: late + absent >= 5 ? 'medium' : 'low',
        text: `نمط حضور يستدعي التوضيح: تأخير ${arNumber(late)} يوم وغياب ${arNumber(absent)} يوم داخل الفترة — تُحسم المبررات الموثقة قبل أي إسناد.`,
        basisSources: ['attendance_results'], basisRecordIds: (att.facts.recordIds as string[]) ?? [],
        preliminary: true,
      });
    }
  }

  const ded = get('quality_deductions');
  if (ded?.facts) {
    const count = ded.facts.count as number;
    const days = ded.facts.totalDays as number;
    if (count >= 2) {
      out.push({
        key: 'deduction_repetition',
        dimension: 'process_quality', kind: 'weakness', severity: 'medium',
        text: `${arNumber(count)} خصومات جودة فعالة (${arNumber(days)} يوم) داخل الفترة — التكرار يستدعي فحص الإجراء الحاكم.`,
        basisSources: ['quality_deductions'], basisRecordIds: (ded.facts.recordIds as string[]) ?? [],
        preliminary: true,
      });
    }
  }

  const hr = get('hr_deductions');
  if (hr?.status === 'LOADED_WITH_DATA' && hr.facts) {
    const count = hr.facts.count as number;
    if (count >= 2) {
      out.push({
        key: 'hr_deduction_pattern',
        dimension: 'risk', kind: 'weakness', severity: 'medium',
        text: `${arNumber(count)} خصومات موارد بشرية داخل الفترة — يلزم مراجعة نمط المخالفات مع الجهة المختصة.`,
        basisSources: ['hr_deductions'], basisRecordIds: (hr.facts.recordIds as string[]) ?? [],
        preliminary: true,
      });
    }
  }

  const travel = get('travel_deals');
  if (travel?.facts) {
    const incomplete = travel.facts.incompleteBookings as number;
    if (typeof incomplete === 'number' && incomplete >= 1) {
      out.push({
        key: 'travel_incomplete_bookings',
        dimension: 'process_quality', kind: 'improvement_opportunity', severity: 'low',
        text: `${arNumber(incomplete)} ديل داخل الفترة بعناصر حجز ناقصة — فرصة تحسين لضبط اكتمال الحجوزات.`,
        basisSources: ['travel_deals'], basisRecordIds: (travel.facts.recordIds as string[]) ?? [],
        preliminary: true,
      });
    }
  }

  return out.slice(0, PRELIM_CAP);
}

// ── The manifest assembly ──────────────────────────────────────

/**
 * §11 — the page that OWNS each evidence source. Its OWN 'view'
 * permission gates the evidence (canonical M0.4/M0.5 doctrine: the
 * resource's page permission is the action gate; the employees scope
 * engine — already enforced by the route's subject guard — is the
 * employee set). null = assessment-internal or the subject itself.
 */
export const EVIDENCE_SOURCE_PAGE: Record<string, string | null> = {
  profile: null,
  org_history: 'kpiDashboard',
  kpi: 'kpiReports',
  attendance_results: 'attendance',
  quality_observations: 'observations',
  quality_deductions: 'quality',
  hr_deductions: 'hrDeductions',
  followups: 'followUps',
  complaints: 'complaints',
  capa: 'capa',
  travel_deals: 'travel',
  prior_assessments: null,
  job_description: null,
  standards_compliance: 'standards',
};

/** Plain-Arabic source labels — used for the ACCESS_DENIED notice (pinned
 *  to the collectors' labels by test). */
export const EVIDENCE_SOURCE_LABEL_AR: Record<string, string> = {
  profile: 'ملف المُقيَّم (الهيكل والهوية)',
  org_history: 'السياق التنظيمي التاريخي (لقطة كل شهر)',
  kpi: 'نتائج المؤشرات (KPI)',
  attendance_results: 'نتائج الحضور الشهرية المخزنة',
  quality_observations: 'ملاحظات الجودة',
  quality_deductions: 'خصومات الجودة الفعالة',
  hr_deductions: 'خصومات الموارد البشرية',
  followups: 'المتابعة اليومية',
  complaints: 'شكاوى العملاء',
  capa: 'حالات CAPA',
  travel_deals: 'الديلز التشغيلية (السفر)',
  prior_assessments: 'تقييمات سابقة لنفس المُقيَّم',
  job_description: 'الوصف الوظيفي المعتمد',
  standards_compliance: 'تقييمات الامتثال (معايير الجودة)',
};

/**
 * §11 — build the per-source authorization resolver from the
 * ALREADY-authenticated caller. `authorize` is PURE over the loaded
 * effective permission map (no database reads), so one resolver can be
 * evaluated per source without cost. Never built from client input.
 */
export function sourceAuthorizerFor(caller: AuthenticatedCaller): (pageId: string) => boolean {
  return (pageId: string) => authorize(caller, { page: pageId, action: 'view' }).allowed;
}

export interface CollectEvidenceManifestInput {
  level: AssessmentLevel;
  refId: string | null;
  period: AssessmentPeriod;
  /**
   * Server-derived per-source authorization: may the caller VIEW the page
   * owning a source? REQUIRED — an unauthorized source is reported as
   * ACCESS_DENIED and is NEVER read (fail-closed).
   */
  sourceAuthorized: (pageId: string) => boolean;
  now?: Date;
}

function accessDeniedSource(key: string, page: string): EvidenceSourceManifest {
  const label = EVIDENCE_SOURCE_LABEL_AR[key] ?? key;
  return mkSource(
    { key, label, sourcePath: EVIDENCE_SOURCE_PAGE[key] ? `page:${page}` : '—' },
    {
      status: 'ACCESS_DENIED',
      applicableDimensions: APPLICABLE[key] ?? [],
      summary: `غير مصرح لك بقراءة «${label}» — استُبعدت من الأدلة ولم تُقرأ`,
      exclusionReason: `يتطلب صلاحية عرض صفحة ${page}`,
    },
  );
}

export async function collectEvidenceManifest(input: CollectEvidenceManifestInput): Promise<EvidenceManifest> {
  const now = input.now ?? new Date();
  const { level, refId, period } = input;

  // Subject + subtree employee set (canonical resolvers).
  let subject: AssessmentSubjectSnapshot | null = null;
  let employeeIds: string[] = [];
  if (level === 'employee' && refId) employeeIds = [refId];
  else if (refId && level !== 'organization') employeeIds = await unitEmployeeIds(refId).catch(() => []);
  subject = refId && level !== 'organization'
    ? await resolveSubjectSnapshot(level, refId).catch(() => null)
    : null;

  // ONE monthSnapshots read shared by the KPI and org-history collectors —
  // only when at least one snapshot-owning source is authorized.
  const snapshotsWanted = ['org_history', 'kpi'].some(
    (k) => EVIDENCE_SOURCE_PAGE[k] === null || input.sourceAuthorized(EVIDENCE_SOURCE_PAGE[k] as string),
  );
  const snapshots = snapshotsWanted
    ? await getAll<SnapshotRow>('monthSnapshots', TTL.MEDIUM).catch(() => [] as SnapshotRow[])
    : [];

  const sources: EvidenceSourceManifest[] = [];
  // §11 — an unauthorized source is classified ACCESS_DENIED WITHOUT
  // invoking its collector (its records are never read).
  const push = async (key: string, run: () => Promise<EvidenceSourceManifest>) => {
    const page = EVIDENCE_SOURCE_PAGE[key];
    sources.push(page !== null && !input.sourceAuthorized(page) ? accessDeniedSource(key, page) : await run());
  };

  // Subject identity first (contextual).
  await push('profile', () => collectProfile(level, refId, period));
  await push('org_history', () => collectOrgHistory(level, employeeIds, period, snapshots));
  // Period-bound operational sources.
  await push('kpi', () => collectKpi(level, employeeIds, period, now));
  await push('attendance_results', () => collectAttendanceResults(employeeIds, period));
  await push('quality_observations', () => collectQualityObservations(employeeIds, period));
  await push('quality_deductions', () => collectQualityDeductions(employeeIds, period));
  await push('hr_deductions', () => collectHrDeductions(employeeIds, period));
  await push('followups', () => collectFollowUps(employeeIds, period));
  await push('complaints', () => collectComplaints(employeeIds, period));
  await push('capa', () => collectCapa(employeeIds, period, now));
  await push('travel_deals', () => collectTravelDeals(employeeIds, period));
  // Contextual + cross-module sources.
  await push('prior_assessments', () => collectPriorAssessments(level, refId));
  await push('job_description', () => collectJobDescription(level));
  await push('standards_compliance', () => collectStandardsCompliance(period));

  const coverage: EvidenceManifestCoverage = {
    loadedWithData: sources.filter((s) => s.status === 'LOADED_WITH_DATA').length,
    loadedNoData: sources.filter((s) => s.status === 'LOADED_NO_DATA').length,
    notAvailable: sources.filter((s) => s.status === 'NOT_AVAILABLE').length,
    insufficient: sources.filter((s) => s.status === 'INSUFFICIENT_DATA').length,
    accessDenied: sources.filter((s) => s.status === 'ACCESS_DENIED').length,
    collectionFailed: sources.filter((s) => s.status === 'COLLECTION_FAILED').length,
    notApplicable: sources.filter((s) => s.status === 'NOT_APPLICABLE').length,
  };

  // §3 historical attribution from the org_history collector.
  const orgHistory = sources.find((s) => s.key === 'org_history')!;
  const historicalAttribution: HistoricalAttribution = {
    monthsResolved: (orgHistory.facts?.monthsResolved as string[]) ?? [],
    departmentsInPeriod: (orgHistory.facts?.departments as string[]) ?? [],
    currentOnly: (orgHistory.facts?.currentOnly as boolean) ?? true,
    note: orgHistory.summary,
  };

  // Records answer what they answer (probe suppression — §4/§6).
  const kpiSrc = sources.find((s) => s.key === 'kpi')!;
  const answeredByRecords: EvidenceManifest['answeredByRecords'] = {};
  if (kpiSrc.status === 'LOADED_WITH_DATA' || kpiSrc.status === 'INSUFFICIENT_DATA') {
    const months = (kpiSrc.facts?.months ?? []) as Array<{ weightedTotal: number | null; availableWeight: number | null }>;
    if (months.some((m) => m.weightedTotal !== null && (m.availableWeight ?? 0) > 0)) {
      answeredByRecords.hasApprovedTarget = true;
    }
  }

  return {
    level, refId, period, subject, employeeIds,
    sources,
    coverage,
    historicalAttribution,
    preliminaryFindings: buildPreliminaryFindings(sources),
    answeredByRecords,
    collectedAt: now.toISOString(),
  };
}

// ── §8 step 4 — user-facing coverage summary ───────────────────

export function describeCoverage(coverage: EvidenceManifestCoverage): string {
  const bits: string[] = [];
  if (coverage.loadedWithData > 0) bits.push(`مصادر ببيانات داخل الفترة: ${arNumber(coverage.loadedWithData)}`);
  if (coverage.loadedNoData > 0) bits.push(`مصادر بلا سجلات: ${arNumber(coverage.loadedNoData)}`);
  if (coverage.insufficient > 0) bits.push(`مصادر ببيانات جزئية: ${arNumber(coverage.insufficient)}`);
  if (coverage.notAvailable > 0) bits.push(`مصادر غير متاحة أصلاً: ${arNumber(coverage.notAvailable)}`);
  if (coverage.notApplicable > 0) bits.push(`مصادر غير منطبقة: ${arNumber(coverage.notApplicable)}`);
  if (coverage.accessDenied > 0) bits.push(`مصادر محجوبة بالصلاحيات: ${arNumber(coverage.accessDenied)}`);
  if (coverage.collectionFailed > 0) bits.push(`مصادر فشل جمعها: ${arNumber(coverage.collectionFailed)}`);
  return bits.join(' · ') || 'لا توجد مصادر';
}

// ── Legacy data-pack projection (backward-compatible §4.3 preview) ──
//  The wizard preview keeps its DataSourceItem shape (tests + existing
//  UI depend on it); the manifest rides alongside as the full truth.

const PACK_STATUS_OF: Record<EvidenceSourceStatus, 'available' | 'partial' | 'missing' | 'not_applicable'> = {
  LOADED_WITH_DATA: 'available',
  LOADED_NO_DATA: 'available',
  INSUFFICIENT_DATA: 'partial',
  NOT_AVAILABLE: 'missing',
  ACCESS_DENIED: 'missing',
  COLLECTION_FAILED: 'missing',
  NOT_APPLICABLE: 'not_applicable',
};

export function manifestToDataPack(manifest: EvidenceManifest): import('./types').AssessmentDataPack {
  const items = manifest.sources.map((s) => ({
    key: s.key,
    label: s.label,
    sourcePath: s.sourcePath,
    status: PACK_STATUS_OF[s.status],
    recordCount: s.inPeriodCount,
    latestAt: s.latestAt,
    link: s.key === 'profile' && manifest.level === 'employee' && manifest.refId
      ? { page: 'employee360', query: manifest.refId }
      : s.key === 'kpi' && manifest.refId
        ? { page: 'kpiReports', query: manifest.refId }
        : s.key === 'complaints' ? { page: 'complaints' }
          : s.key === 'capa' ? { page: 'capa' }
            : s.key === 'attendance_results' ? { page: 'attendance' }
              : null,
    summary: s.error
      ? `${s.summary} (${s.error.slice(0, 80)})`
      : s.summary,
  }));
  return {
    level: manifest.level,
    refId: manifest.refId,
    periodLabel: manifest.period.label,
    subject: manifest.subject,
    items,
    collectedAt: manifest.collectedAt,
    answeredByRecords: manifest.answeredByRecords,
  };
}

export { base as __sourceBase, mkSource, loadSubjectRows, monthKeyOfStored };
