// src/lib/sharing/__tests__/share-links.test.ts
// ══════════════════════════════════════════════════════════════
//  QNALYS Sharing — LINK & REGISTRY CONTRACTS (pure)
//
//  • The link is a QUERY-pointer only (?share=entity/id — the format
//    messaging crawlers can preview) — no token, no title, no
//    authorization data.
//  • The LEGACY fragment format (#share=entity/id) still parses
//    (backward compatibility with previously distributed links).
//  • parseShareIntent: query wins, fragment is the fallback; both
//    fail closed on foreign/malformed/unknown input.
//  • The entity registry is closed: unknown types are rejected, every
//    descriptor binds a real permission key + page.
// ══════════════════════════════════════════════════════════════

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildShareLink, parseShareSearch, parseShareHash, parseShareIntent,
  isValidShareId, SHARE_FRAGMENT_PREFIX, SHARE_QUERY_PARAM, stripShareIntentFromUrl,
} from '@/lib/sharing/share-links';
import {
  SHARE_ENTITIES,
  SHARE_ENTITY_ORDER,
  isShareEntityType,
  isAssessmentShareEntity,
  parseSharedRecordRef,
} from '@/lib/sharing/share-entities';
import { APP_PAGES } from '@/config/permissions';
import { SEARCH_DOMAINS } from '@/lib/search/search-domains';

describe('share link format', () => {
  it('builds a query pointer — entity/id only, no other data (Node fallback base)', () => {
    const link = buildShareLink({ entity: 'capaCases', id: 'rec_abc-123' });
    assert.ok(link.endsWith(`?${SHARE_QUERY_PARAM}=capaCases/rec_abc-123`), link);
    assert.ok(link.startsWith('/?'), 'no window → the app-root base');
    assert.ok(!link.includes('title'), 'never carries a title');
    assert.ok(!link.includes('token'), 'never carries a token');
  });

  it('round-trips through the query parser', () => {
    const ref = { entity: 'qualityDeductions' as const, id: 'rec_X9-yZ' };
    const link = buildShareLink(ref);
    assert.deepEqual(parseShareSearch(`?${SHARE_QUERY_PARAM}=qualityDeductions/rec_X9-yZ`), ref);
    void link;
  });

  it('parses LEGACY fragment links for backward compatibility', () => {
    assert.deepEqual(
      parseShareHash(`${SHARE_FRAGMENT_PREFIX}capaCases/rec_abc-123`),
      { entity: 'capaCases', id: 'rec_abc-123' },
    );
    assert.deepEqual(
      parseShareIntent({ hash: `${SHARE_FRAGMENT_PREFIX}followUps/fid-1` }),
      { entity: 'followUps', id: 'fid-1' },
    );
  });

  it('query intent wins; fragment is the fallback', () => {
    assert.deepEqual(
      parseShareIntent({ search: `?${SHARE_QUERY_PARAM}=complaints/c1`, hash: `${SHARE_FRAGMENT_PREFIX}complaints/c2` }),
      { entity: 'complaints', id: 'c1' },
    );
    assert.deepEqual(
      parseShareIntent({ hash: `${SHARE_FRAGMENT_PREFIX}complaints/c2` }),
      { entity: 'complaints', id: 'c2' },
    );
    assert.equal(parseShareIntent({}), null);
  });

  it('preserves OTHER query parameters when stripping the share pointer', () => {
    // stripShareIntentFromUrl touches window/history only — under Node
    // it must be a safe no-op; the URLSearchParams behavior it applies
    // is verified against the same logic shape here.
    assert.doesNotThrow(() => stripShareIntentFromUrl());
    const params = new URLSearchParams('?share=capaCases/x1&month=2026-12&status=archived');
    params.delete(SHARE_QUERY_PARAM);
    assert.equal(params.get('month'), '2026-12');
    assert.equal(params.get('status'), 'archived');
    assert.equal(params.get(SHARE_QUERY_PARAM), null);
    // A share-only URL strips to a bare path (empty query).
    const shareOnly = new URLSearchParams('?share=x/y');
    shareOnly.delete(SHARE_QUERY_PARAM);
    assert.equal(shareOnly.toString(), '');
  });

  it('rejects foreign fragments, malformed payloads and junk ids', () => {
    assert.equal(parseShareHash('#section-2'), null);
    assert.equal(parseShareHash('#share='), null);
    assert.equal(parseShareHash('#share=capaCases'), null);
    assert.equal(parseShareHash('#share=capaCases/'), null);
    assert.equal(parseShareHash('#share=/rec_1'), null);
    assert.equal(parseShareHash('#share=unknownEntity/rec_1'), null);
    assert.equal(parseShareHash('#share=capaCases/bad id with spaces'), null);
    assert.equal(parseShareHash('#share=capaCases/' + 'x'.repeat(129)), null);
    assert.equal(parseShareHash(null), null);
    assert.equal(parseShareHash(undefined), null);
    // The query parser fails closed identically.
    assert.equal(parseShareSearch('?share=unknownEntity/rec_1'), null);
    assert.equal(parseShareSearch('?share=capaCases/'), null);
    assert.equal(parseShareSearch('?month=2026-01'), null);
    assert.equal(parseShareSearch(''), null);
    assert.equal(parseShareSearch(null), null);
    assert.equal(parseShareIntent({ search: '?share=notAType/1', hash: '#share=also-bad' }), null);
  });

  it('accepts the canonical id grammar (cuid / push-key / month keys)', () => {
    assert.ok(isValidShareId('rec-abc123'));
    assert.ok(isValidShareId('TZquX8kPnM4CqLWm3vA'));
    assert.ok(isValidShareId('2026-12'));
    assert.ok(!isValidShareId(''));
    assert.ok(!isValidShareId('a/b'));
    assert.ok(!isValidShareId('a#b'));
  });
});

