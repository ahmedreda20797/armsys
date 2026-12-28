// ══════════════════════════════════════════════════════════════
//  Print / reports — risk-v2 column contract (docs/RISK-METHODOLOGY.md §11)
//
//  Pins the print + registry side of the consumer plan:
//    • "درجة الخطر" is no longer the ONLY risk column: the registered
//      history report carries مؤشر الخطر / تصنيف الخطر / حالة التقييم
//      beside it (both engines during validation);
//    • the HR decision print adds the canonical triple ONLY when the
//      report carries a risk-v2 result — otherwise it is byte-identical
//      to today's model;
//    • a non-assessed result prints its STATUS and "—" for the index —
//      never a level, never zero.
// ══════════════════════════════════════════════════════════════

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { hrDecisionEmployeeToPrintModel } from '../print-adapters';
import { setDisplayLocale } from '@/lib/i18n/format';
import { EMPLOYEE_PERFORMANCE_HISTORY_REPORT } from '@/lib/reports/registry';

const statLabels = (model: ReturnType<typeof hrDecisionEmployeeToPrintModel>) => (model.stats ?? []).map((s) => s.label);
const statValue = (model: ReturnType<typeof hrDecisionEmployeeToPrintModel>, label: string) =>
  (model.stats ?? []).find((s) => s.label === label)?.value;

const BASE_REPORT = {
  monthKey: '2026-11',
  employee: { employeeName: 'أحمد', employeeCode: 'E-1', department: 'الجودة' },
  executive: { status: 'NORMAL', kpiScore: 92.5, trendDirection: 'IMPROVING', riskLevel: 'high' },
  scorecard: [],
  trend: { points: [] },
  strengths: [],
  concerns: [],
  dataQuality: { notesAr: [] },
  generatedAt: '2026-11-20T10:00:00.000Z',
};

afterEach(() => setDisplayLocale('ar'));

describe('HR decision print — the canonical triple rides beside the legacy level', () => {
  it('WITHOUT a risk-v2 result the stats are exactly today’s four', () => {
    setDisplayLocale('ar');
    const model = hrDecisionEmployeeToPrintModel(BASE_REPORT as never);
    assert.deepEqual(statLabels(model), ['الحالة', 'نتيجة الأداء', 'الاتجاه', 'مستوى المخاطر']);
    assert.ok(!statLabels(model).some((l) => l.includes('مؤشر') || l.includes('تصنيف') || l.includes('حالة التقييم')));
  });

  it('an ASSESSED result adds حالة التقييم / تصنيف الخطر / مؤشر الخطر — the index as a plain number', () => {
    setDisplayLocale('ar');
    const model = hrDecisionEmployeeToPrintModel({
      ...BASE_REPORT,
      executive: {
        ...BASE_REPORT.executive,
        riskAssessment: { status: 'ASSESSED', classification: 'critical', index: 75 },
      },
    } as never);
    assert.deepEqual(statLabels(model), ['الحالة', 'نتيجة الأداء', 'الاتجاه', 'مستوى المخاطر', 'حالة التقييم', 'تصنيف الخطر', 'مؤشر الخطر']);
    assert.equal(statValue(model, 'حالة التقييم'), 'تم التقييم');
    assert.equal(statValue(model, 'تصنيف الخطر'), 'حرج');
    assert.equal(statValue(model, 'مؤشر الخطر'), '75', 'a matrix position — no percent sign, no word "probability"');
    assert.equal(statValue(model, 'مستوى المخاطر'), 'عالية', 'the legacy level renders through presentStatus, untouched');
  });

  it('a non-assessed result prints its STATUS and "—" for classification and index — never zero, never a level', () => {
    setDisplayLocale('ar');
    for (const [status, label] of [
      ['PENDING_VERIFICATION', 'بانتظار التحقق'],
      ['INSUFFICIENT_DATA', 'بيانات غير كافية'],
      ['NO_IDENTIFIED_RISK', 'لا خطر مُحدد'],
    ] as const) {
      const model = hrDecisionEmployeeToPrintModel({
        ...BASE_REPORT,
        executive: { ...BASE_REPORT.executive, riskAssessment: { status, classification: null, index: null } },
      } as never);
      assert.equal(statValue(model, 'حالة التقييم'), label);
      assert.equal(statValue(model, 'تصنيف الخطر'), '—');
      assert.equal(statValue(model, 'مؤشر الخطر'), '—');
    }
  });

  it('English labels carry the same semantics', () => {
    setDisplayLocale('en');
    const model = hrDecisionEmployeeToPrintModel({
      ...BASE_REPORT,
      executive: { ...BASE_REPORT.executive, riskAssessment: { status: 'ASSESSED', classification: 'high', index: 38 } },
    } as never);
    assert.equal(statValue(model, 'Assessment status'), 'Assessed');
    assert.equal(statValue(model, 'Risk classification'), 'High');
    assert.equal(statValue(model, 'Risk index'), '38');
  });
});

describe('reports registry — the history report carries the three canonical columns', () => {
  const columns = EMPLOYEE_PERFORMANCE_HISTORY_REPORT.definition.visibleColumns;

  it('the legacy risk columns stay (both engines during validation)', () => {
    assert.ok(columns.some((c) => c.key === 'riskScore' && c.label === 'درجة الخطر'));
    assert.ok(columns.some((c) => c.key === 'riskLevel' && c.label === 'مستوى الخطر'));
  });

  it('مؤشر الخطر / تصنيف الخطر / حالة التقييم are registered canonical risk columns', () => {
    for (const [key, label] of [
      ['riskIndex', 'مؤشر الخطر'],
      ['riskClassification', 'تصنيف الخطر'],
      ['riskStatus', 'حالة التقييم'],
    ] as const) {
      const column = columns.find((c) => c.key === key);
      assert.ok(column, `${key} is registered`);
      assert.equal(column.label, label);
      assert.equal(column.origin, 'canonical');
      assert.equal(column.source, 'risk');
    }
  });
});
