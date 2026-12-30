# QNALYS — Delivery Report: Employee Lifecycle & Reporting

**Date:** 2026-12-30 · **Status:** implemented, verified, **nothing committed, pushed or deployed**
**Companion documents:** the approved investigation report (presented in conversation) and the approved implementation instructions.

---

## 1. Summary of implemented phases

| Phase | Scope | State |
|---|---|---|
| 1 | Shared employee lifecycle + assessment eligibility | **Implemented** |
| 2 | Centralized source-record presentation | **Implemented** |
| 3 | Complete risk-dimension display states (five dimensions) | **Implemented** |
| 4 | Unified Report Builder | **Implemented** |
| 5 | Non-assessed personnel handling | **Implemented** |
| 6 | Print/export consistency | **Implemented** |
| 7 | Cache + performance | **Implemented** |
| 8 | Comprehensive testing | **Implemented** — results in §12 |

## 2. Root causes addressed

1. **"Only Quality shows" in the Risk Details dialog** — the engine emitted dimension rows only for categories with ≥ 1 active scenario, so dimensions without verified incidents were absent from the payload. Fixed display-side (Phase 3): the card now renders the complete five-dimension set with explicit states, derived from evidence + coverage facts. The canonical calculation is untouched.
2. **Raw technical identifiers on screen and paper** — `obs:<categoryId>` keys, raw category/enum keys (`quality_issue`, `human_error`), and database record ids flowed from the engine through the DTO straight into UI/print. Fixed with a centralized presentation resolver (`risk-assessment/presentation.ts`) + server-side label resolution in the DTO (after the restricted-source projection) + client/print consumption of resolved labels and record titles (Phase 2).
3. **Archived employees in Risk Center / reports** — no consumer filtered employee status; the scope engine deliberately ignores it. Fixed with one population resolver consumed by Risk Center (v1+v2), Executive Insights, Performance Hub team benchmarks, the consumer loader, and nine report runners (Phase 1/4/5).
4. **No reliable way to identify non-assessed personnel** — no field existed. Added the explicit, default-compatible `assessmentClassification` (Phase 1B/5).

## 3. Files changed

**New (11):**

| File | Role |
|---|---|
| `src/lib/organization/assessment-classification.ts` | Explicit classification vocabulary + normalization (default-compatible) |
| `src/lib/organization/population.ts` | PURE lifecycle + eligibility population resolver |
| `src/lib/organization/population-server.ts` | Server loader (one cached `employmentEvents` read) |
| `src/lib/risk-assessment/presentation.ts` | §1.4 presentation resolver: category/type/record-title labels, safe fallbacks, source-page mapping |
| `src/lib/risk-assessment/dimension-display.ts` | §1.1 five-dimension display states (pure) |
| `src/lib/reports/population.ts` | Report population bridge (mode/period derivation + resolution) |
| `src/components/shared/reports/ReportBuilderDialog.tsx` | §4B/§4C pre-print configuration dialog |
| `src/lib/organization/__tests__/population.test.ts` | 24 tests (lifecycle + eligibility) |
| `src/lib/risk-assessment/__tests__/presentation.test.ts` | 19 tests (labels, titles, print guarantees) |
| `src/lib/risk-assessment/__tests__/dimension-display.test.ts` | 10 tests (display states) |
| `src/lib/reports/__tests__/report-builder-population.test.ts` | 18 tests (population consistency) |

**Modified (38):** `src/types/index.ts` (Employee type completeness + classification); `src/lib/organization/index.ts`; `src/app/api/employees/[id]/route.ts` + `route.ts` (classification create/validate/audit); `src/app/api/risk-center/route.ts` + `trace/route.ts` (lifecycle population + label loading); `src/app/api/reports/run/route.ts` (population gate, preview mode, override permission); `src/lib/risk-assessment/{types,assessment,projection,contract,scenarios,organizational-risk}.ts` (coverage facts, modifier cleanup, display rows); `src/lib/risk-assessment/data/{assess-scope,consumer,dto}.ts` (per-frame lifecycle, labels); `src/lib/executive-insights/service.ts`; `src/lib/performance-hub/service.ts`; `src/hooks/use-queries.ts` (`useCurrentEmployees`); `src/components/pages/EmployeesPage.tsx` (classification UI); `src/components/pages/performance-hub/{PerformanceHubGroupPage,PerformanceHubPage}.tsx`; `src/components/shared/{RiskAssessmentV2,RiskEmployeeIntelligence,risk-employee-print}.{tsx,ts}`; `src/components/shared/reports/ReportView.tsx`; `src/lib/reports/{types,registry,response,employee-org}.ts`; `src/lib/reports/runners/{quality-deductions,follow-ups,follow-ups-monitoring,kpi-master-employee,kpi-monthly,employee-history}.ts`; `src/lib/cache/invalidation.ts` + its test.

