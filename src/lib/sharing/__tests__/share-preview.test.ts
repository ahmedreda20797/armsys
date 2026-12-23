// src/lib/sharing/__tests__/share-preview.test.ts
// ══════════════════════════════════════════════════════════════
//  QNALYS Sharing — CRAWLER PREVIEW METADATA (pure)
//
//  Simulates the messaging-platform crawler surface WITHOUT any
//  authenticated access: the metadata builder receives ONLY the raw
//  query value + request origin — exactly what an unauthenticated
//  crawler request carries — and must never produce record data.
//
//  • Every supported entity type resolves its title from the
//    CANONICAL APP_PAGES label of its owning page + the platform.
//  • The description is the ONE approved generic platform text.
//  • Unknown entity / invalid id / missing origin → null (the route
//    then emits nothing — the ordinary brand metadata applies).
//  • Privacy: no record fields, no client-trusted text, no RTDB
//    dependency (the module is pure — importing it must not touch db).
// ══════════════════════════════════════════════════════════════

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildSharePreviewMetadata,
  resolveRequestOrigin,
  SHARE_PREVIEW_DESCRIPTION,
  SHARE_PREVIEW_SITE_NAME,
  SHARE_PREVIEW_IMAGE_PATH,
} from '@/lib/sharing/share-preview';
import { SHARE_ENTITIES, SHARE_ENTITY_ORDER } from '@/lib/sharing/share-entities';
import { localizedPageLabel } from '@/config/permissions';

const ORIGIN = 'https://q-nalys.vercel.app';

describe('origin resolution (proxy-aware, fail closed)', () => {
  it('resolves the forwarded host/proto pair', () => {
    assert.equal(resolveRequestOrigin('q-nalys.vercel.app', 'https'), ORIGIN);
    assert.equal(resolveRequestOrigin('q-nalys.vercel.app', 'https,http'), ORIGIN);
    assert.equal(resolveRequestOrigin('localhost:3000', 'http'), 'http://localhost:3000');
  });

  it('rejects malformed hosts/schemes instead of guessing', () => {
    assert.equal(resolveRequestOrigin(null, 'https'), null);
    assert.equal(resolveRequestOrigin('not a host', 'https'), null);
    assert.equal(resolveRequestOrigin('example.com', 'javascript'), null);
    assert.equal(resolveRequestOrigin('example.com', null), null);
    assert.equal(resolveRequestOrigin('..', 'https'), null);
  });
});

describe('per-entity preview metadata', () => {
  it('every supported entity gets «{canonical page label} | QNALYS» + the generic description', () => {
    for (const entity of SHARE_ENTITY_ORDER) {
      const meta = buildSharePreviewMetadata(`${entity}/rec_1`, ORIGIN);
      assert.ok(meta, entity);
      const expectedLabel = localizedPageLabel(SHARE_ENTITIES[entity].page, 'ar');
      assert.equal(meta!.title, `${expectedLabel} | ${SHARE_PREVIEW_SITE_NAME}`, entity);
      assert.equal(meta!.description, SHARE_PREVIEW_DESCRIPTION);
      assert.equal(meta!.openGraph.siteName, SHARE_PREVIEW_SITE_NAME);
      assert.equal(meta!.openGraph.type, 'website');
      // Open Graph completeness (§METADATA).
      assert.equal(meta!.openGraph.title, meta!.title);
      assert.equal(meta!.openGraph.description, meta!.description);
      assert.ok(meta!.openGraph.url.startsWith(`${ORIGIN}/?share=${entity}/`), entity);
      assert.equal(meta!.openGraph.images[0].url, `${ORIGIN}${SHARE_PREVIEW_IMAGE_PATH}`);
      // Twitter card.
      assert.equal(meta!.twitter.card, 'summary');
      assert.equal(meta!.twitter.title, meta!.title);
      assert.ok(meta!.twitter.images[0].startsWith(ORIGIN));
    }
  });

  it('spot-checks the spec examples through the SAME registry', () => {
    assert.equal(buildSharePreviewMetadata('travelDeals/r1', ORIGIN)!.title, 'السفر | QNALYS');
    assert.equal(buildSharePreviewMetadata('qualityObservations/r1', ORIGIN)!.title, 'ملاحظات الجودة | QNALYS');
    assert.equal(buildSharePreviewMetadata('employees/r1', ORIGIN)!.title, 'الموظفين | QNALYS');
    assert.equal(buildSharePreviewMetadata('complaints/r1', ORIGIN)!.title, 'شكاوى العملاء | QNALYS');
    assert.equal(buildSharePreviewMetadata('corporateAssessment/r1', ORIGIN)!.title, 'التقييم المؤسسي والتحسين | QNALYS');
  });

  it('the canonical share destination preserves the record id in the URL only', () => {
    const meta = buildSharePreviewMetadata('travelDeals/TZquX8kPnM4CqLWm3vA', ORIGIN)!;
    assert.equal(meta.openGraph.url, `${ORIGIN}/?share=travelDeals/TZquX8kPnM4CqLWm3vA`);
    // The id never appears in the preview TEXT.
    assert.ok(!meta.title.includes('TZquX8kPnM4CqLWm3vA'));
    assert.ok(!meta.description.includes('TZquX8kPnM4CqLWm3vA'));
  });
});

