// src/lib/navigation/__tests__/browser-title.test.ts
// ══════════════════════════════════════════════════════════════
//  QNALYS — BROWSER TITLE COMPUTATION (pure)
//
//  The tab title derives from the ONE canonical registry (APP_PAGES
//  through localizedPageLabel) with the Header's identity rule:
//  registered identity title wins UNLESS it merely restates the
//  registry's Arabic label (then the LOCALIZED label wins so English
//  users get translated names). Unknown pages degrade to the brand.
// ══════════════════════════════════════════════════════════════

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  pageTitleFor, BROWSER_TITLE_DEFAULT, BROWSER_TITLE_BRAND,
} from '@/lib/navigation/browser-title';
import { APP_PAGES, localizedPageLabel } from '@/config/permissions';

describe('pageTitleFor', () => {
  it('renders «{registry label} | QNALYS» for every registered page (Arabic)', () => {
    for (const page of APP_PAGES) {
      const title = pageTitleFor(page.id, 'ar');
      assert.equal(title, `${page.title} | ${BROWSER_TITLE_BRAND}`, page.id);
      assert.ok(title.endsWith(` | ${BROWSER_TITLE_BRAND}`));
    }
  });

  it('uses the registry English label for the English locale (titleEn, Arabic fallback)', () => {
    assert.equal(pageTitleFor('employees', 'en'), 'Employees | QNALYS');
    assert.equal(pageTitleFor('connect', 'en'), 'Connect | QNALYS');
    // Pages without titleEn fall back to the Arabic label (the
    // localizedPageLabel contract) — never an invented name.
    for (const page of APP_PAGES) {
      const en = pageTitleFor(page.id, 'en');
      const expected = page.titleEn ?? page.title;
      assert.equal(en, `${expected} | ${BROWSER_TITLE_BRAND}`, page.id);
    }
  });

  it('a registered identity title overrides (Home → مركز القيادة, matching its header)', () => {
    assert.equal(pageTitleFor('home', 'ar', 'مركز القيادة'), 'مركز القيادة | QNALYS');
    assert.equal(pageTitleFor('home', 'en', 'مركز القيادة'), 'مركز القيادة | QNALYS',
      'a real custom identity title wins in both locales');
  });

  it('an identity that merely restates the registry ARABIC label resolves LOCALLY (EN gets the translated name)', () => {
    // The <PageIdentity pageId=…/> pattern restates page.title for the
    // header — the tab must still be locale-aware.
    assert.equal(pageTitleFor('connect', 'en', 'تواصل'), 'Connect | QNALYS');
    assert.equal(pageTitleFor('connect', 'ar', 'تواصل'), 'تواصل | QNALYS');
  });

  it('unknown page ids degrade to the bare brand — never a wrong name', () => {
    assert.equal(pageTitleFor('page-that-does-not-exist', 'ar'), BROWSER_TITLE_BRAND);
    assert.equal(pageTitleFor('', 'ar'), BROWSER_TITLE_BRAND);
  });

  it('the default brand title is the EXISTING static metadata title', () => {
    assert.equal(BROWSER_TITLE_DEFAULT, 'Qnalys — منصة الذكاء التشغيلي');
    void localizedPageLabel;
  });
});
