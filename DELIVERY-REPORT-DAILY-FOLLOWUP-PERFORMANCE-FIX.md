# Daily Follow-up — Actual Server-Side Pagination & Performance Fix

**Date:** 2026-11-26 · **Branch:** `main` (uncommitted, as received)
**Final status:** **PARTIALLY FIXED** — the defect is reproduced, fixed, and proven at the API level (real handlers, 34/34 focused tests, deterministic before/after measurements, interleaved timings). Per the task's own rule, VERIFIED FIXED additionally requires an **authenticated browser session**, which this environment cannot produce (no test credentials; `/api/auth/seed-admin` is middleware-blocked). §8 requests the user's manual authenticated pass; the report updates to VERIFIED FIXED the moment that session confirms the runtime behavior.

---

## 1. Actual root cause (measured, not assumed)

The prior remediation claimed "server-side pagination, max 50" was working. It was **true in the tests and false in the running app**: the tests sent `page=1` explicitly; the real page never did. Six defects compounded:

| # | Defect | Evidence |
|---|--------|----------|
| **1** | `useFollowUpsList` sent `page` **only when page > 1** (`if (page && page > 1)`), and the route treated a missing `page` as legacy mode: return the whole filtered period. The default page load was therefore **unpaginated**. | Bench §5: identical handler, identical URL — without `page`: **5,031 records / 7,308.5 KiB / no page meta**; with `page=1`: 50 records / 554 KiB. The old tests passed because they tested the URL the page never sent. |
| **2** | Every filter (status/type/priority/department/search/overdue/due-today) ran **client-side over the full array** (`filtered` memo). Filtering could never reduce what was fetched, and the stat cards counted the slice (wrong once >50 records existed). | Old `FollowUpsPage.tsx` `filtered` block. |
| **3** | The old filter loop called `employees.find(...)` **inside** the per-record loop — N×M on every search keystroke. | Ported verbatim and measured: 7.3–8.7 ms per pass on 5,000 records in Node (before JIT variance), vs 0.19 ms on a 50-record page. |
| **4** | `useDashboardUsers('full')` loaded the Control-Panel directory: requires `controlPanel:view` (**403 for every non-admin, every load**), reads four full tables (users/positions/employees/orgNodes), ships every user's email + permissions — while the page only ever consumed `id/name/role`. | Route read + all four call sites (§responsible-person pickers/name lookups). |
| **5** | The hook's inline `select` was a new function each render → React Query re-ran it every render → `followUps` identity changed → **every downstream useMemo recomputed on every render** (catastrophic at 5,031 records). | `use-queries.ts` — now a module-scope, reference-stable select. |
| **6** | The whole-table **attention scan ran two passes** (`isOverdueFollowUp` then `isDueToday`) on every request — every due date parsed twice, "start of today" recomputed per row (~24 ms of a ~45–66 ms request at 20k rows). | Phase breakdown §6: two passes 12.2 + 12.5 ms → single pass **7.3 ms**. |

**Ruled out (checked, not assumed):** `withEmployee` is one cached employee read, not N+1; employee scope runs before every filter; `/api/follow-ups` has exactly **one reader** (`useFollowUpsList`) — all other hits are POST mutations — so making pagination unconditional cannot truncate any other consumer.

## 2. Files changed

