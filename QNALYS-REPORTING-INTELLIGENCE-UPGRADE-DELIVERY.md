# QNALYS — Reporting & Intelligence System Upgrade · Delivery Report

**Date:** 2026-12-30
**Status:** implemented, tested, **nothing committed, pushed, or deployed**
**Companion documents:**
- [QNALYS-REPORTING-TECHNICAL-BASELINE.md](./QNALYS-REPORTING-TECHNICAL-BASELINE.md) — the Part 1 pre-implementation investigation (every claim file:line-cited).
- [DELIVERY-REPORT-EMPLOYEE-LIFECYCLE-AND-REPORTING.md](./DELIVERY-REPORT-EMPLOYEE-LIFECYCLE-AND-REPORTING.md) — the prior (verified) lifecycle delivery whose working tree this upgrade builds upon.

---

## 1. Executive Summary

This upgrade turns the already-unified registry-driven reporting architecture into a management-intelligence platform, per the Strategic Reporting & Intelligence specification. What was delivered, in business terms:

1. **One authoritative meaning per metric.** Every declared report metric now carries a central business definition, calculation source, unit and kind (`metric-definitions.ts`). "Not measurable" is now a first-class state — an average over zero measurable records displays **"غير متاح"**, never a fabricated 0 (Part 3.3 / safeguard 6).
2. **One resolved report identity.** Each run resolves *who/what the report is about* server-side (`scope.identity`), and that ONE object drives the printed header (employee name + code + org context), the Excel banner, the browser print/PDF document title, and the download filename (`تقرير الخصومات - محمد أيمن - ديسمبر 2026.xlsx`, Arabic preserved via RFC 5987) — they can no longer contradict (Part 7).
3. **Correct, understandable Risk Center states.** The misleading "متابعة غير مدعومة بسجل موثق" (follow-up unsupported by a documented record) doctrine is corrected: a Daily Follow-up is recognized as a documented internal record; pending reasons now state the ACTUAL cause — awaiting verification / missing employee attribution / insufficient details (Part 4). **Scoring is untouched**: a lone follow-up still contributes zero risk points until the methodology's verification/attribution requirements are met.
4. **Records presented as records.** Subject / description / notes (positive & negative) / root cause / corrective action / outcome / status / evidence are separate fields on follow-up report rows, with a dedicated evidence column fed by the SAME canonical evidence resolver the Quality Deductions report uses — evidence no longer silently disappears between reports (Part 5).
5. **No technical identifiers on any surface.** Booleans print نعم/لا, internal record references print a readable "مرتبطة" label, scheme versions print v{n}, KPI status filters show Arabic labels — one declarative `present` resolver consumed by screen, Excel and print (Part 6).
6. **Scope completes the spec.** The Report Builder gains the manager-subtree scope (direct + indirect reports, from the canonical org tree), deselect-all, an always-visible active-scope line, and an honest guard so a zero-person scope can never silently widen to "all". The company-scope bug (company id sent in the department slot) is fixed — it now resolves to explicit employee ids (Part 2).
7. **Management intelligence.** The follow-ups analytics gained a prioritized, evidence-linked "management attention" list (overdue, open high-priority, repeated patterns, slow categories — each citing its source record ids) and a corrective-action outcome context block that explicitly declines causation claims (Part 10).

## 2. Architecture (final state)

The pre-existing layers (population gate, AUTHORIZED ∩ REQUESTED scope intersection, registry runners, single response envelope, shared print pipeline) are preserved and extended:

```
run route
  ├─ resolveReportPopulation        (lifecycle + eligibility — unchanged)
  ├─ resolveReportScopeIdentity    (NEW — Part 7: the ONE subject)
  ├─ registered.run(ctx)
  │    └─ runners emit summary + metricAvailability (NEW) + evidence/records (extended)
  └─ buildReportRunResponse
       ├─ applyMetricAvailability   (NEW — missing ≠ zero at the choke point)
       ├─ metricDefinitions         (NEW — authoritative definitions ship with every run)
       └─ scope { population, identity }
            ├─ screen: ReportView / FollowUpsReportWorkspace
            ├─ print: PrintReportDocument ← identity block ← printDocumentTitleOf (browser/PDF title)
            └─ excel: buildReportExcel (identity banner) ← contentDispositionFor (descriptive filename)
```