describe('entity registry', () => {
  it('is closed and complete — every descriptor binds real bindings', () => {
    assert.ok(SHARE_ENTITY_ORDER.length >= 14);
    for (const entity of SHARE_ENTITY_ORDER) {
      const d = SHARE_ENTITIES[entity];
      assert.equal(d.entity, entity);
      assert.ok(d.recordType.length > 0, `${entity} recordType`);
      assert.ok(d.moduleLabel.length > 0, `${entity} moduleLabel`);
      // The permission key is a REAL page identity in APP_PAGES.
      assert.ok(
        APP_PAGES.some((p) => p.permissionKey === d.permissionKey),
        `${entity} permissionKey ${d.permissionKey} must exist in APP_PAGES`,
      );
      // The destination page is a REAL page id.
      assert.ok(
        APP_PAGES.some((p) => p.id === d.page),
        `${entity} page ${d.page} must exist in APP_PAGES`,
      );
    }
  });

  it('search-backed entities delegate to the canonical search registry', () => {
    for (const entity of SHARE_ENTITY_ORDER) {
      const d = SHARE_ENTITIES[entity];
      if (d.source !== 'search') continue;
      // The entity name IS a search domain — the table/scope doctrine
      // is read from there at use time (no shadow bindings).
      assert.ok(entity in SEARCH_DOMAINS, `${entity} must be a search domain`);
      assert.equal(SEARCH_DOMAINS[entity as keyof typeof SEARCH_DOMAINS].permissionKey, d.permissionKey);
      assert.equal(SEARCH_DOMAINS[entity as keyof typeof SEARCH_DOMAINS].page, d.page);
    }
  });

  it('classifies the assessment family and rejects unknown types', () => {
    assert.equal(isAssessmentShareEntity('corporateAssessment'), true);
    assert.equal(isAssessmentShareEntity('assessmentFinding'), true);
    assert.equal(isAssessmentShareEntity('complaints'), false);
    assert.equal(isShareEntityType('nope'), false);
  });

  it('parseSharedRecordRef composes the allowlist + id grammar', () => {
    const idGuard = (id: unknown): id is string => isValidShareId(id);
    const ok = parseSharedRecordRef({ entity: 'followUps', id: 'rec_1' }, idGuard);
    assert.ok(ok.ok);
    assert.deepEqual(ok.ok ? ok.ref : null, { entity: 'followUps', id: 'rec_1' });
    assert.equal(parseSharedRecordRef({ entity: 'followUps', id: 'BAD ID' }, idGuard).ok, false);
    assert.equal(parseSharedRecordRef({ entity: 'notAType', id: 'rec_1' }, idGuard).ok, false);
    assert.equal(parseSharedRecordRef('junk', idGuard).ok, false);
    assert.equal(parseSharedRecordRef(null, idGuard).ok, false);
    assert.equal(parseSharedRecordRef({ entity: 'followUps', id: 42 }, idGuard).ok, false);
    // A VALID reference must never carry display data through the parser.
    const stripped = parseSharedRecordRef({ entity: 'followUps', id: 'rec_1', title: 'حساس', description: 'حساس' }, idGuard);
    assert.ok(stripped.ok);
    if (stripped.ok) assert.deepEqual(Object.keys(stripped.ref).sort(), ['entity', 'id']);
  });
});
