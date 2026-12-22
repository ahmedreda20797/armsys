# Delivery Report — Phase 3D
## QNALYS — Comprehensive Assessment Evidence, Temporal Intelligence & Adaptive Clarification Upgrade

**Date:** 2026-12-22
**Scope:** Upgrade the Phase 3B/3C Corporate Assessment module into a genuinely evidence-driven, period-aware, adaptive assessment system — an evolution of the existing architecture, not a replacement.
**Compliance note:** Local-only work. Nothing committed, pushed, deployed, or published. No Firebase rules/indexes changed. No destructive migrations. No unrelated modules touched (the only file outside the assessment module is `src/lib/ai/gateway/classification.ts` — one additive policy entry for the new AI feature, see §9). The active dev server was not touched; the production build was deliberately **not** run (dev-server `.next` doctrine — `tsc --noEmit` is the substitute signal).

---

## 1. Executive Summary

Phase 3D delivers the four mandated upgrades as new layers **over** the Phase 3B/3C engines:

- **Assessment Period & Temporal Intelligence (§3):** an explicit, persisted period (current/previous month · last 3/6/12 months · custom bounded range · full history), resolved server-side and stored on every assessment; period-bound vs contextual data classification; historical org attribution from **frozen month snapshots**; previous-equivalent comparison windows.
- **Assessment Evidence Collection Layer (§4):** a per-source **manifest** with the mandated status vocabulary (`LOADED_WITH_DATA` / `LOADED_NO_DATA` / `NOT_AVAILABLE` / `INSUFFICIENT_DATA` / `ACCESS_DENIED` / `COLLECTION_FAILED` / `NOT_APPLICABLE`), in-period vs outside-period record splits, freshness, derived facts, a user-facing coverage summary, and **deterministic preliminary findings** (§8 step 5). Every source is gated by its OWN page permission and is **never read** when unauthorized.
- **Adaptive Clarification Intelligence (§5):** evidence-driven gap generation (KPI decline attribution, missing KPI months, repeated quality categories → procedure, closed CAPA without effectiveness, open complaints, attendance patterns), conditional follow-up families (training / workload / external factors), wave mechanics that continue while material gaps remain (per-wave 5, anti-runaway total 40), answer→criterion **demonstrable recalculation**, and answer-impact audit trails.
- **Responsibility & Causality Intelligence (§6):** a documented, deterministic, advisory attribution classifier (7 classes) driven by attribution answers and evidence hypotheses — conflicts collapse to `UNDETERMINED`; nothing is ever auto-attributed to the employee.

Plus: period-aware KPI evaluation (multi-month verbatim aggregation), an AI advisory through the **existing gateway** (§9), extended reports (§10), and three §11 security closures found during the self-review (per-source authorization, finalized-snapshot immutability, concurrent duplicate-answer guard).

---

## 2. Source-to-Assessment Mapping (§2 — mandatory inspection output)

Inspected verbatim before implementation: `db.ts` (TTL cache, single-flight, `getAllByChildEqualTo` guarded indexed reads), `scope/*` (M0.3–M0.5 doctrine), `verify-permission.ts` (`authorize` pure decision), organization graph, employee-history intelligence, `monthSnapshots` (frozen `employeeSnapshot`/`kpiResults`), KPI framework/reporting, risk-intelligence (`RISK_MONTH_FIELDS`, `recordInMonth`), quality-KPI types, standards (3A), CAPA/complaints/follow-ups/travel types, attendance monthly results, performance hub, AI gateway (core/audit/classification/fencing/rate-limit/output-security + insights pattern), permissions config.

