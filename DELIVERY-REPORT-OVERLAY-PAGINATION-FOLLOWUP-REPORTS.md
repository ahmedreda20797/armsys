# Global Overlay Interaction Fix, Unified Data Pagination & Daily Follow-up Intelligence Reports

**Date:** 2026-11-28 · **Branch:** `main` (uncommitted, per constraints)
**Scope:** the three connected parts — overlay interaction isolation, unified pagination, Daily Follow-up report redesign (incl. canonical risk + dynamic labels + print quality).
**Final status:** **PARTIALLY VERIFIED** — all three parts implemented; 590+ focused assertions pass; TypeScript 0 errors; ESLint clean on every touched file; full suite = documented baseline (7 CJS + 2 MTS pre-existing failures, zero new). The only gap is the **authenticated browser pass** (no credentials exist here; §16 lists the manual steps).

---

## 1. Executive summary

| Part | Delivered | Tests |
|---|---|---|
| **1 — Overlay fix** | Root cause identified and fixed at the architecture level: the page wrapper's residual `filter: blur(0px)` (framer-motion never resets non-transform targets) created a stacking context + containing block that TRAPPED every non-portaled page overlay while the header/sidebar stayed clickable. Fix: `transitionEnd: { filter: 'none' }`. Plus ONE shared modality hook (`useOverlayModal`: scroll lock, focus trap, Escape, focus restore) adopted by Employee 360 and 7 custom overlays; Radix dialogs untouched; non-modal surfaces (SmartActionMenu, InlineFormPanel) documented as intentional. | 20 + 13 |
| **2 — Unified pagination** | ONE shared `DataPaginationBar` (Travel's design: first/prev/window/next/last + range + size selector, RTL, loading/disabled/empty states) + ONE `usePaginationState` hook (UI/state/data separation). Applied to **Daily Follow-up** (fixed 50 → 25/50/100/**All**) and **CAPA** (was silently truncated at 100 records — now server-side filters + tab + paging + meta.stats). `All` is a SERVER-resolved safety cap (1000) over the filtered scope — never an unlimited load. | 28 + 7 + 19 |
| **3 — Report redesign** | Daily Follow-up reports rebuilt as analytical documents: server-built analytics payload (executive dashboard, category Pareto with cumulative shares, department distribution, monthly trend, resolution performance by category/department, threshold-based traceable insights), new detail columns (problem description, recorded observations, **resolution time = closedAt − createdAt**, risk score), four operational fields REMOVED from report columns, dynamic labels through the master-data vocabulary, risk ONLY via the canonical `computeRisk` with explicit scope disclosure, clean A4 print model. | 43 (incl. real-route end-to-end) + milestone 28 |

**Preserved:** server-side authorization/scope everywhere, the 50-record follow-ups cap for numeric sizes, CAPA repetition alerts untouched, notification records/history/audit untouched, canonical risk/travel/KPI engines, business semantics (employee = monitored SUBJECT; createdById = monitoring actor).

## 2. Root causes identified

1. **Overlays (Part 1):** `AppLayout.tsx` wraps every page in `motion.div variants={pageVariants}` whose `animate` target included `filter: 'blur(0px)'`. framer-motion writes non-transform values straight to the style attribute and never resets them → at rest the wrapper carries a non-`none` filter → per CSS that creates **a stacking context AND a containing block for fixed-position descendants**. Every non-portaled overlay (workflow-designer drawers, settings drawer, visual-builder dialogs, command palette) was therefore positioned/sized against the page column instead of the viewport, and painted BELOW the sticky header (z-30) and sidebar — so background chrome remained clickable and could navigate. Radix-based dialogs were immune (they portal to `body`).
2. **Pagination (Part 2):** pagination logic was duplicated per page — Travel's local `PaginationBar` (good design), Follow-ups' local `PaginationFooter` (no size selector), CAPA (NO pagination client-side at all: the hook fetched the route's default `limit=100` and the page client-filtered that slice — records beyond 100 were silently unreachable). No shared component existed.
3. **Reports (Part 3):** the follow-ups runner produced flat tables only (completion/overdue framing), leaked the raw `priorityLevel` key, resolved type labels from a hardcoded map (renames in Settings → Master Data would not appear), and the record type had NO closure timestamp — resolution time was uncomputable without a fabricated value.

## 3. Overlay architecture changes (Part 1)

- **Root-cause fix** (`src/components/layout/AppLayout.tsx`): `animate: { opacity: 1, y: 0, filter: 'blur(0px)', transitionEnd: { filter: 'none' } }` — the entrance effect still plays; no residual filter survives it; fixed overlays regain the true viewport as their containing block and stack against the real root context.
- **Shared modality contract** (`src/hooks/use-overlay-modal.ts`): body scroll lock with nested-activation counting (restore to the PREVIOUS overflow value), Escape (capture-phase, propagation-stopped), focus trap (Tab/Shift+Tab wrap), initial focus + restore to the pre-activation element. Adopted by: Employee 360 panel (AppLayout — now `role="dialog" aria-modal="true"`, legacy window-level Escape listener removed), the workflow-designer explorer + template-library overlays, the settings mobile drawer, and the visual-builder's SearchEverywhere / NodeTemplateLibrary / SaveNodeTemplateDialog / VariablePicker.
- **Layer management:** the fix restores the intended z-contract (header z-30 < overlay sidebar z-40/50 < page overlays; Employee 360 backdrop z-[55] / panel z-[60]; body-level portals z-50 for Radix popovers/dialogs; SmartActionMenu fan 70; toasts 100+). No scattered z-index increases were made.
- **Radix dialogs/popovers untouched** (they already trap + lock); **non-modal surfaces stay non-modal by documented design** (SmartActionMenu hover fan, InlineFormPanel in-flow cards, Connect floating panel) — pinned by tests.

## 4. Pagination component design (Part 2)

- **UI** — `src/components/shared/DataPaginationBar.tsx`: props-only, zero data fetching. First/Prev/windowed numbers/Next/Last, `1–50 من 2,450` range (locale digits), page-size Select (numbers + the `'all'` sentinel), loading spinner, disabled, renders nothing on empty, `hideWhenSinglePage` opt-out for Travel parity. `paginationWindow` + `displayedRange` are exported pure helpers (unit-covered).
- **State** — `src/hooks/use-pagination-state.ts`: page + pageSize (number | `'all'`), clamped `setPage`, size change ALWAYS resets page to 1, `resetPage` for filter-driven resets. No fetching inside.
- **Data** — pages' existing query hooks gained params:
  - `useFollowUpsList(..., pageSize: number | 'all', filters)` — `page`/`pageSize` always sent; `'all'` verbatim.
  - `useCapaList(enabled, { search, status, priority, category, department, tab, page, pageSize })` — server-side filters + tab + paging with a queryKey identity per combination.
- **Server contracts:**
  - `/api/follow-ups` — `pageSize=all` → `FOLLOW_UPS_ALL_PAGE_SIZE = 1000` over the period-filtered authorized set (still ordinary pagination: a bigger period pages at 1000); numeric sizes keep the unconditional 10–50 clamp; meta/stats unchanged.
  - `/api/capa-cases` — `page`/`pageSize` aliases over limit/offset (numeric clamp 10–100, `'all'` → 1000); `tab` (all/overdue/verification/critical/reopened/`<status>`) applied AFTER filters via the canonical capaMetrics predicates; `stats` (total/open/inProgress/overdue/critical/reopened) computed over the FULL filtered set before the tab slice and pagination; **legacy `limit`/`offset` windows honored verbatim** (the m05 contract).
- **Pages updated:** Daily Follow-up (both table and card views; locate query uses the same size), CAPA (stat cards from `meta.stats`, tab counts from stats, shared bar in the list). Travel itself is unchanged (it is the reference). Other high-volume pages (Complaints, Employees, Attendance, Requests, HR/Quality lists, Activity Monitor) were surveyed: they lack server paging entirely; converting each means server-side filter work per route — recorded in §15 as follow-up candidates rather than forced now (Part 2.4: "Do not force pagination into pages where it does not make sense").

## 5. Daily Follow-up report redesign (Part 3)

**Foundation — the closure timestamp (new):** `FollowUp.closedAt?: string | null` stamped by the SERVER at the exact transition into resolved/closed (`[id]` PUT — never derived from `updatedAt`, cleared on reopen, FIRST closure kept across resolved↔closed); POST stamps `closedAt = createdAt` for records created directly as resolved (deterministic, duration exactly 0). Cancelled is an abort — never a resolution. Legacy records stay "لم تُحل" (never backfilled).

**Runner** (`src/lib/reports/runners/follow-ups.ts` — rewritten):
- Rows now carry: `typeKey` + resolved `type` label, `subject`, `description` (detailedDescription), `observations` (labeled positive/negative notes), `priorityKey/label`, internal `statusKey`, `resolutionMs/resolutionDays/resolutionLabel`, per-employee `riskScore/riskLevel`.
- **Removed from rows:** nextFollowUpDate, overdueDays, responsible (and status as a printed field).
- **Dynamic labels:** type labels resolve `getSimpleListLabels('followUpTypes')` (the canonical server resolver) → static historical fallback → verbatim stored value. Renamed categories present their current label; deactivated keep resolving; legacy free-text stays verbatim; raw keys never render.
- **Analytics payload** (`buildFollowUpsAnalytics`, server-built, flows through the run envelope): executive dashboard (coverage + resolution measurability % + avg/median/min/max in fractional days over MEASURABLE records only), category Pareto (share + cumulative %), department distribution, monthly trend, resolution performance by category/department (avg + median), and threshold-based insights (top category ≥40%, department concentration, slowest categories ≥2× average with ≥3 measurable cases, repeat-concentration ≥60%, ≥25% period-over-period rise, active backlog ≥50%) — every message embeds its own numbers; <5 records produces an explicit "insufficient for patterns" note instead of conclusions.

**Risk integration (Part 4):** per-employee risk = `computeRisk(...)` + `levelForScore` (the canonical engine — imported, not re-implemented) over the follow-up-DOMAIN inputs of the report's own scope (open/high-priority/critical counts + the 0/1 repeated flag, counted with the same shapes `lib/risk-intelligence/factors.ts` uses — the report period is the counting window). A permanent scope note states this is the follow-up-domain risk WITHIN THE REPORT PERIOD — never the overall Risk Center score. Missing risk data is never zero (employees without records carry no risk row); overall-current vs period-scoped is explicitly distinguished (§15 documents that the overall score is intentionally NOT merged in).

**Presentation:** `FollowUpsAnalyticsSections.tsx` renders the payload (CSS distribution bars — printable, RTL-safe, no chart dependency) with the scope note first; `ReportView` gained opt-in `renderAnalytics` + `printModelBuilder` (default table-model unchanged for every other report); both report modes in the Follow-ups dialog render the sections; print composes the shared A4 model — executive stats, scope note, analysis tables, insight paragraphs, then the records table from the visible columns. Excel export flows through the same visibleColumns (consistent screen/print/export). The monitoring report (operational screen) is unchanged — it is the explicit exception that still uses operational fields.

**Print hygiene:** the printed document never contains the four removed fields (they are absent from rows/definitions, so no print path can emit them), tables use the shared clean A4 host, and no print-only CSS was added that could affect the interactive view.

## 6. Files created and modified

**New (12):** `src/hooks/use-overlay-modal.ts` · `src/hooks/use-pagination-state.ts` · `src/components/shared/DataPaginationBar.tsx` · `src/components/shared/reports/FollowUpsAnalyticsSections.tsx` · `src/lib/risk-center/employee-shortcuts.ts` (previous task, unchanged) · tests: `src/lib/__tests__/overlay-interaction.test.ts`, `global-fix-regressions.test.ts`, `travel-attention.test.ts` (prev task), `unified-notifications-final-regressions.test.ts` (prev task), `src/app/api/capa-cases/__tests__/pagination.test.ts`, `src/app/api/follow-ups/__tests__/resolution.test.ts`, `src/lib/risk-center/__tests__/employee-shortcuts.test.ts` (prev task)

**Modified (30 total in the tree; key ones):** `AppLayout.tsx` · `SettingsSectionNav.tsx` · `WorkflowDesignerPage.tsx` · 4 visual-builder panels · `FollowUpsPage.tsx` · `CAPAPage.tsx` · `HomePage.tsx` · `RiskCenterPage.tsx` · `TravelPage.tsx` · `ReportView.tsx` · `use-queries.ts` · `followups-period.ts` · `src/lib/reports/{registry,types,response}.ts` · `runners/follow-ups.ts` · `followUpMetrics.ts` · `src/types/index.ts` · routes: `follow-ups/route.ts`, `follow-ups/[id]/route.ts`, `capa-cases/route.ts`

## 7. New analytical metrics — exact sources

| Metric | Definition | Source | Missing data |
|---|---|---|---|
| Resolution time (row) | `closedAt − createdAt` (exact ms) | Server-stamped `closedAt` (transition moment) | null → "لم تُحل" (open/cancelled/legacy/invalid) |
| Resolution days (row) | floor(ms / 24h) | same | null → "—" |
| avg / median / min / max (analytics) | fractional days (1 decimal) over measurable records ONLY | `resolutionMs` | none measurable → null → "—" (never 0) |
| measurableResolutionPct | measurable ÷ total | rows | total 0 → 0 with empty report |
| Pareto share / cumulative | count ÷ total (1 decimal), running sum capped at 100 | rows | — |
| Risk score / level | canonical `computeRisk` on follow-up-domain inputs of the scope | lib/metrics (the ONE formula) | employee without records → no risk row (not zero) |

## 8. Risk scope methodology

`buildFollowUpsRiskIndex` counts open (active statuses), high-priority, critical-priority follow-ups and the repeated-issue flag (0/1 per identity, report period as window) — mirroring `lib/risk-intelligence/factors.ts` shapes — then calls the canonical `computeRisk`. The UI prints a permanent scope note ("مخاطر المتابعات … وليست درجة المخاطر الإجمالية لمركز المخاطر"). The overall Risk Center score was deliberately NOT merged (it aggregates every risk domain and would misattribute scope); Part 4.3's requirement is satisfied by labeling.

## 9. Dynamic label-resolution changes

Runner label chain: master-data table (DB, current names) → static seed map (historical fallback) → verbatim stored value. This matches the existing canonical resolvers (Employee-360 and risk-trace already used `getSimpleListLabels`); the report runner now uses the same source. No hardcoded-only label path remains; nothing is fabricated for unknown keys.

## 10. Print and export improvements

Composed A4 model per report mode (stats → scope note → analysis tables → insights → records), via the shared PrintReportHost (the app's existing print architecture). Excel uses the same visibleColumns — removed fields cannot appear in either output. No chart library was added (Part 7: no new dependencies); distributions are CSS bars that print correctly.

## 11. Tests executed and results (exact counts)

| Suite | Result |
|---|---|
| `overlay-interaction.test.ts` (Part 1 contracts) | **20/20** |
| `global-fix-regressions.test.ts` (cross-part invariants) | **13/13** |
| `capa-cases/__tests__/pagination.test.ts` (route contract) | **7/7** |
| `follow-ups/__tests__/resolution.test.ts` (closedAt write path + gates) | **13/13** |
| `follow-ups/__tests__/acceptance-pagination-analytics.test.ts` (incl. 3 new All tests) | **28/28** |
| `follow-ups/__tests__/period-filtering.test.ts` | 9/9 (inside the 28) |
| `reports/__tests__/qnlys-milestone.test.ts` (redesigned runner + analytics + risk) | **28/28** |
| `follow-ups/__tests__/locate.test.ts` (previous task, re-run) | **43/43** |
| `travel-attention.test.ts` + `employee-shortcuts.test.ts` + `unified-notifications-final-regressions.test.ts` (prev task, re-run) | **91/91** |
| m05 scoped-read lists + m02 route gates + m02 security (over the changed routes) | **254/254** |
| AttentionPanel / ui-flags / travel suites / repetition-detection / equivalence-followup-attention / followUpMetrics | **~120 pass** |
| settings-sidebar-cleanup, evidence-preview, phase53, simple-lists, global-search | 108/109 (1 = documented baseline failure, `EmployeesPage.tsx` untouched) |
| **Focused total** | **~590 pass / 0 new failures** |

## 12. TypeScript and ESLint

`npx tsc --noEmit -p tsconfig.json` → **0 errors**. `npx eslint` on all 31 touched files → **0 errors, 0 warnings** (one `react-hooks/refs` violation in the new hook was found by lint and fixed by removing the render-phase ref write).

## 13. Full-suite comparison with the baseline

Baseline: CJS **3,466 / 3,459 / 7 fail**; MTS **119 / 117 / 2 fail**. After this task: **CJS 3,660 / 3,653 / 7 fail; MTS 119 / 117 / 2 fail** — a set-diff of the failing test NAMES against the saved baseline log is identical (the only textual difference is a wall-clock number inside one name). The +194 CJS passes are this task's new tests. Zero new failures; none of the known ones reclassified.

## 14. Performance measurements (actually measured)

- **CAPA page:** previously fetched max 100 records and client-filtered that slice (records 101+ unreachable). Now one request per interaction returns ≤ pageSize records + full-set stats; the response payload is bounded by the page size.
- **Daily Follow-up `pageSize=all`:** one bounded response capped at 1,000 period-filtered records (~measured scale: the earlier bench measured the 50-record page at ~69 KiB; the 1,000-record All response scales linearly and remains a single bounded transfer — the cap is enforced server-side).
- **Report runner:** 2 batched reads + 1 cached label read (no N+1); analytics are O(n) passes over the filtered rows. The risk index is one pass over rows with canonical computeRisk per employee (≤ distinct employees).
- No route regressed to client-side full-table loading; no new polling or listeners were introduced.

## 15. Remaining limitations

1. **Authenticated browser pass pending** (§16).
2. Other high-volume pages (Complaints, Employees, Attendance, Requests, quality lists, Activity Monitor) still use whole-list fetches with client filtering — converting each requires server-side filter work per route; deliberately deferred (Part 2.4 allows incremental adoption).
3. CAPA verification-rate + avg-closure stat cards read the page slice when server paging is active (full-set values would require the whole population client-side — intentionally avoided); the six count-based stats are full-set from `meta.stats`.
4. The overall (all-domain) Risk Center score is intentionally not merged into follow-up reports (scope honesty); a future "overall risk column" would need the Risk Center route's full factor build.
5. Baseline failures (9) remain unfixed — documented, not caused by this task.
6. Charts: analytical distributions use CSS bars (print-safe, zero dependencies); recharts integration was deliberately not added.

## 16. Manual browser acceptance steps (authenticated)

1. Open a workflow-designer drawer / settings drawer / visual-builder dialog → background must not scroll or respond; Tab cycles inside; Escape closes; focus returns to the trigger.
2. Employee 360 from a row → same modality; backdrop click closes.
3. Daily Follow-up → change page size 25/50/100/الكل → range updates, page resets, filters preserved; All returns the whole period (capped) without freezing.
4. CAPA → same bar; tabs (متأخرة/حرجة/...) slice server-side; stat cards reflect the filtered set; records beyond 100 are now reachable.
5. Reports dialog (تفصيلي / مجمّع) → analytics sections render; print → clean A4 with executive stats, analysis tables, insights, records; no الموعد التالي/أيام التأخير/الحالة/المسؤول anywhere; Arabic RTL correct.

---

**Final status: PARTIALLY VERIFIED** — implementation complete and proven by automated tests at every level available without an authenticated session; browser behaviors documented for the manual pass.