New modules:
| File | Responsibility |
|---|---|
| `src/lib/reports/metric-definitions.ts` | The central metric vocabulary (definition/kind/unit/calculation/availability) + `applyMetricAvailability` + `resolveCellDisplayValue` |
| `src/lib/reports/identity.ts` | PURE, client-safe: `deriveReportScopeIdentity`, `reportSubjectLine`, `reportFileName`, `contentDispositionFor`, `fileNameFromDisposition` |
| `src/lib/reports/identity-server.ts` | The DB-bound `resolveReportScopeIdentity` (route-only import — keeps `db.ts` out of the client bundle; client components import only the pure helpers) |

## 3. Modified Files

**New (4):** the three modules above + `src/lib/reports/__tests__/reporting-upgrade.test.ts` (24 tests).

**Modified (23):**

| File | Responsibility in this upgrade |
|---|---|
| `src/lib/reports/types.ts` | `ReportMetricKind/Availability`, metric `definition/calculation/kind`, column `present`, `ReportScopeIdentity`, nullable summary + `metricAvailability` |
| `src/lib/reports/response.ts` | availability pass + definitions in the envelope; identity echo |
| `src/lib/reports/registry.ts` | KPI filter labels (Arabic), follow-ups record/evidence columns + Part 3.4 metrics, `present` hints, definition-contract validation |
| `src/lib/reports/excel.ts` | identity banner rows, N/A for unavailable metrics, `present` in export cells |
| `src/app/api/reports/run/route.ts` | identity resolution, preview echo, RFC 5987 descriptive filename |
| `src/lib/reports/runners/follow-ups.ts` | separated record fields (§5.1), evidence projection, Part 3.4 metrics, honest-nulls summary, attention + corrective analytics |
| `src/components/shared/reports/ReportView.tsx` | identity print header, disposition filename, null-aware metric cards, `present` on screen+print |
| `src/components/shared/reports/ReportBuilderDialog.tsx` | manager-subtree scope, deselect-all, active-scope line, company-scope fix, zero-scope guard |
| `src/components/shared/reports/FollowUpsReportWorkspace.tsx` | separated record print blocks, identity in all three print modes, disposition filename |
| `src/components/shared/reports/FollowUpsAnalyticsSections.tsx` | management-attention + corrective-context sections |
| `src/components/print/print-report-store.ts` | `printDocumentTitleOf` — ONE print/PDF title composition |
| `src/components/shell/BrowserTitleController.tsx` | the open print preview owns `document.title` (observer-safe) |
| `src/lib/risk-assessment/{types,labels,evidence/follow-ups}.ts` | §4 reason vocabulary (`INTERNAL_PENDING_VERIFICATION` / `MISSING_EMPLOYEE_ATTRIBUTION` / `INSUFFICIENT_INCIDENT_DETAILS`); UNCORROBORATED relabeled honestly for historical payloads |
| `src/components/shared/{RiskAssessmentV2,risk-employee-print}.{tsx,ts}` | screen/print reason labels unified with the engine's |
| `src/lib/reports/__tests__/{qnlys-milestone,followups-risk-assessment}.test.ts` | fixtures/shape updates for the new contracts; pre-existing `require()` lint error fixed |
| `src/lib/risk-assessment/__tests__/evidence-eligibility.test.ts` | deliberate contract update + 4 new §4 doctrine tests |

**Untouched (safeguards verified by `git diff` and grep):** `src/lib/metrics/**` (canonical KPI/`computeRisk`), `src/lib/kpi-scoring/**`, `src/lib/kpi-framework/**`, `src/lib/scope/**`, `src/lib/permissions/**`, `RISK_CONSUMER_AUTHORITY` (still `'risk-v1'`), risk V2 scoring/attribution/matrix, Firebase config/rules, all historical data. `assessment.ts`'s `?? 'UNCORROBORATED'` fallback remains for historical snapshots that already carry that code.

## 4. Report Coverage

