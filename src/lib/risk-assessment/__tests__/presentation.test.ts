// ══════════════════════════════════════════════════════════════
//  §1.4 — Source-record presentation resolver (risk-assessment/presentation)
//
//  Pins the approved rule: no raw database id, no prefixed evidence key
//  (obs:/cmp:/fu:) and no unresolved internal category key may appear as
//  a business-facing label — in the resolver, in the employee risk
//  print, and in the modifier details. Identifiers stay intact
//  internally (recordId / capaIds) for traceability.
//
//  Run: npx tsx --test src/lib/risk-assessment/__tests__/presentation.test.ts
// ══════════════════════════════════════════════════════════════

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  categoryLabel,
  capaIssueCategoryLabel,
  capaRootCauseLabel,
  deductionTypeLabel,
  recordDisplayTitle,
  recordFallbackTitle,
  recordTitleOf,
  sourceLabel,
  sourceRecordPageId,
  prettifyKey,
  type PresentationLabels,
} from '../presentation';
import { riskEmployeeToPrintModel } from '@/components/shared/risk-employee-print';

const OBS_CATEGORIES = [
  { id: 'kol18pewtj7hqdk6tp6puo6e', name: 'تأخير في المتابعة', nameEn: 'Late follow-up' },
  { id: 'cat2', name: 'ملاحظة سلامة', nameEn: 'Safety note' },
];
const LABELS: PresentationLabels = {
  observationCategories: OBS_CATEGORIES,
  followUpTypeLabels: { quality: 'جودة (مخصص)', complaint: 'شكوى عميل' },
  complaintTypeLabels: { delay: 'تأخير في التسليم' },
};

describe('category keys resolve to business labels', () => {
  it('the reported obs:<id> key resolves through master data — never the raw id', () => {
    assert.equal(categoryLabel('obs:kol18pewtj7hqdk6tp6puo6e', 'ar', LABELS), 'تأخير في المتابعة');
    assert.equal(categoryLabel('obs:kol18pewtj7hqdk6tp6puo6e', 'en', LABELS), 'Late follow-up');
  });

  it('an obs: key with no master-data row yields a readable fallback, never the id', () => {
    const out = categoryLabel('obs:unknownid123', 'ar');
    assert.ok(!out.includes('unknownid123'));
    assert.ok(!out.includes('obs:'));
    assert.ok(out.length > 0);
  });

  it('canonical keys resolve through the system vocabulary in both locales', () => {
    assert.equal(categoryLabel('quality_issue', 'ar'), 'مشكلة جودة');
    assert.equal(categoryLabel('other', 'en'), 'Other');
    assert.equal(categoryLabel('unauthorized_absence', 'en'), 'Unauthorized absence');
    assert.equal(categoryLabel('policy_violation', 'ar'), 'مخالفة سياسة');
  });

  it('cmp: and fu: dynamic keys resolve through master data first', () => {
    assert.equal(categoryLabel('cmp:delay', 'ar', LABELS), 'تأخير في التسليم');
    assert.equal(categoryLabel('fu:quality', 'ar', LABELS), 'جودة (مخصص)');
    assert.equal(categoryLabel('fu:attendance', 'en'), 'Attendance');
  });

  it('an unknown canonical key falls back to prettified text — never the raw key', () => {
    const out = categoryLabel('some_internal_key', 'en');
    assert.equal(out, 'Some Internal Key');
    assert.ok(!out.includes('_'));
  });

  it('CAPA issue + root-cause vocabularies resolve (the reported "human_error")', () => {
    assert.equal(capaRootCauseLabel('human_error', 'ar'), 'خطأ بشري');
    assert.equal(capaRootCauseLabel('human_error', 'en'), 'Human error');
    assert.equal(capaIssueCategoryLabel('process_failure', 'ar'), 'فشل عملية');
    assert.equal(capaIssueCategoryLabel('process_failure', 'en'), 'Process failure');
    assert.equal(deductionTypeLabel('quality_issue', 'ar'), 'مشكلة جودة');
  });

  it('empty / null keys resolve to an explicit unclassified label', () => {
    assert.equal(categoryLabel(null, 'ar'), 'غير مصنّف');
    assert.equal(categoryLabel('', 'en'), 'Unclassified');
  });
});

