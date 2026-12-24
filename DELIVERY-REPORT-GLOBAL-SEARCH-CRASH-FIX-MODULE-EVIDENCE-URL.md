# DELIVERY REPORT — Global Search Crash Fix & Evidence URL Search Across Modules

**Date:** 2026-12-24 · **Branch:** `main` (no commits/pushes — working tree only, per safeguards)

---

## 1. Root cause of the Global Search black-screen failure

The "black screen with only browser Back/Reload available" is what the app looks like when React **unmounts the entire tree** after an uncaught render error — the application has **no root error boundary** (`global-error.tsx`/`error.tsx` do not exist), so any throw inside `GlobalSearch` killed the whole app, leaving only the dark empty shell.

Three causes were established by investigation (reproduction through the live app was not possible — see below):

1. **The TDZ render crash (primary, already fixed).** The row-model `useMemo` factory referenced the destructured `selectable` while it was still initializing (introduced `dc28256`, 2026-09-18; also present in the Nov 20 production artifact). Any panel render with recents or results threw. **Fixed and committed in `710025e`** — verified by executing the real factory from both revisions (pre-fix throws; HEAD returns correct rows). This investigation did not assume it was the cause — it re-audited every path first and confirmed it is the only *render-crash* path in the search UI at HEAD.
2. **No crash containment (the amplifer — fixed in this task).** Because there is no root boundary, *any* future render error anywhere in the panel would again blank the whole app. The audit found three concrete unguarded crash paths reachable from a malformed search payload: `group.results.length/.forEach` on a non-array, `result.matchedFields.includes(...)` on a non-array, and `buildSearchNavigation(...)` on a domain outside the registry. None of these can occur from the current server, but the requirement "an unsuccessful search never crashes the entire application" demands they never *can*.
3. **The development server is wedged (operational, not code).** At the time of writing the server answers a plain `HTTP 500` on **every** route — including `/favicon.ico`, which the middleware matcher explicitly excludes — with zero log/trace output. Even the public `/api/health` fails. This is a wedged `next dev` process (running since 2026-11-16, through a machine sleep/resume at 11:29 on 2026-12-24), not an application defect. **It must be restarted** (not done here — safeguard: do not interrupt the active dev server). Until then, nothing can load in the browser at all.

Live reproduction was therefore impossible twice over (server wedged + real login credentials out of scope), so the diagnosis was made by code audit, dev-log forensics (`Cannot access 'selectable'…` is the only ERROR in the log), and process/system inspection. These are facts, not assumptions.

## 2. Exact files modified

| File | Change |
|---|---|
| `src/lib/search/search-url.ts` | Bounded memo over the canonical core (URL parsing dominates repeated scans); **new** `matchesEvidenceUrl`, `evidenceUrlCoresOfRecord`, `EvidenceLegacyKind`, `EvidenceUrlSearchableRecord` |
| `src/lib/search/search-response.ts` | **NEW** — response sanitizer (`sanitizeSearchApiResponse`), re-validates every group/result against the strict contract |
| `src/lib/search/index.ts` | Barrel exports for the client-safe additions |
| `src/components/search/GlobalSearch.tsx` | `SearchErrorBoundary` around the whole panel; retry button + `retryNonce` on fetch failure; payload runs through the sanitizer before reaching React |
| `src/lib/i18n/dictionary.ts` | One key: `search.retry` (ar + en) |
| `src/components/pages/quality-kpi/ObservationsPage.tsx` | Existing search predicate extended with `matchesEvidenceUrl(o, 'required-string', search)` |
| `src/components/pages/QualityPage.tsx` | same with `'nullable-string'` |
| `src/components/pages/HrDeductionsPage.tsx` | same with `'none'` |
| `src/components/pages/ComplaintsPage.tsx` | same with `'none'` |
| `src/app/api/follow-ups/route.ts` | Server-side `q` filter extended with `matchesEvidenceUrl(r, 'followup', q)` (post-scope, in-memory) |
| `src/app/api/capa-cases/route.ts` | Server-side `search` filter extended with `matchesEvidenceUrl(r, 'capa', search)` (post-scope, in-memory) |
| 4 × new test files | see §6 |

