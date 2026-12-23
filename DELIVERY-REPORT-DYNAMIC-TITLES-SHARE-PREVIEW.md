# DELIVERY REPORT — Dynamic Browser Titles & Smart Share Link Previews

**Date:** 2026-12-23
**Scope:** (1) Dynamic tab titles synced to the active QNALYS page; (2) entity-aware, privacy-safe Open Graph previews for shared links on messaging platforms — both built on the existing SPA navigation, sharing authorization and translation infrastructure.

---

## 1. Files Inspected

| File | Finding |
|---|---|
| `src/app/layout.tsx` | Static brand metadata (`"Qnalys — منصة الذكاء التشغيلي"`, description, favicon icons); awaits `headers()` for the CSP nonce → every route already renders **dynamically** (per-request `generateMetadata` is safe, no rendering-mode change). |
| `src/app/page.tsx` (pre-change) | Client component containing the whole app (providers, page router, history controller, share host/receiver). |
| `src/lib/navigation/qnalys-history.ts`, `src/lib/store.ts` | Zustand store IS the router (`currentPage`, `highlightId`, `navParams`, overlays `employee360`/`departmentHealth`); URL never changes; doctrine: no second router. |
| `src/config/permissions.ts` | `APP_PAGES` (`title`/`titleEn`) + `localizedPageLabel(pageId, locale)` — the ONE canonical page-label source (used by `Header.tsx:282`, sidebar parts, `PageIdentity`). |
| `src/components/shared/PageIdentity.tsx`, `src/hooks/use-page-header.ts` | Pages may register a custom identity title (e.g. Home → `t('home.title')` = «مركز القيادة»); the Header rule is `identity?.title ?? localizedPageLabel(currentPage, locale)`. |
| `src/components/pages/HomePage.tsx` | The only page with a custom identity title; `PageIdentity` normally restates the registry label. |
| `src/lib/i18n/language-context.tsx` | `useLanguage().locale` ('ar'/'en'), persisted, RTL-handled. |
| `src/contexts/AuthContext.tsx` | `useAuth().user/loading` — the auth states the title must respect. |
| `src/lib/sharing/share-entities.ts`, `share-links.ts`, `share-navigation.ts`, `share-records.ts` | Existing sharing system: 14-entity registry (delegating to `SEARCH_DOMAINS`), fragment links, receiver, per-viewer authorization chain (untouched). |
| `public/robots.txt` | Explicitly allows Googlebot, Bingbot, **Twitterbot**, **facebookexternalhit**, `*` → preview crawlers may fetch. |
| `public/*` branding assets | `apple-touch-icon.png` (180×180 PNG, 28 KB) + favicons + SVG wordmarks — the approved `og:image` source (no invented asset). |
| `next.config.ts` | Standalone output; no metadata config conflicts. |
| Existing `document.title` usage | **None** anywhere (only a comment) → no conflict to resolve. |

## 2. Files Created or Modified

**Created:**
- `src/lib/navigation/browser-title.ts` — pure title computation (`pageTitleFor`, `BROWSER_TITLE_DEFAULT`) over the canonical registry.
- `src/components/shell/BrowserTitleController.tsx` — the mounted title synchronizer (store + locale + auth + head observer).
- `src/lib/sharing/share-preview.ts` — pure crawler-metadata builder (`buildSharePreviewMetadata`, `resolveRequestOrigin`) + approved brand constants. **No database import (contract-tested).**
- `src/components/shell/AppRoot.tsx` — the former client page content, relocated **verbatim** (+ the title controller mount), so the route can be a Server Component.
- `src/lib/sharing/__tests__/share-preview.test.ts`, `src/lib/navigation/__tests__/browser-title.test.ts` — new suites.

**Modified:**
- `src/app/page.tsx` — now a thin **Server Component**: `generateMetadata` (share-aware) + `<AppRoot />`.
- `src/lib/sharing/share-links.ts` — `buildShareLink` now emits the **query format** `…/?share=entity/id` (crawler-visible); new `parseShareSearch`/`parseShareIntent`; `stripShareIntentFromUrl` strips the query param (preserving others) **and** legacy fragments; `parseShareHash` kept for backward compatibility.
- `src/components/sharing/ShareLinkReceiver.tsx` — consumes `parseShareIntent` (query first, legacy fragment fallback) and strips both.
- `src/lib/sharing/__tests__/share-links.test.ts` — updated for the query format + backward-compat coverage.
- `src/lib/__tests__/connect-floating-nav.test.ts`, `settings-consolidation.test.ts`, `smart-quality-report-ui.test.ts` — three source-contract tests pointed at the relocated router (`AppRoot.tsx`) + an added `<AppRoot />` wiring assertion (see §7).

**Untouched (deliberately):** all authorization modules (`verify-permission`, `lib/scope`, `share-records.ts`), `middleware.ts`, Connect messaging, navigation architecture, all module pages, the share dialog's behavior (its links simply change format), Firebase config.

## 3. Browser Title Implementation

