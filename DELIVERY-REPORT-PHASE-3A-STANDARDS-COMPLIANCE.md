# DELIVERY REPORT — QNALYS Phase 3A: Standards & Compliance Foundation

**التاريخ:** 2026-11-29
**الحالة:** مكتمل — محلي غير مُلزَم (No commit / No push / No deploy)
**النطاق:** وحدة موحّدة لمعايير وامتثال ISO 9001 + ISO/IEC 27001 داخل بنية QNALYS القائمة، مع محرك فجوات، مستودع أدلة، خطط تنفيذ، تدقيق داخلي، ولوحات قياس صادقة.

---

## 1. Existing Capabilities Reused (المطلوب §2 — فحص إلزامي قبل التنفيذ)

الفحص تم أولاً ثم بُنيت الوحدة على البنى القائمة **بدون أي محرك موازٍ**:

| القدرة القائمة | إعادة الاستخدام في Phase 3A |
|---|---|
| `src/lib/db.ts` (getAll / getById / createRecordWithId / updateRecord) | طبقة التخزين الوحيدة للوحدة — قراءة كاملة الجداول + فرز/تصفية في الذاكرة (نفس نمط الشبكة المعروف: الاستعلامات المفهرسة تتعطل على هذه الشبكة) |
| `src/lib/verify-permission.ts` (`requireAuth` / `verifyPermission`) | كل مسار API يبدأ بهما؛ صلاحيات Workflow على مستوى **الإجراء** (view/create/update/delete/approve/manage/configure/upload/export) |
| `src/config/permissions.ts` (APP_PAGES + presets) | صفحة جديدة `standards` في مجموعة `quality_ctrl` + منح الأدوار الأربعة |
| `resolveEmployeeScopeFromDb` + `authScopeViewer` | نطاق الموظف لإجراءات التنفيذ (filterActionsByScope) — لا يرى المستخدم إلا إجراءات نطاقه |
| `createSmartNotification` (محرك الإشعارات المركزي `@/lib/rules-engine`) | إشعارات الإسناد وأحداث الدليل (submit/verify/reject) — **لا نظام إشعارات جديد** |
| بنية CAPA القائمة (`capaId` مرجعي) | ربط الإجراءات التصحيحية ونتائج التدقيق بـ CAPA — **لا محرك إجراءات مكرر**؛ الإجراء يُنشأ داخل الوحدة أو يُربط بحالة CAPA موجودة |
| محرك المخاطر القانوني (Risk Engine) | لا يُعاد حساب أي درجة مخاطرة؛ الوحدة تُصنّف `riskLevel` للتقييم فقط كحقل وصفي، والمركز الخطري يبقى المصدر الوحيد |
| نظام المرفقات/المستندات القائم | الدليل يخزّن `documentRef` (مرجع) فقط — لا Base64 ولا依赖 تخزين جديد |
| `SIDEBAR_ICON_MAP` + PageRouter | ظهور الصفحة في الشريط الجانبي بأيقونة `Scale` عبر تسجيل APP_PAGES |

**القرار المعماري الجوهري:** الفصل بين «إكمال العمل» و«إثبات الامتثال» — إكمال مهمة/إجراء ≠ امتثال، ودليل مُقدَّم ≠ دليل مُتحقَّق منه، وغياب البيانات ≠ امتثال.

---

## 2. Architecture & Data Model

### 2.1 الجداول (Firebase RTDB — 7 مسارات جديدة، إضافية فقط، لا تعديل على بيانات قائمة)

| المسار | المحتوى |
|---|---|
| `standards` | سجل المعيار: code/name/version/issuer/status + `license{contentBasis, attribution, restrictions}` + `versionHistory[]` |
| `standardRequirements` | هرمية المتطلبات: clauseCode/reqIdentifier/level/summary/intent/expectedControls/evidenceExamples/implementationGuidance/annexGroup |
| `complianceAssessments` | تقييم فجوات: scope{type,refId,label}/owner/reviewers/status (draft→in_review→approved) |
| `requirementAssessments` | سطر لكل متطلب: `requirementSnapshot{reqIdentifier,title,clauseCode,version}` + result/evidenceIds/gaps/riskLevel/approvalHistory/history |
| `complianceEvidence` | الأدلة: دورة 7 حالات + documentRef/expiryDate/version/supersededById |
| `complianceActions` | إجراءات خطة التنفيذ: 7 حالات + assignedTo/dueDate/capaId/completionEvidenceIds |
| `complianceAudits` | تدقيق داخلي: findings[] (type/status/capaId/severity) + checklist/conclusions |