No other files touched; evidence records, storage models, permissions and navigation contracts unchanged.

## 3. How the crash was fixed

Three layers, each independently sufficient to stop a full-app black screen:

- **Containment:** `GlobalSearch` now renders inside its own `SearchErrorBoundary` (an ancestor boundary is required — React routes a render error to the nearest *ancestor*). A throw anywhere inside the panel — hooks included — degrades the panel to its collapsed magnifier icon; clicking it remounts a fresh panel (retry without reloading the app). The rest of the application is untouched.
- **Shape safety:** every `/api/search` payload is re-validated by `sanitizeSearchApiResponse` before it reaches React — non-arrays, missing `recordId`/`title`, unknown domains and non-contract keys are dropped or normalized, so the three audited crash paths can no longer be reached. A malformed response now renders as "no results".
- **Request failure UX:** a failed/non-JSON response already landed in the existing error state; it now carries an explicit **retry** button (`search.retry`) that re-runs the same query via a `retryNonce` in the search effect's dependencies, without collapsing the panel.

The TDZ root cause itself was already fixed in `710025e`; this task added the verification, the containment, and the report correction.

## 4. Modules where evidence URL search is now supported

All six required modules, each through its **existing** search mechanism (no new UI):

| Module | Architecture | Legacy adapter used |
|---|---|---|
| Quality Observations (`ObservationsPage`) | client-side filter on loaded rows | `required-string` |
| Quality Deductions (`QualityPage`) | client-side filter on loaded rows | `nullable-string` |
| HR Deductions (`HrDeductionsPage`) | client-side filter on loaded rows | `none` (evidenceItems only) |
| Complaints (`ComplaintsPage`) | client-side filter on loaded rows | `none` (evidenceItems only) |
| Daily Follow-up (`/api/follow-ups` `q=`) | **server-side** search | `followup` (evidence + attachments[]) |
| CAPA Cases (`/api/capa-cases` `search=`) | **server-side** search | `capa` (correctiveEvidence + attachments objects + evidenceItems) |

Client-side pages reuse rows already loaded by their existing queries (zero new reads). Server routes match post-scope, in-memory over rows they already hold (zero new reads — test-asserted ordering: scope filter runs first). Both routes then paginate/sort exactly as before, so a URL match is findable on any page. Supported matching: full URL, domain, path slice, distinctive identifier, partial text; protocol/`www`/query-string/fragment/trailing-slash/case/percent-encoding differences tolerated; the overly-broad guard (scheme/TLD tokens, <3-char terms) matches Global Search behavior exactly — one shared implementation, no duplicates.

## 5. Modules that could not be supported, and why

- **None of the six required modules** were excluded.
- Out-of-scope by data model (no URL evidence exists to search): `requests`, `attendance`, `travelDeals` (no evidence fields anywhere in their types/write paths).
- Deliberately not URL-searchable, per the data model: **narrative** evidence (`correctiveEvidence` prose, legacy free-text evidence) and **attachment names** — the existing `classifyEvidence` marks them text; tests pin that they never act as URLs.
- `employeeDocuments` holds external URLs but is excluded from search **by its own doctrine** (restricted employee data must never surface in search) — unchanged.

## 6. Tests executed and actual results