| # | Source (RTDB) | Subject link | Date fields (attribution) | Class | Dimensions served | Authority | History |
|---|---|---|---|---|---|---|---|
| 1 | `employees` | record itself | `hireDate`, `createdAt` (contextual) | CONTEXTUAL | performance, management_maturity | Canonical | Current-only (no movement history — see §5) |
| 2 | `monthSnapshots` (per-month docs: `employeeScores[id].employeeSnapshot`, `kpiResults[id]`) | keyed per employee | `monthKey` | CONTEXTUAL (org) / PERIOD (kpi) | all | Canonical frozen engine output | **YES — the ONE historical org/KPI record** |
| 3 | `kpi-reporting` engine (`buildEmployeeKpiReport`) | employeeId | `monthKey` param | PERIOD_BOUND | performance | Canonical engine (live month only) | via snapshots |
| 4 | `attendanceResults` | `employeeId` | `month` | PERIOD_BOUND | performance, risk | Canonical engine output | stored monthly |
| 5 | `qualityObservations` | `employeeId` | `observationDate`, `month` | PERIOD_BOUND | process_quality, performance | Canonical (3A-adjacent quality engine) | yes |
| 6 | `qualityDeductions` | `employeeId` | `month`, `date` | PERIOD_BOUND | process_quality, risk | Canonical; §WORKFLOW `isEffectiveDeduction` | yes |
| 7 | `hrDeductions` | `employeeId` | `month`, `deductionDate` | PERIOD_BOUND | risk, compliance | Canonical | yes |
| 8 | `followUps` | `employeeId` | `date` | PERIOD_BOUND | process_quality, management_maturity | Canonical | yes |
| 9 | `complaints` | `employeeId` (direct — risk parity) | `createdAt` | PERIOD_BOUND | performance, process_quality | Canonical | yes |
| 10 | `capaCases` | `employeeId` + `relatedEmployeeIds` | `createdAt` | PERIOD_BOUND | improvement_effectiveness, risk | Canonical terminal/overdue predicates | yes |
| 11 | `travelDeals` | `employeeId` | `dealClosedAt`, `departureDate` | PERIOD_BOUND | process_quality | Operational | yes |
| 12 | `corporateAssessments` | same level+refId | `createdAt` | CONTEXTUAL | improvement_effectiveness | Assessment-internal | yes |
| 13 | Job descriptions | — | — | CONTEXTUAL | performance | **NO REPOSITORY EXISTS** | — |
| 14 | `complianceAssessments` (3A) | org-level | `createdAt` | CONTEXTUAL | compliance | Canonical Phase 3A | yes |

**Not integrated (with reasons):** raw `attendance` rows (the stored monthly result is the canonical engine output — the raw table would double-count the same truth); training/courses (no repository found — honestly absent); process/workflow registry (does not exist — org-unit proxy unchanged from 3C). Sources whose module exists but whose records may not: all handled by the status vocabulary — **no invented integrations**.

---

## 3. Date-Range Behavior (§3)

- `resolveAssessmentPeriod` (pure, `src/lib/assessment/period.ts`): month · previous_month · last_3/6/12 · custom_range (validated; reversed/invalid/oversized are `PeriodError` → 400; hard bound **24 months**; 24 exactly is allowed) · full_history (empty month list = unbounded; collectors disclose the window they actually saw).
- **Default = current month, editable** — the wizard's selector defaults to it and every kind is selectable (`GuidedCreateDialog` step 2).
- **Persisted** on the assessment (`period` + machine `periodLabel`: `'YYYY-MM'` or `'from..to'`); the workspace **replays the persisted window exactly** (bounded kinds are re-sent as explicit from..to ranges) so the workspace can never drift from the creation window.
- Legacy assessments (periodLabel only) normalize to a month period at read time — never rewritten.
- **Period-bound vs contextual** classification lives in ONE place (`periodClassificationOf`) consumed by every collector; attribution uses each table's OWN fields (`PERIOD_MONTH_FIELDS`) with the exact shape tolerance of `recordInMonth` (YYYY-MM*, DD/MM/YYYY, MM/YYYY) — filtering can never disagree with the risk engine. Unattributed records never count in a bounded period.
- **Comparison** (§3/§10): `previousEquivalentPeriod` = same-length window immediately before (full history → null, no compatible equivalent). Run-level comparison uses `latestComparableAssessment` — same subject AND same framework id **and version**; incompatible pairs get the refusal note instead of a comparison.