### 2.2 اللقطات التاريخية (Historical Integrity)
عند إنشاء التقييم تُستنسخ المتطلبات إلى `requirementSnapshot` (المعرّف + العنوان + البند + نسخة المعيار). تعديل المعيار لاحقاً لا يعيد كتابة تقييمات سابقة — التقييم يوثّق «ما كان يُقاس» وقت التقييم. كل تغيير حالة يضيف سجل `history` (حد 200 مدخل) و`approvalHistory` لقرارات الاعتماد.

### 2.3 حقوق النشر (Copyright-safe)
- كل معيار مُصدَّر مع `license.contentBasis: 'original_summary'` و`attribution` و`restrictions: 'لا يجوز إعادة نشر النص الرسمي...'`.
- معرّفات البنود (4.1، A.5...) هوية عامة تُستخدم للتنقل والمرجعية فقط.
- المحتوى (summary/intent/expectedControls/guidance) **أداء أصلي من QNALYS** بلغة عربية مبسطة — لا نسخ من نص ISO الرسمي، ولا إعادة صياغة قريبة منه.
- واجهة المستخدم تعرض إخلاء مسؤولية أساس المحتوى لكل متطلب.

---

## 3. Standards Mapping Coverage (الخريطة الأولية)

| المعيار | التغطية المُصدَّرة | العدد |
|---|---|---|
| ISO 9001:2015 | البنود 4–10 (عائلات البنود الرئيسية): 4.1–4.4, 5.1–5.3, 6.1–6.3, 7.1–7.5, 8.1–8.7, 9.1–9.3, 10.2–10.3 | **27 متطلب** |
| ISO/IEC 27001 | البنود الرئيسية 4–10 (10 مداخل) + مجموعات Annex A الأربع: A.5 Organizational / A.6 People / A.7 Physical / A.8 Technological | **14 مدخل** |

البذر إضافي فقط (idempotent — `ensureStandardsSeed` لا يكرر ولا يعدل ما موجود)، وكل متطلب يحمل: ملخص أصلي، غرض، ضوابط متوقعة، أمثلة أدلة، إرشاد تنفيذ، ومجموعة Annex A إن وجدت. SoA (Statement of Applicability) مدعوم عبر `NOT_APPLICABLE` بمبرر موثق + اعتماد صلاحية، وعبر scope/annexGroup على مستوى المتطلب.

---

## 4. API Routes (كلها server-side authorized — إخفاء الواجهة ليس تصريحاً)

| المسار | الطرق | تفويض الإجراء |
|---|---|---|
| `GET/POST /api/standards` | قائمة + بذر أول قراءة / إنشاء معيار | view / manage |
| `GET /api/standards/requirements` | هرمية المتطلبات (فلتر standardId، فرز رقمي للبنود) | view |
| `GET/POST /api/standards/assessments` | قائمة / إنشاء + استنساخ اللقطات | view / create |
| `GET/PUT /api/standards/assessments/[id]` | تفصيل + صفوف / `op: assess \| endorse \| approve_na` + meta (draft→in_review→approved) | view / update + approve للمراجعة والاعتماد |
| `GET/POST /api/standards/evidence` | قائمة بفلاتر / إنشاء (DRAFT أو SUBMITTED إذا أُلحق بتقييم) | view / upload |
| `GET/PUT /api/standards/evidence/[id]` | تفصيل / انتقالات الحالة | submit→upload, verify/reject/expire/supersede→**approve**, start_review/back_to_draft→update |
| `GET/POST /api/standards/actions` | قائمة مُفلترة بنطاق الموظف / إنشاء (assignedTo يجب أن يكون داخل نطاق المنادي → 403) | view / create |
| `GET/PUT /api/standards/actions/[id]` | تفصيل / انتقالات + ربط CAPA + أدلة إتمام | update / VERIFIED→**approve** |
| `GET/POST /api/standards/audits` | قائمة / إنشاء | view / create |
| `GET/PUT /api/standards/audits/[id]` | تفصيل / `op: add_finding \| finding_transition` + meta | view / manage |
| `GET /api/standards/dashboard` | لوحة القياس المنفصلة (?assessmentId=) | view |