New focused suites (all passing):
- `src/lib/search/__tests__/module-evidence-search.test.ts` — matcher matrix across every storage shape (full URL, domain/path/identifier, protocol+www+query+fragment+case, percent-encoded Arabic, narrative/name exclusion, overly-broad guard, no-evidence, malformed values, empty query, multiple links) + source pins for all six wirings + containment pins.
- `src/lib/search/__tests__/search-response.test.ts` — sanitizer contract (valid passthrough, junk → empty, unknown domain dropped, broken results dropped per-item, strict contract keys, total/truncated consistency).
- `src/app/api/follow-ups/__tests__/evidence-search.test.ts` — real route end-to-end: full URL/domain/path/identifier, legacy evidence + attachments, token non-searchability, text-search regression, period bound preserved for URL matches, out-of-scope invisible through its exact URL, 403 without permission.
- `src/app/api/capa-cases/__tests__/evidence-search.test.ts` — real route end-to-end: attachment URL/domain/path, narrative/name exclusion, signature param not a key, text/capaId regression, optional-link scope rule through the URL.

**Full regression batch: 483 tests, 480 pass, 3 fail** (23 suites: all search suites, both modified routes' existing suites — period-filtering, resolution, acceptance-pagination-analytics, locate, pagination — scope suites M0.5/M0.4, permission regressions M0.2/M0.2.1, security CAPA, global-fix, unified-notifications). The 3 failures are **exactly the pre-existing baseline**, recorded before any change and failing identically before and after:
1. `global-search.test.ts` › *24. highlight integration* — greps `EmployeesPage.tsx` for `useRecordHighlight(`, which the current page source no longer contains.
2–3. `evidence-items.test.ts` › traversal-segments + forged-provenance cases — the latter exposes a real pre-existing gap in `sanitizeEvidenceItems` (keeps client-forged `createdBy`), unrelated to search; `evidence-items.ts` was not modified.

Browser testing was **not** performed (dev server wedged; see §1) and is not claimed.

## 7. TypeScript and ESLint results

- `tsc --noEmit` (whole project): **exit 0** (two transient errors in new code were fixed — a type-narrowing temp in the sanitizer, a cast on a malformed-fixture test).
- ESLint on all 16 touched files: **exit 0**, no warnings.

## 8. Known limitations

1. Evidence matching is case-insensitive across the whole URL (same deliberate Global Search trade-off; stored data never rewritten).
2. Identifiers living **only** in a URL's query string are not searchable alone (token-privacy trade-off); pasting the full URL still matches because both sides drop the same variation.
3. URL matching participates as an **OR** with the existing text fields inside each module's current filter; it does not extend to modules' non-search filters (status/date/category tabs) — by design.
4. Client-side modules match against the rows those pages already load (their existing architecture); a record outside the currently loaded filter set (e.g. follow-ups' period bound) is found only within it — identical to how text search behaves there.
5. The dev server on this machine is wedged and must be restarted by the user (safeguard: not interrupted here); production builds made before `710025e` still contain the search-panel crash and need a rebuild/redeploy.

## 9. Manual testing instructions

0. **Restart the dev server first** (`Ctrl+C`, then `npm run dev`). Every route currently answers a plain 500 with nothing logged — this is a wedged long-running process, not a code defect. (Verified even `/favicon.ico` fails.)
1. **Global Search:** `Ctrl+K` → paste an evidence URL from any of the six modules (`https://…`) → the record appears with the 🔗 chip; Enter opens/highlights it. Try `domain`, `path/slice`, `12345`-style identifiers, a re-cased URL with `?utm=x#top`, and a bogus URL → empty results, no crash.
2. **Failure path:** stop the server or submit while it is down → the panel shows the error message with **إعادة المحاولة / Retry**; click it after the server returns — the same query re-runs without reloading the app.
3. **Module-level:** on each of the six pages, paste the same evidence URL into that page's existing search field → the record appears; try a domain/path fragment; confirm name/ID/text searches, status/date/category filters, sorting and pagination behave exactly as before.
4. **Permissions:** sign in as a user whose scope excludes the record's employee (or without the module permission) → the same URL finds nothing on that module (and Global Search shows no group); admin sees it.
5. **Containment (dev-only):** temporarily seed a record with a malformed evidence value — search never crashes the app; worst case the panel degrades to its icon, which clicking restores.