**Verified untouched (git diff empty):** `src/lib/scope/**`, `src/lib/permissions/**`, `src/config/permissions.ts`, `src/lib/metrics/**` (the canonical KPI/risk formulas), `src/lib/kpi-scoring/**`, `src/lib/kpi-framework/**`, `src/lib/verify-permission.ts`, Firebase rules/config, all historical data. `RISK_CONSUMER_AUTHORITY` remains `'risk-v1'`.

## 4. Employee lifecycle implementation

- **Reuse, not a second engine:** the resolver wraps `employee-status.ts` (`normalizeEmployeeStatus`) and `employment-periods.ts` (`foldEmploymentPeriods`, `employmentOverlapsRange`) — the same helpers the KPI engine already used.
- **Current mode:** active employees only (`isCurrentEmployee` semantics). An archived employee disappears from the Risk Center, its counts and department analysis the moment they are archived.
- **Historical mode:** identities the ledger employed within the period (day-granular, range-end inclusive — the documented addendum §10 doctrine). Archive-month inclusion, restoration from its effective date, and multiple archive/restore cycles all resolve through the ledger.
- **Legacy rows:** archived without any ledger event and without a parseable `archivedAt` → verdict **UNCERTAIN** (`ARCHIVE_DATE_UNKNOWN`); included in historical periods (history preserved) and **disclosed** in the pre-print summary counts — never silently classified, never invented.
- **Trend:** `assessScopeTrend` applies the lifecycle **per frame** (current frame = active; past frames = employed-then).
- **Employee 360:** unchanged — authorized direct access to archived profiles remains; only populations/selectors exclude.
- **Selectors:** `EmployeeSearchInput` already filtered current employees (M0.6-A §19-20); new `useCurrentEmployees` hook gives pages a shared current-population view of the cached employees query (used by the Performance Hub pages). Name **lookups** deliberately keep using the full list so historical records resolve their archived employees' names.

## 5. Assessment classification implementation

- `assessmentClassification: 'subject_to_assessment' | 'not_subject'`; missing/garbage → `subject_to_assessment` (existing workforce unchanged, no migration).
- Create: default stamped; an explicitly provided valid value is accepted.
- Update (`PATCH /api/employees/[id]`): value validated server-side (400 on anything else); a real change is audited (`employeeAssessmentClassification` config-audit entry with before/after); other profile fields in the same save continue through the normal path.
- UI: Employees page form select ("تصنيف التقييم") with an explanatory note that it is never inferred from title or activity.
- No job-title/manager/activity inference anywhere.

## 6. Risk dimension display behavior

- `V2EmployeeRow.dimensionStates` carries the five rows (`quality, operational, attendance, conduct, customer`) — each with state `ASSESSED_WITH_RISK / NO_IDENTIFIED_RISK / PENDING_VERIFICATION / INSUFFICIENT_DATA`, canonical classification/index **only** when assessed, visible scenario count, pending count, and a stable reason code.
- State derivation: scenarios → assessed; projected pending records mapped via the engine's own category→dimension map → pending; else systematic coverage (attendance/KPI, KPI masked for performance-restricted viewers) → no identified risk; else insufficient data. The absence of a scenario alone is never "no identified risk".
- Restricted-source projection preserved: rows derive from the **projected** assessment — a dimension whose only evidence is hidden degrades honestly and never reveals the hidden evidence's existence.
- The engine now exposes viewer-independent `coverage: { attendance, kpi }` facts (set at computation, masked at projection); they are facts about systematic sources, not restricted-source detail.
- UI: `V2EmployeeAssessmentCard` renders the five rows always; the organizational **process** dimension stays in the separate organizational card (§10 separation kept).
- The overall classification/index/status are displayed verbatim from the engine — the display rows never feed a calculation.

## 7. Technical identifier presentation changes