describe('record titles', () => {
  it('a record with a usable title uses it', () => {
    assert.equal(recordTitleOf('followUp', { subject: 'متابعة تأخير التسليم' }, 'ar'), 'متابعة تأخير التسليم');
    assert.equal(recordTitleOf('capa', { title: 'خطة تصحيح' }, 'ar'), 'خطة تصحيح');
    assert.equal(recordTitleOf('complaint', { title: 'شكوى عميل 12' }, 'ar'), 'شكوى عميل 12');
  });

  it('an observation is titled by its category name, never by its id', () => {
    assert.equal(recordTitleOf('observation', { categoryId: 'kol18pewtj7hqdk6tp6puo6e' }, 'ar', LABELS), 'تأخير في المتابعة');
  });

  it('a missing title falls back to "Source — day" — NEVER the database id', () => {
    assert.equal(recordFallbackTitle('observation', '2026-12-14', 'ar'), 'ملاحظة جودة — 2026-12-14');
    assert.equal(recordFallbackTitle('followUp', '2026-12-14', 'ar'), 'متابعة يومية — 2026-12-14');
    assert.equal(recordFallbackTitle('qualityDeduction', '2026-12-14', 'ar'), 'خصم جودة — 2026-12-14');
    assert.equal(recordFallbackTitle('complaint', '2026-12-14', 'ar'), 'شكوى عميل — 2026-12-14');
    assert.equal(recordDisplayTitle('capa', { title: '' }, '2026-12-14', 'ar'), 'إجراء تصحيحي — 2026-12-14');
  });

  it('a record with no day still gets a readable fallback', () => {
    assert.equal(recordFallbackTitle('hrDeduction', null, 'ar'), 'خصم موارد بشرية');
  });
});

describe('navigation + sources', () => {
  it('every source maps to its module page for "View Source Record"', () => {
    assert.equal(sourceRecordPageId('followUp'), 'followUps');
    assert.equal(sourceRecordPageId('observation'), 'observations');
    assert.equal(sourceRecordPageId('hrDeduction'), 'hrDeductions');
    assert.equal(sourceRecordPageId('capa'), 'capa');
  });

  it('source labels are localized', () => {
    assert.equal(sourceLabel('observation', 'ar'), 'ملاحظة جودة');
    assert.equal(sourceLabel('observation', 'en'), 'Quality observation');
  });

  it('prettifyKey never returns a raw underscore key', () => {
    assert.ok(!prettifyKey('raw_key_here', 'ar').includes('_'));
    assert.ok(!prettifyKey('raw_key_here', 'en').includes('_'));
  });
});

// ── print model — the same guarantee on paper ──
const TRACE = {
  basisLabel: 'اختبار',
  risk: null,
  factorRecords: { quality: ['rec-1', 'rec-2', 'rec-3'] },
  records: {
    followUps: [{ id: 'f1', date: '2026-12-10', subject: 'متابعة جودة', typeLabel: 'جودة', status: 'open', priorityLevel: 'high' }],
    capaCases: [
      { id: 'capa-xyz-99', title: '', status: 'open', priority: 'high', correctiveDueDate: null, correctiveActionOwner: null },
    ],
  },
  monitoringCoverage: null,
  riskAssessment: {
    available: true,
    frame: { from: '2026-10', to: '2026-12', months: ['2026-10', '2026-11', '2026-12'] },
    assessmentMode: 'CURRENT',
    assessment: {
      status: 'ASSESSED', classification: 'medium', index: 19,
      confidence: { level: 'MEDIUM' }, pendingVerification: { count: 1 },
    },
    evidence: {
      included: [
        {
          isoDay: '2026-12-10',
          category: 'obs:kol18pewtj7hqdk6tp6puo6e',
          categoryLabel: 'تأخير في المتابعة',
          weight: 1,
          members: [{ source: 'observation', recordId: 'obs-rec-777', state: 'ELIGIBLE', stateReason: null }],
        },
      ],
      pending: [{ source: 'followUp', recordId: 'fu-rec-555', reason: 'UNCORROBORATED', isoDay: '2026-12-11' }],
      excludedByReason: { NON_EVENT: 3 },
    },
    records: {
      observations: [{ id: 'obs-rec-777', categoryLabel: 'تأخير في المتابعة', observationDate: '2026-12-10' }],
      followUps: [{ id: 'fu-rec-555', subject: '', date: '2026-12-11' }],
    },
  },
};