---

## 5. The Gap-Assessment Engine (قواعد لا يمكن التحايل عليها)

**حالات المتطلب:** `COMPLIANT / PARTIALLY_COMPLIANT / NON_COMPLIANT / NOT_ASSESSED / NOT_APPLICABLE / PENDING_VERIFICATION`

1. **COMPLIANT يتطلب:** دليل واحد على الأقل بحالة `VERIFIED` وغير منتهي الصلاحية من بين `evidenceIds` المُقدَّمة + شرح ≥ 10 أحرف + **اعتماد مراجع منفصل**. بدون ذلك: المحاولة بلا دليل → **رفض 409** (`COMPLIANT_REQUIRES_VERIFIED_EVIDENCE`)؛ دليل غير متحقَّق → لا يُحتسب. المُقيِّم وحده لا يستطيع منح COMPLIANT — النتيجة تهبط `PENDING_VERIFICATION` حتى يُدلك صاحب صلاحية approve.
2. **NOT_APPLICABLE يتطلب:** مبرراً موثقاً ≥ 10 أحرف + اعتماد صلاحية approve (`approve_na`) — قرار SoA مُسند لا اجتهاد فردي.
3. **الدليل بعد الاعتماد:** انتهاء/رفض/استبدال الدليل **يُخفض تلقائياً** كل نتيجة COMPLIANT معتمدة عليه إلى `PENDING_VERIFICATION` مع سجل تاريخي — لا امتثال صامت بعد فقدان الدليل.
4. الدليل المنتهي صلاحياً وقت التقييم يُرفض بجدارة الصلاحية حتى لو كان VERIFIED.

---

## 6. Evidence Lifecycle (التحقق منفصل عن التقديم)

```
DRAFT → SUBMITTED → UNDER_REVIEW → VERIFIED → EXPIRED/SUPERSEDED
                    ↘ REJECTED → DRAFT/SUPERSEDED
```
- خريطة انتقالات صارمة (`EVIDENCE_TRANSITIONS`) — أي قفز غير قانوني → 409.
- كل انتقال يسجل actor/time/comment في history، ويطلق إشعاراً مركزياً عبر `createSmartNotification` (تقديم → للمراجع، تحقق/رفض → للمُقدِّم).
- الإصدار: `version` + `supersededById` — الاستبدال لا يحذف السجل القديم (لا حذف تاريخي إطلاقاً).
- صلاحية «التحقق» هي `approve` — مستقلة تماماً عن صلاحية «التقديم» (`upload`).

## 7. Implementation Roadmap (إعادة استخدام CAPA — لا محرك مكرر)

**حالات الإجراء:** `NOT_STARTED → PLANNED/IN_PROGRESS → BLOCKED/SUBMITTED_FOR_REVIEW → VERIFIED/CANCELLED`
- الإسناد خارج نطاق المنادي → **403** (نطاق الموظف من المحرك القانوني للنطاقات).
- `VERIFIED` يتطلب صلاحية approve + ربط `capaId` بحالة CAPA قائمة أو إنشاء إجراء مصحح عبر وحدة CAPA القائمة — الوحدة لا تُعيد بناء دورة تصحيح.
- أدلة إتمام الإجراء تُخزَّن كمراجع لدليل الوحدة نفسها.

## 8. Internal Audits (حالات منفصلة صراحة)

