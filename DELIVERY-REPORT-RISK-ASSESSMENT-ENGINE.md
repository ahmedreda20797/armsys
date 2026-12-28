# QNALYS — Risk Assessment Engine Redesign: Delivery Report

**Methodology version:** `risk-v2` · **Date:** 2026-12-28 · **Status:** implemented, unvalidated-in-production, **nothing committed, pushed or deployed**

This report accompanies `docs/RISK-METHODOLOGY.md` (the methodology) and implements its
consumer compatibility plan (§11). Nothing in this work claims ISO certification or that any
formula is officially mandated by ISO 31000 / IEC 31010; the alignment is methodological only.

---

## A. Methodology Report

Full text: **[docs/RISK-METHODOLOGY.md](docs/RISK-METHODOLOGY.md)** (§0–§15). Summary of what now exists:

- **Frame** — a 3-calendar-month window ending at the assessed month; the month selector is
  the frame's *end* month. The current month is `CURRENT`; any earlier month is
  `RETROSPECTIVE` (a reconstruction from records as they stand now — labelled
  إعادة بناء تاريخية, never a snapshot); a future month is `INVALID_MONTH` (never assessed).
- **4×4 matrix** — severity (1/2/4/8) × likelihood (n<2/<3/<5/≥5 verified attributable
  incidents in the frame) → classification Low / Medium / High / Critical. The **index**
  (3, 6, 9, 13, 19, 25, 38, 50, 75, 100) is the exact matrix-cell lookup — **مؤشر الخطر**,
  a matrix position, *never a probability and never averaged*.
- **Evidence model** — every record is ELIGIBLE / ORGANIZATIONAL / PENDING / EXCLUDED /
  UNAVAILABLE with a reason code; missing data is never zero; unverified records are never
  confirmed incidents; future-dated records are excluded (`FUTURE_DATED` — "capped at today").
- **Attribution A1–A7** — one attribution per incident (explicit links, snapshot routing,
  created-by-as-fallback with disclosure); undetermined attribution is visible, never scored.
- **Breadth rule** — ≥ 2 dimensions at Medium or above raises the band one step (documented
  method, not a tuned weight).
- **Confidence** — an explicit rule table (§7.2); LOW confidence never lowers a level or index.
- **Four statuses** — ASSESSED / NO_IDENTIFIED_RISK / PENDING_VERIFICATION / INSUFFICIENT_DATA.
  The index is non-null only for ASSESSED. A non-assessed result is never read as "low".
- **§9 authorization** — one canonical calculation, permission-controlled *detail* via the
  existing `resolveEmployee360SectionGate`; scope-restricted viewers' runs read only
  in-scope-owned records (the M0.5 boundary), while the "department monitored" confidence
  fact stays population-wide.
- **§10 organizational rollup** — incident counts by category, never an average of indices.

## B. Architecture Report

**One canonical calculation.** `src/lib/risk-assessment/` is the only place a risk-v2
assessment exists:

| Layer | Files | Role |
|---|---|---|
| Methodology constants | `methodology.v2.ts` | versioned `CONFIG_PARAMETERS`, `CONFIG_FINGERPRINT`, `RISK_METHODOLOGY_VERSION`, and the consumer authority constant `RISK_CONSUMER_AUTHORITY` (not part of the fingerprint) |
| Types & labels | `types.ts`, `labels.ts` | evidence states, statuses, Arabic labels |
| Frame & time | `frame.ts` | frame construction, month keys, `assessmentModeFor`, future-month guards |
| Normalization | `normalize.ts` (+ `evidence/*.ts`) | raw rows → `NormalizedEvidence` per source, capped at today |
| Incidents & attribution | `incidents.ts`, `attribution.ts` | de-duplication and A1–A7 |
| Engine | `assessment.ts` | `assessEmployeeRisk`, confidence rule table, `compareAssessments` (§6.10), `summarizeAssessment` |
| Matrix | `matrix.ts` | exact cell → classification / index |
| Organizational | `organizational-risk.ts` | department/process rollup from the same incidents |
| Consumer rule input | `consumer.ts` | `resolveRiskRuleInput` — the authority switch for consumers' rules |
| Client contract | `contract.ts` | the response shapes shared with the UI (pure) |

**One data pass.** `data/assess-scope.ts` loads every evidence table once
(`loadRiskEvidenceTables`, window = earliest needed month → end month), builds a population
(identity-deduplicated), and runs the same `assessIdentity()` for the list, the trace, the
trend and every consumer — so two authorized surfaces can never disagree about one employee.

**One consumer loader.** `data/consumer.ts` (`loadConsumerRiskAssessments`) is the only way a
consuming module obtains canonical summaries: one pass, viewer-scoped, **never throws** —
a failure yields `available: false` so the consumer keeps its legacy behaviour.

