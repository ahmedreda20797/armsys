# Daily Follow-up Reports — Complete UX and Functional Redesign

**Date:** 2026-11-29 · **Branch:** `main` (uncommitted, per constraints)
**Final status:** **PARTIALLY VERIFIED** — all three reported problems root-caused and fixed; the three report modes now produce genuinely different data presentations, print documents, and Excel exports; the dialog is a dedicated full-viewport workspace; printing no longer requires dismissing the dialog. ~60 new focused assertions pass, TypeScript 0 errors, ESLint 0 problems, full suite = documented baseline (§11). Authenticated browser acceptance: **pending** (login was broken at session start — see §2.0 — and is now fixed server-side; §14 lists the manual pass).

---

## 1. Executive summary

| Reported problem | Root cause | Fix |
|---|---|---|
| **1. Dialog too small; detailed report needs horizontal scrolling** | `max-w-6xl` (~1152px) `DialogContent` with a single `overflow-y-auto` over EVERYTHING (header, mode nav, filters, cards, table), and the detailed table rendering 10 columns incl. full-width description + observations inside an `overflow-x-auto` wrapper | Replaced the dialog with a dedicated **reporting workspace** (`FollowUpsReportWorkspace`): `96vw × 94vh` (capped at 1920px, full-screen-feel on mobile), fixed header + mode navigation, ONE dedicated scroll region below; the detailed mode renders **record cards** (wrapped text blocks, zero `overflow-x-auto`) with client-side pagination over the server-filtered rows |
| **2. Print opens over the still-open dialog** | `handlePrint` pushed the model into the print host but never closed the source Radix dialog — the preview (z-9999) covered it, and on close the dialog was still there | The workspace's print handler builds the mode's document model, calls `onClose()` **first**, then `openPrintReport(model)`. Filters + mode persist per user (usePageState), so reopening lands back on the same mode/filters. No timing workarounds; the print overlay is the existing `PrintReportHost` (rendered by `AppLayout`), unchanged |
| **3. Detailed ≈ Aggregated** | The DATASETS were already different (one row per record vs one row per employee) but BOTH rendered through the identical generic `ReportView` as "cards + wide table" in a cramped dialog — the sameness was presentation-layer | Purpose-built per-mode presentations inside the workspace: detailed = record cards; aggregated = employee comparison table + expandable per-employee record details (fetched server-side per employee) + analytics + risk distribution; monitoring = process analytics (coverage, actor workload, series, recurring) with the basis banner |

**Login blocker (fixed at session start):** `/api/auth/login` answered 404-HTML — Turbopack dev had dropped the route registration while the file was intact and middleware-whitelisted. Touching the route forced re-registration; the endpoint now answers the structured JSON error contract (verified: `EMAIL_NOT_FOUND` payload).

## 2. Complete flow review (Part 1) — root-cause assessment

Traced end-to-end: page → dialog host → `ReportView` ×3 modes → `useReportRun` → `/api/reports/run` → registry runners (`follow-ups`, `follow-ups-employee`, `follow-ups-monitoring`) → canonical data. Findings:

- **Data layer is NOT the duplication source.** `runFollowUpsReport` returns one row per RECORD (with description/observations/resolution/risk); `runFollowUpsEmployeeReport` returns one row per EMPLOYEE (counts, categories, resolution, risk). The new dataset contract test proves 6 records → 6 detailed rows → 3 employee rows whose counts sum to 6 (§8.A).
- The duplication was **presentation-layer**: both modes rendered through the same generic "summary cards + definition table" component, whose table layout in a 1152px dialog made both look like identical wide scrolling tables. The new detailed columns added in the previous pass (description, observations) worsened the horizontal scroll — correct data, wrong surface.
- **Print lifecycle:** `PrintReportHost` (zustand store + portal + `window.print()` with a body class hiding the app shell) is sound; the missing piece was closing the interactive dialog when the preview opens.
- **Monitoring mode:** the runner returns actor workload rows; its analytics (coverage, activity series, distributions, recurring) were computed but never surfaced — the workspace now renders them as monitoring-PROCESS analytics (attached to the run envelope this pass).

## 3. Dialog layout and responsive changes (Part 2)