- النتيجة `finding` (nonconformity/observation/ofi) تمر: `open → corrective_action → verified → closed`.
- `verified` **لا يتم إلا بربط CAPA** («التحقق من الفعالية يتطلب إجراء تصحيحياً مرتبطاً») — الفحص ≠ عدم المطابقة ≠ الإجراء التصحيحي ≠ التحقق من الفعالية، كلٌّ بحالته وسجله.

## 9. Dashboard (مقاييس منفصلة بأساس معلن — لا نسبة «شهادة»)

`buildDashboard` يُصدِّر أربع مجموعات مستقلة، كل مجموعة بأساس حسابها:
1. **requirements** — total/compliant/pendingVerification/notAssessed/... (أساس: نتائج تقييم المتطلبات المعتمدة)
2. **implementation** — تقدم إجراءات خطة التنفيذ (أساس منفصل، مع إخلاء «إكمال خطة التنفيذ لا يعني امتثال المتطلب»)
3. **evidence** — عدادات دورة حياة الأدلة
4. **audits** — نتائج التدقيق وحالاتها

مرفوقة بإخلاءات صريحة، منها: **«لا تعني أي نسبة هنا حصول المنظمة على شهادة أو اعتماد رسمي»** — لا توجد نسبة موحّدة تُوحي بالاعتماد.

---

## 10. UI — `StandardsPage` (عربي أولاً، RTL)

`src/components/pages/standards/StandardsPage.tsx` (~1,044 سطر) — مساحة عمل بأقسام تنقلية:
- **لوحة القياس** — المقاييس المنفصلة + الإخلاءات.
- **المكتبة** — مستكشف هرمية البنود (RequirementTree) مع إخلاء أساس المحتوى لكل متطلب.
- **التقييمات** — محرر التقييم (النتيجة/الشرح/الأدلة/الفجوات/مستوى الخطورة)؛ من بدون approve يرى إشعار «ستهبط النتيجة PENDING_VERIFICATION».
- **الأدلة** — أزرار دورة الحياة تُعرض حسب الحالة والصلاحية (أزرار VERIFIED معطلة بلا approve).
- **خطة التنفيذ** — الإجراءات ضمن نطاق المستخدم + الانتقالات + ربط CAPA.
- **التدقيق الداخلي** — البرامج والنتائج ودورة حياتها.

حرس صلاحية بالصفحة (view)، وكل أزرار التغيير مقيدة بالإجراء الفعلي — التقييم النهائي يتم على الخادم. اللاحقة مسجلة في `page.tsx` (case `standards`) و`PageId` في `types/index.ts`.

---

## 11. Permissions & Security

### المنح حسب الدور (src/config/permissions.ts)
| الدور | الصلاحية |
|---|---|
| user | `standards: 'read'` |
| manager | edit + `{ approve, export }` — مراجعة واعتماد بدون إدارة مكتبة |
| quality | edit + كل الإجراءات (`create, update, delete, approve, manage, configure, upload, export`) — مالك العملية |
| hr | `standards: 'read'` |

### فرض الخادم (مطبَّق في كل مسار)
- `requireAuth` أولاً (401)، ثم `verifyPermission(request, 'standards', action)` (403) — الإجراء المطلوب يختلف حسب العملية (upload للأدلة، approve للتحقق والاعتماد، manage للتدقيق والمكتبة).
- نطاق الموظف مفروض على إجراءات التنفيذ (قراءة مُفلترة + إنشاء مرفوض خارج النطاق 403).
- أخطاء القواعد `StandardsRuleError` → 409 مع `errorKey` ورسالة عربية واضحة.
- لا قراءة كاملة للجداول في الواجهة — القوائم تُجلب عبر مسارات مُفلترة.

---

## 12. DB / Index Changes

- **7 مسارات إضافية جديدة** (§2.1) — لا تعديل على أي مسار قائم، ولا كتابة عكسية (backfill) لأي بيانات موجودة، ولا هجرة.
- لا قواعد أمان أو فهارس جديدة نُشرت (ممنوع بموجب الضوابط) — الوحدة تعمل بنمط القراءة الكاملة + التصفية العينية المعتمد في المشروع على هذه الشبكة.
- **مقترح مستقبلي (لم يُنفذ):** فهارس على `requirementAssessments.assessmentId` و`complianceEvidence.assessmentId` لو انتقل المشروع للاستعلامات المفهرسة.

