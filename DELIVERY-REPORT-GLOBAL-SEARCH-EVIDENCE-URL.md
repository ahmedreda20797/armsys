# DELIVERY REPORT — Global Search Enhancement: Evidence Link Search (§URL-EVIDENCE)

**Date:** 2026-12-23 · **Branch:** `main` (no commits/pushes — working tree only)

---

## 1. Existing evidence storage formats discovered

| Record type (RTDB table) | Evidence URL storage | Search domain? |
|---|---|---|
| `qualityObservations` | `evidenceItems[]` (`type:'link'` → `url`) + legacy `evidence: string` (required) | yes |
| `qualityDeductions` | `evidenceItems[]` + legacy `evidence: string \| null` | yes |
| `hrDeductions` | `evidenceItems[]` only | yes |
| `complaints` | `evidenceItems[]` only | yes |
| `capaCases` | `evidenceItems[]` + legacy `correctiveEvidence: string` (narrative) + `attachments: CAPAAttachment[]` (`{name, url}`) | yes |
| `followUps` | `evidenceItems[]` + legacy `evidence: string` + `attachments: string[]` | yes |
| `requests`, `attendance`, `travelDeals` | **no evidence field exists** (verified in `src/types/index.ts` + API write paths) | yes — nothing to index |
| `knowledgeBase`, `monthSnapshots`, `orgNodes`, `users`, `employees` | no evidence URL concept | yes — not applicable |
| Assessment findings/criteria, improvement actions | reference **IDs** (`evidenceIds`, `evidenceRefs`) — not URLs | not a search domain |
| Standards `complianceEvidence` | `documentRef` (free reference into the document architecture) | not a search domain |
| `employeeDocuments` | optional external `url` — **deliberately excluded from Global Search** by its own doctrine (`src/types/index.ts` §17: restricted employee data must not surface in search) | no (by design) |

The canonical multi-item model is `src/lib/evidence-items.ts` (`normalizeEvidenceItems` / `normalizeCapaEvidenceItems` — read-time legacy adapters, non-destructive). Formats **do** differ between modules; every URL-bearing search domain flows through those two resolvers.

## 2. Modules and record types included

Exactly the six search domains that both (a) are registered search domains and (b) actually store evidence URLs: **qualityObservations, qualityDeductions, hrDeductions, complaints, capaCases, followUps**. No new evidence fields were created anywhere (spec §3); `requests`/`attendance`/`travelDeals` were excluded because no evidence storage exists to search.

## 3. Global Search components modified

