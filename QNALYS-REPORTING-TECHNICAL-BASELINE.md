# QNALYS — Reporting Architecture Technical Baseline

**Date:** 2026-12-30 · **Status:** pre-implementation review (Part 1 of the Strategic Reporting & Intelligence System Upgrade)
**Method:** direct inspection of the working tree. Every claim below cites a file:line that was read, not a prior delivery report.

---

## 1. Existing architecture

The reporting system is a **single registry-driven pipeline** with a small number of independent legacy surfaces.

```
ReportView / FollowUpsReportWorkspace / QualityDeductionsReport / KpiReportsPage   (screen)
        │  POST /api/reports/run  { reportId, period, scope, filters, format }
        ▼
src/app/api/reports/run/route.ts
   1. getRegisteredReport            (src/lib/reports/registry.ts)
   2. verifyPermission               (JWT + effective perms)
   3. resolveEmployeeScopeFromDb     → AUTHORIZED ∩ REQUESTED  (route.ts:54-98)
   4. resolveReportRequest           (src/lib/reports/scope.ts — pure)
   5. resolveReportPopulation        (src/lib/reports/population.ts — lifecycle + eligibility)
   6. registered.run(ctx)            (src/lib/reports/runners/*)
   7. buildReportRunResponse         (src/lib/reports/response.ts — declared metrics only)
   8. buildReportExcel | JSON        (src/lib/reports/excel.ts)
```

Print is a separate client-side document pipeline: `openPrintReport(model)` → `PrintReportHost` overlay (`src/components/print/`). Screen, print and Excel all consume the **same** run response — there is no second data path for print/export.

### 1.1 Registered reports (`src/lib/reports/registry.ts:679-690`)

| reportId | Runner | Type | Data mode | Permission key |
|---|---|---|---|---|
| `quality-deductions` | `runners/quality-deductions.ts` | operational | live | `reports:view` |
| `quality-deductions-grouped` | same runner + `grouping/quality-deductions-grouped.ts` | operational | live | `reports:view` |
| `follow-ups` | `runners/follow-ups.ts` | operational | live | `followUps:view` |
| `follow-ups-employee` | same runner, per-employee rollup | operational | live | `followUps:view` |
| `follow-ups-monitoring` | `runners/follow-ups-monitoring.ts` | operational | live | `followUps:view` |
| `kpi-monthly` / `kpi-mtd` / `kpi-historical` | `runners/kpi-monthly.ts` (`runKpiReport`) | performance | hybrid / live / snapshot | `kpiReports:view` |
| `kpi-master-employee` | `runners/kpi-master-employee.ts` | comprehensive | hybrid | `kpiReports:view` |
| `employee-performance-history` | `runners/employee-history.ts` | comprehensive | hybrid | `employee360:view` |

### 1.2 Report entry points (screen)

| Surface | File | Scope mechanism | Period | Print / export |
|---|---|---|---|---|
| Generic registry report | `src/components/shared/reports/ReportView.tsx` | filter bar + `ReportBuilderDialog` | month / date-range | `openPrintReport(tableToPrintModel)` + Excel via run route |
| Follow-ups workspace (3 modes) | `src/components/shared/reports/FollowUpsReportWorkspace.tsx` | `report-request.ts` helpers | month / range | per-mode print model + Excel |
| Quality deductions | `src/components/pages/reports/QualityDeductionsReport.tsx` | mounts `ReportView` ×2 | month / range | via ReportView |
| KPI reports | `src/components/pages/quality-kpi/KpiReportsPage.tsx`, `kpi-reports/FlexibleReportView.tsx` | ReportView / own filter bar | month | via ReportView |
| Smart Quality Report | `src/components/pages/quality-kpi/smart-report/SmartQualityReportPage.tsx` | employee picker | month | own print sections (`report-sections.tsx`) |
| Performance Hub (individual + group) | `src/components/pages/performance-hub/PerformanceHubPage.tsx`, `PerformanceHubGroupPage.tsx` | `useCurrentEmployees` | month | own print |
| Risk Center | `src/components/pages/RiskCenterPage.tsx`, `RiskAssessmentV2.tsx`, `RiskEmployeeIntelligence.tsx` | server population (`assess-scope.ts`) | 3-month frame | `risk-employee-print.ts` |
| Employee 360 | `src/components/pages/Employee360Page.tsx` | single employee | career | own print adapters |
| HR performance | `HrPerformanceReportTab.tsx` | server | month | `print-adapters.ts` §4 |

### 1.3 Authoritative engines (reused — none reimplemented)

