// ══════════════════════════════════════════════════════════════
//  Phase 3C — Data-based effectiveness verification (§11).
//
//  "Did the situation actually improve?" is answered with DATA where
//  possible, compared against a baseline period — never asserted:
//    • complaints count (desired down)
//    • quality deductions count (desired down)
//    • follow-ups count (desired down)
//  Month attribution uses RISK_MONTH_FIELDS — the ONE shared rule.
//  Missing reads are 'insufficient', never zero. The measured deltas
//  SUPPORT the manager's effectiveness verdict — the human verdict
//  stays the authoritative decision (§10/§11 doctrine).
// ══════════════════════════════════════════════════════════════

import { getAll } from '@/lib/db';
import { recordInMonth, RISK_MONTH_FIELDS } from '@/lib/risk-intelligence/factors';
import type { AssessmentFinding, EffectivenessDataCheck } from './types';
import { linkedEmployeeIds } from './data-collection';

interface PeriodRow { employeeId?: string | null; relatedEmployeeIds?: string[]; createdAt?: string; month?: string; date?: string; deductionDate?: string }

function countInPeriod(
  rows: PeriodRow[],
  monthFields: readonly string[],
  employeeIds: string[],
  month: string | null,
): number | null {
  if (month !== null && !/^\d{4}-\d{2}$/.test(month)) return null;
  return rows.filter(
    (r) => linkedEmployeeIds(r).some((id) => employeeIds.includes(id))
      && (month === null || recordInMonth(r, monthFields, month)),
  ).length;
}

/**
 * Compare baseline vs current period for the metrics relevant to the
 * finding's topic. Each check states its desired direction and whether
 * both sides carried data (sufficient) — an unreadable side is
 * insufficient, never zero.
 */
export async function verifyEffectivenessWithData(args: {
  finding: AssessmentFinding;
  employeeIds: string[];
  baselineMonth: string | null;
  currentMonth: string | null;
}): Promise<EffectivenessDataCheck[]> {
  const { finding, employeeIds, baselineMonth, currentMonth } = args;
  const topic = findingTopicOf(finding);
  const checks: EffectivenessDataCheck[] = [];
  if (employeeIds.length === 0) return checks;

  const baselineLabel = baselineMonth ?? 'قبل التنفيذ (كل التاريخ)';
  const currentLabel = currentMonth ?? 'بعد التنفيذ (كل التاريخ)';

  const wanted: ReadonlyArray<'complaints' | 'qualityDeductions' | 'followUps'> =
    topic === 'customer' ? ['complaints']
      : topic === 'delays' ? ['followUps']
        : topic === 'errors' || topic === 'compliance_gap' || topic === 'rework' ? ['qualityDeductions', 'complaints']
          : ['complaints', 'qualityDeductions', 'followUps'];

  if (wanted.includes('complaints')) {
    const rows = await getAll<PeriodRow>('complaints').catch(() => [] as PeriodRow[]);
    const baseline = countInPeriod(rows, RISK_MONTH_FIELDS.complaints, employeeIds, baselineMonth);
    const current = countInPeriod(rows, RISK_MONTH_FIELDS.complaints, employeeIds, currentMonth);
    checks.push(mk('عدد شكاوى العملاء', baseline, current, baselineLabel, currentLabel, 'down',
      'انخفاض عدد الشكاوى بعد التنفيذ يدعم الفاعلية — الارتفاع أو الثبات يستدعي مراجعة.'));
  }
  if (wanted.includes('qualityDeductions')) {
    const rows = await getAll<PeriodRow>('qualityDeductions').catch(() => [] as PeriodRow[]);
    const baseline = countInPeriod(rows, RISK_MONTH_FIELDS.qualityDeductions, employeeIds, baselineMonth);
    const current = countInPeriod(rows, RISK_MONTH_FIELDS.qualityDeductions, employeeIds, currentMonth);
    checks.push(mk('عدد خصومات الجودة', baseline, current, baselineLabel, currentLabel, 'down',
      'انخفاض خصومات الجودة يدعم الفاعلية — الثبات يعني أن السبب الجذري لم يُعالج.'));
  }
  if (wanted.includes('followUps')) {
    const rows = await getAll<PeriodRow>('followUps').catch(() => [] as PeriodRow[]);
    const baseline = countInPeriod(rows, RISK_MONTH_FIELDS.followUps, employeeIds, baselineMonth);
    const current = countInPeriod(rows, RISK_MONTH_FIELDS.followUps, employeeIds, currentMonth);
    checks.push(mk('عدد سجلات المتابعة اليومية', baseline, current, baselineLabel, currentLabel, 'down',
      'انخفاض سجلات المتابعة (المشكلات اليومية) يدعم الفاعلية.'));
  }

  return checks;
}

function mk(
  metric: string, baseline: number | null, current: number | null,
  baselineLabel: string, currentLabel: string, desiredDirection: 'down' | 'up', note: string,
): EffectivenessDataCheck {
  const sufficient = baseline !== null && current !== null;
  const improved = sufficient
    ? (desiredDirection === 'down' ? (current as number) < (baseline as number) : (current as number) > (baseline as number))
    : null;
  return {
    metric, baselineLabel, currentLabel, baseline, current, desiredDirection, improved, sufficient,
    note: sufficient
      ? `${note} (${baseline} → ${current})`
      : 'لا توجد بيانات كافية على كلا الفترتين — لا يُعلن نجاح من غياب بيانات.',
  };
}

function findingTopicOf(f: AssessmentFinding): string {
  const text = `${f.title} ${f.description}`;
  if (/شكا|عميل|customer/.test(text)) return 'customer';
  if (/تأخير|تأخر|delay/.test(text)) return 'delays';
  if (/خطأ|أخطاء|error|إعادة عمل|rework|امتثال|انتهاك/.test(text)) return 'errors';
  return 'general';
}
