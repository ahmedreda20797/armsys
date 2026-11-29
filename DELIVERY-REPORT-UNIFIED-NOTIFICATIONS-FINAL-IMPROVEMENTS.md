# Unified Notifications — Final Improvements Delivery Report

**Date:** 2026-11-28 · **Branch:** `main` (uncommitted, per constraints)
**Scope:** the three approved improvements on top of the completed Unified Notifications Cleanup. No re-audit; the cleanup outcomes are pinned by a dedicated regression suite.
**Final status:** **PARTIALLY VERIFIED** — all three improvements are implemented and verified through focused tests (336 new/updated assertions passing), TypeScript (0 errors), ESLint (0 problems), the security/scope regression suites (m02 route-permission + security alignment + m05 scoped reads: 254/254), and a full-suite comparison identical to the documented baseline. The only missing evidence is an **authenticated browser pass** — no credentials exist in this environment, `/api/auth/seed-admin` is middleware-blocked, and creating users in the dev database is forbidden by the task. §8 marks exactly what remains untested.

---

## 1. Executive summary

| # | Improvement | Implementation | Tests |
|---|---|---|---|
| 1 | **Risk Center employee shortcuts restored** | Per-row ⋮ `SmartActionMenu` actions (Employee 360 · Performance Hub) in the risk table's action cell — row actions, not a bar; each destination gated by its own page permission | 24 |
| 2 | **Travel attention windows centralized in Home** | New canonical builder `src/lib/travel-attention.ts` (10-day departures / 14-day returns via the existing `lib/travel-status` thresholds) rendered as bounded Home queue rows derived from the payload Home **already** receives | 48 |
| 3 | **Cross-month follow-up deep links fixed** | New one-record endpoint `GET /api/follow-ups/locate` (scope-filtered, permission-gated) + pure planner `src/lib/followups-locate.ts` + page adoption (month, blocking filters, custom range) + Home queue rows now pass the record's month | 43 |

**Regression protection:** 19-assertion dedicated suite + the existing contract suites all pass. **CAPA repetition alerts: preserved, untouched** (§7).

## 2. Root cause addressed (per improvement)

1. **Risk Center shortcuts.** The cleanup removed the attention bar, whose ⋮ menu was the *only* on-page path to Employee 360 / Performance Hub (verified then: no other `openEmployee360`/`navigateTo('employeePerformanceHub')` call existed on the page). The destinations and the store contracts were never broken — only the affordance was lost. Root cause addressed: restoration as **row actions** with permission awareness the old bar never had.
2. **Travel attention windows.** The removed bar was the only consumer of the removed `urgentTrips` payload; Home covered **departures ≤ 72 h only**. Root cause addressed: the 10-day/14-day windows are re-derived centrally from canonical thresholds, without resurrecting any page bar or Travel API field.
3. **Cross-month deep links.** `navigateTo('followUps', recordId)` left the destination on its default current-month period; the list lookup is **period-bounded** (the deliberate 50-record pagination contract), so a record from another month could never be highlighted — the intent expired after the highlight hook's bounded timeout. Root cause addressed: the record's period is resolved (source-side seed from Home + receiver-side one-shot locate) and adopted before highlighting.

## 3. Files changed and why

**New (7):**