const EMPLOYEE = {
  employeeId: 'e1', employeeName: 'أحمد', department: 'الجودة', position: 'مراقب',
  riskScore: 20, riskLevel: 'medium' as const,
  breakdown: { quality: { count: 2, points: 8 } },
  openCases: 1, lastActivity: '2026-12-10', recommendations: [],
};

const allText = (model: ReturnType<typeof riskEmployeeToPrintModel>): string =>
  JSON.stringify(model);

describe('employee risk print — no raw identifiers on paper', () => {
  it('the reported obs:<id> key never prints; its label does', () => {
    const model = riskEmployeeToPrintModel({
      employee: EMPLOYEE,
      trace: TRACE as never,
      trend: { series: [] } as never,
      locale: 'ar',
      periodLabel: 'ديسمبر 2026',
    });
    const text = allText(model);
    assert.ok(!text.includes('obs:kol18pewtj7hqdk6tp6puo6e'), 'raw prefixed key printed');
    assert.ok(text.includes('تأخير في المتابعة'), 'resolved label missing');
  });

  it('member and pending record ids are replaced by titles / localized fallbacks', () => {
    const model = riskEmployeeToPrintModel({
      employee: EMPLOYEE,
      trace: TRACE as never,
      trend: { series: [] } as never,
      locale: 'ar',
      periodLabel: 'ديسمبر 2026',
    });
    const text = allText(model);
    assert.ok(!text.includes('obs-rec-777'), 'member record id printed');
    assert.ok(!text.includes('fu-rec-555'), 'pending record id printed');
    assert.ok(text.includes('متابعة يومية — 2026-12-11'), 'pending fallback title missing');
  });

  it('a CAPA with no title prints a localized fallback, never its id', () => {
    const model = riskEmployeeToPrintModel({
      employee: EMPLOYEE,
      trace: TRACE as never,
      trend: { series: [] } as never,
      locale: 'ar',
      periodLabel: 'ديسمبر 2026',
    });
    const text = allText(model);
    assert.ok(!text.includes('capa-xyz-99'), 'CAPA id printed as a title');
  });

  it('the v1 factor table prints the source-record COUNT, not raw ids', () => {
    const model = riskEmployeeToPrintModel({
      employee: EMPLOYEE,
      trace: TRACE as never,
      trend: { series: [] } as never,
      locale: 'ar',
      periodLabel: 'ديسمبر 2026',
    });
    const text = allText(model);
    assert.ok(!text.includes('rec-1'), 'raw factor record id printed');
    const factorSection = (model.sections ?? []).find((s) => s.heading === 'عوامل الخطر ومساهمتها');
    assert.ok(factorSection);
    assert.deepEqual((factorSection as { table: { rows: unknown[][] } }).table.rows[0], ['مشاكل جودة', 2, 8, 3]);
  });

  it('excluded-reason keys resolve to labels', () => {
    const model = riskEmployeeToPrintModel({
      employee: EMPLOYEE,
      trace: TRACE as never,
      trend: { series: [] } as never,
      locale: 'ar',
      periodLabel: 'ديسمبر 2026',
    });
    const text = allText(model);
    assert.ok(!text.includes('NON_EVENT'), 'raw reason key printed');
  });
});
