# Delivery Report — Phase 3C
## QNALYS — Corporate Assessment Intelligence & Continuous Organizational Improvement

**Date:** 2026-12-19
**Scope:** Transform the Phase 3B Corporate Assessment module into an intelligent, data-driven, evidence-based assessment and continuous-improvement platform — **without creating another assessment engine**.
**Compliance note:** Work was local-only. Nothing was committed, pushed, deployed, or published. No Firebase rules/indexes were changed. No destructive migration or data reset occurred. The active dev server was not touched, and the production build was deliberately **not** run because the dev server holds `.next` (documented limitation, §14).

---

## 1. Executive Summary

Phase 3C is implemented as a **layer over the existing Phase 3B module** that connects it to the canonical QNALYS data and engines:

- **Native subject selection (§3):** assessments are created from real records — searchable employee selector and org-tree department/team selectors with canonical IDs, server-side filtering/pagination, and permission-aware scoping. Manually typed names are no longer accepted for employee/department subjects.
- **Automated data collection (§4):** a per-subject, per-period **data pack** is collected from canonical sources (profile, KPI, performance, risk, complaints, CAPA, prior assessments). The manager sees a data preview **before** assessing; missing data is reported honestly as missing and is **never** treated as zero.
- **KPI integration (§4.4):** the `kpi_link` criterion is evaluated by the canonical KPI engine (`buildEmployeeKpiReport`) — **the engine's own verdict decides the criterion state**. `NO_SCHEME` → `NOT_MEASURABLE`; a resolved scheme with nothing measured → `INSUFFICIENT_DATA`; an `INCOMPLETE` result → insufficient with the engine's partial figures quoted verbatim (never renormalised onto the available weight); a `COMPLETE` result → a maturity band translated from the verbatim totals (live or frozen).
- **Criterion-specific Arabic maturity guides (§6):** every criterion in every framework now carries 5 distinct Arabic level definitions (`maturityHints`), used by the manual scoring dialog and surfaced by both framework routes.
- **Clarification engine extension (§7):** questions that real records already answer are suppressed (e.g. the approved-target question is answered automatically when the KPI engine resolves a scheme with measured weight).
- **Guided RCA (§9):** the server recommends an investigation methodology per finding (recurrence / FMEA / dependency / Pareto / fishbone / 5-Whys), with plain-Arabic method names, guided 5-Whys prompts, an Arabic FMEA guide, and a finding-linked "تحليل السبب الجذري" entry point.
- **Data-based effectiveness (§11):** `verify_with_data` compares baseline vs current period counts (complaints / quality deductions / follow-ups) using the ONE shared month-attribution rule (`RISK_MONTH_FIELDS`); insufficient periods are flagged honestly and never declared improved.
- **Subject-scope enforcement (§3/§16):** a **central guard** now authorizes every assessment route by SUBJECT — employee assessments via the canonical employee-scope engine, unit assessments fail-closed over their subtree employees. This closed real cross-route leaks that existed in 3B (clarification inbox, actions, RCA, unit-level detail/mutations).
- **Role-based UX (§12):** ordinary users see Arabic-only status language and no raw status codes; the methodology/framework area is admin-only; the repetitive methodological banners were removed from ordinary views.

**Not implemented in this phase** (honestly separated, §15/§17): process/workflow subjects still use org units as a proxy; the AI-gateway advisory (§14) and §13 advanced comparisons remain future work; department/organizational report *views* are not built (print/export exists for the current bundle); no authenticated browser acceptance was performed (§19 below gives the manual script).

---

## 2. Architecture Inspected (§1)

Before any code was written, the mandatory inspection read the canonical implementations verbatim:

| Engine / structure | Source inspected | Reuse decision |
|---|---|---|
| KPI engine | `src/lib/kpi-framework/*` (resolution, aggregator, employee-result), `src/lib/kpi-reporting/employee-report.ts`, `src/lib/metrics/kpiMetrics.ts` | Read verbatim via `buildEmployeeKpiReport`; no second scoring formula. Aggregator rules (PENDING ≠ zero, no fake /100 rescale) drive the assessment mapping. |
| Risk Intelligence | `src/lib/risk-intelligence/factors.ts` (`buildRiskFactors`, `RISK_MONTH_FIELDS`, `recordInMonth`) | Read verbatim for `risk_link` criteria and month attribution. |
| Standards & Compliance | `src/lib/standards/*` (Phase 3A tables, `stripUndefined`, `pushHistory`) | `compliance_link` rows read verbatim; RTDB write doctrine reused. |
| Employee performance | `src/lib/employee-performance` (`getEmployeePerformance`) | Data-pack item only. |
| Org structure | `src/lib/organization/*` (`employeeIdsInSubtree`), `src/lib/reports/employee-org` (`loadOrgIndex`, `resolveEmployeeOrgLabels`) | The single subtree/graph definition. |
| Scope engine | `src/lib/scope/*` (`resolveEmployeeScopeFromDb`, `employeeInScope`, `EmployeeScopeContext`) | The only membership authority for the new subject-scope guard. |
| CAPA / complaints | table shapes + linking conventions (`employeeId`, `relatedEmployeeIds`) | Linked, never duplicated. |