---

## 13. Tests & Results

### الاختبارات المركزة — `src/lib/standards/__tests__/phase3a.test.ts` (18 اختباراً على المسارات الحقيقية + JWT حقيقية فوق m01 in-memory db)

**النتيجة الفعلية: `ℹ tests 18 / ℹ pass 18 / ℹ fail 0`**

| المجموعة | ما يُثبته |
|---|---|
| Library (4) | البذر الأول يُصدِّر المعيارين بترخيص المحتوى الأصلي؛ البذر idempotent (قراءة ثانية = 2 بالضبط)؛ تغطية بنود ISO9001 4–10 ومجموعات Annex A الأربع؛ لا نص شبه رسمي/كامل (summaries < 400 حرف)؛ إنشاء معيار يتطلب manage (403 للقارئ) |
| ASSESS | البداية NOT_ASSESSED؛ COMPLIANT بلا دليل VERIFIED → **409**؛ بدليل VERIFIED وبدون مراجع → **PENDING_VERIFICATION** |
| REVIEW | المُقيِّم لا يستطيع الاعتماد (403)؛ اعتماد المراجع يكمل COMPLIANT + approvalHistory مسجل |
| EVIDENCE | دليل صالح VERIFIED + اعتماد → COMPLIANT؛ COMPLIANT على دليل منتهي → **409** (البوابة الصلاحية)؛ **انتهاء الدليل يخفض COMPLIANT المعتمد إلى PENDING_VERIFICATION تلقائياً** |
| ACTIONS | إسناد خارج نطاق → **403**؛ NOT_STARTED→BLOCKED → **409**؛ الانتقالات النظامية تعمل؛ ربط capaId يُحفظ؛ VERIFIED بلا approve → **403** |
| AUDITS | إضافة نتيجة؛ verified بلا CAPA → **409**؛ ربط CAPA → verified → closed |
| DASHBOARD | استنساخ الهيركة (total ≥ 10)؛ compliant=1 بعد الاعتماد؛ البنود غير المقيّمة = total−1؛ أساس منفصل + إخلاءات ≥ 2 + إخلاء «لا شهادة/اعتماد» |
| SECURITY | بلا توثيق → **401**؛ صفحة أخرى بلا صلاحية standards → **403** |
| Static contracts (5) | ترخيص المحتوى في المصدر؛ لا إعادة تنفيذ لمحرك المخاطر + استخدام الإشعارات المركزية؛ إخلاءات اللوحة في المصدر؛ خفض الدليل عند انتهائه؛ حالات التدقيق الأربع منفصلة |

### Full suite vs baseline (`npm test` — تشغيل كامل فعلي)

| المجموعة | Baseline (قبل المهمة) | الفعلي الآن | الفرق |
|---|---|---|---|
| CJS (`*.test.ts`) | 3,680 tests / 3,673 pass / **7 fail** | **3,698 / 3,691 / 7** | +18 اختباراً (اختبارات المعايير الـ 18 — 16 سلوكية + عقدان ثابتان لسلامة الكتابة على RTDB — كلها ناجحة)، نفس الـ 7 إخفاقات المعروفة |
| MTS (`*.test.mts`) | 119 / 117 / **2 fail** | **119 / 117 / 2** | بدون تغيير |

**الـ 9 إخفاقات كلها سابقة ومعروفة في baseline وفي ملفات لم تُمس بهذه المهمة** (تأكيد بـ `git status`): highlight-integration (global-search — عقد ثابت على EmployeesPage) + 4 UI-regression للأدلة + 2 evidence-items (traversal/provenance) في CJS؛ download-opt (stats contract) + find-user-by-email في MTS. لا إخفاق جديد ولا إخفاق في أي مسار من مسارات المعايير.

---

### إصلاحات تشغيلية بعد أول استخدام حقيقي (Runtime Fixes — Firebase RTDB مقابل بيئة الاختبار)