- **NEW `src/lib/search/search-url.ts`** — pure, client-safe URL matching helpers: `canonicalEvidenceUrlCore`, `evidenceUrlTerms`, `isUrlShaped`, `isGenericUrlTerm`, `MIN_EVIDENCE_TERM_LENGTH`, `EVIDENCE_FIELD_LABEL`.
- `record-matcher.ts` — optional `MatchableField.evidenceUrl` flag + the overly-broad-term guard (evidence-scoped only).
- `adapters.ts` — `evidenceUrlFields()` / `capaEvidenceUrlFields()` helpers; one matchable field per canonical `link` item (cap 10/record) added to the six adapters' `searchableFields`. Projections untouched.
- `search-service.ts` — one line in the query pipeline: terms map through `evidenceUrlTerms` before matching. No new reads, no second pass.
- `search-request.ts` — URL-shaped queries get an extended length cap (`MAX_URL_QUERY_LENGTH = MAX_EVIDENCE_URL_LENGTH` = 2000); regular queries keep the 100-char cap.
- `index.ts` (barrel) — exports the label constant + canonicalizer for the client.
- `GlobalSearch.tsx` — 🔗 indicator chip when `matchedFields` contains `EVIDENCE_FIELD_LABEL`; recent-search redaction (`canonicalEvidenceUrlCore(query) ?? query` — scheme/query-string/fragment never persisted to localStorage). **Hotfix during delivery (TDZ crash in the search panel):** the row-model `useMemo` push closure referenced the outer destructured `selectable` while the factory that initializes it was still running — a `ReferenceError` («Cannot access 'selectable' before initialization») thrown on any render with recent searches or results. **Origin and impact:** the destructuring and the reference were introduced together in commit `dc28256` (2026-09-18), and the same pattern is present in the compiled production artifact `.next-prodbuild` (built 2026-11-20). The crash therefore predates this work and was already live: any search that returned at least one result (or opened with recent searches) threw. Builds made before the fix carry the same defect (verified in the Nov 20 artifact's compiled code; that bundle itself was not executed). Fixed to read the local `sel.length` (identical semantics: selectable rows re-assign the same index, headings never consume it) + regression-pin test. Verified by executing the real factory extracted from both revisions: `ae5710f` throws in both the recents and the results scenario; `HEAD` returns the correct row counts (4 rows / 3 selectable and 6 / 4).
- `i18n/dictionary.ts` — one key: `search.evidenceMatch` (ar + en).

## 4. How evidence URL matching works

At match time only (stored URLs are never rewritten, no migration):

1. **Stored side:** each `link` evidence item → canonical core = `host (minus www.) + percent-decoded path`, with scheme/query-string/fragment/trailing slash stripped. Legacy shapes adapt through the existing `normalizeEvidenceItems`/`normalizeCapaEvidenceItems`.
2. **Query side:** a URL-shaped term (`://` or leading `www.`) maps onto the same canonical core; every other term passes through unchanged, so all existing matching is untouched.
3. Matching then flows through the **existing** `matchRecord` (exact > prefix > contains; AND semantics; scores unchanged) — a full-URL paste scores as an exact field match, a domain as prefix, a path/identifier slice as contains.
4. **Overly-broad guard:** scheme names, `www`, common TLDs/extensions (`http`, `com`, `html`…) and terms shorter than 3 chars never match an *evidence* field alone; regular fields are unaffected.

Security-relevant design decision: **query strings and fragments are excluded from matching on both sides** — signed tokens/private parameters can never become search keys, yet pasting the complete URL (including its query) still finds the record because both sides drop the same variation.

## 5. Authorization and scope behavior

Nothing new was introduced — evidence matching happens **inside** the existing pipeline, after `canViewDomain` (permission gate) and after `applyScope` (canonical employee-scope engine), and results render through the existing adapters/projections. A record is reachable through its evidence URL only if it was already reachable by its text fields. Verified by tests: out-of-scope record invisible even through its exact URL; unauthorized domain produces no group and no existence hint; results never contain the URL, its host, or its token (`SECRET-TOKEN-99` is not a search key and never appears in any response). Evidence URLs are never treated as credentials.

## 6. Performance implications

- **Zero additional database reads**: evidence items derive from the already-fetched, TTL-cached rows (`getAll`), parsed in memory. Test-asserted: exactly one table read per permitted domain, no second pass.
- Cost added: one canonicalization per link item per request (bounded: ≤10 fields/record; URLs ≤2000 chars) and one URL parse per URL-shaped query term. Negligible against the existing per-record field scan.
- Reuses existing limits, pagination (`DEFAULT_GROUP_LIMIT`/`MAX_LIMIT`), truncation, caching and group ordering unchanged.
- Deliberate choice per spec §7: no new index/DB structure — RTDB has no substring index, so any indexed partial-URL lookup would have required a schema/migration. The in-memory approach adds no scan beyond what search already performs.

## 7. Test results

New focused suite `src/lib/search/__tests__/evidence-url-search.test.ts` — **35 tests, all passing**, covering: full URL / partial / domain / path / identifier / percent-encoding (incl. Arabic) / query+fragment tolerance / trailing slash + case + www / multiple links / no-evidence records / all legacy storage shapes / malformed evidence (never crashes) / 10-field cap / URL length validation; security: own-scope hiding, unauthorized-module absence, token non-searchability, URL non-exposure in results and projections, no extra DB reads; regression: name search, RTDB-id search, per-group limits + truncation + view-all, contract-key shape, UI source contract (incl. the §TDZ-FIX pin), bilingual dictionary key.

Combined run with the pre-existing suites (`global-search.test.ts`, `phase63-deep-navigation.test.ts`): **93 tests, 92 pass, 1 fail**.

**Pre-existing baseline failures (recorded BEFORE any change, not caused by this work):**
1. `global-search.test.ts` › *24. highlight integration* — asserts `EmployeesPage.tsx` contains `useRecordHighlight(`; the current page source no longer does. Fails identically before and after.
2–3. `evidence-items.test.ts` › *rejects traversal…* and *strips client-forged provenance…* — the latter exposes a real pre-existing gap unrelated to search: `sanitizeEvidenceItems` keeps a client-forged `createdBy` instead of stripping it (`actual: 'forged'`). Both fail identically before and after; `evidence-items.ts` was not modified.

## 8. TypeScript and ESLint results

- `tsc --noEmit -p tsconfig.json` → **exit 0** (whole project).
- ESLint on all 9 touched files → **exit 0**, no warnings.

## 9. Known limitations

1. Matching is **case-insensitive across the whole URL** (including paths). Chosen deliberately: domains must be case-insensitive and evidence URLs are user-entered free text; the stored URL is never rewritten. Two distinct paths differing *only* by ASCII case would collide as match targets (the record's own navigation is unaffected).
2. Identifiers living **only in the query string** (e.g. `?doc=12345`) are not searchable by that identifier alone — the token-privacy trade-off. Pasting the full URL still finds the record.
3. Legacy free-**text** evidence is not URL-searchable (it is not a URL; `classifyEvidence` keeps it text, and no storage is reinterpreted).
4. The AI `searchARM` tool keeps its own 200-char query validation, so very long URL queries via the AI path are rejected there (the UI/API path accepts up to 2000). Left untouched as out of scope.
5. Pathological data is capped at 10 evidence-link fields per record per search.

## 10. Manual testing instructions

0. **If the app answers a plain `500 Internal Server Error` on every route** (including `/favicon.ico`) and the dev server has been running for a long time or the machine has slept: the `next dev` process is wedged, not the code — nothing reaches the log or trace. Restart `npm run dev`. (Observed 2026-12-24 on a server process running since 2026-11-16, after the machine resumed from sleep.)
1. Open any module above and edit a record (e.g. a quality observation); add evidence of type **رابط** with `https://docs.example.com/quality/evidence/12345`.
2. Press `Ctrl+K`, paste the complete URL → the observation appears, labeled «ملاحظة جودة», with a 🔗 chip and «فتح السجل»; Enter navigates and highlights the row exactly as text-search results do.
3. Repeat with `docs.example.com`, `quality/evidence`, `12345`, and a re-cased/`?utm=x#top` variant — all find the same record.
4. Paste the URL with a fake token appended (`?token=abc`) → still found; searching just `abc` finds nothing.
5. English UI: the chip tooltip reads "Matched via evidence link"; the recent-searches entry shows the stripped core (no scheme/query/fragment).
6. Sign in as a user whose employee scope excludes the record's employee (or without the module permission) and paste the same URL → no results for that domain, no hints.

## Action required — rebuild deployed environments

The TDZ hotfix exists in source only. Every build produced before it — including the Nov 20 production build — contains the search-panel crash. **Rebuild and redeploy** for the fix (and the evidence-link search) to reach any deployed environment.

## Safeguards honored

No commits, no pushes, no deployment, no Firebase/console changes, no migrations, no evidence data modified, no dev-server interruption, and the user's own uncommitted change (`DELIVERY-REPORT-DYNAMIC-TITLES-SHARE-PREVIEW.md`) was left untouched. All test/typecheck/lint executions quoted above actually ran.