| Report | Unified population | Unified metrics | Unified record presentation | Evidence separation | Report identity | Unified print/export |
|---|---|---|---|---|---|---|
| quality-deductions | ✅ (prior) | ✅ definitions | ✅ | ✅ (EvidenceDisplay + print text) | ✅ identity + filename | ✅ |
| quality-deductions-grouped | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| follow-ups | ✅ | ✅ + open/closed/overdue/completion | ✅ subject/description/notes/action/outcome | ✅ NEW (was silently lost) | ✅ | ✅ |
| follow-ups-employee | ✅ | ✅ | ✅ (per-employee) | ✅ (via flat rows) | ✅ | ✅ |
| follow-ups-monitoring | ✅ | ✅ definitions | n/a (process rows) | n/a | ✅ | ✅ |
| kpi-monthly / mtd / historical | ✅ | ✅ definitions + honest nulls | n/a (result rows) | n/a | ✅ + نعم/لا presentation | ✅ |
| kpi-master-employee | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| employee-performance-history | ✅ | ✅ definitions | ✅ | (evidence via per-bucket records) | ✅ | ✅ |
| Smart Quality Report / Performance Hub / Risk Center print | ✅ population (prior delivery) | (own canonical engines) | ✅ (prior delivery) | ✅ (prior delivery) | print identity (prior); document.title now via the shared channel | ✅ |

No report remains on the old filename/zero-filling path; the registry's `validateReportDefinition` now *rejects* any future report whose metrics lack an authoritative definition.

## 5. Metric Consistency

- **One vocabulary:** `METRIC_DEFINITIONS` is the single source; the envelope ships resolved definitions with every run, and `validateReportDefinition` fails any report whose metrics lack one.
- **One availability rule:** `applyMetricAvailability` runs in `buildReportRunResponse` for every registered report — screen cards render "غير متاح", Excel prints "غير متاح", print stays consistent, because all three read the same envelope.
- **One calculation:** follow-up counts use the canonical `followUpMetrics` predicates (`isActiveFollowUp`, `isResolutionStatus`, `isOverdueFollowUp`) over the same rows — no per-report re-implementations; KPI values remain engine output (runners never compute them).

## 6. Evidence and Risk (Part 4 doctrine)

Three concepts are now separated in code, labels and tests:

| Concept | Where it lives | Statement |
|---|---|---|
| A. Record documentation | `followUpPendingReason` (engine) | The internal record's own completeness — subject/description/attribution. |
| B. Supporting evidence | row `evidenceItems` / dedicated column | Attachments/links — surfaced, never a condition, never mixed into notes. |
| C. Risk eligibility | incident clustering + attribution (unchanged) | Verification/attribution requirements; a lone follow-up scores 0 until met. |

The unresolved follow-up records are now classified **by their actual state**:
- Complete, attributed record → **"متابعة داخلية مسجلة — بانتظار التحقق"** (was "unsupported by a documented record").
- No employee on the record → **"لا يوجد موظف محدد على السجل"**.
- No subject and no description → **"تفاصيل الحادثة غير كافية"**.
- No automatic approval, no automatic rejection; attachments never make a record risk-eligible (pinned by test).

## 7. Tests — actual commands and results

**Baseline (recorded BEFORE implementation, official commands):**
- `npx tsc --noEmit --incremental false` → **0 errors**
- `npm test` → `.test.ts` **4,336 / 4,329 pass / 7 fail**; `.test.mts` **119 / 117 / 2 fail** — 9 pre-existing failures (evidence-items ×2, quality-observations ×4, global-search ×1, download-opt stats ×1, find-user-by-email ×1)

**After implementation (official commands):**
- `npx tsc --noEmit --incremental false` → **0 errors**
- `npm test` → `.test.ts` **4,364 tests / 4,356–4,357 pass / 7–8 fail**; `.test.mts` **119 / 117 / 2 fail**
- **New failures: none.** The stable failure set is exactly the 9 pre-existing ones. Two *intermittent* single failures were observed across runs (`analytics/__tests__/python-analytics`, `aocc/__tests__/risk-authority`) — both are subprocess/timing suites that **pass 26/26 and 28/28 in isolation** (`npx tsx --test <file>`); they are parallel-load flakes in the test runner, unrelated to any changed file.
- +28 net new passing tests: §4 record-doctrine ×4 (evidence-eligibility), summary-shape updates ×1, **reporting-upgrade ×24** (identity ×6, filename/disposition ×4, metric availability ×5, technical identifiers ×4, analytics ×4, runner contract ×1).
- `npx eslint <all 23 touched files>` → **0 errors, 0 warnings** (repository-wide lint remains failing at baseline — unchanged).