- **Structure:** `«{page name} | QNALYS»`.
- **Page-name source (mirror of the global Header):**
  1. the page's registered identity title when it is a real custom title (Home → «مركز القيادة», matching its header);
  2. an identity that merely restates the registry's Arabic label resolves to the **localized** registry label (English users get «Connect», never a restated «تواصل»);
  3. otherwise the canonical `APP_PAGES` label via `localizedPageLabel` (Arabic `title` / English `titleEn`, Arabic fallback).
- **Integration:** `BrowserTitleController` (mounted next to the history controller, both sides of the login transition) subscribes to `useAppStore` (currentPage, overlays), `useLanguage().locale` and `useAuth`. Effect re-fires on every relevant change — navigation, locale switch, login/logout.
- **Default & fallback:** while `loading` or unauthenticated (initial load, login screen, **after logout**) → the existing brand title `Qnalys — منصة الذكاء التشغيلي`; unknown page ids → bare `QNALYS` (never a wrong name).
- **Nested/detail views:** Employee 360 / Department Health overlays title as the surface they are («ملف الموظف | QNALYS» / «مركز العمليات | QNALYS»); **shared-record opens** navigate to the entity's owning page through the existing receiver → the title becomes that entity's page name automatically.
- **No stale titles:** a `MutationObserver` head guard re-asserts the intended title if anything (e.g. late-streamed metadata) rewrites it. No second router, no navigation changes.

## 4. Share Preview Architecture & URL Format

- **Generated links (new):** `https://q-nalys.vercel.app/?share={entity}/{id}` — the query IS delivered to servers, so crawlers can read it. **Legacy fragment links** (`…/#share=…`) continue to work end-to-end in the browser (receiver parses both) but produce only the brand preview, since fragments never reach the server.
- **Mechanism:** the root route is now a Server Component whose `generateMetadata` validates the raw `?share=` value against the EXISTING entity registry (`isShareEntityType` + the Connect id grammar — client-supplied values are never trusted) and renders:
  - `og:title` = «{canonical page label} | QNALYS» (registry-derived; **no record read, no RTDB access**);
  - `og:description` = the one approved generic text: «سجل تمت مشاركته من منصة QNALYS لإدارة الجودة والأداء والعمليات.»;
  - `og:site_name` = QNALYS, `og:type` = website, `og:url` = the canonical share URL (origin from proxy-aware `x-forwarded-host`/`x-forwarded-proto`, strictly validated — never guessed);
  - `og:image` = the **existing approved** `/apple-touch-icon.png` (180×180) — no invented asset;
  - Twitter `summary` card mirroring the same values.
- **Normal visits / junk payloads:** `buildSharePreviewMetadata` returns `null` → the route emits **no** metadata → the root layout's brand title/description apply **byte-identically** (verified live).
- **Browser flow:** the receiver strips the `share` param from the address bar, waits for authentication (login-and-return preserved), then resolves per-viewer authorization exactly as before. Fragments are stripped from history; other query parameters are preserved.
- **Live verification (real crawler simulation, `User-Agent: WhatsApp/…`, unauthenticated, against the running dev server):**
  `?share=travelDeals/…` → `<title>السفر | QNALYS</title>` + full OG/Twitter tag set (title/description/site_name/type/url/image+dimensions/alt/card).
  Employees → «الموظفين | QNALYS»; Complaints → «شكاوى العملاء | QNALYS»; Observations → «ملاحظات الجودة | QNALYS»; Assessment → «التقييم المؤسسي والتحسين | QNALYS».
  Ordinary visit, legacy fragment URL, unknown entity, invalid id → all served the unchanged brand title.

## 5. Supported Entity Types

All 14 registered entities work generically (titles via the registry): `qualityDeductions` («الجودة»), `hrDeductions`, `qualityObservations` («ملاحظات الجودة»), `followUps`, `complaints`, `capaCases`, `employees` («الموظفين»), `requests`, `attendance`, `travelDeals` («السفر»), `monthSnapshots`, `corporateAssessment`, `assessmentFinding`, `assessmentImprovementAction` (test covers every one). No new entities, no new share buttons (per scope).

## 6. Privacy / Security Behavior

- The preview is computed from the **entity registry only** — no record read, no DB dependency (source-level import contract is test-enforced).
- Preview **text** contains only: platform identity, the entity's *category* page name (already published by navigation), and the approved generic description. **Never:** employee/customer names, descriptions, notes, financial data, record ids (ids exist solely in `og:url`, the routing pointer — test-asserted).
- Unknown entity / invalid id / unresolvable origin → no preview (brand metadata) — fail closed, no existence/probing signal beyond what a normal visit gives.
- **Nothing in the authorization stack was touched or weakened:** `authorize`, canonical scope resolution, `linkedRecordInScope`, the share allowlist and access-denial behavior are byte-identical; actual record access still flows through the authenticated per-viewer chain. A preview reveals only what the navigation menu already shows.
- All regression suites pass: sharing authorization (15), forward/resolve/audit (16), Connect regression (50) — **81/81**.

## 7. Automated Test Results (executed)

