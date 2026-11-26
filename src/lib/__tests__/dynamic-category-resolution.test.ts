// ══════════════════════════════════════════════════════════════
//  P0-A — dynamic follow-up category resolution (focused tests)
//
//  Covers the full category lifecycle at the unit level:
//    • NEW categories resolve to their configured label (server + lib)
//    • EDITED labels resolve to the new configured name
//    • historical records under INACTIVE categories keep resolving
//    • missing metadata falls back safely (raw key, never invented,
//      never merged, never "record without name")
//    • long snake_case keys are NOT treated as record ids
//    • analytics aggregation carries configured labels
// ══════════════════════════════════════════════════════════════

import './m01-test-support';
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { resetTestData, setTable } from './m01-test-support';

import { getSimpleListLabels } from '@/lib/master-data/simple-lists';
import { isRecordIdLike, presentSystemOrVerbatim } from '@/lib/i18n/presentation';
import { typeLabelOf, buildMonitoringAnalytics } from '@/lib/followup-intelligence/monitoring';
import { RISK_FACTOR_LABELS } from '@/lib/risk-intelligence/labels';
import { buildExecutiveInsights } from '@/lib/executive-insights/engine';

const NOW = new Date('2026-11-20T12:00:00Z');

/** The company's dynamic vocabulary: two seed keys + one ADDED category
 *  + one EDITED label + one DEACTIVATED historical category. */
function seedVocabulary(): void {
  setTable('followUpTypes', [
    { id: 'md-1', schemaVersion: 1, key: 'quality', name: 'مشكلة جودة', nameEn: 'Quality Issue', isActive: true, sortOrder: 1 },
    { id: 'md-2', schemaVersion: 1, key: 'behavior', name: 'مشكلة سلوك معدلة', nameEn: 'Behavior Issue', isActive: true, sortOrder: 2 },
    // Administratively ADDED dynamic category (long snake_case key):
    { id: 'md-3', schemaVersion: 1, key: 'delayed_response_to_customers', name: 'تأخر الرد على العملاء', nameEn: 'Delayed Customer Response', isActive: true, sortOrder: 3 },
    // Deactivated historical category — records still exist:
    { id: 'md-4', schemaVersion: 1, key: 'legacy_system', name: 'نظام قديم', nameEn: 'Legacy System', isActive: false, sortOrder: 4 },
  ]);
}

describe('P0-A — getSimpleListLabels (server resolver)', () => {
  beforeEach(resetTestData);

  it('resolves new, edited, and inactive categories to their configured labels', async () => {
    seedVocabulary();
    const labels = await getSimpleListLabels('followUpTypes');
    assert.equal(labels['quality'], 'مشكلة جودة');
    assert.equal(labels['behavior'], 'مشكلة سلوك معدلة', 'edited label wins');
    assert.equal(labels['delayed_response_to_customers'], 'تأخر الرد على العملاء', 'dynamically added category resolves');
    assert.equal(labels['legacy_system'], 'نظام قديم', 'deactivated historical category still resolves');
  });

  it('missing name metadata is skipped (raw key reaches the caller, never a fabricated name)', async () => {
    setTable('followUpTypes', [
      { id: 'md-x', key: 'broken_row', name: '', isActive: true },
      { id: 'md-y', key: 'ok_row', name: 'صحيح', isActive: true },
    ]);
    const labels = await getSimpleListLabels('followUpTypes');
    assert.ok(!('broken_row' in labels));
    assert.equal(labels['ok_row'], 'صحيح');
  });

  it('empty vocabulary → empty map (unknown keys fall back downstream)', async () => {
    setTable('followUpTypes', []);
    const labels = await getSimpleListLabels('followUpTypes');
    assert.deepEqual(labels, {});
  });
});

describe('P0-A — isRecordIdLike no longer swallows category keys', () => {
  it('long snake_case/dash vocabulary keys are NOT record ids', () => {
    assert.equal(isRecordIdLike('delayed_response_to_customers'), false);
    assert.equal(isRecordIdLike('customer-response-quality-2026'), false);
  });

  it('generated ids remain record-id-like (push id, cuid-shaped token)', () => {
    assert.equal(isRecordIdLike('-Nd7xK9mPq2rT5vW8yZ0a'), true, 'Firebase push id');
    assert.equal(isRecordIdLike('AbCdEfGhIjKlMnOpQrStUv'), true, '20-char alnum token (cuid-like)');
  });

  it('presentSystemOrVerbatim renders a long dynamic key verbatim — never «سجل بدون اسم»', () => {
    const out = presentSystemOrVerbatim('delayed_response_to_customers', 'ar');
    assert.equal(out, 'delayed_response_to_customers');
    assert.notEqual(out, 'سجل بدون اسم');
  });
});