أول تجربة فعلية في المتصفح كشفستين فجوتين لم تكشفهما بيئة الاختبار (in-memory stub متسامح):

1. **500 على انتقالات الحالة** (`PUT /api/standards/actions/[id]` ومثيلاته): `pushHistory` كان يضمّن `note: undefined` عندما لا تُرسل ملاحظة — **Firebase RTDB يرفض أي `undefined` في شجرة الكتابة**، فأفشل `updateRecord` بكامل العملية. الإصلاح: `pushHistory` يحذف المفتاح عند غياب الملاحظة + مساعد `stripUndefined` يعمَّق ويُطبَّق على **كل حدث كتابة في مسارات الوحدة التسعة** (إنشاء/تحديث) — عقد ثابت في الاختبارات يمنع أي مسار مستقبلي دون ذلك.
2. **انهيار واجهة `row.evidenceIds.length`**: RTDB يسقط مفاتيح المصفوفات الفارغة (`evidenceIds: []` عند إنشاء الصفوف) فتعود `undefined` من القراءة. الإصلاح على الخادم: `normalizeRequirementRow`/`normalizeAudit` تُرجع المصفوفات دائماً كمصفوفات في GET (تفاصيل التقييم + قوائم التدقيق + استجابات assess/endorse/approve_na)؛ وحرس دفاعي موازٍ في الواجهة على الحقول المصفوفية نفسها.
3. نظافة إضافية: `...(row.history ?? [])` في حلقة خفض الامتثال (كانت ستكلف TypeError على سجل بلا تاريخ)، إصلاح `to` في سجل إنشاء الدليل ليعكس الحالة الفعلية (SUBMITTED عند الارتباط بتقييم)، و`.catch` على الإشعارات fire-and-forget حتى لا تترك unhandled rejection.

**الدرس الموثق:** أي مسار جديد في هذه الوحدة يجب أن يمر كتاباته عبر `stripUndefined` ويُخرج مصفوفاته عبر normalizers — الاختبارات المركزة تفرض ذلك الآن بعقدين ثابتين.

## 14. TS / ESLint / Build

| الفحص | النتيجة الفعلية |
|---|---|
| `npx tsc --noEmit` | **نظيف — 0 أخطاء** (بعد إصلاح 4 أخطاء في ملف الاختبار: RouteCtx على GET، إزالة import ميت، استيراد النوع ComplianceAssessment) |
| `npx eslint` على src/lib/standards + src/app/api/standards + src/components/pages/standards | **نظيف — 0 تحذيرات/أخطاء** |
| Build/تشغيل | خادم التطوير يعمل كما هو (لم يُوقف — التزاماً بالضوابط)؛ HMR استوعب الملفات الجديدة؛ **لم يُنفذ production build** حتى لا يتعارض مع خادم التطوير الجاري (لا يُدّعى غير ما نُفذ) |

## 15. Performance

- قراءة كاملة للجداول الجديدة + فرز/تصفية في الذاكرة — نفس النمط المعتمد للمشروع (الاستعلامات المفهرسة تتعطل على هذه الشبكة)؛ الجداول الجديدة تبدأ صغيرة (بذر ~41 متطلب).
- البذر يحدث مرة واحدة على أول قراءة (idempotent) — لا تكلفة متكررة.
- الواجهة تجلب أقساماً منفصلة بـ React Query (المكتبة/التقييمات/الأدلة/الإجراءات/اللوحة) — لا تجميع كامل في الطلب الأول.
- history مُقيّد بـ 200 مدخل لكل سجل — لا نمو غير محدود.

## 16. Limitations (حدود صريحة — لا ادعاءات)