| Suite | Result |
|---|---|
| `share-preview.test.ts` (new) | **8/8** — per-entity titles (all 14), spec spot-checks, canonical URL, fail-closed payloads, origin validation, privacy invariants, pure-module contract |
| `browser-title.test.ts` (new) | **6/6** — every APP_PAGES page × locale, identity override, identity-restatement localization, unknown-page degradation |
| `share-links.test.ts` (updated) | **11/11** — query format, legacy fragments, intent precedence, strip semantics, fail-closed parsing, registry closure |
| Sharing + Connect regression | **81/81** |
| `connect-floating-nav`, `settings-consolidation`, `smart-quality-report-ui` (source-contract suites) | **71/71** — see the note below |

**A regression I introduced and fixed (reported for transparency):** three *source-contract* tests assert the SPA page router's content by reading `src/app/page.tsx`. Relocating the router to `AppRoot.tsx` (required so the route could become a Server Component with `generateMetadata`) made them fail on my second full run. The routing invariant itself was never broken — the tests simply read the old file. I updated the three tests to read `AppRoot.tsx` **and** added an assertion that the root route renders `<AppRoot />`, so the contract is now checked on both ends. Re-run: 71/71 pass.

**Full suite (final run, my tree):** see the summary table in §7.1. **The remaining failures are exactly the pre-existing set verified against a clean-HEAD baseline** (evidence UI ×4, evidence storage/projection ×5, notification-stats POLL tier ×2, search `useRecordHighlight` source-regex, `find-user-by-email.mts`) — none in files touched by this task.

### 7.1 Final full-suite comparison (both runs actually executed)

| | Tests | Pass | Fail |
|---|---|---|---|
| Clean HEAD baseline (temporary git worktree) | 3,847 + 119 | 3,834 + 117 | 13 + 2 |
| **Final run with this task** | **3,922 + 119** | **3,915 + 117** | **7 + 2** |

A name-by-name diff of the final run's failures against the baseline list is **empty** (the only textual difference is the worktree path prefix on `find-user-by-email.test.mts` — the same file). The baseline's extra `.env.example` placeholder failures do not reproduce in the project tree (environment-dependent, unrelated). **No regression remains from this task.**

## 8. TypeScript and ESLint Results

- `tsc --noEmit`: **clean** (0 errors).
- `eslint` on all created/modified files (`page.tsx`, `AppRoot.tsx`, `BrowserTitleController.tsx`, `browser-title.ts`, `share-preview.ts`, `share-links.ts`, `ShareLinkReceiver.tsx`, all three test files): **0 errors, 0 warnings**.

## 9. Known Limitations

1. **Fragment links produce only the brand preview** (inherent: crawlers never receive fragments). Newly generated links use the query format; old distributed links keep working for users. Re-sharing fixes any given link's preview.
2. **og:image is 180×180** — the largest existing approved raster. WhatsApp/Facebook prefer ≥ 300×200; images are optional for `summary` Twitter cards. A future 1200×630 brand banner would improve previews (asset creation was out of scope per the "do not invent an image" rule).
3. **Preview titles are Arabic-first** — crawlers have no locale session; Arabic is the platform's primary language (matches the spec examples).
4. WhatsApp/Facebook/Twitter rendering **not visually verified externally** — no external crawler test was performed; verification was a real HTTP fetch with crawler user-agents against the running dev server (see §4). The 180×180 image may render small on some platforms.
5. Authenticated in-browser title behavior (page navigation, locale switch, logout) verified only through unit tests of the pure computation; the controller wiring itself needs the manual pass below.

## 10. Manual Browser Testing Instructions

**Browser titles** (needs login):
1. Open the app → during load/login the tab shows «Qnalys — منصة الذكاء التشغيلي».
2. Sign in → title becomes «مركز القيادة | QNALYS» (Home, matching its header).
3. Navigate: الموظفين → الجودة → شكاوى العملاء → السفر → التقييم المؤسسي والتحسين → التواصل → التقرير — the title follows each page and matches the sidebar label; switch the language to English → titles switch (e.g. «Employees | QNALYS»).
4. Open an employee profile (Employee 360 overlay) → «ملف الموظف | QNALYS»; close → previous page title returns.
5. Share a record (any «مشاركة» action) → copy link → open it in another browser signed in as a user WITH access: it lands on the record's page with the entity title (e.g. «السفر | QNALYS»); as a user WITHOUT access: neutral notice + the page title stays coherent.
6. Log out → title returns to the brand default (no stale page name).

**Share previews** (no login needed):
7. Send a newly generated share link (`…/?share=entity/id`) to yourself in WhatsApp/Telegram/Slack web and confirm the preview shows e.g. «السفر | QNALYS» + the generic description. (External platform rendering was NOT verified in this delivery.)
8. Paste a legacy `#share=` link → the preview shows the generic QNALYS card; opening it in a logged-in browser still routes to the record.

**Safeguards honored:** no commits, no pushes, no deployments, no Firebase/production changes, no paid dependencies, dev server untouched (read-only HTTP checks only), no unrelated modules modified, no user changes overwritten.