**Degrade-safe envelopes.** Every Risk Center response carries the v2 result under
`riskAssessment` with `available`, `unavailableReason` (`INVALID_MONTH` /
`ENGINE_UNAVAILABLE` / `NO_ASSESSMENT`) and null data fields on failure; the v1 fields of
the same response are never affected.

**Caching.** `lib/cache/invalidation.ts` — `attendance` and `kpiSnapshots` writes now also
invalidate `['riskCenter']` so the canonical view cannot trail its sources.

## C. Changed Files

**New (engine + shared):** `src/lib/risk-assessment/**` (methodology, types, labels, frame,
normalize, evidence/*, incidents, attribution, matrix, assessment, organizational-risk,
projection, consumer, contract, scenarios, index barrel), `data/` (tables, assess-scope, dto,
consumer, viewer), `src/components/shared/RiskAssessmentV2.tsx`,
`src/lib/aocc/risk-authority.ts`, `docs/RISK-METHODOLOGY.md`.

**New (tests):** `src/app/api/risk-center/__tests__/risk-assessment-v2.test.ts` (11),
`src/lib/aocc/__tests__/risk-authority.test.ts` (28 — AOCC's first unit tests),
`src/lib/reports/__tests__/followups-risk-assessment.test.ts` (11),
`src/lib/performance-hub/__tests__/risk-distribution.test.ts` (7),
`src/components/print/__tests__/risk-v2-columns.test.ts` (6), plus additions to
`hr-decision`, `employee-history` and `executive-insights` suites.

**Routes (v1 fields untouched; v2 under `riskAssessment`):** `api/risk-center/route.ts`,
`api/risk-center/trace/route.ts`, `api/risk-center/trend/route.ts`,
`api/follow-ups/route.ts`.

**Consumers (all through the authority switch):** `hr-decision/{types,status-engine,report,service}.ts`,
`employee-360/view-model.ts`, `quality-intelligence/report.ts`,
`performance-hub/{service,analysis,group-report,types}.ts`, `employee-history/{types,build,service}.ts`,
`executive-insights/{engine,service,index}.ts`, `assessment/{scoring,service,data-collection}.ts`,
`reports/runners/{follow-ups,employee-history}.ts`, `reports/registry.ts`,
`aocc/{event-collector,decision-engine,decision-score,priority-engine,decision-types,types}.ts`,
`aocc` UI (`AoccLayout`, `AoccWidgets`, `DepartmentHealthDialog`, `decisions/PredictiveAlerts.tsx`,
`decisions/shared.tsx`), `hooks/{use-aocc,use-queries}.ts`, `components/pages/{RiskCenterPage,FollowUpsPage}.tsx`,
`components/shared/{RiskEmployeeIntelligence,risk-employee-print}.ts`,
`components/print/print-adapters.ts`, `lib/cache/invalidation.ts`, `lib/i18n/en-map.ts`.

**Explicitly untouched (verified by `git diff`):** `lib/metrics/riskMetrics.ts`,
`lib/risk-intelligence/**` (the legacy v1 engine), `lib/scope/**`, `lib/permissions/**`,
`lib/verify-permission.ts` (authorization code byte-identical), the KPI engine, Firebase
rules and console settings, all historical data.

## D. Data Compatibility

- **No writes, no migration, no reset.** The v2 engine is compute-on-read; nothing is
  persisted (`snapshot` is always `null`). Historical data is read-only to the engine.
- **No field changed meaning.** Every existing response keeps its v1 fields with their
  current semantics; the canonical result travels in new objects (`riskAssessment`,
  `riskBasis`, `riskAssessment.riskAssessment`, analytics `riskAssessment` blocks).
- **Finalized snapshots** are read verbatim and never rewritten.
- **`RISK_CONSUMER_AUTHORITY = 'risk-v1'`** ships as the default: every consumer's rules,
  texts and stored references behave exactly as before while the canonical result is carried
  beside for validation. Flipping to `'risk-v2'` later is a one-line change with both
  branches already test-pinned.
- **Retrospective months** recompute from today's records and are explicitly labelled —
  they cannot and do not rewrite history.

## E. Test Results

**Baseline before any change:** `npm test` → 4,113 tests, 9 pre-existing failures (global-search
"24. highlight integration…" asserting on `EmployeesPage.tsx`; 4 "UI regression — …"
quality-observations evidence tests; evidence-items traversal/provenance/`parseEvidenceStoragePath`/
`sanitizeEvidenceItems`; "§DOWNLOAD-OPT — GET /api/notification-stats"; "N. stats contract";
`find-user-by-email.test.mts` file-level). Repo-wide lint already failing at baseline; the bar
taken here is "no new lint errors in touched files".

**After this work (official `npm test`, 2026-12-28):**

| Suite | Tests | Pass | Fail |
|---|---|---|---|
| `.test.ts` (tsx --test) | 4,266 | 4,259 | **7 — exactly the baseline set** |
| `.test.mts` (node --import tsx --test) | 119 | 117 | **2 — exactly the baseline set** |

- **Zero new failures.** +72 new tests, all passing. The 9 failures were individually
  confirmed pre-existing (they assert on files this work never touched).
- `npx tsc --noEmit --incremental false` → **0 errors**.
- `npx eslint <all 59 touched files + new modules>` → **0 errors**.
- New consumer suites (all green): risk-assessment engine 174 + routes 11; HR decision 27;
  Performance Hub 70; Employee History 31; Executive Insights engine 42; Corporate Assessment
  phase3b 65 + phase3c/d 51; Follow-ups 11 new (+ 72 across the pinned workspace/milestone/
  regression suites); AOCC 28; print/registry 6 new (+ 27 existing print suites).

## F. Remaining Limitations

1. **The authority switch still points at `risk-v1`.** Every consumer carries the canonical
   result but its rules still read the legacy engine. This is the deliberate validation-period
   state; flipping `RISK_CONSUMER_AUTHORITY` to `'risk-v2'` is the documented next step and a
   user decision (see Open decisions).
2. **Retrospective reconstructions use today's records** (approval statuses, closures,
   attributions as they stand now). They are labelled as reconstructions, not snapshots; they
   cannot reproduce what would have been computed at the time.
3. **HR Decision factor severity gradation still derives from legacy v1 band points.** The
   rule *inputs* now come from the engine through the resolver, but the severity mapping
   inside the factor assembly is unchanged by design ("no unrelated refactoring").
4. **AOCC surfaces that only display preserved v1 API fields** (e.g. the department dialog's
   "متوسط درجة الخطر" and the watchlist numbers) keep showing v1 values while the authority is
   `risk-v1`; under `risk-v2` they show classification counts / مؤشر الخطر / status labels.
5. **The v2 pass adds server work** to each consuming route (one population read + assessment
   pass per request, same scale as the Risk Center list). The Risk Center responses carry the
   full canonical rows; no pagination of the v2 block beyond the scoped population.
6. **No persisted snapshots**, so there is no stored history of past assessments; history is
   available only as retrospective reconstruction of past frames.
7. **AI surfaces remain non-authoritative.** The AI insights summary and analysis texts
   explain engine outputs; no AI path computes or alters a risk value.
8. **The rules-engine action `update_risk_score`** only creates a notification and updates no
   risk value — flagged in the methodology as a separately-reviewable mislabel.

## G. Manual Verification Checklist

1. **Risk Center list** — open مركز المخاطر: the summary strip "التقييم المنهجي للمخاطر"
   shows the frame (from → to), classification chips over ASSESSED only, status chips and
   بانتظار التحقق. The table has "التصنيف المنهجي" beside "مستوى المخاطر". Switch months: the
   previous month shows إعادة بناء تاريخية; a future month shows the v2 block as unavailable
   with v1 fields still populated.
2. **Trace** — open one employee's trace: the canonical card (status, classification, مؤشر
   الخطر, confidence, counted incidents, unresolved, excluded with reasons) sits beside the
   v1 detail; the numbers match the list row exactly.
3. **Trend** — employee trend shows per-frame points + comparisons; an organization trend
   shows counts with `comparisons: null`.
4. **Authorization** — as a viewer without the HR section: HR-sourced evidence is omitted
   from the trace and print (with the restricted-sources notice), while classification/status/
   index/confidence are identical to an HR-authorized viewer's. As a department-scoped
   viewer: out-of-department employees are absent, in-department results are unchanged.
5. **Print** — the employee risk print carries the v2 sections (assessment, counted incidents,
   unresolved, excluded) and the methodology-version footer; the exported file contains nothing
   the requester cannot see on screen.
6. **Consumers** — HR Decision, Employee 360, Smart report, Performance Hub, group report,
   Employee History, Executive Insights, Corporate Assessment, Follow-ups page/report and AOCC
   all behave exactly as before (authority = risk-v1). Where implemented, the canonical block
   is visible beside the legacy fields.
7. **Follow-ups report** — run the follow-ups report: the scope note reads exactly as before
   (pinned text); the analytics payload carries `riskAssessment` with the canonical counts.
8. **AOCC** — predictive alerts show قوة الإشارة (no percent sign); sorting and decisions are
   unchanged under the shipped authority.
9. **Data safety** — verify in the Firebase console (read-only) that no write paths were
   added: the engine performs reads only.

## Open decisions for the user (nothing done without approval)

1. **Flip `RISK_CONSUMER_AUTHORITY`** from `'risk-v1'` to `'risk-v2'` after validating the
   canonical results against expectations (one-line change; both branches are test-pinned).
2. **Removing the legacy v1 fields** from responses after the flip — a separate, later step
   that needs explicit approval (§11).
3. **Rename/review the rules-engine action `update_risk_score`** (misleading label; changes
   nothing).