| Domain | Canonical engine | Consumed by reports through |
|---|---|---|
| KPI | `src/lib/kpi-scoring`, `kpi-framework`, `kpi-reporting` | `runners/kpi-*.ts` (values read, never computed) |
| Risk V1 | `src/lib/metrics/riskMetrics` (`computeRisk`) | follow-ups runner (follow-up-domain inputs only) |
| Risk V2 | `src/lib/risk-assessment/*` | `loadConsumerRiskAssessments` → `analytics.riskAssessment` |
| Risk authority | `RISK_CONSUMER_AUTHORITY = 'risk-v1'` (`methodology.v2.ts`) | unchanged |
| Lifecycle | `src/lib/organization/population.ts` (pure) + `population-server.ts` | `resolveReportPopulation` |
| Classification | `src/lib/organization/assessment-classification.ts` | population resolver |
| Org tree | `src/lib/organization/graph.ts` (`subtreeIds`, `employeeIdsInSubtree`) | `employee-org.ts` labels |
| Evidence | `src/lib/evidence/presentation.ts` (`resolveEvidenceLines`, `formatEvidenceItemsAsText`) | quality-deductions runner |
| Labels | `src/lib/i18n/presentation`, `dynamic-labels`, `master-data/simple-lists`, `risk-assessment/presentation.ts` | DTO projection (server) + Excel |

---

## 2. Real implementation state (vs. the prior delivery report)

The prior delivery (`DELIVERY-REPORT-EMPLOYEE-LIFECYCLE-AND-REPORTING.md`) claims 8 phases. Verified:

| Claim | Verified state |
|---|---|
| Population resolver (lifecycle + eligibility) | ✅ Real. `population.ts`, `population-server.ts`, 24+18 tests exist. Runners narrow via `narrowToPopulation` before `applyEmployeeScope`. |
| Report Builder dialog | ✅ Real (`ReportBuilderDialog.tsx`, 433 lines): scope modes, multi-select, select-all-filtered, server preview. |
| Server-side scope validation | ✅ Real. `route.ts:54-98` AUTHORIZED ∩ REQUESTED; `includeNotSubject` gated by `employees:override`. |
| Risk dimension display states | ✅ Real (`dimension-display.ts`). |
| Risk label resolution | ✅ Real (`presentation.ts`, labels applied in `dto.ts` after projection). |

---

## 3. Identified gaps against the new specification

### G1 — Report identity is absent from print and export (Part 7) — **high**
- Excel filename is `reportId_<timestamp>.xlsx` on both server (`route.ts:189`) and client (`ReportView.tsx:363`). Not descriptive; no employee, period, or scope.
- Excel banner (`excel.ts:74-82`) shows report name + period + timestamp only. No employee, department, team, population, or company.
- `ReportView.handlePrint` (`ReportView.tsx:399-412`) never passes `identity` or `stats` to `tableToPrintModel`, although the adapter (`print-adapters.ts:843`) and `PrintReportDocument` (`PrintReportDocument.tsx:117-164`) fully support a structured identity header. **Result: a single-employee printed report shows no employee name in the header.**
- `BrowserTitleController.tsx:71-80` re-asserts the page title via a `MutationObserver`. There is no print-title channel, so "Save as PDF" uses the page name, not the report identity.
- No single resolved "report identity" object exists; title, filename, header and Excel each derive independently.

### G2 — Follow-up report loses evidence, corrective action and outcome (Part 5) — **high**
- `FollowUp` carries `evidence`, `evidenceItems`, `attachments`, `rootCause`, `actionTaken` (`src/types/index.ts:341-385`). The runner (`follow-ups.ts:323-341`) projects **none** of them into the report row. The same record prints its evidence in Quality Deductions but silently loses it in Follow-ups — the exact inconsistency Part 5.3 forbids.
- `observations` (`follow-ups.ts:238-245`) is composed from `positiveNotes` + `negativeNotes` with inline Arabic prefixes — presentation baked into a data field, so it cannot be localised or printed cleanly.

### G3 — Risk Center pending-reason wording is conceptually wrong (Part 4) — **high**
- `evidence/follow-ups.ts:79` sets every incident-type follow-up to `state: 'PENDING', stateReason: 'UNCORROBORATED'`.
- `labels.ts:107` renders that as **"متابعة غير مدعومة بسجل موثق"** ("follow-up not supported by a documented record"). `RiskAssessmentV2.tsx:183` and `risk-employee-print.ts:136` duplicate the same string.
- This conflates *record documentation* with *external corroboration*. A follow-up is itself a documented internal record; the reason should describe the real pending cause.
- The **scoring** behaviour is correct and must not change: a lone follow-up has `verification: null` → incident stays undetermined → weight 0 → no score. Only the **reason vocabulary** is wrong.
- `FollowUp` has **no verification field** (the `verificationDate`/`verifiedBy` fields at `types/index.ts:431-435` belong to CAPA). So "verified follow-up" cannot be asserted from data; only the absence/presence of a verified cluster companion is knowable.

### G4 — Scope is missing manager-subtree and deselect-all (Part 2.1) — **medium**
- `ReportBuilderDialog.tsx:49` supports `all | company | department | team | individual`. No manager subtree. `graph.ts:88,211` already provide `subtreeIds` / `employeeIdsInSubtree` — reusable.
- No "deselect all" control (`:136-142` only has select-all).
- `company` scope sends `request.department = company` (`:157`) — a company id in the department slot, which is a request-shape mismatch.
- Scope is not carried into the response as a displayable identity (only counts in `scope.population`).

