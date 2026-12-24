// ══════════════════════════════════════════════════════════════
//  §URL-EVIDENCE-MODULES — module-level evidence URL search
//
//  Pure tests for the ONE shared matcher every module search field
//  consumes (client pages + server list routes), plus source-contract
//  pins proving each module's existing search actually calls it with
//  the right legacy adapter — and that the Global Search panel is
//  containment-hardened (§SEARCH-CONTAINMENT).
//
//  Pure imports only — no db, no HTTP, no Firebase.
// ══════════════════════════════════════════════════════════════

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  matchesEvidenceUrl,
  evidenceUrlCoresOfRecord,
} from '@/lib/search';

const srcOf = (rel: string): string =>
  fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

const URL_FULL = 'https://docs.example.com/quality/evidence/12345';

function link(id: string, url: string) {
  return { id, type: 'link' as const, url };
}

// One record shape per storage format (the exact shapes §EVIDENCE-ITEMS
// documents, verbatim).
const OBS_LEGACY = { evidence: 'https://legacy.example.org/obs/77' };                       // required-string
const QD_ITEMS = { evidence: null, evidenceItems: [link('e', URL_FULL)] };                  // nullable-string
const HRD_ITEMS = { evidenceItems: [link('h', 'https://hr.example.com/ded/555')] };         // none
const FU_BOTH = {                                                                           // followup
  evidence: 'https://fu.example.net/main/31',
  attachments: ['https://fu.example.net/att/32', 'نص ليس رابطا'],
};
const CAPA_ATT = {                                                                          // capa
  correctiveEvidence: 'وصف نصي سردي للإجراء',
  attachments: [{ id: 'a1', name: 'doc', url: 'https://capa.example.com/capa/55' }],
};

describe('§URL-EVIDENCE-MODULES — matchesEvidenceUrl (pure)', () => {
  it('full URL matches every storage shape through its own adapter', () => {
    assert.equal(matchesEvidenceUrl(QD_ITEMS, 'nullable-string', URL_FULL), true);
    assert.equal(matchesEvidenceUrl(HRD_ITEMS, 'none', 'https://hr.example.com/ded/555'), true);
    assert.equal(matchesEvidenceUrl(OBS_LEGACY, 'required-string', 'https://legacy.example.org/obs/77'), true);
    assert.equal(matchesEvidenceUrl(FU_BOTH, 'followup', 'https://fu.example.net/main/31'), true);
    assert.equal(matchesEvidenceUrl(CAPA_ATT, 'capa', 'https://capa.example.com/capa/55'), true);
  });

  it('protocol, www, query, fragment, trailing slash and case differences are tolerated', () => {
    const variant = 'HTTP://WWW.Docs.Example.COM/quality/evidence/12345/?utm=x#top';
    assert.equal(matchesEvidenceUrl(QD_ITEMS, 'nullable-string', variant), true);
    // A DIFFERENT protocol on the query side still matches the stored core.
    assert.equal(matchesEvidenceUrl(QD_ITEMS, 'nullable-string', 'https://docs.example.com/quality/evidence/12345'), true);
  });

  it('domain, path slice and distinctive identifier queries all match', () => {
    assert.equal(matchesEvidenceUrl(QD_ITEMS, 'nullable-string', 'docs.example.com'), true);
    assert.equal(matchesEvidenceUrl(QD_ITEMS, 'nullable-string', 'quality/evidence'), true);
    assert.equal(matchesEvidenceUrl(QD_ITEMS, 'nullable-string', '12345'), true);
  });

  it('follow-ups attachments[] URLs match; the non-URL attachment stays text', () => {
    assert.equal(matchesEvidenceUrl(FU_BOTH, 'followup', 'fu.example.net/att/32'), true);
    assert.equal(matchesEvidenceUrl(FU_BOTH, 'followup', 'نص ليس رابطا'), false);
  });

  it('CAPA attachment objects match; the correctiveEvidence narrative never becomes a URL', () => {
    assert.equal(matchesEvidenceUrl(CAPA_ATT, 'capa', 'capa.example.com/capa/55'), true);
    assert.equal(matchesEvidenceUrl(CAPA_ATT, 'capa', 'وصف نصي سردي'), false);
    // The attachment NAME is not a search key either.
    const nameTrap = {
      attachments: [{ name: 'https://evil.example.com', url: 'https://real.example.com/a' }],
    };
    assert.equal(matchesEvidenceUrl(nameTrap, 'capa', 'https://evil.example.com'), false);
    assert.equal(matchesEvidenceUrl(nameTrap, 'capa', 'https://real.example.com/a'), true);
  });

  it('percent-encoded evidence matches its decoded Arabic path and identifier', () => {
    const rec = { evidenceItems: [link('e', 'https://files.example.com/%D9%85%D9%84%D9%81/4321')] };
    assert.equal(matchesEvidenceUrl(rec, 'none', 'ملف/4321'), true);
    assert.equal(matchesEvidenceUrl(rec, 'none', '4321'), true);
  });

  it('overly-broad guard: scheme/TLD tokens and short fragments never match evidence', () => {
    for (const blocked of ['http', 'https', 'com', 'html', 'om', 'ab']) {
      assert.equal(matchesEvidenceUrl(QD_ITEMS, 'nullable-string', blocked), false, blocked);
    }
  });

  it('records without evidence never match; malformed values never throw', () => {
    assert.equal(matchesEvidenceUrl({}, 'none', 'https://x.example.com/1'), false);
    // Malformed STORED shapes (runtime data is not trusted to be typed).
    const junk = {
      evidenceItems: [null, 42, { id: 'x', type: 'link' }, 'str', { id: 'y', type: 'image' }],
    } as never;
    assert.equal(matchesEvidenceUrl(junk, 'none', 'https://x.example.com/1'), false);
    assert.equal(matchesEvidenceUrl({ evidence: 42 as unknown as string }, 'required-string', 'https://x.example.com/1'), false);
  });

  it('empty and whitespace queries match nothing (module filters stay no-ops)', () => {
    assert.equal(matchesEvidenceUrl(QD_ITEMS, 'nullable-string', ''), false);
    assert.equal(matchesEvidenceUrl(QD_ITEMS, 'nullable-string', '   '), false);
  });

  it('multiple evidence links on one record are all searchable', () => {
    const rec = {
      evidenceItems: [link('a', 'https://multi.example.com/alpha-11'), link('b', 'https://multi.example.com/beta-22')],
    };
    assert.deepEqual(evidenceUrlCoresOfRecord(rec, 'none'), [
      'multi.example.com/alpha-11',
      'multi.example.com/beta-22',
    ]);
    assert.equal(matchesEvidenceUrl(rec, 'none', 'beta-22'), true);
    assert.equal(matchesEvidenceUrl(rec, 'none', 'alpha-11'), true);
  });
});