## 8. Known Limitations

1. **No manual browser verification** — no dev-server session was run; everything above is code-verified + unit/pinned-test verified. The checklist below is for that pass.
2. **The 41 unresolved records were not individually reviewed** — no database session was available in this environment. The classification LOGIC is corrected and tested; each of the 41 will now display its precise reason from its actual record state on first open. A human should still review the list in-app to confirm (the spec's "do not automatically approve/reject" is honored — nothing was written to the data).
3. **No "verified follow-up" state exists in the data model**, so no record is ever labeled "verified" — only "recorded — awaiting verification" vs. its cluster's verification outcome. A follow-up verification workflow is a product decision outside this task.
4. Manager-subtree resolution is computed client-side from the canonical org tree for convenience; the server revalidates the final selection against the authorized scope (security unchanged).
5. QR codes for printed evidence were evaluated and not added (the print evidence line already uses readable labels; a QR generator would be a new dependency, which the spec discourages).
6. `useCurrentEmployees` staleness (≤ 30 s) and retrospective-frame coverage facts carry over from the prior delivery's documented limitations.
7. The Report Builder's *department/team* scopes remain server-side label filters (org-authoritative), while individual/manager/company scopes send explicit ids — both paths land in the same population gate.

## 9. Manual Acceptance Checklist

1. **Report Builder scope** — أي تقرير (خصومات/متابعات): اختيار الموظفين → نطاق "نطاق إداري (المرؤوسون)" → اختر وحدة → القائمة تعرض المرؤوسين مباشرين وغير مباشرين، "إلغاء تحديد الكل" يعمل، سطر "النطاق النشط" يظهر دائماً؛ نطاق شركة بلا موظفين يمنع التوليد.
2. **Follow-ups report** — العمود الجديد "الأدلة المرفقة" يعرض أدلة السجلات نفسها التي تظهر في شاشة التعديل؛ الموضوع/الوصف/الإيجابيات/الملاحظات/السبب الجذري/الإجراء التصحيحي/النتيجة أعمدة منفصلة.
3. **Not-measurable ≠ zero** — شهر بلا سجلات قابلة للقياس: بطاقة "متوسط مدة الحل" تعرض "غير متاح" (وليس 0)، وExcel يطبع "غير متاح".
4. **Print identity** — تقرير موظف واحد → طباعة: رأس الصفحة يعرض اسم الموظف والكود والقسم؛ شريط عنوان المتصفح أثناء المعاينة = "التقرير — الموضوع — الفترة | QNALYS" (اسم ملف PDF مقترح وصفي).
5. **Excel filename** — تصدير Excel: اسم الملف "تقرير … - … - … .xlsx" بالعربية (وليس reportId_timestamp).
6. **Risk Center** — سجل متابعة وحيد مؤهل: السبب يظهر "متابعة داخلية مسجلة — بانتظار التحقق" (الشاشة والطباعة)؛ سجل بلا إسناد يظهر "لا يوجد موظف محدد على السجل".
7. **Technical identifiers** — تقارير KPI: الأعمدة المجمّد/مؤرشف تعرض نعم/لا، إصدار المخطط v{n}، فلتر الحالة بالعربية؛ خصومات: عمود الكابا يعرض شارة/نص "مرتبطة" وليس المعرّف.
8. **Analytics** — تقرير المتابعات: قسم "أولويات تستدعي انتباه الإدارة" يظهر عند وجود متأخرات/أولويات عالية/أنماط متكررة مع عدد السجلات المصدر؛ قسم الإجراءات التصحيحية يظهر فقط عند وجود إجراءات مسجلة.
9. **Eligibility/population** — سلوك المجتمع (المؤرشفون/غير الخاضعين) كما في التسليم السابق، بدون أي تغيير.
10. **Caches** — بعد تعديل تصنيف/أرشفة: التقارير ومركز المخاطر يتحدثان دون إعادة تحميل (من التسليم السابق، لم يُلمس).

## 10. Deployment Status

**Confirmed: no commit, no push, no deployment, no production Firebase configuration or database change, no destructive migration, no data modification of any kind.** All work is uncommitted changes in the working tree, preserving every pre-existing uncommitted change from the prior delivery. Nothing was reset, stashed, or discarded.