### G5 — Technical identifiers still reach users (Part 6) — **medium**
- KPI report status filter options are raw enum keys: `{ value: 'AVAILABLE', label: 'AVAILABLE' }` … (`registry.ts:326-334`).
- `KPI_REPORT_COLUMNS` exposes `schemeVersion`, `archived`, `finalized` as raw booleans/keys (`registry.ts:297-300`).
- `typeKey` is carried on follow-up rows; `typeCode` on deduction rows (internal, but must never print — verify).

### G6 — Metric definitions have no definition/availability layer (Part 3.1) — **medium**
- `ReportMetricSpec` (`types.ts:200-207`) has id, label, origin, unit — but **no definition text, no calculation source description, no availability state**. `summary` is `Record<string, number>` so a metric cannot say "not measurable" — `summarizeFollowUps` returns `avgResolutionDays: 0` when nothing is measurable (`follow-ups.ts:370-374`), converting *not measurable* into **zero** (violates Part 3.3 / safeguard 6).

### G7 — Print design (Part 9) — **medium**
- Registry reports print through a single generic `tableToPrintModel` (one table, no sections, no stats). Long URLs in evidence cells have no print shortening.

### G8 — Analytics (Part 10) — **low**
- Follow-ups analytics are solid and deterministic. No "what requires management attention" summary that links insights to their source record ids; no corrective-action outcome analysis (data now available once G2 is fixed).

---

## 4. Duplicated / inconsistent logic found

| Item | Locations | Resolution |
|---|---|---|
| `UNCORROBORATED` label string | `labels.ts:107`, `RiskAssessmentV2.tsx:183`, `risk-employee-print.ts:136` | Single source in `labels.ts`; UI/print import it |
| Follow-up type labels | `follow-ups.ts:99-110` (static) + `master-data/simple-lists` + `risk-assessment/presentation.ts:194` | Already chained DB→static→verbatim; keep |
| Risk-level Arabic | `follow-ups.ts:121-126` `RISK_LEVEL_AR` | Check against `metrics/riskMetrics`; reuse if exported |
| Scope-mode → request mapping | `ReportBuilderDialog.buildRequest` + `ReportView` request builder + `report-request.ts` | Keep one composer; add identity resolution server-side |
| Excel filename | `route.ts:189` + `ReportView.tsx:363` + `FollowUpsReportWorkspace` | One `reportFileName()` helper |

---

## 5. Recommended implementation sequence

1. **Phase 1 — Metric definition layer.** Extend `ReportMetricSpec` with `definition`, `source` description, `availability`. Make summary values `number | null` with an explicit availability map so "not measurable" never becomes 0. Fix raw enum labels in KPI filters.
2. **Phase 2 — Scope.** Add manager-subtree (reuse `graph.ts`) + deselect-all to the Report Builder. Resolve a server-side `ReportScopeIdentity` (subject kind, name, department, team, count) and echo it in the response envelope.
3. **Phase 3 — Records & Risk Center.** Project `evidenceItems`, `rootCause`, `actionTaken`, outcome into the follow-up row; split observations into typed fields. Replace `UNCORROBORATED` with precise reason codes (keep `PENDING` state, keep scoring). Update the one pinned engine test deliberately.
4. **Phase 4 — Labels.** Route every new column through the existing label resolvers; add a test that asserts no raw key/id appears in printed/exported output.
5. **Phase 5 — Report identity.** One `resolveReportIdentity()` → drives `document.title` (new print-title channel that cooperates with `BrowserTitleController`), filename, print header, Excel banner.
6. **Phase 6 — Print/export.** Pass `identity` + `stats` into `tableToPrintModel`; evidence labels shortened for print; Excel identity rows.
7. **Phase 7 — Analytics.** Add management-attention summary + corrective-action outcome breakdown to the follow-ups analytics (deterministic, record-linked).
8. **Phase 8 — Tests.** Scope, metric consistency, evidence, risk-center reasons, identity; `tsc`; `eslint` on touched files.

### Decisions that need no approval (resolved from the spec)
- Risk V1/V2 engines, `RISK_CONSUMER_AUTHORITY`, KPI formulas: **untouched**.
- `UNCORROBORATED` → reason-code split is presentation-only; the `PENDING` state and weight-0 scoring are preserved. The spec explicitly asks for this correction (Part 4.2/4.3).
- No new dependencies. No migrations. No Firebase changes.

### Decision documented for the record (not blocking)
- A true "verified follow-up" state does not exist in the data model. The new reason codes therefore distinguish *documented-pending* from *missing attribution* / *insufficient details* / *duplicate-represented*, but will **not** claim "verified" for any follow-up. Adding a verification workflow to Daily Follow-ups is a product decision outside this task.