describe('fail-closed payloads', () => {
  it('unknown entity, malformed id, junk and missing origin produce NO metadata', () => {
    assert.equal(buildSharePreviewMetadata('notAType/rec_1', ORIGIN), null);
    assert.equal(buildSharePreviewMetadata('capaCases/bad id', ORIGIN), null);
    assert.equal(buildSharePreviewMetadata('capaCases/', ORIGIN), null);
    assert.equal(buildSharePreviewMetadata('capaCases', ORIGIN), null);
    assert.equal(buildSharePreviewMetadata('', ORIGIN), null);
    assert.equal(buildSharePreviewMetadata(undefined, ORIGIN), null);
    assert.equal(buildSharePreviewMetadata(null, ORIGIN), null);
    assert.equal(buildSharePreviewMetadata('capaCases/rec_1', null), null, 'no origin → no preview (never a relative guess)');
    assert.equal(buildSharePreviewMetadata('capaCases/' + 'x'.repeat(129), ORIGIN), null);
  });
});

describe('privacy invariants', () => {
  it('the whole metadata TEXT carries ONLY registry-derived content — never record data', () => {
    // The record id is the routing pointer: it legitimately lives in
    // og:url (the canonical destination) but must NEVER appear in any
    // preview TEXT surface (title/description).
    const meta = buildSharePreviewMetadata('complaints/SUPER-SENSITIVE-5', ORIGIN)!;
    const textSurfaces = [meta.title, meta.description, meta.twitter.title, meta.twitter.description];
    for (const text of textSurfaces) {
      assert.ok(!text.includes('SUPER-SENSITIVE-5'), 'record ids never leak into preview text');
    }
    assert.equal(meta.openGraph.url, `${ORIGIN}/?share=complaints/SUPER-SENSITIVE-5`);
    // Structural guarantee: no record-shaped field names anywhere.
    const json = JSON.stringify(meta);
    assert.ok(!json.includes('customerName'));
    assert.ok(!json.includes('employeeName'));
    assert.ok(!json.includes('"mobile"'));
  });

  it('is PURE — the module graph imports no database layer (no RTDB dependency for previews)', async () => {
    // The preview must be derivable without touching RTDB at all: the
    // module's IMPORT statements may not include the db layer,
    // firebase, or a server-only boundary — a source-level contract
    // that keeps the crawler path dependency-free as the module
    // evolves (docblock mentions are irrelevant; only imports count).
    const { readFileSync } = await import('node:fs');
    const { dirname, resolve } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(resolve(here, '../share-preview.ts'), 'utf8');
    const importLines = source.split('\n').filter((l) => /^\s*import\s/.test(l) || /^import\s/.test(l));
    assert.ok(importLines.length >= 3, 'the module has imports to inspect');
    assert.ok(!importLines.some((l) => /lib\/db|firebase|server-only/.test(l)),
      `forbidden import found: ${importLines.filter((l) => /lib\/db|firebase|server-only/.test(l)).join(' | ')}`);
  });
});