describe('P0-A — monitoring analytics carry configured labels', () => {
  it('typeLabelOf: configured label wins; unknown key falls back to the raw value', () => {
    const labels = { delayed_response_to_customers: 'تأخر الرد على العملاء' };
    assert.equal(typeLabelOf('delayed_response_to_customers', labels), 'تأخر الرد على العملاء');
    assert.equal(typeLabelOf('unknown_dyn_key', labels), 'unknown_dyn_key');
    assert.equal(typeLabelOf('anything'), 'anything');
  });

  it('byCategory and recurring groups carry typeLabel (aggregation key stays raw)', () => {
    const period = { from: '2026-11-01', to: '2026-11-30', label: '2026-11' };
    const analytics = buildMonitoringAnalytics({
      records: [
        { id: 'f-1', employeeId: 'e1', employeeName: 'أ', date: '2026-11-05', followUpType: 'delayed_response_to_customers', status: 'open', priorityLevel: 'medium' },
        { id: 'f-2', employeeId: 'e1', employeeName: 'أ', date: '2026-11-06', followUpType: 'delayed_response_to_customers', status: 'open', priorityLevel: 'medium' },
        { id: 'f-3', employeeId: 'e2', employeeName: 'ب', date: '2026-11-07', followUpType: 'quality', status: 'closed', priorityLevel: 'low' },
      ],
      period,
      now: NOW,
      totalEmployees: 2,
      typeLabels: { delayed_response_to_customers: 'تأخر الرد على العملاء' },
    });
    const dyn = analytics.byCategory.find((c) => c.type === 'delayed_response_to_customers');
    assert.ok(dyn);
    assert.equal(dyn.count, 2);
    assert.equal(dyn.typeLabel, 'تأخر الرد على العملاء');
    const rec = analytics.recurring.find((g) => g.type === 'delayed_response_to_customers');
    assert.ok(rec, 'recurring group present');
    assert.equal(rec.typeLabel, 'تأخر الرد على العملاء');
    // Identity key untouched — filters keep working on the raw value.
    assert.equal(rec.key, 'e1|delayed_response_to_customers');
  });
});

describe('P0-A — risk trace labels and executive insights', () => {
  it('RISK_FACTOR_LABELS.followUpType: dynamic map > seed vocabulary > verbatim', () => {
    const dynamic = { delayed_response_to_customers: 'تأخر الرد على العملاء' };
    assert.equal(RISK_FACTOR_LABELS.followUpType('delayed_response_to_customers', dynamic), 'تأخر الرد على العملاء');
    assert.equal(RISK_FACTOR_LABELS.followUpType('quality', dynamic), 'مشكلة جودة', 'seed key without dynamic entry → canonical label');
    assert.equal(RISK_FACTOR_LABELS.followUpType('legacy_free_text', dynamic), 'legacy_free_text', 'legacy free text stays verbatim');
    assert.equal(RISK_FACTOR_LABELS.followUpType(null, dynamic), 'أخرى');
    // Backward-compatible: no map → previous behavior.
    assert.equal(RISK_FACTOR_LABELS.followUpType('quality'), 'مشكلة جودة');
  });

  it('executive-insights recurring pattern renders the configured label', () => {
    const followUps = Array.from({ length: 3 }, (_, i) => ({
      id: `fu-${i + 1}`,
      employeeId: 'emp-1',
      followUpType: 'delayed_response_to_customers',
    }));
    const withLabels = buildExecutiveInsights({
      windowMonths: ['2026-11'],
      periodLabel: 'نوفمبر 2026',
      riskTrend: [], kpiSeries: [], observations: [], qualityDeductions: [], capaCases: [],
      followUps,
      followUpTypeLabels: { delayed_response_to_customers: 'تأخر الرد على العملاء' },
      now: NOW,
    });
    const ins = withLabels.find((i) => i.kind === 'RECURRING_FOLLOW_UP_PATTERNS')!;
    assert.ok(ins);
    assert.ok(ins.what.includes('تأخر الرد على العملاء'), 'configured label in management-facing text');
    assert.ok(!ins.what.includes('delayed_response_to_customers'), 'raw key never exposed');

    // Without the map the raw stored value remains the safe fallback.
    const withoutLabels = buildExecutiveInsights({
      windowMonths: ['2026-11'],
      periodLabel: 'نوفمبر 2026',
      riskTrend: [], kpiSeries: [], observations: [], qualityDeductions: [], capaCases: [],
      followUps,
      now: NOW,
    });
    const ins2 = withoutLabels.find((i) => i.kind === 'RECURRING_FOLLOW_UP_PATTERNS')!;
    assert.ok(ins2.what.includes('delayed_response_to_customers'));
  });
});