## 4. Historical Accuracy (§3)

`monthSnapshots.employeeScores[id].employeeSnapshot` (frozen departmentName/position at close time) is the ONE real historical org record. The `org_history` collector resolves the subject's department/position **per month inside the window** from frozen snapshots; months without snapshots are disclosed (`currentOnly` note: "لا يُستنتج التاريخ التنظيمي من الحاضر"). For unit subjects, frozen `departmentScores` keys give the org units that existed that month. Multi-month KPI values are frozen-snapshot verbatim; the live month goes through the engine. Missing months are `monthsMissing` — disclosed, never zero-filled, never recomputed.

## 5. Data Collection Coverage (§4)

14 sources (mapping above) → `EvidenceSourceManifest` per source: status, recordCount / **inPeriodCount / outsidePeriodCount** (records exist but outside the window are counted and stated, never conflated with absence), latestAt + Arabic freshness note, applicable dimensions, derived facts, error, exclusion reason. Coverage summary (Arabic) counts every disposition. Distinguishes explicitly: no records · records outside the period · could not be retrieved (`COLLECTION_FAILED` + error, never an empty dataset) · **lacks permission (`ACCESS_DENIED`)** · not applicable.

**Performance:** single-employee subjects use the guarded indexed read (`getAllByChildEqualTo`); multi-employee subjects use ONE cached full-table read + filter (never N+1); ONE shared `monthSnapshots` read; snapshot read skipped entirely when both snapshot-owning sources are denied.

## 6. Adaptive Question Generation (§5) — improvements + real examples

`detectEvidenceGaps(manifest, criteria)` generates questions **from the collected facts**, each carrying `evidenceSummary` (Arabic, rendered under the question) and `evidenceBasis` (record ids). Real triggers from the test fixtures:

| Trigger (fixture fact) | Question (Arabic) | Impact |
|---|---|---|
| KPI 80→60 across the window (`decline ≤ −5`) | «نتائج المؤشرات تراجعت خلال الفترة — ما العامل المسؤول عن التراجع؟» (single-choice: workload / capability-training / external / other / undecided) | HIGH |
| A window month with no stored KPI value | «هل توجد أسباب موثقة لعدم احتساب قيم المؤشرات خلال بعض أشهر الفترة؟» | MEDIUM |
| Same quality category ×2 («تأخير في الردود») | «هل يوجد إجراء موثق ومحدد للتعامل مع تكرار هذا الخطأ؟» | HIGH |
| Closed CAPA, empty `verificationResult` | «هل يوجد دليل موثق على تنفيذ الإجراء التصحيحي فعلياً؟» (evidence) | HIGH |
| Open complaints in period | «شكاوى العملاء ما زالت مفتوحة… ما وضع معالجة أسبابها الجذرية؟» | MEDIUM |
| Late+absent ≥ 3 days | documented-justification yes/no | MEDIUM |

- **Waves continue**: `generateClarificationWave` merges probe gaps + evidence gaps; answers create new targeted gaps; `MAX_ACTIVE_QUESTIONS=5` per wave (usability), `MAX_TOTAL_QUESTIONS=40` anti-runaway — neither converts missing info into a negative answer; unanswered questions never block (test: finalize → `PENDING_CLARIFICATION`).
- **Conditional follow-ups (§5.E)**, derived from the ANSWER: «فجوة قدرات أو تدريب» → 3 (training provided before? documented need? improved afterward?); «توزيع أحمال غير متوازن» → 2 (how distributed? manager informed?); «عوامل خارجية موثقة» → 2 (factor+dates? **evidence mandatory**). «غير محدد» opens nothing.

## 7. Demonstrated Answer→Assessment Impact (§5.F/§7)