| File | Change |
|------|--------|
| `src/app/api/follow-ups/route.ts` | Pagination is now **the default and the cap is unconditional** (page=1, pageSize=50, clamp 10–50; **no "return everything" escape exists** — `all=1` was removed after being found to be a loophole around the requirement). Server-side push-down: `q` (subject/description/employee name/id), `overdue=1`, `dueToday=1` — applied **before** pagination. `highlight=<id>` returns the page **containing** that record (deep-link parity). `meta.stats` computed over the FULL filtered population in one pass. Deterministic order (date desc, then createdAt desc) owned by the server so page boundaries match the displayed order. Risk scores via canonical `computeRisk` only for the page's employees (≤50 calls instead of 500). Attention set computed in the canonical module's **single-pass** partition. |
| `src/lib/metrics/followUpMetrics.ts` | New `partitionFollowUpAttention` — the canonical module's own one-pass composition of `isOverdueFollowUp` + `isDueToday` (same rules, each date parsed once, start-of-today computed once). Documented equivalence derivation in the function doc. |
| `src/hooks/use-queries.ts` | Always sends `page`/`pageSize`; `serverFilters` signature pushes filters to the server; **module-scope stable `select`**; query key includes filters; `FollowUpsListPayload` type. |
| `src/components/pages/FollowUpsPage.tsx` | Client-side filtering removed (`filtered = followUps` — the slice arrives ready). **Search debounced 300 ms** (server filter now — one request per pause, not per keystroke). Page resets to 1 when ANY server filter changes (render-adjust pattern). `employeeById`/`employeeNameById` Maps replace 9 `find()` scans. `useDashboardUsers('basic')`. Stats from `meta.stats` (client fallback retained). `PaginationFooter` extracted and rendered in **both** table and card views (card view previously had no pager at all). Deep-link highlight via a **separate one-shot locate query**; the main list query key is highlight-free so clearing the highlight intent can never bounce the list back to page 1. |
| `scripts/bench-followups-pagination.mjs` + `.body.ts` | Re-runnable benchmark: reconstructs the pre-fix handler by reverse-applying this task's edits (anchored splices, safety-refuses if any post-fix marker survives), measures both real handlers on the same dataset. |
| Tests: `acceptance-pagination-analytics.test.ts` (rewritten to the new contract, +A9–A14, A1b cap-unconditional), `equivalence-followup-attention.test.ts` (new) | See §9. |

**Not changed:** business semantics, status taxonomy, scoring, authorization model, Firebase config, other modules.

## 3. Previous vs corrected behavior

| Aspect | Before | After |
|--------|--------|-------|
| Initial page load | Entire filtered period (5,031 in the bench) | ≤ 50 records + `meta.page/pageSize/total/totalPages/stats` |
| The cap | Bypassable by simply omitting `page`; a temporary `all=1` escape existed | **Unconditional** — no response can exceed 50 list records |
| Page change | No working pager (meta absent) | One request for the target page only |
| Any filter | Client-side over everything; totals = slice | Server-side before pagination; `meta.total` = filtered population |
| Search | N×M per keystroke + full re-render | Server-side `q`, 300 ms debounce |
| Stats cards | Slice-or-everything (wrong) | `meta.stats` over the filtered population |
| Deep-linked record | Required the record to be inside the (full) payload | Server returns the containing page |
| Risk map | `computeRisk` × every distinct employee | × page employees only |
| Attention scan | Two predicate passes, double parsing | One canonical pass (proven equivalent) |
| Users lookup | `full` variant (403 for non-admins, 4 tables) | `basic` (1 table, any authenticated user) |
| Card view | No pager | Same footer as table view |

## 4. API request/response evidence

Benchmark harness: the real GET handler of both code versions (post-fix route as-is; pre-fix reconstructed by anchored reverse-splice, refused on any leftover), over the same deterministic dataset — **20,364 rows in the table** (5,000 in the displayed month 2026-09 + ~15,000 across 11 prior months + 300 overdue + 60 due-today), 500 employees. Deterministic counts are exact; wall-clock numbers are interleaved/min-of-15 (§6).

| Scenario (GET /api/follow-ups) | `data` records | Total records in response | Payload |
|---|---|---|---|
| **Before — the URL the page actually sent** `?month=…&pageSize=50` | **5,031** | 5,391 | **7,308.5 KiB** |
| Before — the URL the old tests sent `&page=1&pageSize=50` | 50 | 410 | 554.3 KiB |
| **After — same initial-load URL** | **50** | 410 | **548.3 KiB** |
| After — page 2 | 50 | 410 | 548.1 KiB |
| After — page 100 (last) | 50 | 410 | 548.1 KiB |
| After — search `q` (Arabic needle; total 915) | 50 | 410 | 548.2 KiB |
| After — combined filters (status+priority+department; total 261) | 50 | 410 | 547.6 KiB |
| After — `overdue=1` (period-scoped push-down) | 0 | 360 | 479.7 KiB |