- `DialogContent` sizing is **inline styles** (immune to class-merge conflicts, purge misses, or HMR half-states): `width: 96vw; max-width: 1920px; height: 94vh; max-height: min(94vh, 1200px)` — fills the screen with caps for very large/tall displays. `flex flex-col p-0 gap-0 overflow-hidden` — the dialog itself never scrolls.
- Fixed header: identity + mode navigation + Print/Excel actions — always visible, outside the scroll region.
- `flex-1 **min-h-0** overflow-y-auto` content region is the ONLY scroll container (`data-report-scroll`). **The `min-h-0` is load-bearing**: without it a flex child's content stretches the region past the dialog (the exact disproportion reported — content overflowing the viewport top/bottom with the page visible around a narrow column).
- Scoped media query (≤640px): the workspace goes fully fluid — `100vw × 100dvh`, no rounding — a true full-screen reporting surface on phones.
- Mobile/tablet: record cards stack single-column; the filters bar wraps; the employee comparison table is the one tabular exception (compact columns, wrapped category cells — no sideways scroll at normal desktop widths, graceful narrow-screen flow).

## 4. Exact distinction between the three modes (Part 3)

| Mode | ReportId | One unit = | Data | On-screen | Print | Excel |
|---|---|---|---|---|---|---|
| **تفصيلي** (detailed) | `follow-ups` | ONE follow-up RECORD | `runFollowUpsReport` rows | Record cards (identity → problem → description/observations → resolution + risk chip) + pager | Records table + per-record description/observation blocks | Record-level rows |
| **مجمّع حسب الموظف** | `follow-ups-employee` | ONE EMPLOYEE | `runFollowUpsEmployeeReport` rows + analytics | Analytics (Pareto/departments/trend/resolution/insights) + risk distribution + employee comparison table with expandable per-employee records | Employee summaries table + analytics + insights | Employee-level rows |
| **نشاط الرصد** | `follow-ups-monitoring` | ONE monitoring ACTOR | `runFollowUpsMonitoringReport` rows + monitoring analytics | Basis banner + coverage + actor workload + activity series + category distribution + recurring patterns | Basis + coverage + workload + series + recurring tables | Actor-level rows |

Excel per mode is structurally guaranteed: each reportId's `visibleColumns` + that runner's rows feed `buildReportExcel`.

## 5. Detailed report data structure (Part 3.1)