**No duplicate scoring formulas, risk calculations, or compliance calculations were introduced.**

---

## 3. Components Reused (mapping of §1 mandates)

- KPI engine → `kpi_link` criteria + KPI data item + approved-target suppression.
- Risk engine → `risk_link` criteria (subtree-scoped for units) + risk data item.
- Compliance engine (3A) → `compliance_link` criteria (unchanged from 3B).
- CAPA / complaints / follow-ups → data-pack items + effectiveness verification counts.
- Employee/org structures → subject selectors, snapshots, unit subtrees.
- Permissions/scope → every new/changed route (`requireAuth` + `verifyPermission` + subject guard).
- Notifications (central `createSmartNotification`) — unchanged from 3B.
- Audit/evidence references — `pushHistory` + canonical evidence store, unchanged.

---

## 4. New / Modified Files

**New (Phase 3C):**

| File | Purpose |
|---|---|
| `src/lib/assessment/subjects.ts` | Canonical subject listing (employees/org units), subject snapshots, `unitEmployeeIds(ByNode)`, `unitWithinScope`. |
| `src/lib/assessment/data-collection.ts` | `collectAssessmentDataPack` (§4.3 preview), `collectKpiFacts` (verbatim engine read), `describeKpiFacts` (plain-Arabic explanation), `kpiIsNotMeasurable`. |
| `src/lib/assessment/effectiveness.ts` | `verifyEffectivenessWithData` (§11 baseline vs current, honest sufficiency). |
| `src/app/api/assessment/subjects/route.ts` | Native entity selector API (search, pagination, scope-filtered, dedup). |
| `src/app/api/assessment/data-preview/route.ts` | Pre-assessment data preview API (scope-enforced before any record read). |
| `src/components/pages/assessment/GuidedCreateDialog.tsx` | 3-step guided creation wizard (subject → framework/period/purpose → data preview → create). |
| `src/components/pages/assessment/GuidedRcaPanel.tsx` | Finding-linked guided RCA workspace (recommendation, plain names, prompts, FMEA guide). |
| `src/components/pages/assessment/labels.ts` | All Arabic user-facing maps (no raw status codes in UI), incl. `MATURITY_BAND_LABELS_AR` — kept in this client-safe module so client components never import the server-only framework module. |
| `src/lib/assessment/__tests__/phase3c.test.ts` | 21 focused tests (§18). |

**Modified:**

| File | Change |
|---|---|
| `src/lib/assessment/types.ts` | `NOT_MEASURABLE` state, `kpi_link` measurement, `maturityHints`/`dataBinding` criterion fields, `AssessmentSubjectSnapshot`, `DataSourceItem`, `AssessmentDataPack`, `EffectivenessDataCheck`, `RcaMethodRecommendation`, `subjectSnapshot`/`purpose` on assessments. |
| `src/lib/assessment/frameworks.ts` | 8th template `afw-employee` (6 criteria, KPI-linked), per-criterion Arabic `resolveCriterionMaturityGuide`. (The band-label constant lives in the client-safe labels module — this module sits behind the `server-only` db boundary.) |
| `src/lib/assessment/scoring.ts` | `bandFromKpiRatio`; `NOT_MEASURABLE` handled like insufficient in aggregation/completeness. |
| `src/lib/assessment/rca.ts` | `recommendRcaMethod` + `FIVE_WHYS_PROMPTS`. |
| `src/lib/assessment/service.ts` | Subject snapshots at creation; record-suppressed probes; the rewritten `kpi_link` branch driven by the engine's verdict; central subject-scope guard (`assessmentSubjectInScope`, `filterAssessmentsBySubjectScope`, `assessmentIdsInSubjectScope`); `risk_link` subtree scoping via the shared helper. |
| 12 routes under `src/app/api/assessment/` | Subject-scope guard applied to `route.ts` (GET+POST), `[id]` (GET+PUT), `reports/[id]`, `dashboard`, `clarifications` (GET+PUT answer), `actions` (GET+POST+`[id]` GET/PUT), `rca` (GET+POST+`[id]` PUT), `data-preview`, `subjects`; `verify_with_data` op; RCA recommendation + prompts in GET; frameworks GET/PUT preserve + enrich `maturityHints`/`dataBinding`. |
| `src/components/pages/assessment/CorporateAssessmentPage.tsx` | Role-based tabs, guided wizard integration, engine-note rendering ("حسب بيانات النظام"), clickable data-source links, banner removal, Arabic status language. |
| `src/lib/assessment/__tests__/phase3b.test.ts` | Contract updated for the moved RCA payload guard; framework count 8. |