1. التغطية الأولية «عائلات البنود» 4–10؛ التفريع إلى sub-clauses أدق (مثل 8.5.1.x) يُضاف عبر بذر إضافي دون تعديل بنية.
2. Annex A مُصدَّر على مستوى المجموعات الأربع (A.5–A.8) — التفصيل إلى الضوابط الـ 93 إضافة محتوى لاحقة بنفس البنية.
3. الأدلة مراجع مستندات (`documentRef`) — الربط بواجهة رفع المرفقات القائمة يتم عبر المرجع؛ لا رفع ملفات جديد داخل الوحدة.
4. ذكاء اصطناعي استشاري: **لم يُنفذ** في هذه المرحلة (اختياري بالمواصفة) — البنية (intent/expectedControls/guidance لكل متطلب) جاهزة كمدخل له لاحقاً، advisory-only.
5. إشعارات الأحداث تُطلق fire-and-forget من المسارات؛ لا جدولة لتنبيهات انتهاء صلاحية الدليل (مقترح: ربطها بجامع التنبيهات القائم لاحقاً).
6. لم تُجرَ جولة قبول متصفح يدوية — خطواتها موثقة أدناه (§18) ولا تُدّعى نتائجها.

## 17. Safeguards Compliance (الضوابط)

- ✅ لا reset/stash — شجرة العمل intact؛ التعديلات الثلاثة على ملفات قائمة إضافية جراحية (+14 سطراً إجمالاً: page.tsx +2، permissions.ts +11، types/index.ts سطر PageId).
- ✅ لا حذف سجلات تاريخية — البذر إضافي فقط؛ الاستبدال بإشارة `supersededById`؛ history مُلحق لا يُستبدل.
- ✅ لا مساس بـ KPI snapshots أو محركي KPI/Risk — static contract اختبار يمنع إعادة التنفيذ.
- ✅ لا commit / push / deploy / هجرات / نشر قواعد أو فهارس.
- ✅ لا خدمات مدفوعة ولا اعتماديات جديدة (package.json لم يُمس).
- ✅ لا قراءة كاملة للجداول في العميل؛ التفويض server-side في كل مسار.

## 18. Manual Browser Acceptance Steps (غير منفذة — خطوات للمُراجع)

1. سجل دخول بحساب بصفحة `المعايير والامتثال` (quality) → الشريط الجانبي: أيقونة `Scale` في مجموعة ضبط الجودة.
2. **المكتبة:** افتح ISO 9001 → استعرض البنود 4–10 → تأكد من إخلاء أساس المحتوى وعدم ظهور نص ISO رسمي.
3. **التقييمات:** أنشئ تقييماً للمنظمة كلها → تحقق من استنساخ ~27 سطراً بحالة NOT_ASSESSED.
4. **الأدلة:** أضف دليلاً (submit → start_review → verify بحساب يملك approve) → قيّم COMPLIANT بدليل → تأكد أنه هبط PENDING_VERIFICATION → اعتمده بمراجع → COMPLIANT.
5. **الاختبار السلبي الحاسم:** أخلِ صلاحية الدليل (expire) → أعد فتح اللوحة → النتيجة عادت PENDING_VERIFICATION (لا امتثال صامت).
6. **خطة التنفيذ:** بحساب نطاقه محدود — حاول إسناد إجراء لموظف خارج نطاقك → رسالة رفض 403.
7. **التدقيق:** أضف nonconformity → حاول verified بلا CAPA → رفض؛ اربط CAPA → verified → closed.
8. **اللوحة:** تأكد من ظهور المجموعات الأربع منفصلة + الإخلاءات، وبأن لا نسبة موحّدة تُوحي بشهادة.
9. **الصلاحيات:** بحساب user (read) — تأكد من عدم ظهور أزرار التغيير، وأن محاولات API المباشرة تُرجع 403.

---

## الخلاصة

المرحلة 3A مُسلَّمة كأساس كامل: مكتبة معايير آمنة حقوقياً، محرك فجوات بقواعد «لا امتثال بلا دليل متحقَّق + اعتماد منفصل»، دورة أدلة صارمة مع خفض تلقائي للامتثال عند فقدان الدليل، خطة تنفيذ تعيد استخدام CAPA والنطاقات، تدقيق داخلي بحالات منفصلة، ولوحة قياس صادقة بإخلاءات معلنة — كلها ضمن بنية QNALYS القائمة، محلية وغير مُلزَمة، وبطبقة اختبارات فعلية 16/16 تحرس قواعد العمل.