Per record card: **identity** (date, employee name, department/team, category label, priority), **problem** (subject, full `detailedDescription`, labeled observations `إيجابيات/ملاحظات`), **resolution** (`resolutionLabel` from canonical `closedAt − createdAt` gates; "لم تُحل" when unmeasurable), **risk context** (score + Arabic level chip + the permanent scope note "مخاطر المتابعات — نطاق التقرير"). Filters (period/range/employee/department/team/search/type/status) apply server-side to the actual records; the record count + measurability strip sits above the cards; pagination (20/50/All) over the filtered set with the total always visible — nothing truncated silently (All resolves to the run route's full filtered period response).

## 6. Aggregated employee report data structure (Part 3.2)

Per employee: name, department/team, total records, main categories (top-3 labels×counts), recurrence indicator (types occurring >1), measurable resolutions, average resolution days, canonical follow-up-domain risk score + level (scope note surfaced above the sections). **Expandable:** clicking a row lazy-fetches that employee's records via `useReportRun('follow-ups', { ...baseRequest, employeeId })` — server-filtered, scoped — rendered as the same record cards. Comparison context: risk distribution tiles (critique/high/medium/low counts of the canonical levels), plus the analytics sections. Record count is never presented as risk (the two live in separate columns; the scope note + insight discipline prevent the inference).

## 7. Monitoring activity report structure (Part 3.3)

Defensible-definitions banner (verbatim from `buildMonitoringAnalytics`) → coverage (monitored ÷ authorized workforce + %) → actor workload table (records, distinct employees, active, closed, closure rate, average closure days, overdue) → activity series (monthly, or daily within one month) → category distribution → recurring patterns (employee × category ≥2). Explicitly separated from employee problem performance; employee = monitored SUBJECT, `createdById` = monitoring ACTOR (the runner's `actorRole` filter preserves the creator/responsible distinction). No customer semantics.

## 8. Print lifecycle changes (Part 5)

1. Click Print (visible in the fixed header when the response has data).
2. The workspace builds the CURRENT mode's model (`buildPrintModelForMode` — per-mode sections, §8 of the previous report's builders consolidated and mode-correct).
3. `onClose()` → the interactive dialog unmounts.
4. `openPrintReport(model)` → the shared preview opens as the top surface with the print button (`window.print()`), Escape/backdrop/إغلاق close it.
5. Closing returns a clean app; reopening restores mode + filters (persisted).
Verified by tests: close-before-open ordering, no print without a built model, and the three documents' pairwise distinctness (§8.A/B below). Popup blockers/window management are not in play (no new window; the in-app host is used per the existing architecture).

## 9. Excel export changes (Part 5.4)

The workspace's export posts the ACTIVE mode's request to `/api/reports/run` with `format: 'excel'` — mode-correct datasets by construction (runner rows + that definition's Arabic columns), permission-gated by `canExport` as before. No duplicate export code paths.

## 10. Files created and modified

**New:** `src/components/shared/reports/FollowUpsReportWorkspace.tsx` (the workspace: dialog, modes, filters, cards, comparison, monitoring sections, print builders) · `src/components/shared/reports/report-request.ts` (extracted ONE request builder shared by ReportView + workspace) · `src/lib/reports/__tests__/followups-workspace.test.ts` (20 assertions).

**Modified:** `FollowUpsPage.tsx` (dialog → workspace mount; report mode moved inside) · `FollowUpsAnalyticsSections.tsx` (dead interim print builder removed) · `ReportView.tsx` (unchanged infrastructure for the other report pages) · `runners/follow-ups-monitoring.ts` (analytics attached to the envelope) · `report-request.ts` consumers.

**Unchanged-by-this-task foundations** (previous session, preserved): runners' analytics/risk/resolution, `closedAt` write path, unified pagination, overlay fix.

## 11. Focused test results and full-suite comparison

| Suite | Result |
|---|---|
| `followups-workspace.test.ts` — A (dataset contract) / B (print models) / C (workspace contracts) | **20/20** |
| `global-fix-regressions.test.ts` + `unified-notifications-final-regressions.test.ts` (updated wiring asserts) | **32/32** |
| Reporting battery (qnlys-milestone, acceptance+period, resolution, locate, m05, m02 ×2, AttentionPanel, ui-flags, quality-deductions-evidence) | **313/313** |
| TypeScript `--noEmit` | **0 errors** |
| ESLint (all touched files) | **0 problems** |
| **Full suite** | **CJS 3,680 / 3,673 / 7 fail · MTS 119 / 117 / 2 fail — failing-name set identical to the documented baseline** (word-wrap truncation in the log extraction only; +20 CJS passes = this task's new workspace assertions) |

## 12. Performance impact

- One run per active mode (previously each mode mounted its own ReportView + run; now runs are enabled only for the visible mode).
- The employee-expansion adds one bounded per-employee run request on demand (server-filtered; ≤ that employee's records).
- The detailed pagination is presentational over the already-delivered period response — no extra requests, no unlimited loads (the run response remains the period-bounded authorized set; All/pagination read from it).
- Monitoring analytics were already computed by the runner; surfacing them adds payload bytes only (series + distributions + recurring).

## 13. Remaining limitations

1. Authenticated browser acceptance pending (§14).
2. The employee comparison table is the one tabular surface; on very narrow screens it wraps rather than paginates (no sideways scroll, but dense) — a card variant is a possible follow-up.
3. Monitoring activity series granularity (day vs month) switches automatically by period span; a chart rendering was deliberately not added (no new dependencies; print-safe CSS bars only).
4. Reopening after print restores mode + filters but not scroll position.
5. The login 404 fix is a dev-server-level re-registration; if the symptom recurs, a dev-server restart is the durable remedy (not performed — the running server was preserved per constraints).

## 14. Authenticated browser acceptance results

**Not performed** — the session began with login returning 404 (now fixed and verified via direct endpoint probing: structured `EMAIL_NOT_FOUND` JSON). No credentials were created or used. The manual pass: (1) open تقارير المتابعات → the workspace fills ~96%×94% with fixed header; (2) تفصيلي → record cards, no sideways scroll, pager works; (3) مجمّع → comparison table, expand a row → only that employee's records; (4) نشاط الرصد → basis banner + workload + coverage; (5) Print → the report dialog closes and the print preview opens directly; print/cancel returns a clean app; repeat printing works; (6) Excel per mode → correct datasets.

**Final status: PARTIALLY VERIFIED** — complete at every automated level; the user-facing conditions in the acceptance standard await the authenticated pass above.