---

## 5. Data Source Mapping (§4)

| Data | Source (read verbatim) | Item key | Period rule | Missing behavior |
|---|---|---|---|---|
| Employee profile | `employees` | `profile` | — | item `missing` |
| Department/team profile | `orgNodes` + `employeeIdsInSubtree` | `profile` | — | item `missing` |
| KPI result | `buildEmployeeKpiReport` | `kpi` | `monthKey = periodLabel` (`YYYY-MM`) | `not_applicable` when the engine says no KPI applies (NO_SCHEME etc.); `partial` for INCOMPLETE; `missing` only when the read itself failed |
| Performance history | `getEmployeePerformance` | `performance` | archived months | item `missing` |
| Risk level | `buildRiskFactors` | `risk` | rolling 30-day window (engine's own) | item `missing` |
| Complaints | `complaints` | `complaints` | `RISK_MONTH_FIELDS.complaints` (`createdAt`) | count 0 shown as "بدون فترة/صفر مُقاس" — never conflated with missing |
| CAPA | `capaCases` | `capa` | subject-linked | item `missing` |
| Prior assessments | `corporateAssessments` | `history` | same subject | "أول تقييم" |
| Job description | **no repository exists** | `job_description` | — | honestly `missing`; clarification question remains |

Suppression facts: `answeredByRecords.hasApprovedTarget = true` only when the KPI engine resolved a scheme **with measured weight**; `hasJobDescription` is never auto-answered.

---

## 6. Employee / Department Selection (§3)

- `GET /api/assessment/subjects?level=employee|department|team|process|workflow|organization&q&page&limit≤50&includeInactive`.
- Employee options come from the `employees` table with canonical org labels; sensitive fields are never projected; scope-filtered **server-side** by the canonical engine.
- Unit options come from active org nodes; **a unit is selectable only when the caller's scope covers ALL its subtree employees** (a partially visible unit is never offered).
- `resolveSubjectSnapshot` stores who/what was assessed **at creation time** — later org moves do not rewrite history (test: department mutation after creation leaves the snapshot intact).

## 7. Automated Data Collection (§4)

- The wizard's step 3 renders the data pack before creation; the workspace shows the same pack (`DataOverviewCard`) with confidence and limitations.
- Every item states source path, status (`available/partial/missing/not_applicable`), record count, freshness, plain-Arabic summary, and (where authorized) a deep link ("فتح" → the owning page; permission-checked client-side and enforced server-side by each target page).
- Source failures degrade to `missing` — a broken source never fabricates a value nor crashes the assessment.

## 8. KPI & Risk Integration (§4.4)

The `kpi_link` auto-evaluation is now a **faithful projection of the engine's own verdict**:

| Engine outcome | Assessment result |
|---|---|
| `NO_SCHEME` / `NOT_ELIGIBLE_PERIOD` / `AMBIGUOUS` / `OVERRIDE_NOT_RESOLVABLE` / `EMPLOYEE_NOT_FOUND` | `NOT_MEASURABLE` (band null) |
| Resolved, `overallStatus = INCOMPLETE` (e.g. quality 14.25 of weight 15 in a 100-weight scheme) | `INSUFFICIENT_DATA`, note quotes "14.25 من أصل وزن 100 (قيم متاحة لوزن 15 فقط …)" — **never renormalised** |
| Resolved with nothing measured | `INSUFFICIENT_DATA` with the engine's Arabic message verbatim |
| `COMPLETE` (every active component value-bearing) | `EVALUATED`, band = `bandFromKpiRatio(weightedTotal / availableWeight)`; `sourceRefs` carry `kpiTotal`, `kpiMonth`, scheme, engine path |
| Closed month | frozen `kpiResults` are authoritative and read identically |

The engine's explanation is stored in `sourceRefs.note`, written into the criterion's audit history, and rendered to the user ("حسب بيانات النظام: …").
`risk_link` evaluates unit subjects over their canonical subtree employees.

## 9. Workflow Changes (§5)

Guided 3-step creation wizard (subject → framework/period/purpose → automatic data preview) + the 3B four-step workspace (data/questions → evaluate → findings/RCA → plans/effectiveness) with progress indicators and safe, versioned saves. Safe-save and audit doctrine are unchanged from 3B.

## 10. RCA Improvements (§9)

- `GET /api/assessment/rca?assessmentId=&findingId=` returns `recommendation` (method + Arabic reason from the finding's nature, recurrence history, similar findings, severity) and `fiveWhysPrompts`.
- `GuidedRcaPanel` shows plain-Arabic method cards (`RCA_PLAIN_AR`), the server recommendation highlighted, guided 5-Whys prompts, the FMEA Arabic guide, and the hypotheses-vs-validated-causes separation.
- Findings render a "تحليل السبب الجذري" button that opens the panel pre-linked to the finding.
- Suggestions remain labeled hypotheses requiring human validation (`validate_cause`).

## 11. Planning & Effectiveness (§10/§11)

Planning (weekly/monthly, dedup by finding+cadence+bucket, manager approve/modify/assign/reject/defer with audit) is unchanged from 3B. New in 3C: `verify_with_data` — employee-level effectiveness evidence from real counts (complaints / quality deductions / follow-ups) with baseline vs current comparison, per-metric desired direction, and honest `sufficient:false / improved:null` when a period is unreadable or invalid. The human verdict remains authoritative; data only supports it.

## 12. Role-Based UI (§12)

- Ordinary views: Arabic-only statuses (`DATA_STATE_AR` incl. the exact §12 phrases for `INSUFFICIENT_DATA` / `PENDING_VERIFICATION` / `NOT_MEASURABLE`), operational alerts only, no methodology banners, no raw codes.
- Admin-only "الأطر والمنهجية" tab (gated by `canManage`, route-gated by `manage`/`configure`).
- Criterion scoring dialog shows the criterion's **own** 5 Arabic maturity definitions.
- Data items are clickable where the viewer has the target page's permission.

## 13. Security & Performance (§16)

- Every new/changed route: `requireAuth` + `verifyPermission` + the **subject-scope guard** (static-contract tested).
- Unit rule (documented on the guard): fail-closed — a unit is readable/assessable/selectable only when **every** subtree employee is in scope; approve authority and assessment owners pass (same doctrine as 3B detail routes).
- No client-side full-table loads by the UI; server pagination on subjects (max 50).
- Batched subtree resolution (`unitEmployeeIdsByNode`) — one org-graph load per request in list filters (no N+1).
- All writes via `stripUndefined`; all reads normalized (RTDB doctrine, statically contracted).
- Scope checks run **before** operational reads (data-preview 403s before touching records — test-enforced).

## 14. Tests & Verification Results (§18) — exact numbers

| Check | Command | Result |
|---|---|---|
| Phase 3C focused | `npx tsx --tsconfig tsconfig.test.json --test src/lib/assessment/__tests__/phase3c.test.ts` | **21/21 pass** |
| Phase 3B regression | `… --test src/lib/assessment/__tests__/phase3b.test.ts` | **59/59 pass** |
| Phase 3A regression | `… --test src/lib/standards/__tests__/phase3a.test.ts` | **18/18 pass** |
| TypeScript | `npx tsc --noEmit -p tsconfig.json` | **0 errors** |
| ESLint (assessment dirs) | `npx eslint src/lib/assessment src/app/api/assessment src/components/pages/assessment --ext .ts,.tsx` | **0 problems** |
| Full CJS suite | `npm test` (foreground) | **3,804 tests / 3,797 pass / 7 fail** — the 7 are the pre-existing baseline failures (evidence path parsing, evidence provenance, 4 evidence-UI regressions, palette navigation contract); none touch the assessment module. +22 new tests all green. |
| MTS suite | same run | **119 / 117 / 2** — identical to baseline. |

Production build: **not run** — the active dev server holds `.next` (Phase 3B doctrine: never stop or interfere with the dev server). `tsc --noEmit` is the substitute signal.

## 15. Known Limitations & Honest Status (implemented vs future)

**Implemented and tested** — everything in §1 except the items below.

**Partially implemented (documented, test-honest):**
1. `process`/`workflow` subjects use org units as a proxy (no process registry exists in QNALYS).
2. Job descriptions have no repository — the criterion stays clarification-driven; the item is honestly `missing`.
3. `verify_with_data` covers employee-level subjects and count metrics (complaints / quality deductions / follow-ups); it does not yet read response-time, KPI deltas, or risk-level deltas, and it does not auto-change the verdict.
4. Improvement-action proposals are finding-linked but not yet root-cause-linked (`rootCauseId` stays null until a manager links one); the "modify proposal" flow is assign/defer/reject/confirm via the existing ops.
5. The admin framework editor preserves but does not yet expose `maturityHints`/`dataBinding` as editable fields.

**Not implemented (future recommendations):**
- §13 advanced management intelligence & comparisons (benchmarking, cross-department matrices, trend intelligence).
- §14 AI-gateway advisory (deterministic fallback only today — advisory outputs are rule-based).
- §15 department/organizational report **views** (structured employee/process report + print/export exist; the department/org report pages do not).
- §7 "employee/department selection" answer type and per-question "what if unanswered" text.
- Authenticated browser acceptance (§19) — not performed in this phase.

## 16. Manual Acceptance Instructions (§19 script)

All steps require an authenticated session; run against the local dev server. Suggested accounts: admin, quality (approve), manager (subtree-scoped), user (own-scoped).

1. Open **التقييم المؤسسي والتحسين** — as ordinary user: six clean Arabic tabs, no methodology tab, no orange banners.
2. **نظرة عامة** — operational alerts only; no raw status codes anywhere.
3. Click **إنشاء تقييم** (create-permitted roles): step 1 shows the native selector — search "أحمد", verify name/code/jobTitle/department/manager render from real records; verify an own-scoped user sees only their subtree employees and only their in-scope departments/teams.
4. Pick an employee → step 2 auto-picks "تقييم الموظف الفردي", choose period → step 3 shows the **data preview** (profile/KPI/performance/risk/complaints/CAPA/history/job-description) with honest statuses; verify a subject with no scheme shows KPI "غير منطبقة" with the engine's Arabic explanation.
5. Create → workspace header shows the **subject snapshot** (identity + org context at creation).
6. Step 1: verify record-answered facts suppress their questions (e.g. no approved-target question when KPI resolved with measured weight).
7. Step 2: for the KPI criterion click **احتساب من بيانات النظام** — verify `NOT_MEASURABLE`/`INSUFFICIENT_DATA`/`EVALUATED` matches §8's table and the "حسب بيانات النظام: …" line quotes the engine; manually score another criterion using its criterion-specific Arabic maturity picker (5 levels).
8. Add a finding, click **تحليل السبب الجذري** — verify the recommended methodology, plain-Arabic method cards, guided prompts; validate a cause (hypothesis → confirmed requires human action).
9. Generate the plan; assign an action to an in-scope employee; try assigning out-of-scope — must 403.
10. On the action: submit evidence → verify evidence → **verify_with_data** (choose baseline/current months) — verify counts and the honest insufficient state for an invalid month; then evaluate effectiveness.
11. Approve flow: finalize → approve (approve authority); verify approval does not hide incomplete-data limitations.
12. Scope negative tests (own-scoped user): open another department's assessment URL → 403; its clarifications/actions/RCA never appear in the inboxes; creation on its unit → 403.
13. Print the assessment (print button) — Arabic RTL layout renders sanely.
14. Admin: open **الأطر والمنهجية** — frameworks, weights, confidence formula visible; edit a criterion title and save — verify `maturityHints` survive (re-open; wording unchanged).
15. Regression sanity: KPI Reports, Risk Center, CAPA, complaints pages behave as before (assessment module only *reads* them).

## 17. Remaining Product-Owner Decisions

1. Build a real process/workflow registry, or keep org-unit proxies permanently?
2. Should department-level KPI linkage aggregate employee KPI reports (currently employee-only, deliberately)?
3. Effectiveness metrics priority: response-time and risk-level deltas next?
4. maturityHints editor UI for admins — needed now or keep seed-managed?
5. §13/§14 scheduling and scope for the next phase; which report views (§15) matter first.

---

**Safeguard confirmation (§22):** local-only work; no commit/push/deploy; no production or infrastructure changes; no destructive operations; no paid services; no secrets in this report; unrelated modules untouched; dev server untouched.
