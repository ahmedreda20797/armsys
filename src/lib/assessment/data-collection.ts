// ══════════════════════════════════════════════════════════════
//  Phase 3C — Automated data collection & assessment context (§4).
//
//  After a subject is selected, the system builds the assessment
//  context from AUTHORIZED canonical QNALYS data — the manager never
//  manually collects what the system already knows:
//    • profile: employees record (canonical)
//    • kpi: buildEmployeeKpiReport — the CANONICAL KPI engine, read
//      verbatim (targets = applicable scheme; NO_SCHEME is a fact)
//    • performance: getEmployeePerformance — canonical assembler
//      (attendance / quality / HR monthly summaries)
//    • risk: buildRiskFactors outputs (canonical, read verbatim)
//    • complaints / capa / attendance: source tables with month
//      attribution via RISK_MONTH_FIELDS (the ONE shared rule)
//
//  Rules (§4.2):
//    • missing records are NEVER zero — they are 'missing' items;
//    • only relevant data is collected (subject-linked + period);
//    • every item records its source path and freshness;
//    • failures degrade gracefully — a broken source is a missing
//      item, never a fabricated value or a crashed assessment.
// ══════════════════════════════════════════════════════════════

import { getAll } from '@/lib/db';
import { buildEmployeeKpiReport } from '@/lib/kpi-reporting/employee-report';
import { getEmployeePerformance } from '@/lib/employee-performance';
import { recordInMonth, RISK_MONTH_FIELDS } from '@/lib/risk-intelligence/factors';
import { loadOrgIndex, resolveEmployeeOrgLabels } from '@/lib/reports/employee-org';
import { unitEmployeeIds } from './subjects';
import { currentMonthKey, type AssessmentPeriod } from './period';
import type {
  AssessmentDataPack, AssessmentLevel, DataSourceItem,
} from './types';

const MONTH_KEY = /^\d{4}-\d{2}$/;

/** Subjects linked to a complaint/CAPA row: stored employeeId AND every relatedEmployeeIds entry. */
function linkedEmployeeIds(row: { employeeId?: string | null; relatedEmployeeIds?: string[] }): string[] {
  const ids: string[] = [];
  if (row.employeeId) ids.push(String(row.employeeId));
  for (const r of row.relatedEmployeeIds ?? []) ids.push(String(r));
  return ids;
}

async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    console.error('[assessment/data-collection] source read failed:', error);
    return fallback;
  }
}

/**
 * Canonical scheme-resolution outcomes after which the KPI engine ITSELF
 * states that no KPI applies to this subject/period. They are echoed as
 * the assessment's NOT_MEASURABLE — never re-derived here.
 */
export const KPI_NOT_MEASURABLE_OUTCOMES: ReadonlySet<string> = new Set([
  'NO_SCHEME', 'NOT_ELIGIBLE_PERIOD', 'AMBIGUOUS', 'OVERRIDE_NOT_RESOLVABLE', 'EMPLOYEE_NOT_FOUND',
]);

export interface KpiFacts {
  /** The engine produced an authoritative result (RESOLVED / FROZEN_RESULT). */
  hasResult: boolean;
  /** null ONLY when the source read itself failed — nothing below is meaningful then. */
  outcomeStatus: string | null;
  /** The engine's single display verdict (NO_SCHEME / PENDING / INCOMPLETE / ZERO / AVAILABLE / FINALIZED …). */
  rowStatus: string | null;
  /** The engine's OWN completeness verdict — COMPLETE only when EVERY active component carries a value. */
  overallStatus: 'COMPLETE' | 'INCOMPLETE' | null;
  /** The engine's Arabic explanation of a non-value outcome — shown verbatim. */
  message: string | null;
  schemeTitle: string | null;
  weightedTotal: number | null;
  availableWeight: number | null;
  /** Σ weights of the scheme's active components — what a COMPLETE result is measured against. */
  schemeWeight: number | null;
  monthKey: string;
}

