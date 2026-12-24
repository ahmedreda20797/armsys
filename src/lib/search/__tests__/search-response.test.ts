// ══════════════════════════════════════════════════════════════
//  §SEARCH-CONTAINMENT — response sanitizer contract
//
//  Whatever /api/search returns (or a middleman mangles), the client
//  renders ONLY re-validated contract results. These tests pin the
//  exact degradation behavior: fewer results — never a render
//  exception.
//
//  Pure imports only — no db, no HTTP.
// ══════════════════════════════════════════════════════════════

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { sanitizeSearchApiResponse } from '@/lib/search';

const VALID_RESULT = {
  recordId: 'obs-1',
  domain: 'qualityObservations',
  recordType: 'ملاحظة جودة',
  title: 'ملاحظة',
  subtitle: 'أحمد',
  metadata: ['متوسطة'],
  matchedFields: ['الملاحظات'],
  date: '28/08/2026',
  status: 'مفتوحة',
  statusValue: 'open',
  month: '2026-08',
};

const VALID_GROUP = {
  domain: 'qualityObservations',
  label: 'ملاحظات الجودة',
  results: [VALID_RESULT],
  total: 7,
  truncated: true,
};

describe('§SEARCH-CONTAINMENT — sanitizeSearchApiResponse', () => {
  it('a valid payload passes through with every contract field intact', () => {
    const out = sanitizeSearchApiResponse({ query: 'احمد', groups: [VALID_GROUP], tookMs: 12 });
    assert.equal(out.query, 'احمد');
    assert.equal(out.groups.length, 1);
    const group = out.groups[0];
    assert.equal(group.domain, 'qualityObservations');
    assert.equal(group.label, 'ملاحظات الجودة');
    assert.equal(group.total, 7);
    assert.equal(group.truncated, true);
    assert.equal(group.results.length, 1);
    assert.equal(group.results[0].recordId, 'obs-1');
    assert.equal(group.results[0].subtitle, 'أحمد');
    assert.deepEqual(group.results[0].matchedFields, ['الملاحظات']);
  });

  it('null, arrays, primitives and bodies without groups degrade to the empty response', () => {
    for (const junk of [null, undefined, 42, 'x', [], {}]) {
      const out = sanitizeSearchApiResponse(junk);
      assert.deepEqual(out.groups, [], String(junk));
    }
    assert.equal(sanitizeSearchApiResponse({ query: 'احمد' }).query, 'احمد');
  });

  it('a group with an unknown domain is dropped (it could never render or navigate)', () => {
    const out = sanitizeSearchApiResponse({
      query: 'x',
      groups: [{ domain: 'hacked', label: '؟', results: [VALID_RESULT], total: 1 }],
    });
    assert.deepEqual(out.groups, []);
  });

  it('a group whose results is not an array contributes nothing', () => {
    const out = sanitizeSearchApiResponse({
      query: 'x',
      groups: [
        { domain: 'employees', label: 'الموظفون', results: 'oops', total: 3 },
        { domain: 'employees', label: 'الموظفون' },
      ],
    });
    assert.deepEqual(out.groups, []);
  });

  it('results missing recordId or title are dropped, valid siblings survive', () => {
    const out = sanitizeSearchApiResponse({
      query: 'x',
      groups: [{
        domain: 'employees',
        label: 'الموظفون',
        results: [
          { domain: 'employees', title: 'بلا معرف' },
          { domain: 'employees', recordId: 'e2', title: '' },
          { domain: 'employees', recordId: 'e3' },
          VALID_RESULT,
          null,
          42,
        ],
        total: 6,
      }],
    });
    assert.equal(out.groups.length, 1);
    assert.deepEqual(out.groups[0].results.map((r) => r.recordId), ['obs-1']);
  });

  it('malformed optional fields degrade per-field, never per-result', () => {
    const out = sanitizeSearchApiResponse({
      query: 'x',
      groups: [{
        domain: 'employees',
        results: [{
          recordId: 'e1',
          title: 'م',
          matchedFields: 'not-an-array',
          metadata: [1, 'ok', null, 'ok2'],
          subtitle: 42,
          date: '01/01/2026',
          status: null,
          month: undefined,
        }],
      }],
    });
    const result = out.groups[0].results[0];
    assert.deepEqual(result.matchedFields, []);
    assert.deepEqual(result.metadata, ['ok', 'ok2']);
    assert.equal(result.subtitle, undefined);
    assert.equal(result.date, '01/01/2026');
    assert.equal(result.status, undefined);
    assert.equal(result.month, undefined);
  });

  it('the strict contract shape is enforced client-side (known keys only)', () => {
    const out = sanitizeSearchApiResponse({
      query: 'x',
      groups: [{
        domain: 'employees',
        results: [{ ...VALID_RESULT, employeeId: 'leak', url: 'https://secret.example.com', token: 'TOK' }],
        total: 1,
      }],
    });
    const keys = Object.keys(out.groups[0].results[0]);
    for (const key of keys) {
      assert.ok(
        ['recordId', 'domain', 'recordType', 'title', 'subtitle', 'metadata', 'matchedFields', 'date', 'status', 'statusValue', 'month'].includes(key),
        `non-contract key survived: ${key}`,
      );
    }
  });

  it('total/truncated stay consistent: total < results collapses to results.length', () => {
    const out = sanitizeSearchApiResponse({
      query: 'x',
      groups: [{
        domain: 'employees',
        results: [VALID_RESULT, { ...VALID_RESULT, recordId: 'r2' }],
        total: 1,
        truncated: true,
      }],
    });
    assert.equal(out.groups[0].total, 2);
    assert.equal(out.groups[0].truncated, false);
  });
});