Response `meta` example (after): `{"month":"2026-09","count":5031,"page":1,"pageSize":50,"total":5031,"totalPages":101,"stats":{"total":5031,"open":1737,"underFollow":1295,"resolved":1846,"highPriority":1402,"monitoredEmployees":500}}`

DB-layer calls per request — before AND after: `getAll(followUps): 1 · getAll(employees): 1 · getById(users): 1`. **No N+1 in either version.**

## 5. Actual pagination verification (executed tests)

`acceptance-pagination-analytics.test.ts` — **25/25** (real route handler + real JWTs + in-memory db):
A1 default-paginated (no `page` → ≤50 + full meta) · **A1b the cap is unconditional — `all=1`/`all=true` ignored, 120 records still capped at 50** · A2 honest slice · A2b/A2c cap binds at 60/120 records · A3 pages partition the set exactly (union derived from the fixture — no second "return everything" request exists to compare against) · A4 attention set never shrunk · A5 actor-filter totals consistent · A6 combined filters · A7 own-scope totals · A8 401 · **A9 search before pagination** (12 needles, honest totals, 2 pages) · **A10 AND-semantics combined filters** · A11 overdue push-down period-scoped, attention payload untouched · **A12 `highlight` returns the containing page (record #26 of 60 → page 4 by the sort)**, unknown id → page 1 · A13 empty dataset zeroed meta · **A14 `meta.stats` over the filtered population**.

`period-filtering.test.ts` — **9/9** (pre-existing period contract intact).
Live dev server (:3000, user's own process — untouched): the new contract endpoints respond **401** unauthenticated (mounted + gated).
`equivalence-followup-attention.test.ts` — **5/5**: exhaustive status × date-shape × 6 clocks, 20,000 randomized rows under 3 clocks, order preservation, never-both-sets, terminal-never-overdue — proving the single pass ≡ the two canonical predicates.

## 6. Performance measurements (actual; conditions stated)

Timing methodology chosen after the first run proved unreliable: variants are **interleaved inside one loop** (drift hits all equally), `min` reported beside `median` (least-interfered run — the right estimator for CPU-bound work), dev-mode request logging silenced, 15 reps. This environment cannot measure RTDB network latency — **read counts are exact; read *time* is not represented**. There is no pre-fix browser/production measurement; every number below is the in-process harness.

| Measurement | Before | After | Note |
|---|---|---|---|
| Handler, initial-load URL (median / min) | **151.9 / 131.6 ms** | **36.7 / 25.4 ms** | interleaved, same URL, same dataset |
| Handler vs pre-fix-with-`page=1` (median / min) | 66.1 / 61.3 ms | 28.8 / 24.5 ms | the old tests' URL |
| Response payload, initial load | 7,308.5 KiB | 548.3 KiB | **−92.5%**, deterministic |
| List records in response | 5,031 | 50 | deterministic |
| `computeRisk` invocations | 500 | 47–50 | canonical engine, unchanged |
| Employee enrichment rows | 5,031 | 50 | single cached join |
| Attention scan | 24.6 ms (two passes) | **7.3 ms** (one pass) | real lib functions, 20,364 rows |
| List sort (5,031 rows) | 27.1 ms (original date-only comparator) | 9.5 ms (current date+createdAt `localeCompare`) | identical order, verified |
| Old client memo (ported verbatim) | 7.3–8.7 ms per render pass on 5,000 records | 0.19 ms reference on 50 | Node/V8 — **not** a browser measurement |

**Known remaining per-request costs (measured, disclosed):**
- The attention payload is ~87% of the post-fix response weight (a page with **zero** list records still weighs 480 KiB — 360 full records). The panel needs full records because any item can open the edit/details dialog without a second fetch. Shrinking it requires a single-record GET + dialog refactor — **out of scope here, proposed below**.
- The remaining ~25–37 ms handler time is dominated by the shared full-table work: scope filtering (0 ms measured — pure predicate) + single-pass attention (7.3 ms) + the period filter (1.4 ms) + JSON serialization of 410 records.
- Harness overhead measured separately: the in-memory `getAll` stub copy of 20,364 rows costs ~2 ms — negligible.

## 7. Database read analysis

- **Per request: 3 reads** — `followUps` (full table), `employees` (full table), `users` by id. Both full reads flow through the in-process TTL cache (followUps 5 s; employees via `getEmployeeMap`). Writes invalidate the table cache immediately in the same process (`invalidateCache`), so the 5 s TTL only governs changes made by *other* server instances.
- **Why a full-table read is the architecture:** this deployment's RTDB hangs on indexed `orderByChild().equalTo()` range queries (documented in `lib/db.ts` with a dedicated circuit breaker). Server-side pagination therefore happens *after scope filtering* on the cached rows — the safe design compatible with the existing structure. **No migration, index publication, or schema change was made** (per the constraints).
- **Implication + option requiring approval:** each page navigation re-uses the ≤5 s cache when hot; a page move after the TTL expires re-downloads the full table once server-side. Raising the followUps TTL would trade that re-download for cross-instance staleness — a product decision, not made unilaterally. An indexed month-partitioned query is the structural fix but is blocked by the documented network hang.

## 8. Browser verification

- **Verified:** the user's dev server on :3000 is running and was not stopped or restarted; the new contract endpoints answer 401 unauthenticated (mounted + authorization-gated live).
- **Not verified — needs the user:** the authenticated flows (initial load ≤50, pager, one request per page, combined filters, search feel, no background full load). No test credentials exist in this environment and `/api/auth/seed-admin` is middleware-blocked, so no compliant authenticated path was available.
- → **Request to the user:** open the Daily Follow-up page in your authenticated session and check (a) the Network tab shows one `GET /api/follow-ups?...page=1&pageSize=50` with ≤50 records, (b) each pager click fires exactly one request with the next `page`, (c) filters/search change totals without loading the full set, (d) a deep-linked record lands on its page highlighted. I will update this report to VERIFIED FIXED on your confirmation — or fix whatever the session shows.

## 9. Tests executed and results

| Command | Result |
|---|---|
| `npx tsx --tsconfig tsconfig.test.json --test src/app/api/follow-ups/__tests__/acceptance-pagination-analytics.test.ts src/app/api/follow-ups/__tests__/period-filtering.test.ts` | **34/34** |
| `npx tsx --tsconfig tsconfig.test.json --test src/lib/metrics/__tests__/equivalence-followup-attention.test.ts src/lib/metrics/__tests__/followUpMetrics.test.ts` | **25/25** |
| `npx tsc --noEmit -p tsconfig.json` | 0 errors |
| `npx eslint` (route, hook, page, metrics, tests, bench) | 0 problems |
| `node scripts/bench-followups-pagination.mjs` | §4/§6 numbers (re-runnable) |
| `node scripts/run-tests.mjs` | **3,466 tests: 3,459 pass / 7 fail** (+ .mts: 117/119) |

The 7 CJS failures + 2 `.mts` failures are the **identical pre-existing baseline set** documented at HEAD before this work (evidence-path grammar ×2 groups, evidence UI regression ×4, navigation contract ×1, `find-user-by-email`, `notification-stats`). **Zero new failures.**

## 10. Remaining limitations

1. **Authenticated browser verification pending** (§8) — the only blocker to VERIFIED FIXED.
2. **Attention payload weight** (~480 KiB standalone at this synthetic backlog; pre-existing surface, unchanged by this fix) — needs a single-record GET + dialog refactor to shrink; proposed as follow-up work.
3. **Full-table server read per TTL expiry** — architectural to this RTDB deployment (documented hang); options require product/approval decisions (§7).
4. **No production/browser timing baseline exists** — "before" timings are the reconstructed handler in the same harness; percentages between the two versions in that harness are meaningful, absolute wall-clock on your hardware will differ.
5. The 7+2 pre-existing failures remain unfixed (test-vs-implementation decision still owed from the previous report).

---

**Final status: PARTIALLY FIXED** — everything provable without an authenticated session is proven (real handlers, 34/34 + 25/25 tests, deterministic before/after, interleaved timings, live-server contract probes, zero regressions). Send me one authenticated pass over the page and this becomes VERIFIED FIXED — or the next fix.