function noKpiFacts(monthKey: string): KpiFacts {
  return {
    hasResult: false, outcomeStatus: null, rowStatus: null, overallStatus: null, message: null,
    schemeTitle: null, weightedTotal: null, availableWeight: null, schemeWeight: null, monthKey,
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Canonical KPI facts for one employee/period — read verbatim from
 * `buildEmployeeKpiReport`. Nothing is recomputed: the totals, the
 * completeness verdict and the non-value explanation are the engine's.
 */
export async function collectKpiFacts(employeeId: string, periodLabel: string): Promise<KpiFacts> {
  const monthKey = MONTH_KEY.test(periodLabel) ? periodLabel : new Date().toISOString().slice(0, 7);
  return safe(async () => {
    const report = await buildEmployeeKpiReport({ employeeId, monthKey });
    const hasResult = report.outcomeStatus === 'RESOLVED' || report.outcomeStatus === 'FROZEN_RESULT';
    const components = report.components ?? [];
    return {
      hasResult,
      outcomeStatus: String(report.outcomeStatus ?? ''),
      rowStatus: report.rowStatus ?? null,
      overallStatus: hasResult ? (report.overallStatus === 'COMPLETE' ? 'COMPLETE' : 'INCOMPLETE') : null,
      message: report.message ?? null,
      schemeTitle: report.scheme?.schemeName ?? null,
      weightedTotal: hasResult ? report.weightedTotal ?? null : null,
      availableWeight: hasResult ? report.availableWeight ?? null : null,
      schemeWeight: hasResult ? round2(components.reduce((sum, c) => sum + (c.weight ?? 0), 0)) : null,
      monthKey,
    };
  }, noKpiFacts(monthKey));
}

/** True when the engine itself reported that no KPI applies to this subject/period. */
export function kpiIsNotMeasurable(kpi: KpiFacts): boolean {
  return kpi.outcomeStatus !== null && KPI_NOT_MEASURABLE_OUTCOMES.has(kpi.outcomeStatus);
}

// ── §3/§4.4 — period-aware KPI facts (multi-month windows) ──────

interface SnapshotKpiRow {
  id?: string;
  monthKey?: string;
  kpiResults?: Record<string, { weightedTotal?: number | null; availableWeight?: number | null; overallStatus?: string | null; schemeName?: string | null; finalizedAt?: string | null } | undefined>;
}

/** One month's KPI slice — each value is the engine's/snapshot's VERBATIM. */
export interface KpiMonthFact {
  month: string;
  weightedTotal: number | null;
  availableWeight: number | null;
  overallStatus: string | null;
  schemeName: string | null;
  /** 'engine' = live engine read · 'frozen' = closed snapshot verbatim. */
  basis: 'engine' | 'frozen';
}

export interface KpiPeriodFacts extends KpiFacts {
  /** per-month slices inside the window (ascending months). */
  months: KpiMonthFact[];
  monthsWithValues: number;
  /** window months with NO stored value — disclosed, never zero-filled. */
  monthsMissing: string[];
  /** mean of per-month weightedTotal/availableWeight over value months. */
  meanRatio: number | null;
  firstValue: number | null;
  lastValue: number | null;
  /** lastValue − firstValue (null unless ≥2 value months). */
  decline: number | null;
}

function emptyPeriodFacts(months: KpiMonthFact[]): KpiPeriodFacts {
  const withValues = months.filter((m) => m.weightedTotal !== null && (m.availableWeight ?? 0) > 0);
  const missing = months.filter((m) => m.weightedTotal === null).map((m) => m.month);
  return {
    hasResult: false, outcomeStatus: null, rowStatus: null, overallStatus: null, message: null,
    schemeTitle: null, weightedTotal: null, availableWeight: null, schemeWeight: null,
    monthKey: months.at(-1)?.month ?? '',
    months, monthsWithValues: withValues.length, monthsMissing: missing,
    meanRatio: null, firstValue: null, lastValue: null, decline: null,
  };
}

/**
 * Canonical KPI facts across the EXPLICIT assessment period:
 *   • single-month period → the engine read verbatim (identical to
 *     collectKpiFacts — the historical single-month behavior);
 *   • multi-month → frozen snapshot values per closed month VERBATIM
 *     plus the live engine for the current month; months without a
 *     stored result are MISSING (disclosed), never recomputed, never
 *     zero-filled. The aggregate ratio is the MEAN of the per-month
 *     engine ratios — no renormalization onto a different weight base.
 */
export async function collectKpiFactsForPeriod(
  employeeId: string,
  period: AssessmentPeriod,
  now: Date = new Date(),
): Promise<KpiPeriodFacts> {
  // Single-month periods keep the exact legacy single-report path.
  if (period.months.length === 1) {
    const base = await collectKpiFacts(employeeId, period.months[0]!);
    const monthFact: KpiMonthFact = {
      month: base.monthKey,
      weightedTotal: base.weightedTotal,
      availableWeight: base.availableWeight,
      overallStatus: base.overallStatus,
      schemeName: base.schemeTitle,
      basis: 'engine',
    };
    return {
      ...base,
      months: [monthFact],
      monthsWithValues: base.weightedTotal !== null && (base.availableWeight ?? 0) > 0 ? 1 : 0,
      monthsMissing: base.weightedTotal === null ? [base.monthKey] : [],
      meanRatio: base.weightedTotal !== null && (base.availableWeight ?? 0) > 0
        ? base.weightedTotal / (base.availableWeight as number)
        : null,
      firstValue: base.weightedTotal,
      lastValue: base.weightedTotal,
      decline: null,
    };
  }

  const months = period.months;
  try {
    const snapshots = await getAll<SnapshotKpiRow>('monthSnapshots');
    const snapshotByMonth = new Map<string, SnapshotKpiRow>();
    for (const snap of snapshots) {
      const mk = typeof snap.monthKey === 'string' ? snap.monthKey : typeof snap.id === 'string' ? snap.id : null;
      if (mk) snapshotByMonth.set(mk, snap);
    }
    const current = currentMonthKey(now);
    const out: KpiMonthFact[] = [];
    for (const month of months) {
      if (month === current) {
        // Live month → the engine itself (frozen-first inside).
        const f = await collectKpiFacts(employeeId, month);
        out.push({
          month, weightedTotal: f.weightedTotal, availableWeight: f.availableWeight,
          overallStatus: f.overallStatus, schemeName: f.schemeTitle, basis: 'engine',
        });
        continue;
      }
      const entry = snapshotByMonth.get(month)?.kpiResults?.[employeeId];
      out.push({
        month,
        weightedTotal: entry && typeof entry.weightedTotal === 'number' ? entry.weightedTotal : null,
        availableWeight: entry && typeof entry.availableWeight === 'number' ? entry.availableWeight : null,
        overallStatus: entry?.overallStatus ?? null,
        schemeName: entry?.schemeName ?? null,
        basis: 'frozen',
      });
    }

    const withValues = out.filter((m) => m.weightedTotal !== null && (m.availableWeight ?? 0) > 0);
    const ratios = withValues.map((m) => (m.weightedTotal as number) / (m.availableWeight as number));
    const meanRatio = ratios.length > 0
      ? Math.round((ratios.reduce((s, r) => s + r, 0) / ratios.length) * 10000) / 10000
      : null;
    const firstValue = withValues.length > 0 ? withValues[0]!.weightedTotal : null;
    const lastValue = withValues.length > 0 ? withValues.at(-1)!.weightedTotal : null;
    const decline = withValues.length >= 2 && firstValue !== null && lastValue !== null
      ? Math.round((lastValue - firstValue) * 100) / 100
      : null;

    const schemeTitle = withValues.map((m) => m.schemeName).find(Boolean) ?? null;
    const message = withValues.length === 0
      ? `لا توجد قيم مؤشرات مخزنة لأي شهر داخل الفترة (${months.join('، ')}) — الأشهر المفتوحة تاريخياً لا تُعاد صياغتها`
      : `قيم المؤشرات عبر ${String(withValues.length)} من ${String(months.length)} شهراً داخل الفترة`
        + (decline !== null ? ` — من ${String(firstValue)} إلى ${String(lastValue)}` : '')
        + (out.length - withValues.length > 0 ? ` (بلا قيم: ${out.filter((m) => m.weightedTotal === null).map((m) => m.month).join('، ')})` : '');

    return {
      hasResult: withValues.length > 0,
      outcomeStatus: withValues.length > 0 ? 'PERIOD_RESOLVED' : 'NO_VALUES_IN_PERIOD',
      rowStatus: null,
      overallStatus: withValues.length > 0 ? 'COMPLETE' : null,
      message,
      schemeTitle,
      weightedTotal: lastValue,
      availableWeight: withValues.length > 0 ? withValues.at(-1)!.availableWeight : null,
      schemeWeight: null,
      monthKey: months.at(-1) ?? '',
      months: out,
      monthsWithValues: withValues.length,
      monthsMissing: out.filter((m) => m.weightedTotal === null).map((m) => m.month),
      meanRatio,
      firstValue,
      lastValue,
      decline,
    };
  } catch (error) {
    console.error('[assessment/data-collection] period KPI read failed:', error);
    return emptyPeriodFacts(months.map((month) => ({
      month, weightedTotal: null, availableWeight: null, overallStatus: null, schemeName: null, basis: 'frozen' as const,
    })));
  }
}

/** Plain-Arabic explanation of period KPI facts (multi-month aware). */
export function describeKpiPeriodFacts(kpi: KpiPeriodFacts): string {
  if (kpi.months.length <= 1) return describeKpiFacts(kpi);
  if (kpi.outcomeStatus === null) return 'تعذر قراءة تقارير المؤشرات من النظام لهذه الفترة';
  return kpi.message ?? 'لا توجد قيم مؤشرات داخل الفترة';
}

/**
 * One plain-Arabic sentence describing what the KPI engine returned.
 * Shared by the data preview and the evaluation history so the manager
 * reads the same explanation in both places. Partial figures are quoted
 * as the engine produced them — never rescaled to the available weight.
 */
export function describeKpiFacts(kpi: KpiFacts): string {
  if (kpi.outcomeStatus === null) return 'تعذر قراءة تقرير المؤشرات من النظام';
  if (kpiIsNotMeasurable(kpi)) return kpi.message ?? 'لا يوجد نظام مؤشرات أداء ينطبق على هذه الفترة';
  if (!kpi.hasResult) return kpi.message ?? 'لا يوجد تقرير KPI قابل للتطبيق لهذه الفترة';
  const scheme = kpi.schemeTitle ? ` (${kpi.schemeTitle})` : '';
  if (kpi.overallStatus === 'COMPLETE') {
    return `نتيجة المؤشرات ${kpi.monthKey}: ${kpi.weightedTotal} من ${kpi.availableWeight}${scheme}`;
  }
  if ((kpi.availableWeight ?? 0) > 0) {
    return `نتيجة جزئية ${kpi.monthKey}: ${kpi.weightedTotal} من أصل وزن ${kpi.schemeWeight}`
      + ` (قيم متاحة لوزن ${kpi.availableWeight} فقط — بقية المكونات بلا قيم)${scheme}`;
  }
  return `نظام المؤشرات ينطبق على ${kpi.monthKey} لكن لا توجد قيم محسوبة لأي مكوّن${scheme}`;
}

/**
 * Build the §4.3 data preview for a subject + period. Every item is
 * verified against the actual source; nothing is inferred.
 */
export async function collectAssessmentDataPack(args: {
  level: AssessmentLevel;
  refId: string | null;
  periodLabel: string;
  now: string;
}): Promise<AssessmentDataPack> {
  const { level, refId, periodLabel, now } = args;
  const monthFiltered = MONTH_KEY.test(periodLabel);
  const items: DataSourceItem[] = [];
  const answeredByRecords: AssessmentDataPack['answeredByRecords'] = {};

  // ── Subject snapshot ──
  let subject: AssessmentDataPack['subject'] = null;
  let employeeIds: string[] = [];
  if (level === 'employee' && refId) {
    const employees = await safe(() => getAll<{ id: string; name?: string; code?: string; jobTitle?: string; position?: string; orgNodeId?: string | null; status?: string }>('employees'), []);
    const e = employees.find((x) => x.id === refId);
    if (e) {
      const orgIndex = await loadOrgIndex();
      const labels = resolveEmployeeOrgLabels(orgIndex, e as never);
      const node = e.orgNodeId ? orgIndex.byId.get(e.orgNodeId) : null;
      subject = {
        refId: e.id, source: 'employees', name: String(e.name ?? e.id), code: e.code ?? null,
        jobTitle: e.jobTitle ?? e.position ?? null, department: labels.department, team: labels.team,
        manager: node?.managerUserName ?? null,
        employmentStatus: (e.status ?? 'active') as 'active' | 'inactive' | 'archived' | 'unknown' | null,
      };
    }
    employeeIds = refId ? [refId] : [];
    items.push({
      key: 'profile', label: 'ملف الموظف', sourcePath: 'employees',
      status: subject ? 'available' : 'missing', recordCount: subject ? 1 : 0,
      summary: subject ? `${subject.name}${subject.jobTitle ? ` — ${subject.jobTitle}` : ''}${subject.department ? ` — ${subject.department}` : ''}` : 'الموظف غير موجود',
      link: subject ? { page: 'employee360', query: refId } : null,
    });
  } else if (refId && (level === 'department' || level === 'team')) {
    // Subtree employee set for department/team subjects (canonical org graph).
    const [orgIndex, employeeIdsInUnit] = await Promise.all([
      safe(() => loadOrgIndex(), null),
      safe(() => unitEmployeeIds(refId), [] as string[]),
    ]);
    employeeIds = employeeIdsInUnit;
    if (orgIndex) {
      const node = orgIndex.byId.get(refId);
      if (node) {
        subject = { refId: node.id, source: 'org_nodes', name: node.name, department: node.type === 'department' ? node.name : null, team: node.type === 'team' ? node.name : null, manager: node.managerUserName ?? null, employmentStatus: (node.status ?? null) as never };
      }
    }
    items.push({
      key: 'profile', label: level === 'department' ? 'القسم (الهيكل التنظيمي)' : 'الفريق (الهيكل التنظيمي)',
      sourcePath: 'orgNodes', status: subject ? 'available' : 'missing',
      recordCount: employeeIds.length,
      summary: subject ? `${subject.name} — ${formatAr(employeeIds.length)} موظف ضمن النطاق` : 'العقدة غير موجودة',
    });
  } else {
    // organization-wide: the caller's authorized scope defines the set.
    items.push({
      key: 'profile', label: 'المنظمة ككل', sourcePath: 'organization',
      status: 'available', summary: 'تقييم مؤسسي شامل — النطاق حسب صلاحيات المنادي',
    });
  }

  // ── Complaints (month-attributed via the shared rule) ──
  const complaints = await safe(() => getAll<{ employeeId?: string | null; relatedEmployeeIds?: string[]; createdAt?: string }>('complaints'), []);
  const complaintsInPeriod = complaints.filter(
    (c) => linkedEmployeeIds(c).some((id) => employeeIds.includes(id))
      && (!monthFiltered || recordInMonth(c, RISK_MONTH_FIELDS.complaints, periodLabel)),
  );
  if (employeeIds.length > 0) {
    items.push({
      key: 'complaints', label: 'شكاوى العملاء', sourcePath: 'complaints',
      status: complaintsInPeriod.length > 0 ? 'available' : monthFiltered ? 'available' : 'missing',
      recordCount: complaintsInPeriod.length,
      latestAt: complaintsInPeriod.map((c) => c.createdAt ?? '').sort().at(-1) || null,
      summary: monthFiltered
        ? `${formatAr(complaintsInPeriod.length)} شكوى خلال فترة التقييم`
        : `${formatAr(complaintsInPeriod.length)} شكوى مرتبطة بالمُقيَّم (بدون فترة محددة)`,
      link: { page: 'complaints' },
    });
  }

  // ── CAPA (linked + open counts) ──
  const capaCases = await safe(() => getAll<{ employeeId?: string | null; relatedEmployeeIds?: string[]; department?: string | null; status?: string; createdAt?: string }>('capaCases'), []);
  const subjectCapa = capaCases.filter(
    (c) => linkedEmployeeIds(c).some((id) => employeeIds.includes(id)),
  );
  if (employeeIds.length > 0) {
    items.push({
      key: 'capa', label: 'حالات CAPA', sourcePath: 'capaCases',
      status: subjectCapa.length > 0 ? 'available' : 'missing',
      recordCount: subjectCapa.length,
      latestAt: subjectCapa.map((c) => c.createdAt ?? '').sort().at(-1) || null,
      summary: `${formatAr(subjectCapa.length)} حالة (منها ${formatAr(subjectCapa.filter((c) => !['closed', 'rejected'].includes(String(c.status))).length)} مفتوحة)`,
      link: { page: 'capa' },
    });
  }

  // ── Employee-only canonical engines ──
  if (level === 'employee' && refId) {
    // KPI — the CANONICAL engine, read verbatim (§4.4).
    const kpi = await collectKpiFacts(refId, periodLabel);
    items.push({
      key: 'kpi', label: 'نتائج المؤشرات (KPI)', sourcePath: 'kpi-reporting/EMPLOYEE',
      status: !kpi.outcomeStatus ? 'missing'
        : kpiIsNotMeasurable(kpi) ? 'not_applicable'
        : kpi.overallStatus === 'COMPLETE' ? 'available'
        : 'partial',
      recordCount: kpi.hasResult ? 1 : 0,
      summary: describeKpiFacts(kpi),
      link: { page: 'kpiReports', query: refId },
    });
    // A resolved scheme carrying measured values IS the approved-target fact.
    if (kpi.hasResult && kpi.availableWeight !== null && kpi.availableWeight > 0) {
      answeredByRecords.hasApprovedTarget = true;
    }

    // Performance — the canonical assembler (attendance/quality/HR).
    const perf = await safe(() => getEmployeePerformance({ employeeId: refId, scope: { kind: 'career' } }), null);
    if (perf) {
      const months = perf.history?.length ?? 0;
      items.push({
        key: 'performance', label: 'سجل الأداء (حضور/جودة/HR)', sourcePath: 'employee-performance',
        status: months > 0 ? 'available' : 'missing',
        recordCount: months,
        latestAt: perf.history?.[0]?.month ?? null,
        summary: months > 0
          ? `${formatAr(months)} شهراً مؤرشفاً${perf.current?.attendance ? ' + نتائج الشهر الحالي' : ''}`
          : 'لا توجد نتائج شهرية مخزنة',
        link: { page: 'employeePerformanceHub', query: refId },
      });
    } else {
      items.push({ key: 'performance', label: 'سجل الأداء (حضور/جودة/HR)', sourcePath: 'employee-performance', status: 'missing', summary: 'تعذر جمع سجل الأداء' });
    }

    // Risk — the current level through the consumer authority (§11):
    // risk-v1 = the legacy level; risk-v2 = the canonical classification
    // of an ASSESSED result only (a non-assessed result names its status
    // and is never read as "low").
    const riskLevel = await safe(
      () => import('./service').then((m) => m.currentRiskLevelForEmployee(refId)),
      null as Awaited<ReturnType<typeof import('./service').currentRiskLevelForEmployee>> | null,
    );
    const riskStatus = riskLevel?.status ?? null;
    const riskUnverified = riskStatus === 'PENDING_VERIFICATION' || riskStatus === 'NO_IDENTIFIED_RISK';
    items.push({
      key: 'risk', label: 'مؤشرات المخاطر (المركز الخطري)', sourcePath: 'risk-intelligence',
      status: riskLevel?.level ? 'available' : riskUnverified ? 'available' : 'missing',
      summary: riskLevel?.level
        ? `مستوى الخطورة الحالي: ${arRiskLevel(riskLevel.level)}`
        : riskStatus === 'PENDING_VERIFICATION'
          ? 'تقييم الخطر: بانتظار التحقق — لا تصنيف بعد'
          : riskStatus === 'NO_IDENTIFIED_RISK'
            ? 'تقييم الخطر: لا خطر مُحدد داخل الإطار'
            : riskStatus === 'INSUFFICIENT_DATA'
              ? 'تقييم الخطر: بيانات غير كافية — لا يُقرّ بصفر'
              : 'لا يوجد ملف خطورة محسوب',
      link: { page: 'riskCenter' },
    });
  }

  // ── Historical context (previous assessments of the same subject) ──
  const priorAssessments = await safe(
    async () => (await getAll<import('./types').CorporateAssessment>('corporateAssessments'))
      .filter((a) => a.scope?.refId === refId && a.level === level).length,
    0,
  );
  items.push({
    key: 'history', label: 'تقييمات سابقة لنفس المُقيَّم', sourcePath: 'corporateAssessments',
    status: priorAssessments > 0 ? 'available' : 'missing',
    recordCount: priorAssessments,
    summary: priorAssessments > 0 ? `${formatAr(priorAssessments)} تقييم سابق — سيُستخدم للمقارنة التاريخية` : 'أول تقييم لهذا المُقيَّم',
  });

  // Job description: no dedicated record exists in QNALYS today — it is
  // honestly MISSING and the clarification question remains (documented).
  if (level === 'employee') {
    items.push({
      key: 'job_description', label: 'الوصف الوظيفي المعتمد', sourcePath: '—',
      status: 'missing', summary: 'لا يوجد مستودع أوصاف وظيفية في النظام — يُجاب عنه عبر سؤال التوضيح',
    });
  }

  return {
    level, refId, periodLabel, subject, items, collectedAt: now, answeredByRecords,
  };
}

function arRiskLevel(level: 'low' | 'medium' | 'high' | 'critical'): string {
  return level === 'low' ? 'منخفض' : level === 'medium' ? 'متوسط' : level === 'high' ? 'عالٍ' : 'حرج';
}

function formatAr(n: number): string {
  return String(n);
}

export { linkedEmployeeIds };
