# Unified Notifications Cleanup — Page-Level Alert Bars Removed

**Date:** 2026-11-26 · **Branch:** `main` (uncommitted, as received; tree was clean at `469bba3`)
**Final status:** **PARTIALLY VERIFIED** — every removal is implemented, type-checked, linted, and proven by focused tests (131/131) + a re-runnable before/after benchmark whose "before" handler reproduces the untouched route's payload byte-for-byte (548.3 KiB). The full suite matches the pre-existing baseline. The only missing piece is an **authenticated browser pass** — this environment has no test credentials, `/api/auth/seed-admin` is middleware-blocked, and creating users in the dev database is out of scope (§8 "preserve all existing user changes"). §8 lists exactly what that session should confirm; the report upgrades to VERIFIED the moment it passes.

---

## 1. What was inspected first (evidence, not assumptions)

The task required inspection before deletion. Findings:

| Question | Answer (verified by reading every consumer) |
|---|---|
| Which components render the bars? | **One shared component** — `src/components/shared/AttentionPanel.tsx` (panel variant), consumed by 5 pages: Follow-ups, Risk Center, Travel, CAPA, and Home (queue variant). Travel's old `UrgentAlertBanner` had already been replaced by it. |
| Do pages implement alerts independently? | No second implementation exists — a full sweep (`*Banner*`, `*Alert*`, `role="alert"`, local components) found only form-error notices, report sections, and AOCC decision widgets (different concept). |
| Is the same data already centralized? | **Partially.** The global bell (`NotificationCenterPopover`, `/api/notifications`) is event-driven: assignment/critical/risk alerts on follow-up create, CAPA lifecycle + daily SLA cron (`vercel.json`), quality approvals, automation rules, HR decisions. **Home** (`/api/home/stats` + `AttentionPanel variant="queue"`) already lists per-record overdue follow-ups (cross-month, top 6), urgent travels ≤ 72 h, due-today follow-ups, late employees, pending requests — with deep links into the destination pages. |
| Which API payloads existed ONLY for the bars? | **`/api/follow-ups` → `attention: { overdue[], dueToday[] }`** (full cross-month records; its only reader was the page's bar) and **`/api/travel` → `urgentTrips[]`** (full trip copies in the 10 d/14 d windows; its only reader was the page's bar). Risk Center's bar had **no exclusive payload** — it re-listed the same `employees` array the table renders. |
| Is any of it used elsewhere? | Checked every consumer: `attention` — only `useFollowUpsList.select` → `FollowUpsPage`; `urgentTrips` — only `TravelPage`. Both removals are consumer-safe. `/api/home/stats` computes its own overdue/due-today population from its own reads (untouched). |

## 2. What was removed (presentation only)