describe('§URL-EVIDENCE-MODULES — every module search field is wired to the shared matcher', () => {
  it('client-side pages call it inside their EXISTING search predicate', () => {
    assert.match(
      srcOf('src/components/pages/quality-kpi/ObservationsPage.tsx'),
      /matchesEvidenceUrl\(o, 'required-string', search\)/,
    );
    assert.match(
      srcOf('src/components/pages/QualityPage.tsx'),
      /matchesEvidenceUrl\(d, 'nullable-string', search\)/,
    );
    assert.match(
      srcOf('src/components/pages/HrDeductionsPage.tsx'),
      /matchesEvidenceUrl\(d, 'none', search\)/,
    );
    assert.match(
      srcOf('src/components/pages/ComplaintsPage.tsx'),
      /matchesEvidenceUrl\(c, 'none', search\)/,
    );
  });

  it('server-side list routes call it post-scope, in-memory (no extra reads)', () => {
    const fu = srcOf('src/app/api/follow-ups/route.ts');
    assert.match(fu, /matchesEvidenceUrl\(r, 'followup', q\)/);
    // The CALL (not the import) sits INSIDE the post-scope q filter.
    assert.ok(
      fu.indexOf('READ SCOPE (M0.5)') < fu.indexOf("matchesEvidenceUrl(r, 'followup', q)"),
      'evidence matching must run after the scope filter',
    );
    const capa = srcOf('src/app/api/capa-cases/route.ts');
    assert.match(capa, /matchesEvidenceUrl\(r, 'capa', search\)/);
    assert.ok(
      capa.indexOf('READ SCOPE (M0.5') < capa.indexOf("matchesEvidenceUrl(r, 'capa', search)"),
      'evidence matching must run after the scope filter',
    );
  });
});

describe('§SEARCH-CONTAINMENT — the panel can never unmount the application', () => {
  it('GlobalSearch renders inside its own error boundary with retry + sanitizer', () => {
    const ui = srcOf('src/components/search/GlobalSearch.tsx');
    assert.match(ui, /class SearchErrorBoundary/);
    assert.match(ui, /getDerivedStateFromError/);
    assert.match(ui, /<SearchErrorBoundary>/);
    assert.match(ui, /sanitizeSearchApiResponse\(data\)\.groups/);
    assert.match(ui, /setRetryNonce/);
    assert.match(ui, /search\.retry/);
  });

  it('the retry affordance exists in the dictionary with both locales', () => {
    // Keyed dictionary entries carry BOTH values (§20.1 suite asserts
    // this globally); pin the exact key here for the search panel.
    const dict = srcOf('src/lib/i18n/dictionary.ts');
    assert.match(dict, /'search\.retry': \{ ar: '.+', en: '.+' \}/);
  });
});