Route-level test: a framework with a `clarification`-measured criterion (`answerBandMap {yes:4, no:1}`) — answering its target question returns `criteriaChanged: [{criterionId, from: INSUFFICIENT_DATA, to: '4'}]`, the criterion row persists `EVALUATED/band 4`, and the question's `conclusionImpact` records «أثر الإجابة على التقييم: …». The sibling `kpi_link` criterion **does not move** (its engine path is untouched by an answer alone). Answers are evidence mapped by the deterministic `answerBandMap` — not bonuses.

## 8. Responsibility Attribution (§6)

`classifyResponsibilityFromAnswers`: documented answer→class table (workload→DIRECT_MANAGER_RELATED, external→EXTERNAL_FACTOR, capability→EMPLOYEE_RELATED, …); **conflicting answers → UNDETERMINED**; a yes/no fact question never assigns responsibility; evidence-only hypotheses point at the PROCESS (`classifyResponsibilityHypothesis`). Every output is advisory (`requiresValidation: true`), rendered in Arabic with its rationale in the workspace header and in reports. No HR decisions are made anywhere.

## 9. AI Integration (§9) and limitations

`POST /api/assessment/ai-advisory` follows the in-app insights pattern exactly: minimized+fenced payload over deterministic outputs only; strict JSON schema + **trace guard** (every note must reference payload content); secret-scan; per-user rate limit; audit per attempt (`aiAuditLog`); classification policy entry added (`'assessment-advisory': CONFIDENTIAL` — the same ceiling the Smart Quality Report uses). **Limitations:** AI never computes scores, changes KPI/Risk results, makes HR decisions, or approves anything; unavailable AI → deterministic drafts (`advisory.ts` summaries) always ride in the response (`source: 'clarification_engine'`), so the module stays fully functional.

## 10. Reports (§10)

Employee/process reports now carry: period details (kind/window), data coverage (`summary` + counts), `historicalAttribution`, advisory `responsibilityAttribution`, `preliminaryFindings` (explicitly preliminary), per-question evidence, and `comparison` (compatible pairs only; the note names both periods and explains incompatible ones). The workspace header shows the period in Arabic, the responsibility panel, and the comparison block; the coverage card shows manifest statuses, freshness, exclusion reasons, and preliminary findings.

## 11. Security & Data Integrity (§11) — including three closures found in self-review

Kept from 3B/3C: auth + page permission + the subject-scope guard on every route; server-side answer validation; owner/approve carve-outs; scope-before-read (data-preview 403s before any record read).

**Closed in this phase:**
1. **Per-source authorization (§4/§11):** every evidence source is gated by the page that OWNS it (`EVIDENCE_SOURCE_PAGE`: kpi→kpiReports, observations→observations, quality→quality, hrDeductions, followUps, complaints, capa, travel, attendance, standards). The resolver is built from the already-authenticated caller via the pure `authorize` decision; a denied source reports `ACCESS_DENIED` **and its records are never read** (test-enforced via the db call log). This closes the gap where assessment-view alone exposed complaints/CAPA/HR evidence.
2. **Finalized-snapshot immutability:** an **approved** assessment refuses `score_band / auto_evaluate / mark_na / approve_na / add_finding / generate_clarifications / finalize` (409 `ASSESSMENT_FINALIZED`) and refuses NEW clarification answers — comparison always reads approved runs as they were. `generate_plan` deliberately continues (plans execute after approval). Checked after the scope guard so out-of-scope callers learn nothing.
3. **Duplicate answer submissions:** the durable PENDING→ANSWERED rule is now backed by an in-process in-flight registry — a concurrent double-submit yields exactly ONE winner (`ANSWER_ALREADY_IN_PROGRESS` for the loser), test-enforced. Scope: one Node instance (documented; separate deployment instances rely on the stored-status rule).

## 12. Tests Actually Executed (§12) — exact numbers

