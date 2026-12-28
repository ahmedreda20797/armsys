# QNALYS Risk Assessment Methodology — `risk-v2`

> **Status:** finalized design, awaiting approval. **No implementation has started.**
> This document is the single written source for the methodology. Every parameter in
> the engine config (`src/lib/risk-assessment/methodology.v2.ts`, to be created) must
> match section 12 and carry the same rationale.
>
> **Alignment, not certification.** The method follows the ISO 31000 risk-management
> process (identify → analyse → evaluate → treat → monitor → communicate) and selects
> techniques named in IEC 31010 (risk matrix, trend analysis, cause-category analysis).
> Neither standard prescribes a formula or a threshold. QNALYS is not ISO-certified and
> this document makes no such claim.

---

## 0. Reading guide

| Section | Answers |
|---|---|
| 2 | What is wrong with the current engine (verified in code) |
| 3–4 | The three domains and the concepts that must never be merged |
| 5 | Which records may count, what "approved" really means, de-duplication, attribution |
| 6 | Severity, likelihood, modifiers, matrix, index |
| 7 | Assessment status and evidence confidence |
| 8 | Current vs retrospective vs snapshot; versioning |
| 9 | Authorization and sensitive sources |
| 10 | Department / process / organizational risk |
| 11 | Compatibility plan for every consumer of risk values |
| 12–14 | Parameters, limitations, test scenarios |

---

## 1. Purpose

Produce an **explainable, evidence-based, multi-source** assessment of the risk
associated with an individual employee, and a separate assessment of department,
process and organizational risk — without turning every record in the system into
"risk points", and without penalizing a person for something the evidence does not
attribute to them.

---

## 2. Verified findings about the current engine

The starting brief assumed a Daily-Follow-up-only priority→points model. The code
shows a broader but methodologically weak system.

**What exists**

| Piece | Location |
|---|---|
| Formula: weighted, capped point sum, 13 factors, clamped to 100, bands 11 / 26 / 51 | `src/lib/metrics/riskMetrics.ts` (`computeRisk`) |
| Factor counting with record-id traceability | `src/lib/risk-intelligence/factors.ts` |
| Priority→points map `{low:1, medium:3, high:5, critical:10}` | `src/app/api/follow-ups/route.ts:24`, `src/app/api/follow-ups/[id]/route.ts:16`, `src/components/pages/FollowUpsPage.tsx:140` |
| Routes | `src/app/api/risk-center/route.ts`, `trace/route.ts`, `trend/route.ts` |
| Page | `src/components/pages/RiskCenterPage.tsx` |
| Persisted risk results | **None** — not in month snapshots, annual snapshots or employee history |

**Methodological defects**

1. Weights, caps and bands have no derivation; `METRICS.md` restates them.
2. Attendance counts raw `late` / `absent` rows. Approved leave, medical excuses,
   waivers and the free-absence allowance — all decided by the canonical engine in
   `src/lib/attendance/` and stored in `attendanceResults` — are ignored.
3. Pending and rejected HR deductions are counted (no effectiveness gate).
4. High / critical follow-ups count in every status, including cancelled; an open
   critical follow-up is counted twice.
5. Every open CAPA linked to an employee counts regardless of root cause.
6. No attribution, no severity-vs-frequency distinction, no confidence, no
   insufficient-data state. Missing data reads as zero.
7. One incident is counted once per module. Legacy `qualityDeductions` and
   `qualityObservations` overlap through the migration.
8. Every consumer hand-assembles its own counts, so the same employee already gets
   different numbers in Risk Center, Performance Hub and HR Decision.
9. The result is viewer-dependent: Employee History, Performance Hub and Executive
   Insights exclude HR deductions from the score when the viewer lacks that section,
   while Risk Center includes them for every `riskCenter` viewer.