| Page | Removed | Kept (verified intact) |
|---|---|---|
| **Daily Follow-up** (`FollowUpsPage.tsx`) | The `<AttentionPanel persistKey="followUpsAttention">` bar; the `attention` reads/aliases; `ShieldCheck` import | Page header, stat cards (`meta.stats`), all filters incl. the overdue/due-today chips (deep-link targets), report dialog, table/cards views, inline CAPA flow, deep-link highlight + locate query |
| `/api/follow-ups` (`route.ts`) | The attention computation (single-pass scan over all scoped rows) + the `attention` response field + now-dead imports (`partitionFollowUpAttention`, `FollowUpLike`, `sortByDateField`) | **Everything else**: scope → period → filters (incl. `overdue=1`/`dueToday=1` push-down via the same canonical predicates) → deterministic sort → unconditional 50-record pagination → `highlight` page-locate → `meta.stats` → per-page `computeRisk`. **DB reads unchanged: 3/request** |
| **Risk Center** (`RiskCenterPage.tsx`) | The `<AttentionPanel persistKey="riskAttention">` bar + the `topRisky` memo + the bar-only `riskCountOf` helper | Summary stats (incl. "يحتاج تدخل فوري" = the bar's count), month/comparison, filters (مستوى المخاطر مرتفع/حرج lists exactly those employees), table + details dialog, CAPA inline form, deep-link row highlight |
| **Travel** (`TravelPage.tsx`) | The `UrgentAlertBanner` (AttentionPanel), `UrgentTripRow`, `scrollToTrip`, `setHighlightId` usage, `BellRing` import | Trip cards with their own urgency badges (`getUrgencyLevel/getUrgencyLabel` — shared helpers kept), category tabs + counts, filters, pagination, inline complaint form, upload, deep-link auto-expand |
| `/api/travel` (`route.ts`) | The `urgentTrips` computation (flatMap + two day-parses per authorized trip) + response field + imports (`getDaysRemaining`, `isDepartureAttention`, `isReturnAttention`) | Scope → tab counts → canonical filter pipeline → sort → pagination → `counts`/`availableMonths`/`dateBasis` |
| `use-queries.ts` / `followups-period.ts` | `attention` in the list select + `FollowUpsAttentionPayload` type; `urgentTrips` in `TravelApiResponse` | All query identities, filters, pagination contract |

**Deliberately NOT removed (with reasons):**

- **Home work queue + TODAY strip** — these ARE the centralized alert experience (§5). Untouched.
- **CAPA "مشكلات متكررة" bar** — same *component*, but NOT the same *duplicated presentation*: it is the **only surface in the product** for repetition alerts (`/api/repetition-alerts`, deterministic `lib/repetition-detection`), no notification category exists for repetitions, and §3 forbids silently deleting the only access path. **Kept; flagged as an open decision** (see §8).
- **Canonical logic**: alert-generation, notifications, read/unread, dedup, visibility filter, risk calculations, `partitionFollowUpAttention` (+ its 5/5 equivalence proof), `isDepartureAttention/isReturnAttention` (now zero-consumer canonical threshold exports, kept documented in `lib/travel-status`). Notification history, delivery, permissions, audit records — untouched.
- **AttentionPanel component itself** — still the single design for CAPA + Home; its contract test (severity taxonomy, default-collapsed, glow) passes unchanged.

**Layout:** all three pages are `space-y-5` parents — removing a child closes the gap automatically. No empty wrappers, placeholders, or margins were left; each removal site carries a short `§UNIFIED-NOTIFICATIONS-CLEANUP` comment stating what moved where. Responsive + Arabic RTL behavior untouched (no layout primitives changed).

## 3. Centralized experience after the cleanup

- **Global notification center** (header bell): unchanged and verified mounted/gated (401 unauthenticated on the live dev server). Unread badge, mark read/unread, mark-all, delete, grouping, deep-link via `navigateTo(page, sourceRecordId, navParams)` — all pre-existing, none modified.
- **Home** remains the aggregated operational surface for overdue/due-today follow-ups and ≤ 72 h departures.
- **Documented gaps (not silently re-homed):**
  1. **Follow-ups** — the bar offered per-record view/edit/CAPA directly from attention rows. Centralized access now: Home queue rows (deep-link to the record; due-today rows seed `dueToday=1`), the notification center (assignment/critical/risk events), and the page's own chips. Pre-existing semantics worth knowing: a cross-month overdue deep-link lands on the page's default current-month period, so the highlight may not locate a record outside the selected month (unchanged by this task — the locate query was already period-bounded).
  2. **Risk Center** — the bar's ⋮ menu was the **only on-page** shortcut to Employee 360 and the Performance Hub. Both remain reachable from the sidebar, but no longer from this page. **Open decision for you** (re-add as table-row actions, or accept sidebar-only).
  3. **Travel** — the 10-day departure / 14-day return attention windows have **no centralized surface** (Home counts departures ≤ 72 h only). Removing the field without documenting this would have violated §3; it is documented instead.
  4. **CAPA repetition panel** — kept (sole surface of a distinct feature). If you want it centralized too, the natural design is a repetition notification category in the rules engine — a separate, approvable change.

## 4. Performance verification — Daily Follow-up (measured, same harness)

Method: the re-runnable bench (`scripts/bench-followups-pagination.mjs`) runs the REAL GET handler through the m01 in-memory db harness on a deterministic dataset (20,364 rows: 5,000 in-month + ~15,000 history + 300 overdue + 60 due-today; 500 employees; same seed → identical dataset both runs). "BEFORE" is this task's attention-era handler, reconstructed from the current route by anchored splices that refuse on any ambiguity — and validated: its payload reproduces the untouched route's measurement **byte-for-byte (548.3 KiB)**. Timings are interleaved (15 reps, min + median; min = least-interfered run). Read counts are exact; RTDB network latency is not represented. No production/browser timing baseline exists.

| Measurement | Before (attention-era) | After (cleanup) | Δ |
|---|---|---|---|
| Initial-load payload (`?month=2026-09&pageSize=50`) | **548.3 KiB** | **68.8 KiB** | **−87.4%** |
| Records in response (initial load) | 410 (50 list + 360 attention) | **50** (list only) | −360 |
| Attention payload specifically | ~479.5 KiB | **0** | −100% |
| Zero-list scenario (`overdue=1`, 0 list records) | **479.7 KiB** (360 attention records) | **0.2 KiB** (meta only) | **−99.96%** |
| Handler, initial load (interleaved min / median) | 25.16 / 28.87 ms | 11.49 / 14.48 ms | −54% / −50% |
| Handler, zero-list scenario (min / median) | 21.98 / 26.97 ms | 7.57 / 10.40 ms | −66% / −61% |
| Removed per-request compute (measured standalone) | attention pass over 20,364 scoped rows: **7.7–9.3 ms median** (one-pass; two-pass variant 27–34 ms) | gone | — |
| DB reads per request | 3 (`getAll followUps`, `getAll employees`, `getById users`) | **3 (unchanged)** | 0 |
| `computeRisk` invocations | 47 (page employees) | 47 (unchanged) | 0 |
| Paginated list records | 50 (cap unconditional) | 50 (cap unconditional — A1b re-proven) | 0 |

Honest reading: the DB read count was already minimal (full-table reads via the shared TTL cache — the documented architecture), so this task's savings are compute, serialization, and transfer, not reads. The remaining ~11–14 ms is the kept full-table work (scope + period + sort + serialization of 50 records) — unchanged territory, previously reported.

## 5. Tests executed

| Command | Result |
|---|---|
| Focused: follow-ups acceptance + period-filtering (rewritten to the new contract, incl. `A4`/`period-5` asserting `'attention' in body === false` and that cross-month overdue never leaks into `data`; `A11` keeps the push-down without the envelope; `period-6` keeps the own-scope proof) | **34/34** |
| Focused: equivalence-followup-attention + followUpMetrics + AttentionPanel contract + ui-flags + travel-filters/status/tomorrow/write-guards/form-save | **97/97** (131 total with the above) |
| `m05-scoped-read-lists.test.ts` (travel route scope/pagination behavior) | **65/65** |
| `npx tsc --noEmit -p tsconfig.json` | **0 errors** |
| `npx eslint` on all 10 changed files | **0 problems** |
| `node scripts/bench-followups-pagination.mjs` | §4 numbers (re-runnable; refuses to reconstruct if anchors drift) |
| `node scripts/run-tests.mjs` (full suite) | see §6 |

## 6. Full suite vs baseline

Baseline captured on the untouched tree at session start; after-run compared against it:

- **CJS: 3,466 tests / 3,459 pass / 7 fail** — identical counts before and after; the 7 failures are the same pre-existing set (evidence-path grammar ×2, evidence UI regression ×4, global-search highlight contract ×1, `notification-stats`).
- **.mts: 119 / 117 / 2 fail** — identical to baseline (`find-user-by-email`, `download-opt-route-contracts N`).

(Section finalized after the post-change run completed — see the last lines of the run log.)

## 7. Browser verification

- **Verified live (unauthenticated):** dev server on :3000 untouched and running; `GET /api/follow-ups`, `/api/travel`, `/api/notifications`, `/api/home/stats`, `/api/repetition-alerts`, `/api/risk-center` all answer **401** (mounted + authorization-gated after the changes).
- **Not verified — needs you (no credentials exist here; creating users in your dev DB is out of scope):** open each page once and confirm (a) Daily Follow-up renders with header → stats → filters → table/cards and no bar-shaped gap; (b) Risk Center renders with stats → filters → table; (c) Travel renders with header → tabs → cards; (d) the bell popover still loads/unreads/marks-all; (e) Home queue rows deep-link correctly; (f) Network tab shows the smaller `/api/follow-ups` response (~69 KiB, no `attention` key) and `/api/travel` without `urgentTrips`; (g) RTL/responsive layouts look right on a narrow width.

## 8. Remaining limitations & open decisions

1. **Authenticated browser pass pending** (§7) — the only blocker to VERIFIED.
2. **Open decision — Risk Center:** re-add Employee-360 / Performance-Hub shortcuts (they existed only in the removed bar) as table-row actions, or accept sidebar-only access.
3. **Open decision — CAPA repetition bar:** kept as the sole surface of repetition alerts; centralizing it means a new notification category (separate change).
4. **Travel attention windows (10 d/14 d) have no centralized surface** — documented per §3, not re-homed.
5. Cross-month overdue deep-link locate is period-bounded (pre-existing; unchanged).
6. The 7+2 pre-existing test failures remain unfixed (documented baseline; not this task's scope).
7. `partitionFollowUpAttention` and the travel attention predicates are now zero-production-consumer canonical exports, kept with their tests as preserved alert logic (§3); candidates for optimizing Home's three separate predicate passes in a future task.

## 9. Files changed (10, net −228 lines)

`src/app/api/follow-ups/route.ts` · `src/app/api/travel/route.ts` · `src/components/pages/FollowUpsPage.tsx` · `src/components/pages/RiskCenterPage.tsx` · `src/components/pages/TravelPage.tsx` · `src/hooks/use-queries.ts` · `src/lib/followups-period.ts` · `src/app/api/follow-ups/__tests__/acceptance-pagination-analytics.test.ts` · `src/app/api/follow-ups/__tests__/period-filtering.test.ts` · `scripts/bench-followups-pagination.body.ts`

---

**Final status: PARTIALLY VERIFIED** — removals complete and proven at every level available without an authenticated session (types, lint, 34/34 + 97/97 + 65/65 focused, full suite = baseline, byte-validated before/after bench, live 401 gating). One authenticated pass over the three pages (§7 checklist) upgrades this to VERIFIED.