- **Resolver:** `obs:`/`cmp:`/`fu:` keys resolve through observation-categories / complaint-types / follow-up-types master data (frozen-label doctrine preserved); canonical keys through a bilingual system vocabulary; unknown keys prettify; opaque machine ids degrade to "غير مصنّف" — a raw key or id is never a label.
- **Server-side:** trace incidents carry `categoryLabel`; record summaries carry `typeLabel / categoryLabel / complaintTypeLabel / issueCategoryLabel / rootCauseLabel / statusLabel`; the organizational process view carries resolved labels — all applied **after** the restricted-source projection.
- **UI:** incident lines, member chips, pending lists and the process view show titles + labels + "عرض السجل المصدر" navigation (`navigateTo` to the record's module — the destination revalidates permission/scope); CAPA rows fall back to a localized title, never the id; the v1 factor list shows record **counts** (titles live in the v2 trace above it).
- **Modifiers:** `appliedModifiers[].detail` no longer embeds CAPA ids; identity moved to an internal `capaIds` field.
- **Print:** the employee risk print renders labels/titles/fallbacks everywhere; member/pending record ids and the `obs:` key never print; excluded-reason keys resolve through the engine's canonical label table; the factor table prints counts, not ids.

## 8. Report Builder workflow and supported report types

- **Workflow:** filter bar → "اختيار الموظفين" opens the dialog → period → scope (all eligible / company / department / team / individual) → searchable multi-select with select-all-filtered + review chips → eligibility override toggle → "تحديث المعاينة" (server population preview) → confirm → the reactive run executes with the composed request → print carries the population note.
- **Pre-print summary (§4C):** in-scope total, eligible, excluded by lifecycle, excluded by classification, uncertain employment dates, selected count, current/historical mode, and the excluded list (name + reason) — drawn from the viewer's own authorized scope.
- **Server truth:** the run route revalidates permission, the authorized employee scope (existing intersection logic), scope modes, and the final selection; `previewOnly` returns the population without running the runner; `includeNotSubject` requires the `employees` page `override` action (fail-closed — the vocabulary's existing key, granted to no preset by default).
- **Adopted reports:** `follow-ups`, `follow-ups-employee`, `quality-deductions`, `quality-deductions-grouped`, `kpi-master-employee`, `employee-performance-history` — plus `follow-ups-monitoring` and `kpi-monthly`/`kpi-mtd`/`kpi-historical` consume the same population gate. Each runner narrows its employee list through `narrowToPopulation(ctx.population)` **before** `applyEmployeeScope`; the KPI reports hand the engine `request ∩ eligible` as its `scopeLimit`.

## 9. Server-side authorization and scope validation

- Population resolution runs **after** the existing scope intersection — lifecycle/eligibility can only narrow, never widen (`AUTHORIZED ∩ ELIGIBLE ∩ SELECTED`).
- The excluded-employee list in the preview derives from the viewer's own authorized scope only.
- Classification changes ride the existing `employees:update` + employee-scope gate and are audited; the report override requires the explicit `employees:override` action.
- "View Source Record" navigation goes through the SPA store's `navigateTo` to the record's module page — every page revalidates its own permission + scope; a deleted record opens the module without a highlight. Nothing about a restricted source (label, title, count) is resolved or shipped for a hidden record.
- No client-only security filtering exists: the dialog's numbers are a preview; the server's resolution is the boundary.

## 10. Print/export consistency

- One population drives preview, rows, aggregates, print and export: runners filter through the resolved population before any row is built; the response envelope echoes `scope.population`; the ReportView print footer and the print header show the same numbers ("المجتمع: N من M — المستبعدون: …").
- The employee risk print consumes the same projected payloads the screen does (§7).
- Excel export flows through the same runner result (`buildReportExcel` receives the envelope, population included in scope).

## 11. Cache and performance changes

- `employees` domain invalidation now also refreshes `['kpi','dashboard']`, `['reports','run']` and `['reports','filter-options']` (archive/restore/classification move people between populations). The breadth-guard test was updated: `reports` registered as a legal root, bare `['reports']` banned as a family sweep (§23 contract preserved).
- No N+1 introduced: the ledger is one cached (`TTL.MEDIUM`) read shared per request; the population resolver runs over already-loaded employee arrays; presentation labels are one cached master-data read per route (trace: categories + two simple lists; list route: categories + complaint types).
- The v2 pass gained one cached ledger read only for historical frames (current frames read no extra table).

## 12. Exact tests executed and results

**Recorded baseline (before implementation, 2026-12-29):**
- `npx tsc --noEmit --incremental false` → **0 errors**
- `npm test` → `.test.ts` **4,266 tests / 4,259 pass / 7 fail**; `.test.mts` **119 / 117 / 2 fail** — 9 failures, all pre-existing (evidence-items 2, quality-observations UI 4, global-search highlight 1, download-opt stats contract 1, find-user-by-email file-level 1)

**After implementation (2026-12-30, official commands):**
- `npx tsc --noEmit --incremental false` → **0 errors**
- `npm test` → `.test.ts` **4,336 tests / 4,329 pass / 7 fail**; `.test.mts` **119 / 117 / 2 fail**
- **Baseline failures vs new failures: the 9 failures are exactly the pre-existing set; zero new failures.** +70 new tests, all passing:
  - population/lifecycle 24 · presentation 19 · dimension-display 10 · report-builder population 18 (incl. the mandatory 10-of-100 consistency scenario) — plus the existing engine (193), reports (103), cache (34), risk-center routes (11) suites re-run green after the changes.
- `npx eslint <all 49 touched files>` → **0 errors, 0 warnings** (repository-wide lint remains failing at baseline — unchanged, untouched).

## 13. Known limitations

1. **No manual browser verification was performed** — no dev-server session was run; every guarantee above is code-verified + unit/pinned-test verified. The manual checklist below is for that pass.
2. The `obs:` label for a category deleted from master data (or a trace opened before the cached category read lands) degrades to "غير مصنّف" — honest, but not the historical name; the observation summaries carry the frozen-name doctrine where the record stores one.
3. The Report Builder's company scope uses the employees' resolved `companyId` (nearest company ancestor); org-tree subtree scoping (manager subtree) is delivered through department/team selection + the server's authorized-scope intersection — a dedicated "manager subtree" picker is a follow-up UI nicety, not a security gap.
4. `useCurrentEmployees` filters client-side from the shared employees query; a page mounted before an archive lands sees the archived employee for at most one staleness window (30 s) — server surfaces are authoritative.
5. The dimension display states for **retrospective** frames use the same coverage facts (computed at run time); they are reconstructions, as the methodology already labels them.
6. Employee 360 keeps showing archived profiles by design (approved §1.3); a dedicated "archived" badge there was not added.
7. AOCC surfaces keep their shipped risk-v1 authority behavior (untouched per the safeguards).

## 14. Data model changes

Additive only, no migration: `employees.assessmentClassification` (optional, default-compatible), `employees.archivedAt/archivedBy/archiveReason/previousStatus/restoredAt/restoredBy` now **declared** on the `Employee` type (they were already written server-side by the M0.6-A patches). No Firebase rules, indexes or console changes. No deletes, no rewrites, no snapshot modifications.

## 15. Manual browser acceptance checklist

1. **Risk Center (current)** — archive any employee (Employees page → status) → they vanish from مركز المخاطر immediately (list, counts, department analysis, v2 block); summary `totalEmployees` drops accordingly.
2. **Risk Center (past month)** — select a month where the archived employee was employed → their row returns (historical mode); a month after their archive → absent.
3. **Dimension card** — open a risk dialog: exactly five rows (الجودة/التشغيل/الحضور/الالتزام/السلوك/العملاء) each with one state; an employee with only Quality incidents shows the other four as "لا توجد مخاطر محددة" (with coverage) — never zero, never blank; "العملية والتنظيم" appears only in the organizational card.
4. **Trace** — member chips show record **titles** + "عرض السجل المصدر"; no `obs:…`/id anywhere; the source link opens the module page (and nothing, for an out-of-permission viewer); HR-restricted viewers see no HR titles while classification/status stay identical.
5. **Print** — طباعة تقرير المخاطر: incidents print labels/titles; no raw ids/keys; the footer names the population.
6. **Classification** — Employees page edit dialog shows تصنيف التقييم; set one employee to غير خاضع للتقييم; audit trail records it.
7. **Report Builder** — Reports page (quality-deductions / follow-ups): اختيار الموظفين → set scope, select individuals, select-all-filtered, review chips; تحديث المعاينة shows eligible/excluded counts + reasons (the not-subject employee appears under "تصنيف"); توليد runs with exactly those employees; the printed footer shows "المجتمع: …".
8. **Eligibility override** — with `employees:override` granted, the toggle includes not-subject personnel (labeled, no fabricated scores); without it, the run route answers 403.
9. **Non-assessed exclusion** — excluded personnel never affect summaries/distributions of any adopted report; zero is never shown for them.
10. **Restore** — restore the archived employee: they reappear from the restoration date; previous archive periods stay intact in historical months.
11. **Caches** — after archive/restore/classification edits, open the KPI dashboard and a report: both reflect the new population without a manual hard reload.