| Check | Command | Result |
|---|---|---|
| TypeScript | `npx tsc --noEmit -p tsconfig.json` | **0 errors** |
| ESLint (assessment dirs + classification.ts) | `npx eslint src/lib/assessment src/app/api/assessment src/components/pages/assessment src/lib/ai/gateway/classification.ts` | **0 problems** |
| Phase 3D focused | `tsx --test src/lib/assessment/__tests__/phase3d.test.ts` | **30/30 pass** |
| Phases 3A+3B+3C+3D regression | same runner, 4 files | **128/128 pass** (3A 18 · 3B 59 · 3C 21 · 3D 30) |
| Full suite (CJS+MTS) — BEFORE the §11 closures | `npm test` (background) | 3,864 tests / **3,857 pass / 7 fail** + MTS 119/117/2 — **identical to the Phase 3C baseline** (all 7 are the pre-existing evidence-storage/UI, navigation-palette and notification-stats failures; none touch assessment). |
| Full suite — AFTER the §11 closures | `npm test` (background, final) | 3,866 tests / **3,859 pass / 7 fail** + MTS 119/117/2 — the failure list is **name-for-name identical** to the baseline run (zero new failures; the +2 tests are the new finalized-immutability and concurrent-duplicate guard tests, both passing). |

Coverage of §12's mandated areas: temporal correctness (5 tests incl. shape parity + legacy normalization), data collection (7: period split, ACCESS_DENIED + never-read proof, facts, org history, preliminary findings, NOT_APPLICABLE reasons, period-KPI facts), adaptive questions (4: evidence gaps with basis, missing-months, §5.E families, budgets/dedupe), responsibility (4), answer impact + routes (6: period persistence incl. validation errors, answer→criterion change/no-change, unanswered never blocks, **finalized immutability**, **concurrent duplicate guard**, data-preview manifest, ai-advisory security), static contracts (3).

## 13. Examples: generated questions & triggers — see §6 table. ## 14. Remaining limitations (honest)

1. `process`/`workflow` subjects remain org-unit proxies (no process registry exists).
2. Job descriptions have no repository — the criterion stays clarification-driven; the manifest reports `NOT_AVAILABLE` honestly.
3. Historical org attribution exists only where closed snapshots carry `employeeSnapshot`; open/unstored months are disclosed as current-only (QNALYS stores no employee-transfer history — the org graph is current-state).
4. KPI aggregation for unit subjects stays employee-only (the 3C product-owner decision is preserved; the manifest reports `NOT_APPLICABLE` with the reason).
5. The §11 finalized-immutability guard covers the `[id]` route ops and clarification answers; the RCA workspace remains writable on approved runs (it creates analysis records, not evaluation content) — flagged as a deliberate scope decision for the product owner.
6. The duplicate-answer guard is per-instance (RTDB conditional writes aren't available through the current db layer; the stored status remains the durable rule).
7. `verify_with_data` effectiveness metrics unchanged from 3C (count metrics; no KPI/risk deltas).
8. Browser acceptance was **not** performed (no authenticated browser session was run in this phase; §12's "do not claim browser testing" honored). Manual script: create an assessment with each period kind → verify the wizard's coverage chips + preliminary findings → answer an attribution question → verify the responsibility panel + criterion recalculation note → approve → verify evaluation ops 409 → print the report.
9. Production build not run (dev-server `.next` doctrine) — `tsc --noEmit` + full test suite are the substitute signals.

## 15. Product-owner decisions carried forward

Unchanged from 3C (process registry, department KPI aggregation, effectiveness metric priorities, maturityHints editor) + new: (a) should the RCA workspace also freeze on approved runs? (b) is the 40-question anti-runaway cap the right ceiling? (c) should `monthsMissing` ever downgraded a dimension's confidence band further than coverage already does?

---

**Safeguard confirmation (§14/§22):** local-only; no commit/push/deploy; no Firebase Console changes; no destructive operations; no secrets in this report; unrelated modules untouched (single additive AI policy entry documented in §9); dev server untouched; no browser/production claims made without execution.