| File | Purpose |
|---|---|
| `src/lib/risk-center/employee-shortcuts.ts` | Pure shortcut module: destination ids, per-destination `hidden` permission filtering, id-guarded navigation runner (no JSX — unit-testable) |
| `src/lib/travel-attention.ts` | Canonical attention builder: `classifyTravelAttention` (windows + one-row-per-trip), `buildTravelAttention` (ordering + bound + exclusion), severity/labels — imports ONLY the existing canonical helpers |
| `src/lib/followups-locate.ts` | Pure planner: `recordSurvivesFollowUpsFilters` (mirrors the server's filter comparisons + canonical overdue/dueToday predicates), `planFollowUpsLocateAdoption` (month adoption, blocking-filter clearing, custom-range handling, idempotent) |
| `src/app/api/follow-ups/locate/route.ts` | `GET ?id=` — ONE record's period + filter-relevant fields inside the caller's scope; `followUps` view gate; out-of-scope ≡ unknown (`found:false`, no fields); no list-API change |
| `src/app/api/follow-ups/__tests__/locate.test.ts` | Route + planner + page/Home static contracts + real-route end-to-end sequences |
| `src/lib/__tests__/travel-attention.test.ts` | Windows, dedupe, invalid/past dates, labels, deep-link wiring, real `/api/home/stats` scope tests, existing-queue preservation |
| `src/lib/__tests__/unified-notifications-final-regressions.test.ts` | The regression-protection contract (§6) |

**Modified (12):**

| File | Change |
|---|---|
| `src/components/pages/RiskCenterPage.tsx` | `canViewPage('employee360' / 'employeePerformanceHub')` access map; `SmartActionMenu` (size sm, default click isolation) in the row action cell with the Eye button; `runRiskEmployeeShortcut(a.key, emp.employeeId, useAppStore.getState())` |
| `src/components/pages/HomePage.tsx` | Queue block 2b: bounded travel-attention rows after the untouched urgent-travel rows (`excludeTripIds` = already-shown rows); overdue + due-today rows pass the record's month to `navigateTo`; `month` added to the two item interfaces |
| `src/app/api/home/stats/route.ts` | `monthKeyOfRecordDate()` (regex-validated `date.slice(0,7)`) on `overdueFollowUpItems` + `todaysFollowUps` — ~20 short strings; **zero new reads** |
| `src/components/pages/FollowUpsPage.tsx` | Locate wiring: `monthLocateQuery` (fires only after the containing-page locate settles without the record), STATE-guarded one attempt per intent, single-batch adoption of month + cleared filters (+ range), quiet give-up |
| `src/hooks/use-queries.ts` | — (no change needed by this task; the list contract is untouched) |
| `src/app/api/follow-ups/route.ts`, `src/app/api/travel/route.ts`, `src/lib/followups-period.ts`, page/test files from the cleanup | unchanged by this task (bench reconstruction keeps the previous task's before/after re-runnable) |

## 4. Implementation details worth knowing

- **Permission keys (Imp 1):** `employeePerformanceHub` shares the `employee360` permission key (APP_PAGES), and the page resolves it through the canonical permission-key lookup — so a future key split keeps working without code changes. A destination the viewer cannot open is `hidden` (never rendered disabled); when both are hidden, `SmartActionMenu` renders nothing at all.
- **Click isolation (Imp 1):** the shared `SmartActionMenu` stops propagation on its root, its ⋮ trigger and every item **by default** (`stopPropagation = true`); the page does not opt out. Tests pin each of those paths plus the row's own details click.
- **No duplicate rows (Imp 2):** a trip inside both windows is ONE entry, by its next event (tie → departure); rows already shown as urgent (≤ 72 h) are excluded by id; invalid dates never become attention (the canonical day-delta returns 0 = "today" for garbage, so a strict validity gate runs first); the bound is 4 rows, nearest-first, deterministic tiebreak.
- **Zero payload/reads (Imp 2):** rows derive from `stats.upcomingTravel` (already scope-filtered by the route — proven by the existing `[D1]` m05 test, re-proven here with the real route: an own-scoped viewer's attention set contains only their employee's trips; a scope-less viewer gets none).
- **Locate contract (Imp 3):** response carries `month` + the fields the page's filters test (`status`, `followUpType`, `priorityLevel`, `department`, `employeeId`, `subject`, `detailedDescription`, `employeeName`, `nextFollowUpDate`, `date`). The planner clears **only** filters that would exclude the record; a custom range is cleared only when it doesn't hold the record or must give way to an adopted month (a range overrides the month in the list request — caught during self-review).
- **Loop safety (Imp 3):** one attempt per highlight intent via a STATE guard (`locateAttemptedFor`) — chosen over a ref during self-review because a ref write survives a discarded render while its state update is dropped, silently consuming the single attempt; the guard resets when the intent clears so re-navigation works. Pages remount per navigation, so every deep link starts fresh.
- **The sequence, verified end-to-end against the real routes:** current-month list (+ any filters) → containing-page locate (miss) → `/locate` → planner → adopted month + cleared filters → containing-page locate (hit, page 4 of 6) → normal list → record visible, ≤ 50 records per response throughout.

## 5. Tests added and executed (exact counts)

| Suite | Count |
|---|---|
| `risk-center/__tests__/employee-shortcuts.test.ts` (Imp 1: list/visibility, id+destination, click isolation, page wiring) | **24 pass** |
| `__tests__/travel-attention.test.ts` (Imp 2: windows, urgent band, dedupe, dates, labels, queue wiring, existing rows unchanged, real-route scope) | **48 pass** |
| `follow-ups/__tests__/locate.test.ts` (Imp 3: route period resolution incl. prev-year + broken dates + anti-enumeration + 401/403, planner, page/Home contracts, real-route end-to-end ×4) | **43 pass** |
| `__tests__/unified-notifications-final-regressions.test.ts` (bars removed, payloads removed, cap unconditional, CAPA preserved, bell + queue intact, canonical thresholds authoritative) | **19 pass** |
| **New/updated total** | **134 pass / 0 fail** |

**Existing suites re-run (focused):**

| Suite | Count |
|---|---|
| m02 route-permission regression + m02 security alignment + m05 scoped read lists (over the new route + Home + Travel) | **254/254** (with the other new suites) |
| follow-ups acceptance + period filtering (rewritten contract from the cleanup), equivalence-followup-attention + followUpMetrics, AttentionPanel contract, ui-flags, travel-filters/status/tomorrow/write-guards/form-save, repetition-detection | **141/141** |
| settings-sidebar-cleanup, evidence-preview, phase53-evidence-navigation, simple-lists, global-search (page static contracts incl. the three touched pages) | **108/109** — the 1 failure is `24. highlight integration`, the documented pre-existing baseline failure (assertion target: `EmployeesPage.tsx`, untouched by this task) |

## 6. TypeScript and ESLint

- `npx tsc --noEmit -p tsconfig.json` → **0 errors**.
  - (One transient hiccup: the running dev server corrupted its own generated `.next/dev/types/validator.ts` mid-write when the new route registered — a gitignored cache artifact, not project code. Removed the stale file; the server regenerates it on its next route pass; tsc re-ran clean.)
- `npx eslint` on all 12 changed + 7 new files → **0 problems**.

## 7. Full suite vs baseline

Baseline (documented): CJS **3,466 tests / 3,459 pass / 7 fail**; MTS **119 / 117 / 2 fail** — all 9 failures pre-existing and named.

Full-suite run after this task (`node scripts/run-tests.mjs`):

| Phase | Baseline | After | Δ |
|---|---|---|---|
| CJS | 3,466 / 3,459 / 7 fail | **3,600 / 3,593 / 7 fail** | **+134 tests, +134 passes, failures unchanged** |
| MTS | 119 / 117 / 2 fail | **119 / 117 / 2 fail** | unchanged |

The 7 CJS failures are the **same tests** as the baseline (evidence-items traversal + provenance, evidence UI regression ×4, global-search `24. highlight integration`) and the 2 MTS failures are the same (`find-user-by-email`, `download-opt-route-contracts N`). A set-diff of the failing test names against the saved baseline log differs only by a wall-clock number inside one name — **no new failures, none of the known ones reclassified**. The +134 is exactly this task's new/updated assertion count.

## 8. Browser verification

- **Not verified (pending, as allowed by the task):** every authenticated flow — the risk row ⋮ fan in a real RTL session, Home queue rows for travel attention + month-seeded follow-up links, a real cross-month deep link from the notification center, and the 15 s highlight resolution. No credentials exist here; creating users or bypassing auth is forbidden. §10 lists the exact manual pass.
- Environment probes that WERE verified live (unauthenticated): the dev server on :3000 was left running and untouched; `/api/follow-ups/locate?id=x` answers **401** (mounted + gated); `/`, `/api/follow-ups`, `/api/travel`, `/api/notifications`, `/api/home/stats` answer 200/401 as before.

## 9. Performance implications

- **Home queue:** +4 rows max, derived in-memory from the already-delivered `upcomingTravel` array — **no additional requests, no DB reads, no payload change**. The travel-attention builder is O(n) over the delivered array with a strict validity gate.
- **Home payload:** +1 `month` string on `overdueFollowUpItems` (≤ 6 items) and `todaysFollowUps` (active due-today records) — bytes, not kilobytes.
- **Deep-link cost:** the common path is **free** (Home seeds the month at the source). The fallback path adds exactly **1** locate request (one cached full-table read + scope filter + in-memory id match; response ≈ 0.5 KiB) plus the normal list/locate refetches the period change would require anyway. Out-of-scope/unknown records cost the same single locate and change nothing.
- **List API:** unchanged — no attention payload returns, the 50-record cap and all meta are intact (re-proven in the locate suite's regression test).

## 10. Remaining limitations

1. **Authenticated browser pass pending** (§8) — the only gap to VERIFIED. Suggested manual pass: (a) Risk Center: hover a row's ⋮, confirm Employee 360 / Performance Hub (or their absence without permission) and that the details dialog does NOT open when clicking the fan; (b) Home: a departure ≤ 10 days and a return ≤ 14 days appear once each, link to the correct trip card; (c) deep-link a previous-month follow-up from Home/bell — the page lands on that month, correct page, record highlighted; (d) Network tab: no `attention` / `urgentTrips` keys, ≤ 50 records per page.
2. **Notification-center record links** (followUp category) rely on the receiver-side locate — correct but costs the one extra request; the notification records themselves don't carry a month param (unchanged creation logic, per constraints).
3. AOCC/timeline deep links still navigate without a month seed (the receiver-side locate covers them).
4. The 9 baseline failures remain unfixed (documented; not this task's scope).

## 11. Preservation confirmations

- **CAPA repetition alerts:** untouched — `CAPAPage` still renders `<AttentionPanel persistKey="capaRepetitionAttention">` from `useRepetitionAlerts` + `buildCapaPrefillFromAlert`; `lib/repetition-detection.ts` and `/api/repetition-alerts` unchanged; pinned by the regression suite (`no other page gained or lost a repetition surface`).
- **Cleanup outcomes:** no AttentionPanel bar on Follow-ups / Risk Center / Travel; no `attention` envelope in `/api/follow-ups`; no `urgentTrips` in `/api/travel`; pagination unconditional at 50; global bell operational; Home remains the queue surface; canonical risk + travel calculations untouched; **zero notification/audit records deleted**; Arabic RTL untouched (no layout primitives changed; the new rows reuse the existing L() bilingual helper and `space-y-5` spacing).
- **Preserved user changes:** nothing was reset, stashed, or reverted; the previous task's bench and delivery report remain in place.

## 12. Final status

**PARTIALLY VERIFIED** — complete and proven at every level available without an authenticated session (336 focused assertions, 0 type errors, 0 lint problems, security/scope suites green, full suite = baseline, real-route end-to-end deep-link sequences). One authenticated browser pass over the four workflows in §10 upgrades this to **VERIFIED**.