10. AOCC applies a stale numeric threshold (`>= 36`, commented as "the critical
    threshold") and displays heuristic alert values as a probability percentage.

---

## 3. Three assessment domains

| Domain | Measures | Relationship |
|---|---|---|
| **A. Employee Performance** | Achievement against KPIs (`src/lib/kpi-scoring`, `kpi-framework`, month snapshots) | Untouched by this work. Enters risk only as a supporting signal (§5.9). |
| **B. Employee Risk** | Risk attributable to one person, from verified evidence | This document's core. |
| **C. Department / Process / Organizational Risk** | Risk attributable to a process, department, management, system or external factor | Same normalized evidence as B, filtered to non-employee attribution. Linked to people by record id; never added to a person's level. |

Performance is **not** risk. Disciplinary history (deductions) is **not** risk: an
approved deduction is one kind of evidence, not a score.

---

## 4. Concepts kept separate

| Concept | Meaning | Field |
|---|---|---|
| Raw evidence | Source records and their outcome state | `evidence[]` |
| Risk analysis | Severity × likelihood per scenario | `dimensions[].scenarios[]` |
| Risk index | Position on the risk matrix, 0–100 | `index` — integer or `null` |
| Risk classification | Low / Medium / High / Critical | `level` — or `null` when not assessed |
| Assessment status | Whether an assessment could be made at all | `status` (§7.1) |
| Evidence confidence | How reliable the evidence base is | `confidence` (§7.2) |
| Trend | Direction between comparable frames | `trend` (§6.10) |
| Recommendations | Suggested management actions | `recommendations[]` |

`null` is used wherever no defensible value exists. **Zero is never a substitute for
missing data.**

---

## 5. Evidence model

### 5.1 Pipeline

```
retrieve → normalize each record (state, category, severity, date)
         → group records into incidents (§5.5)
         → attribute each incident (§5.6)
         → analyse (§6) → evaluate → recommend
```

### 5.2 Record outcome states

| State | Effect |
|---|---|
| `ELIGIBLE` | Verified and attributable to the employee (full) or shared (half weight). Scores. |
| `ORGANIZATIONAL` | Verified, but attributed to a process / department / management / system / external factor. Scores in domain C only. |
| `PENDING` | Awaiting approval, root-cause analysis, attribution or corroboration. Listed, never scored. |
| `EXCLUDED` | Not evidence of risk (with a reason code). Listed in the trace only. |
| `UNAVAILABLE` | The source could not be read. Never treated as empty. |

Reason codes include, among others: `UNCORROBORATED`, `CANCELLED`,
`NON_INCIDENT_TYPE`, `AWAITING_APPROVAL`, `REJECTED`, `ARCHIVED`,
`MIGRATED_DUPLICATE`, `BONUS`, `NOT_A_DEDUCTION`, `ATTRIBUTION_UNDETERMINED`,
`UNLINKED`, `RCA_PENDING`, `NO_ASSOCIATED_EMPLOYEE`, `AWAITING_FINALIZATION`,
`APPROVED`, `WAIVED`, `ALLOWANCE`, `NO_RECORD`, `NON_EVENT`, and
`FUTURE_DATED` — a record dated after the assessment moment is not evidence
yet (§6.1 "capped at today"); it stays visible in the trace and never scores.

### 5.3 Eligibility by source

| Source | `ELIGIBLE` | `PENDING` | `EXCLUDED` (reason) |
|---|---|---|---|
| **Daily Follow-up** | Only when corroborated (§5.3.1); inherits the verified record's attribution | Any other incident-type follow-up — `UNCORROBORATED` | Cancelled; types positive / training / coaching / improvement — `NON_INCIDENT_TYPE` |
| **Quality Observation** | `approvalStatus = approved` and not a bonus — unless a linked CAPA re-attributes it (§5.6 A2) | Pending approval | Rejected; bonus |
| **Quality Deduction** (legacy) | Effective (approved, not archived) and not a migrated duplicate — unless a linked CAPA re-attributes it | Draft / pending | Rejected; archived; `MIGRATED_DUPLICATE` |
| **HR Deduction** | Effective (approved, not archived) | Pending | Rejected; archived |
| **Attendance** | Decided days whose stored monthly result carries an attendance deduction > 0 | Days held by a pending request or an unresolvable request reference (`excuse-pending`, `excuse-unknown`, `request-pending`); a **no-record day that still carries a deduction** (an unaccounted absence — awaiting review, neither confirmed nor dropped) | Approved, exempt, waived and allowance-covered days; a no-record day with no deduction (data absence, not evidence) |
| **Complaint** | Linked CAPA attributes it to the employee (or to shared responsibility) | Linked but unattributed — `ATTRIBUTION_UNDETERMINED` | Unlinked to any person; attributed to a non-employee factor (→ domain C) |
| **CAPA** | Root cause recorded and attributable (§5.6 A1) | Root cause not yet recorded / not past the analysis stage — `RCA_PENDING` | Rejected; non-employee root cause (→ domain C) |
| **KPI history** | Never scores on its own (§5.9) | Fewer than three scored months | — |

#### 5.3.1 Corroboration of a Daily Follow-up

A follow-up has no approval workflow, so it cannot verify itself. It becomes
`ELIGIBLE` only when the **same incident** (§5.5) contains a record that is already
verified: an approved deduction or observation, a CAPA with an attributable root
cause, or a confirmed attendance violation. A second follow-up is never corroboration.

**Decision requested and taken:** strict mode — a follow-up alone never raises a
score. It is counted in `pendingVerification` and drives the recommendation to
verify or dismiss it.

### 5.4 What "approved" actually means — verified from the routes

| Record | Workflow (verified) | What approval establishes | What it does **not** establish |
|---|---|---|---|
| Quality Observation | `observations:approve` (manager/admin; Quality staff cannot approve). Only point-deduction observations are approvable. Audit text: "اعتماد ملاحظة جودة للموظف". (`src/app/api/quality-observations/[id]/approve/route.ts`) | The record is accurate and its **personal point deduction applies to that employee** | Any root-cause finding. No responsibility field exists. |
| Quality Deduction | `quality:approve` on a pending record (`src/app/api/quality/[id]/approve/route.ts`) | The **personal discount applies** (reports, payroll) | Root cause |
| HR Deduction | Created `pending`; decided only with `hrDeductions:approve` inside scope; `approvedAt` server-stamped. **`approvedBy` is taken from the request body, not resolved server-side.** (`src/app/api/hr-deductions/[id]/route.ts`) | A **personal payroll/days deduction applies** | Root cause. Approver identity is not server-verified. |
| Attendance | Generated by the canonical engine on request (`attendance:update`) from biometrics, requests and waivers | An **objective determination** after excuses, waivers and allowance | Deliberate misconduct |
| CAPA | **No root-cause approval exists.** `rootCauseCategory` and `rootCauseVerification` are free entry; status transitions are not validated. The employee field is labelled "الموظف المرتبط" (associated), not "responsible". | A cause **as recorded by the analyst** | Independently confirmed responsibility |

Three distinct ideas therefore follow, and the engine records all three per incident:

- **Record approval** — an authorized approver accepted the record.
- **Incident verification** — the incident is confirmed to have happened as recorded.
- **Confirmed responsibility** — the cause is documented as belonging to a party.

### 5.5 Verification levels

| Level | Sources | Strength |
|---|---|---|
| `RECORD_APPROVAL` | Approved observation, quality deduction, HR deduction | Incident verified; responsibility **formally attributed by the organization's own workflow** (a personal consequence was approved) |
| `ENGINE_DETERMINATION` | Attendance result | Incident verified by objective policy engine |
| `RCA_RECORDED` | CAPA root cause category | Incident verified; responsibility **as analysed**, not independently approved |
| `LEGACY_LIVE` | Pre-workflow deduction with no approval event | Counted as effective by the domain rule; flagged "no approval event on record" |

### 5.6 Incident de-duplication

An **incident** is one underlying occurrence. One incident counts once, whatever
number of records describe it.

| Priority | Rule | Status |
|---|---|---|
| 1 | **Explicit stored relationships** (union of the link fields): `followUps.relatedCapaId` ↔ `capaCases.relatedFollowUpId`; `followUps.relatedDeductionId` ↔ a quality/HR deduction ↔ `capaCases.relatedQualityDeductionId` / `relatedHrDeductionId`; `complaints.relatedCapaIds[]` ↔ `capaCases.relatedComplaintId`; `qualityObservations.relatedCapaId`. These links are written by the escalate-to-CAPA and create-CAPA routes. | Applied |
| 2 | A **verified shared incident identifier** | **Not available** — the data model has no incident id |
| 3 | **Migration markers**: a legacy quality deduction and the observation created from it (`clientRequestId` prefixed `legacy_quality_migration:`, or `createdByName = '__system_migration__'` carrying `[source:<id>]`). The observation is the canonical record. | Applied |
| 4 | Other evidence-supported matching | **None automated** |

**Semantics of rule 1.** A CAPA linked to a source record is that record's *analysis
record*, not a second incident. A CAPA linked to several source records (a
multi-incident CAPA) does **not** merge those records with each other — they are
siblings feeding one CAPA and remain separate incidents.

**Not a merge rule.** Two records are never merged because they share employee,
category and calendar day. Two independent incidents can occur on one day. When
unlinked records share all three they stay separate and are flagged
`possibleOverlap` for reviewer attention.

**Limitations (documented, not hidden).** A duplicate recorded days later without a
link is counted separately and can over-state frequency. The `possibleOverlap` flag
is the mitigation. Recommended future change: an explicit `incidentId` on source
records.

Only **independent** incidents feed recurrence and likelihood (§6.3).

### 5.7 Attribution rules

Attribution is taken from stored fields only. Where the data does not state it, the
result is `UNDETERMINED`.

| Rule | Condition | Attribution | Basis |
|---|---|---|---|
| **A1** | CAPA root cause recorded and past analysis (status beyond `root_cause_analysis`, or `rootCauseVerification` present, or closed / reopened). `human_error`, `lack_of_training` | `EMPLOYEE_RESPONSIBLE` for associated employees | `RCA_RECORDED` |
| A1 | `communication_failure` | `SHARED_RESPONSIBILITY` | `RCA_RECORDED` |
| A1 | `poor_process`, `missing_procedure` | `PROCESS_RESPONSIBLE` | `RCA_RECORDED` |
| A1 | `workload`, `management_issue` | `MANAGEMENT_RESPONSIBLE` | `RCA_RECORDED` |
| A1 | `system_limitation` | `SYSTEM_RESPONSIBLE` | `RCA_RECORDED` |
| A1 | Any other value or empty | `UNDETERMINED`; fallback to `issueCategory` (`process_failure` → process, `system_error` → system), flagged weaker | — |
| **A2** | An incident whose analysis CAPA (rule 1 link) has a non-employee attribution **inherits it** | Process / system / management / external | The analysis overrides formal attribution |
| **A3** | Approved personal deduction (observation with point deduction, quality deduction, HR deduction) | `EMPLOYEE_RESPONSIBLE` | `RECORD_APPROVAL` — *formal attribution by workflow, not a root-cause finding* |
| **A4** | Attendance day with deduction > 0 | `EMPLOYEE_RESPONSIBLE` | `ENGINE_DETERMINATION` |
| **A5** | Complaint | Only through its linked CAPA (A1 / A2); otherwise `UNDETERMINED` | — |
| **A6** | Follow-up | Only through corroboration (§5.3.1); otherwise `UNDETERMINED` | — |
| **A7** | KPI results | Never an attribution source | — |

**A2 matters for fairness.** An approved deduction later analysed as a process
failure leaves the employee's assessment and moves to domain C. It stays listed on
the person's record as a linked incident attributed elsewhere.

**A3 is a decision for the organization.** Approved deductions already carry a
payroll or KPI consequence for the employee, so the organization has already
attributed them formally. The engine therefore counts them, labels the basis
explicitly, and exposes a single switch (`countFormallyAttributedDeductions`) to
stop counting them if management decides root-cause analysis must come first.

**Responsibility weights.** `EMPLOYEE_RESPONSIBLE` = 1. `SHARED_RESPONSIBILITY` =
0.5: when responsibility is documented as shared and the split is unknown, an equal
split is the neutral assumption. All other values = 0 for employee risk.

### 5.8 Risk categories and dimensions

A **risk category** is an issue type (what recurs). A **dimension** is a group of
categories shown to management.

| Dimension | Categories | Fed by |
|---|---|---|
| Quality · الجودة | Each observation category; deduction types `quality_issue`, `compliance`, `safety` | Observations, quality deductions, follow-ups of type `quality`, CAPA `quality_issue` |
| Operational · التشغيل | `operational_error`, `sales_error`, follow-up type `productivity` | Follow-ups, CAPA |
| Attendance · الحضور والالتزام | `lateness`, `unauthorized_absence`, follow-up type `attendance` | Attendance results, follow-ups, CAPA `attendance_issue` |
| Conduct · السلوك | `behavior`, `policy_violation` | HR deductions, follow-ups of type `behavior`, CAPA `behavior_issue` |
| Customer · العملاء | Each complaint type | Complaints, follow-ups of type `complaint`, CAPA `customer_complaint` |

Organizational-only categories: `process_failure`, `system_failure`, `training_gap`,
`unclassified`.

Follow-up types and observation categories are keyed by their **stable key**, so a
renamed label never changes the meaning of a historical record. Labels resolve
through existing master data (`getSimpleListLabels('followUpTypes')`). Unknown
follow-up types default to incident under their own key, unless configured as
non-incident.

### 5.9 KPI history — a supporting signal only

- **Inputs:** canonical KPI scores, read-only, taken from the frozen month
  snapshots (closed months). The open month carries no frozen score; until enough
  closed months exist the signal reads `INSUFFICIENT_DATA`.
- **Sustained decline:** ≥ 3 consecutive strictly-declining monthly scores ending at
  the latest scored month at or before the frame's end month. This is the single
  criterion: a below-target variant would
  require resolving each employee's KPI scheme target for every org-wide
  computation, which is disproportionate for a modifier, while decline is
  target-independent and computable from stored monthly scores alone.
- **Effect:** never a scenario of its own. When sustained **and** a verified
  employee-attributable incident exists in a Quality or Operational category, it
  raises that category's likelihood by one level (modifier R4). Without such an
  incident it is reported as `UNSUPPORTED_SIGNAL` with a recommendation for
  managerial review and has no effect on the level or index.
- **Fewer than three scored months:** `INSUFFICIENT_DATA`. No effect.
- The risk engine never writes to KPI data and never changes a KPI result.

---

## 6. Risk analysis

### 6.1 Reference frame

| Mode | Frame |
|---|---|
| Current | The 3 calendar months ending with the current month, capped at today |
| Retrospective (month selected) | The 3 calendar months ending with the selected month |

One frame length in both modes means one frequency scale maps to one likelihood
level everywhere. **This changes the meaning of the month selector**: today it means
"incidents recorded in that month"; under v2 it means "the assessment for the three
months ending in that month". The reason is methodological: a single-month window
calls a person with a critical incident last month "no risk" this month.

**"Capped at today."** A frame that has not started yet is never assessed — the
route reports it unavailable rather than computing an empty one. Inside a current
frame, a record dated **after** the assessment moment is not evidence yet (a
future-dated entry or a scheduled date): it is excluded with the reason
`FUTURE_DATED`, stays visible in the trace, and never scores. The mode is a
property of the frame itself — a request for the current month is `CURRENT`
whether it came from the default view or an explicit `month` parameter; any other
frame is a `RETROSPECTIVE` reconstruction (§8).

### 6.2 Severity

Severity is the **more severe of consequence**, taken from each record's own stored
scale. The engine never re-grades a record.

| Level | Class | Definition |
|---|---|---|
| 1 | Minor · طفيف | No customer impact; negligible internal rework |
| 2 | Moderate · متوسط | Internal rework or delay; no customer harm |
| 3 | Serious · خطير | Customer impact, financial loss, safety precaution, repeated compliance deviation |
| 4 | Major · جسيم | Safety incident, regulatory exposure, serious customer harm, deliberate misconduct |

| Source | Mapping from stored data |
|---|---|
| Observation `severity`, complaint `severity`, CAPA `impactLevel`, follow-up `priorityLevel` | low / medium / high / critical → 1 / 2 / 3 / 4 |
| Quality deduction `type` | `quality_issue` → 2, `compliance` → 3, `safety` → 4 |
| HR deduction | No severity field exists → 2 for all (see limitations) |
| Attendance | Lateness tier from the engine: `late15` → 1, `late30` → 2, `late60` → 3; single fingerprint → 1; confirmed unauthorized absence → 3 |

A scenario's severity is the maximum among its verified incidents. When a verified
record and its corroborating follow-up disagree on severity, the **verified** record
governs and the discordance is flagged; an unreviewed priority never raises severity.

### 6.3 Likelihood — one frequency, one level

`n` = weighted count of **independent verified incidents** of the category inside
the frame (weights from §5.7).

| `n` | Level | Label | Frequency statement for a 3-month frame |
|---|---|---|---|
| 0 | — | No active scenario | — |
| 1 ≤ n < 2 | **L1** | Rare · نادر | Isolated |
| 2 ≤ n < 3 | **L2** | Possible · ممكن | Repeated — not a one-off |
| 3 ≤ n < 5 | **L3** | Likely · محتمل | About monthly or more |
| n ≥ 5 | **L4** | Almost certain · شبه مؤكد | More than once a month |

**Why these boundaries.** Each band is a plain statement about how often the issue
occurs in the frame, and the bands partition the range `[1, ∞)` without gaps or
overlaps. There is no second scale and no six-month clause: older history acts only
through the explicit modifiers below.

Duplicate records cannot raise likelihood because only independent incidents are
counted (§5.6).

### 6.4 Likelihood modifiers

Applied in a fixed order to the base level, then clamped to 1–4.

| # | Modifier | Condition | Effect |
|---|---|---|---|
| R1 | Failed corrective action | A CAPA of the **dimension** (in the employee's evidence set) is `reopened`, or verified `not_effective` / `partially_effective`, or a verified incident of the dimension is dated on or after a completed corrective action | +1 |
| R2 | Chronic recurrence | The dimension had ≥ 1 verified incident in **each** of the two preceding frames (present in three consecutive quarters) | +1 |
| R4 | Sustained performance decline | KPI signal sustained and the dimension is Quality or Operational (§5.9) | +1 |
| R3 | Controlled | A corrective action of the dimension verified `effective` **and** no verified incident of the dimension on or after its `verificationDate` | −1 |

Modifiers act at **dimension** level, not per raw category: observation categories
are dynamic and never match the CAPA issue-category vocabulary, while dimensions
are a closed set shared by every source. R1 and R3 are mutually exclusive by their
conditions. "Completed but not effectiveness-verified" changes nothing and is
flagged. The "recurrence after a completed corrective action" check uses the CAPA's
`closureDate`, falling back to `closedAt`, then `correctiveDueDate` — no completion
timestamp exists on the corrective action itself (documented approximation).

### 6.5 Recency and history

Incidents outside the frame do not enter `n`. They are never deleted: they appear
in the trace as history, feed R2, and remain available for audit. This stepwise
treatment replaces fractional time-decay: it is explainable to a manager and has no
tuned constant.

### 6.6 Matrix — cell to classification

| Severity ↓ \ Likelihood → | L1 | L2 | L3 | L4 |
|---|---|---|---|---|
| **4 Major** | High | Critical | Critical | Critical |
| **3 Serious** | Medium | High | High | Critical |
| **2 Moderate** | Low | Medium | Medium | High |
| **1 Minor** | Low | Low | Low | Medium |

The matrix weighs consequence more than frequency: a rare major event is High, a
frequent minor one is Medium.

### 6.7 Index — exact mapping, validated

Cell value = severity weight (1, 2, 4, 8 — consequence doubles per class) ×
likelihood (1, 2, 3, 4). Index = cell value × 100 ÷ 32, stored as an **exact integer
lookup — no rounding at runtime**.

| Cell value | 1 | 2 | 3 | 4 | 6 | 8 | 12 | 16 | 24 | 32 |
|---|---|---|---|---|---|---|---|---|---|---|
| Index | 3 | 6 | 9 | 13 | 19 | 25 | 38 | 50 | 75 | 100 |
| Cells (S,L) | 1,1 | 1,2 / 2,1 | 1,3 | 1,4 / 2,2 / 3,1 | 2,3 | 2,4 / 3,2 / 4,1 | 3,3 | 3,4 / 4,2 | 4,3 | 4,4 |
| Classification | Low | Low | Low | Medium | Medium | High | High | Critical | Critical | Critical |

There are exactly **10 achievable cell values** — the products of the severity
weights {1, 2, 4, 8} and likelihoods {1, 2, 3, 4}. Values such as 9 (3 × 3) are
impossible because no severity weight equals 3, so no achievable index can sit on
a classification boundary.

**Validation performed**

- All 16 matrix cells map to the classification in §6.6 (checked cell by cell above).
- Classification ranges by index do not overlap: **Low 0–10 · Medium 11–24 · High 25–49 · Critical 50–100**. The gaps hold no achievable value.
- Every achievable index lies strictly inside its range (the index is an exact
  integer lookup, not a runtime division), so rounding can never move a
  classification.
- The index is a **position on the matrix**. It is ordinal: the difference between
  25 and 38 is not a quantity. It is labelled **مؤشر الخطر** and never shown with a
  percent sign or the word probability.

### 6.8 Overall classification

1. Each active scenario receives the classification of its cell.
2. The employee's classification is the **highest** scenario classification.
3. **Breadth rule:** if scenarios at Medium or above exist in **two or more distinct
   dimensions**, the classification is raised one band. Two is the smallest number
   that constitutes multi-dimension evidence — the principle the HR Decision status
   engine already applies.
4. On a raise, the index snaps to the lowest cell of the higher band: 13, 25 or 50.

The classification is always the band of the index, so no consumer can derive a
different level from the number.

### 6.9 Corrective-action effectiveness (indicator, not a score)

| State | Condition |
|---|---|
| Not verified | Action completed, no `verificationResult` |
| Effective | `effective` and no later incident |
| Not effective | `not_effective` or `partially_effective` |
| Failed | Reopened, or recurrence after a completed action |
| Overdue | Active CAPA past its due date (canonical `isOverdueCAPA`) |

Completion alone never counts as effectiveness.

### 6.10 Trend

Computed between consecutive frames. Two frames are **comparable** only when all of
the following hold — otherwise the comparison is `UNDETERMINED` with an explicit
reason:

| Condition | Reason code when it fails |
|---|---|
| Same `methodologyVersion` **and** same `configFingerprint` | `METHODOLOGY_MISMATCH` |
| Both frames have status `ASSESSED` or `NO_IDENTIFIED_RISK` | `NOT_ASSESSED` |
| Neither frame has confidence `LOW` | `LOW_CONFIDENCE` |

Direction: classification rank first (`NO_IDENTIFIED_RISK` < Low < Medium < High <
Critical → Improving / Deteriorating); within the **same** classification, a change
of the index decides (an index is never compared across two classifications); equal
index → Stable.

A `PENDING_VERIFICATION` or `INSUFFICIENT_DATA` frame therefore never produces a
direction, and a `LOW`-confidence frame is never presented as a movement. This is
deliberately stricter than the legacy month-over-month score delta.

---

## 7. Assessment status and confidence

### 7.1 Status — four distinct situations

| Status | Condition | Level / index |
|---|---|---|
| `ASSESSED` · تم التقييم | ≥ 1 active employee-attributable scenario | Set |
| `NO_IDENTIFIED_RISK` · لا توجد مخاطر محددة | No active scenario, systematic coverage exists, no unresolved records | `null` (displayed as "none identified", not as a number) |
| `PENDING_VERIFICATION` · بانتظار التحقق | No active scenario, unresolved records exist | `null` |
| `INSUFFICIENT_DATA` · بيانات غير كافية | No active scenario, no unresolved records, no systematic coverage | `null` |

A low assessed risk, no identified risk, insufficient evidence and a pending
assessment are therefore four different outputs.

### 7.2 Confidence — an explicit rule table

Confidence describes the **evidence base**, not the risk.

**Expected (systematic) sources.** Two sources are produced for everyone and can
therefore be expected: the attendance result and the KPI score. The other sources
are event-driven — the absence of a complaint is not missing data — so they affect
evidence quality, not coverage.

**Coverage** `C` = the expected sources present for the employee in the frame.

| Rule (evaluated in order) | Result | Reason reported |
|---|---|---|
| Any source could not be read | **LOW** | Source unavailable |
| `C` is empty | **LOW** | No systematic coverage |
| Unresolved records outnumber resolved ones | **LOW** | Conclusions likely to change |
| `C` has both sources **and** no unresolved records **and** the department is monitored | **HIGH** | — |
| Otherwise | **MEDIUM** | — |

**How evidence states act**

- Verified and resolved records: no penalty.
- Pending and undetermined records: no penalty while resolved records outnumber
  them; they lower confidence once they outnumber resolved records. "Resolved
  records" are records with a settled outcome (eligible, organizational, rejected,
  archived, approved leave, waived). A normal presence day and a day with no
  record are not records anyone created and never count on either side.
- Rejected records: resolved non-events, no effect.
- "Disputed": **no dispute state exists in the stored data.** The nearest equivalents
  are a pending request, a pending approval and a reopened CAPA, all handled above.
- Unauthorized sources: see §9 — they never affect the canonical result.
- Department monitored = at least one internal follow-up recorded in the employee's
  department during the frame (the existing monitoring-gap concept).

**Confidence versus severity.** They are orthogonal and never interact
arithmetically. A Low-confidence High-risk assessment is valid and is shown exactly
so, with a recommendation to complete verification. Low confidence never lowers a
level or an index. The only place evidence becomes a status instead of a confidence
value is when **nothing** is confirmed (§7.1).

---

## 8. Time, reconstruction and versioning

| Kind | Exists today | Under v2 | Label |
|---|---|---|---|
| **Current assessment** | Yes | Frame ends at the current month | تقييم حالي |
| **Retrospective reconstruction** | Yes (misleadingly presented as a month's risk) | Frame ends at a selected month, recomputed from records **as they stand now** | إعادة بناء تاريخية |
| **Persisted immutable snapshot** | **No** | Not introduced | — |

**What a retrospective result is not.** It cannot reproduce the result that would
have existed at the time: today's approval statuses, closures and attributions are
applied to past records. It is therefore always labelled a reconstruction and never
described as a snapshot.

Every result carries:

| Field | Value |
|---|---|
| `methodologyVersion` | `risk-v2`; the legacy engine is `risk-v1` |
| `configFingerprint` | Stable hash of the canonical parameter set (same technique as the attendance engine's `policyFingerprint`) |
| `assessmentMode` | `CURRENT` or `RETROSPECTIVE` |
| `frame` | `{ from, to, months: 3 }` |
| `computedAt` | Timestamp of the computation |
| `snapshot` | Always `null` in this version |
| `incidentCount` | Verified employee-attributable incidents counted in the frame — an aggregate count, never record identity |

The viewer-independent **summary** (`methodologyVersion`, `configFingerprint`,
`assessmentMode`, `frame`, `status`, `classification`, `index`, `breadthRaised`,
`confidence`, `incidentCount`) is what consuming modules receive; evidence detail
stays behind the projection of §9.

Two results are comparable only when version and fingerprint match. A parameter
change produces a new fingerprint, so an old reconstruction is never silently
presented as computed under new rules.

---

## 9. Authorization and sensitive sources

**Principle: one canonical calculation, permission-controlled detail.**

| Layer | Behaviour |
|---|---|
| Canonical calculation | Server-side, computed once per employee per frame from **all** sources, with **no viewer parameter**. The same employee has the same level, index, status and confidence for every viewer. |
| Classification, index, status, confidence | Shown to every holder of `riskCenter:view`. They are the management decision signal. |
| Evidence detail (records, sources, pending counts, dimensions) | Projected through the viewer's existing section gate — `resolveEmployee360SectionGate(permissions)`, the same resolver Employee History and the Performance Hub already use. |
| Dimension sourced only from a restricted source | Omitted for that viewer — not zeroed and not replaced by a placeholder. |
| Notice | A **viewer-level** constant listing the restricted sources, derived from permissions alone, so two employees' responses differ only by data the viewer may see. |
| Print and export | Produced through the same projection; an exported file never contains evidence the requester could not see. |
| Caching | No viewer identity in any cache key (the existing `lib/db` contract). |

**Indirect exposure — analysis.** A viewer without HR access can see that an
employee's classification is not fully explained by the evidence shown to them. That
is inherent to showing the canonical classification and is strictly less information
than today, where Risk Center returns HR deduction counts and record summaries to
every `riskCenter` viewer.

**Behaviour change to confirm.** Applying the section gate in Risk Center tightens
what a `riskCenter` viewer without the HR section sees there. It strengthens
authorization and aligns Risk Center with the other modules; it weakens nothing.

**Employee scope boundary (scope-restricted viewers).** The canonical calculation
has no viewer parameter, but *which records it may read* does follow the viewer's
existing employee scope (the M0.5 read boundary every scoped route already applies):

- For an unrestricted viewer the engine reads the whole population.
- For a scope-restricted viewer the engine loop runs only over in-scope employees,
  **and** the evidence set is first reduced to records owned by in-scope employee
  records (employee-linked tables by their stored `employeeId`; CAPA by
  `employeeId` or any `relatedEmployeeIds`; attendance results and KPI scores by
  employee record id). No out-of-scope record can reach a restricted viewer's
  result — including through a duplicate employee record outside their scope.
- The *department monitored* fact (§7.2) stays population-wide, so **confidence
  does not shift with the viewer**; only evidence the viewer was never authorized
  to see is excluded.

Consequence, stated plainly: for an employee whose duplicate record sits outside a
restricted viewer's scope, that viewer's result can differ from the unrestricted
result — only because the out-of-scope record's evidence is withheld. Withholding
it is the authorization-strengthening choice; an unrestricted viewer's result is
never affected by another viewer's permissions.

---

## 10. Department, process and organizational risk

Each incident has exactly **one** attribution, so it lands in exactly **one** bucket:

| Attribution | Employee assessment | Organizational assessment |
|---|---|---|
| `EMPLOYEE_RESPONSIBLE` | Weight 1 | — |
| `SHARED_RESPONSIBILITY` | Weight 0.5, labelled shared | Counted once, labelled shared |
| Process / system / management / external | — (listed on the person's record as linked, attributed elsewhere) | Counted once |
| `UNDETERMINED` | — | Listed in the department's *unattributed* queue; in neither score |

**Aggregation**

- An incident is assigned to exactly one department: the CAPA's `department` when a
  CAPA is its analysis record; otherwise the associated employee's current department
  label; otherwise an explicit "unassigned" bucket. No incident is counted in two
  departments.
- Department scenario = (department, category). Severity = maximum; likelihood = the
  same count scale (§6.3); classification = the same matrix. No averaging.
- Process view groups organizational incidents by CAPA `issueCategory` and
  `rootCauseCategory`.
- Unlinked process incidents (a CAPA or complaint with no person) appear only here.
  A viewer with unrestricted employee scope sees all of them; a scope-restricted
  viewer sees the ones owned by in-scope people — an unowned record belongs to no
  department that viewer is accountable for.
- Results are separate objects with separate labels — مخاطر الموظف versus مخاطر
  الإدارة والعملية — and never share a number.

---

## 11. Consumer compatibility plan

**Rule: no existing field changes meaning silently.** `riskScore` and `riskLevel`
on `GET /api/risk-center` keep their `risk-v1` meaning during validation. The v2
result ships in a new object, `riskAssessment`, carrying its own version. Consumers
move one at a time by switching to that object. Removing the v1 fields is a separate,
later step that needs approval.

**The consumer authority switch (as implemented).** One constant decides which
engine every consuming module's *rule* reads:

```ts
// src/lib/risk-assessment/methodology.v2.ts
export const RISK_CONSUMER_AUTHORITY: 'risk-v1' | 'risk-v2' = 'risk-v1';
```

- It is **not** part of `CONFIG_PARAMETERS` — flipping it does not change the
  config fingerprint, because it changes no risk calculation.
- While it is `risk-v1`, every consumer still **carries** the canonical result beside
  its legacy fields (for validation), but its rules, thresholds, texts and stored
  references read the legacy engine — behaviour is byte-identical to today, and that
  is pinned by tests in both directions.
- Under `risk-v2`, each consumer's rule becomes classification- and status-based.
  Two guarantees hold in every consumer and are unit-tested:
  1. **A non-assessed result never escalates** — `PENDING_VERIFICATION`,
     `INSUFFICIENT_DATA` and an unavailable engine are never read as a level.
  2. **A disclosed fallback** — when the canonical engine could not run, the
     consumer's legacy rule runs and the fact is reported (`fellBack` / a note /
     a `sourceRefs` entry); it never silently switches basis.
- Flipping the constant is a one-line, reversible decision taken **after**
  validation; it needs no migration because no result is persisted (§8).

| Consumer | Today | Under v2 (implemented) |
|---|---|---|
| **Risk Center** page, trace, trend, print | v1 score | Reads `riskAssessment`. Shows v1 beside v2 during validation behind a toggle. |
| **AOCC** (`aocc/risk-authority.ts`, `event-collector.ts`, `decision-engine.ts`, `priority-engine.ts`, `decision-score.ts`, `PredictiveAlerts.tsx`, `shared.tsx`, `AoccWidgets.tsx`, `DepartmentHealthDialog.tsx`) | `riskScore >= 36` factor (stale); score fed straight into a 9-part composite; `riskScore × 0.2` inside a "probability"; department average of scores; sorting by score. **No unit tests existed.** | Reads `riskAssessment`. Rules are classification + status based (`high`/`critical` and `ASSESSED`). The stale numeric factor is removed (the classification factor already exists). Composite input = ordinal rank × 25 (four equally spaced ordered classes — not a quantity). The department average is replaced by classification counts (department trend and the department dialog). Sorting is classification rank, then index. `probability` renamed `signalStrength`, shown as قوة الإشارة with no percent sign (this rename applies under both authorities — it is terminology, not a calculation); the risk term is removed from that formula under v2. Unit tests added (`aocc/__tests__/risk-authority.test.ts`). |
| **HR Decision** (`hr-decision/report.ts`, `status-engine.ts`, `service.ts`) + **Employee 360** | Risk input hand-assembled; rule text hard-codes "≥ 51" and "≥ 26" | Input from the engine via `resolveRiskRuleInput`. `evaluateHrStatus` keeps its signature; a non-assessed status never escalates; band text replaced by a reference to the engine's classification. 360 shows the canonical result beside the legacy block. |
| **Smart report** (`quality-intelligence/report.ts`) | Risk score written into a field named `periodCount` | Contributing **record count** in `periodCount`; risk in its own `riskAssessment` fields. |
| **Performance Hub** (`service.ts`, `analysis.ts`, `group-report.ts`) + **Group report** | v1; HR excluded from the score for unauthorized viewers | Canonical result beside the legacy block; escalation through the resolver; the group distribution counts canonical levels for `ASSESSED` members plus a separate not-assessed count. |
| **Employee History** (`build.ts`, `service.ts`, `reports/runners/employee-history.ts`) | **Averages** monthly v1 scores | Per-frame series, latest and worst classification, not-assessed months. No averaging of an ordinal index. |
| **Executive Insights** (`service.ts`, `engine.ts`) | `riskHighBand: 26` applied to the **average** score | Count-based: urgent when any employee is Critical in scope (`RISK_CRITICAL_PRESENT`); attention when the High + Critical headcount rose against the frame before. No threshold on an average. |
| **Corporate Assessment** (`assessment/service.ts`, `scoring.ts`, `data-collection.ts`) | Band from v1 levels of all employees | Band from v2 levels of `ASSESSED` employees only; non-assessed employees reported (`riskNotAssessed`); source ref `risk-assessment/assessEmployeeScope (risk-v2)`; the data-collection probe names the canonical status. Under v1 the stored `sourceRefs` are byte-identical and the canonical pass does not run. |
| **Follow-ups** route, page, report (`follow-ups/route.ts`, `reports/runners/follow-ups.ts`, `FollowUpsPage.tsx`) | A follow-up-only "risk" score | Canonical classification block plus a pending-verification count, beside `employeeRiskScores`; the report's scope note is rewritten only under v2 (the pinned legacy note stays under v1). |
| **Reports registry, print adapters** (`reports/registry.ts`, `print/print-adapters.ts`, `risk-employee-print.ts`) | Columns "درجة الخطر" | Columns مؤشر الخطر, تصنيف الخطر, حالة التقييم beside it (history report registry; HR decision print; Risk Center employee print); labels for the four statuses. |

**Month selector.** `?month=YYYY-MM` becomes the frame's end month (§6.1). The
response states the frame explicitly. AOCC sends no month and is unaffected.

**Not changed, flagged.** The rules-engine action `update_risk_score` only creates a
notification; it updates no risk value. Its label is misleading under any
methodology and should be reviewed separately.

---

## 12. Parameters

All live in one versioned config. None is a tuned constant without a stated reason.

| Parameter | Value | Rationale |
|---|---|---|
| Frame | 3 calendar months | The review cycle (quarterly). Long enough to distinguish isolated from repeated; short enough to reflect the present. |
| L1 / L2 / L3 / L4 | n < 2 / < 3 / < 5 / ≥ 5 | Plain frequency statements for the frame (§6.3) |
| Severity weights | 1, 2, 4, 8 | Consequence doubles per class; reproduces the matrix table exactly |
| Classification ranges | 0–10 / 11–24 / 25–49 / 50–100 | Non-overlapping; contain only their own achievable index values |
| Breadth rule | ≥ 2 dimensions at Medium or above | Smallest number that is multi-dimension evidence |
| Shared weight | 0.5 | Equal split when the share is undocumented |
| R2 window | Three consecutive frames | Persistence across three quarters |
| KPI sustained decline | ≥ 3 strictly-declining monthly scores | Target-independent; computable from stored monthly scores for every employee (§5.9) |
| Non-incident follow-up types | positive, training, coaching, improvement | These record development or praise, not incidents |
| `countFormallyAttributedDeductions` | `true` | §5.7 A3 — switchable by management |
| Non-incident type list, category mappings | Seed values in §5.8 | Keyed by stable keys; renames do not alter history |

---

## 13. Limitations

- **No persisted snapshots.** Historical results are reconstructions (§8).
- **No incident identifier.** Late-recorded duplicates can over-state frequency.
- **No dispute state** in any source model.
- **HR deductions carry no severity** and a free-text type; all count as severity 2.
- **HR approver identity is client-supplied** (`approvedBy`).
- **CAPA root cause is not independently approved.**
- **Attendance risk exists only for months with generated results.**
- **Uncorroborated follow-ups never score** (strict mode). Employees who looked
  high-risk on follow-up priority alone become `PENDING_VERIFICATION`.
- **Methodology parameters are code config.** An admin screen is deferred.
- **AOCC heuristics outside risk** are unchanged; only their risk inputs and the
  probability wording are addressed.
- `src/lib/risk-weights.ts` is an unused duplicate and is left alone.

---

## 14. Test scenarios

All tests are `node:test` files under `src/**/__tests__/`, with no new dependencies.

**Original 40 mandated scenarios**

| Group | Scenarios |
|---|---|
| No records / insufficient data | 1, 2 |
| Isolated and repeated issues | 3, 4, 5, 6 |
| Same issue in several modules | 7, 31 |
| Attendance | 8, 9, 10 |
| HR deductions | 11, 12 |
| Observations | 13, 14 |
| Complaints | 15, 16 |
| CAPA and corrective effectiveness | 17, 18, 19, 20, 21 |
| Delays and responsibility | 22, 23, 24, 25 |
| Recency and trend | 26, 27, 28 |
| KPI | 29, 30 |
| Conflicting records | 32 |
| Versioning | 33, 34 |
| Authorization and scope | 35, 36 |
| Consistency and separation | 37, 38, 39, 40 |

**Added for this revision**

| Area | Assertions |
|---|---|
| Likelihood | Every count 1–6 maps to exactly one level; boundaries at 1, 2, 3, 5; duplicates never raise it; frame edges (first day in, day before out) |
| Modifiers | R1–R4 individually; R1 and R3 never both; clamp at 1 and 4 |
| De-duplication | Explicit link merges; multi-incident CAPA keeps siblings apart; migration marker merges; same employee + category + day without a link stays separate and flagged |
| Attribution | Every root-cause category; analysis overrides formal attribution; complaint without CAPA stays undetermined; CAPA still in analysis is pending; legacy record flagged |
| Matrix and index | All 16 cells; all 10 achievable index values; every index maps back to its classification; the impossible cell values (e.g. 9) raise in tests; breadth raise snaps to 13 / 25 / 50; label never contains a percent sign or "probability" |
| Confidence | Each rule-table row; Low confidence leaves level and index unchanged; the four statuses are distinct |
| Authorization | Canonical output identical for a viewer with and without HR access; restricted viewer receives no HR evidence and no placeholder; unavailable source gives LOW, not zero |
| History | Current and retrospective labelled differently; fingerprint changes with any parameter; v1 and v2 distinguishable |
| Consumers | AOCC classification-based rules; HR status engine does not escalate on a non-assessed status; group distribution excludes non-assessed; Employee History does not average; smart report `periodCount` holds a count |
| Separation | KPI outputs byte-identical before and after; disciplinary count shown separately from risk |

---

## 15. Pre-implementation baseline

Captured 2026-12-24, before any code change, so later results can be compared
against it.

| Check | Command | Result |
|---|---|---|
| TypeScript | `npx tsc --noEmit --incremental false` | **0 errors** |
| Tests | `npm test` | **4,113 tests: 4,104 pass, 9 fail** — all failures pre-existing |
| Lint | `npm run lint` | **Fails before any change:** 60,182 problems (2,711 errors, 57,471 warnings) |

**Pre-existing test failures.** None is in a risk, metrics, Performance Hub, HR
Decision, Employee History or AOCC suite, so those suites are a clean baseline.

| File | Failures |
|---|---|
| `src/lib/evidence/__tests__/evidence-items.test.ts` | 2 |
| `src/lib/quality-observations/__tests__/evidence.test.ts` | 4 |
| `src/lib/search/__tests__/global-search.test.ts` | 1 |
| `src/lib/__tests__/download-opt-route-contracts.test.mts` | 1 |
| `src/lib/__tests__/find-user-by-email.test.mts` | 1 (file-level) |

**Acceptance bar derived from the baseline**

- TypeScript stays at 0 errors.
- The 9 pre-existing test failures are reported separately and are not counted
  against this work; every other test must pass.
- The repository-wide lint already fails, so the bar is **no new lint error in any
  created or modified file**, checked with `eslint` on those files before and after.
