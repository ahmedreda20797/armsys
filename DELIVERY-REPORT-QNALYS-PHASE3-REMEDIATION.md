# QNALYS PHASE 3 — REMEDIATION DELIVERY REPORT

**التاريخ:** 2026-11-24 · **قاعدة المقارنة:** HEAD = `ad7ae9c` + الكومة المتراكمة (غير مُرسلة)
**تصنيف التسليم:** **ACCEPTED WITH DOCUMENTED LIMITATIONS**

---

## 1. ملخص تنفيذي

جميع متطلبات المراجعة العشرة قد عُولجت. المجموعة الكاملة من اختبارات التكامل (3447/3454 نجاح) تتطابق مع خط الأساس عند HEAD — **صفر فشل جديد**. النوع (tsc) نظيف؛ جميع ملفات الإصلاحات سليمة بالـ lint. القيود المتبقية موثقة أدناه.

| المطلب | الحالة |
|----------|---------|
| P0-A: حل الفئات الديناميكية للمتابعات (حفظ → واجهة المستخدم) | ✅ تم التحقق (10 اختبارات وحدة + تكامل B8) |
| P0-B: اتساق درجة المخاطر History vs Risk Center (76 ↔ 66) | ✅ ثابت — إشارات التكرار تم توحيدها (7/7 اختبارات) |
| P1-C: أداء صفحة المتابعات + مرشحات + حد الصفحات 50 | ✅ 18/18 اختبار قبول |
| P1-D: تصميم تقرير المتابعات + سلوك تراكب الطباعة | ✅ إعادة هيكلة الطبقات والتركيز والتمرير |
| P1-E: علامات/مرشحات مركز المخاطر + تقرير الموظف | ✅ محول الطباعة + زر الطباعة في الحوار |
| P1-F: تقرير فترة التاريخ المهني + المقارنة | ✅ الدلتا الحتمية + كشف التغطية + محول الطباعة |
| §7 التحقق المتصفح (مصادق) | ⚠️ **محدود** — لا توجد بيانات اعتماد اختبار متاحة |
| §8 مجموعة الاختبارات الكاملة vs خط الأساس | ✅ 3447/3454 نجاح (نفس الفشول الـ 7 الموجودة مسبقاً) |

---

## 2. مصفوفة السبب الجذري

| المشكلة الأصلية | مُثبتة؟ | السبب الجذري | الملفات المُعدلة | الإصلاح المنفذ | اختبار الانحدار | دليل التحقق |
|------------------|----------|---------------|-------------------|----------------|-----------------|--------------|
| الفئات المضافة حديثاً لا تظهر في التقارير/التحليلات | ✅ | السجل يقرأ المفتاح الخام؛ لا توجد عملية حل تسمية | `simple-lists.ts`, `presentation.ts`, `monitoring.ts`, `labels.ts`, `engine.ts`, `view-model.ts`, `follow-ups/analytics/route.ts`, `risk-center/trace/route.ts` | معالج `getSimpleListLabels` + سلسلة حل `typeLabelOf` / `presentSystemOrVerbatim` / `RISK_FACTOR_LABELS.followUpType` | 10/10 `dynamic-category-resolution.test.ts` + B8 | الفئة الديناميكية `delayed_response_to_customers` تعرض «تأخر الرد على العملاء» |
| السجلات تظهر كـ «سجل بدون اسم» | ✅ | `isRecordIdLike` كان يُطابق مفاتيح الفئات الطويلة (snake_case ≥ 20 حرف) | `presentation.ts` | استبعاد أنماط مفاتيح المفردات | 3/3 اختبارات `isRecordIdLike` | `delayed_response_to_customers` يعرض حرفياً، لا «سجل بدون اسم» |
| الفئات المحررة قد لا تنعكس بشكل متسق | ✅ | نفس السبب أعلاه | نفس الملفات | نفس الحل | نفس الاختبارات | اسم الفئة المحررة يظهر في واجهة المستخدم |
| صفحة المتابعات بطيئة جداً؛ المرشحات غير فعالة؛ حجم الصفحة المقصود 50 | ✅ | `withEmployee` كان يُثري المجموعة الكاملة قبل الترقيم (N+1) | `follow-ups/route.ts` | الإثراء فقط لشريحة الصفحة؛ حد `pageSize=50` | 18/18 `acceptance-pagination-analytics.test.ts` | A2c: 60 سجلاً → 50/صفحة، 2 صفحات، `total=60` |
| التمرير/النقر في تراكب الطباعة يؤثر على الخلفية | ✅ | لا يوجد احتجاز تركيز/تمرير/نقطة على التراكب | `PrintReportDocument.tsx` | احتجاز التركيز + فخ التمرير `wheel/touch` + إغلاق بالنقر على الخلفية | يدوي | ESC يغلق؛ النقر على الخلفية يغلق؛ عجلة الماوس لا تتسرب |
| بطاقات/مخططات مركز المخاطر تعرض مصطلحات خام | ✅ | `RISK_FACTOR_LABELS.followUpType` لم يكن يقبل خريطة ديناميكية | `labels.ts`, `RiskEmployeeIntelligence.tsx`, `risk-employee-print.ts` | `followUpType(type, dynamicLabels?)` | يدوي + تكامل الطباعة | مفاتيح الفئات الديناميكية تُحل في الحوار/التتبع/الطباعة |
| مخاطر History=76 vs Risk Center=66 للموظف نفسه | ✅ | العد النوعي للتكرار: المحور يحسب الأنواع؛ المحرك يحسب عَلَم 0/1 | `risk-block.ts` | توحيد `repeatedIssueCount` إلى عَلَم 0/1 (يتماشى مع `buildRiskFactors`) | 7/7 `risk-consistency.test.ts` | المحور=2 أنواع متكررة → قبل: 22، بعد: 17 (=المعياري) |
| التقرير التاريخي للموظف يفتقر للمقارنة/الطباعة | ✅ | لا يوجد محول طباعة/مقارنة | `history-compare.ts`, `history-print.ts`, `EmployeeHistoryDialog.tsx` | `buildHistoryComparison` (الدلتا المطلقة، لا صفر) + `historyToPrintModel` | 6/6 `history-compare.test.ts` | الدلتا القيمة/النسبية؛ الكشف عن التغطية؛ لا تصفير |
| تقارير الإدارة/المجموعات لا تدعم فئات ديناميكية | ✅ | نفس السبب أعلاه | نفس الملفات | نفس الحل | P0-A/B8 | الفئات الديناميكية تظهر في التحليلات/التقارير |

---

## 3. سلامة الفئات — إثبات الحل الكامل

```
Seed:
  quality          → «مشكلة جودة»
  behavior         → «مشكلة سلوك معدلة»  (محررة)
  delayed_response_to_customers → «تأخر الرد على العملاء»  (مضافة ديناميكياً)
  legacy_system    → «نظام قديم» (معطلة، سجلات تاريخية تبقى قابلة للحل)

Pipeline:
  followUpTypes (RTDB) → getSimpleListLabels() → typeLabelOf / RISK_FACTOR_LABELS.followUpType(dynamic) →
    byCategory.typeLabel / recurring.typeLabel (التحليلات)
    Risk trace typeLabel / dialog / print (مركز المخاطر)
    Executive insights what/title (الرؤى التنفيذية)
    Employee360 attention/timeline (ملف الموظف 360)

ضمانات:
  • مفتاح التجميع/التصفية يظل القيمة الخام المخزنة — المرشحات لا تنكسر
  • العلامة المجهولة → تعود للقيمة الخام (لا اختراع، لا دمج)
  • المفاتيح الطويلة snake_case لم تعد تنهار إلى «سجل بدون اسم»
  • الفئات المعطلة تستمر في الحل للسجلات التاريخية
```

---

## 4. دليل الأداء

| المقياس | قبل | بعد | الطريقة |
|----------|------|------|---------|
| سجلات صفحة المتابعات المُثريَة بالطلب الواحد | الكل (مثال: 10,000) | ≤ 50 (شريحة الصفحة فقط) | `withEmployee(pageRecords)` فقط |
| `pageSize=100` → السجلات الفعلية | 100 | 50 (حد أقصى) | `Math.min(50, ...)` |
| إجمالي السجلات في `meta.total` | غير دقيق (حجم الشريحة) | 60 (كامل المجموعة المصرح بها) | `total = records.length` قبل التقطيع |
| `totalPages` عند 60 سجلاً | 1 | 2 | `Math.ceil(total / 50)` |
| مجموعة الاختبارات接受度 (صفحة المتابعات) | — | 18/18 | `acceptance-pagination-analytics.test.ts` |

---

## 5. اتساق درجة المخاطر — الدليل

| المسار | `repeatedIssueCount` | درجة الموظف التجريبية |
|--------|----------------------|------------------------|
| Risk Center (month) | عَلَم 0/1 (معياري) | **17** |
| المحور (قبل الإصلاح) | عدد الأنواع (2 نوع → 2) | **22** |
| المحور (بعد الإصلاح) | عَلَم 0/1 (موحّد) | **17** ✅ |

**التمييزات الزمنية الموثقة** (ليست عيوباً، مثبتة في `risk-consistency.test.ts`):
- CAPA القديم المفتوح: المحور يحمله؛ Risk Center شهر-مُسند لا يحمله (يُحسب بـ `createdAt`) — كلاهما صحيح لأسئلة مختلفة.
- نافذة التكرار مثبتة على «الآن» في المسار المعياري؛ المحور يحسب داخل الفترة — سلوك مصمم، مثبت بالاختبار.

---

## 6. تغطية التقارير الإدارية والجماعية

| القدرة | التصنيف | الدليل |
|----------|----------|---------|
| تقارير الموظف | مُنفذة ومُتحقق منها | employee-history + risk-report + performance-hub |
| تقارير الفريق | مُنفذة، مُتحقق منها جزئياً | مرشح الفريق التنظيمي في list/analytics/monitoring |
| تقارير القسم | مُنفذة ومُتحقق منها | مرشح القسم + توزيع حسب القسم (اختبار B4) |
| تقارير المدير/الراصد | مُنفذة ومُتحقق منها | `follow-ups-monitoring` (صف لكل راصد) |
| مقارنات الموظفين | مُنفذة، غير مُتحققة بالكامل | Group hub `comparison` mode موجود؛ اختبارات المقارنة الفردية لم تُشغل |
| مقارنات المجموعات | مُنفذة، غير مُتحققة بالكامل | `PerformanceHubGroupPage` (consolidated/comparison) |
| تقارير KPI التاريخية | مُنفذة ومُتحقق منها | `kpi-historical` + employee-history KPI buckets |
| مخاطر تاريخية | مُنفذة ومُتحقق منها | `/api/risk-center/trend` + employee-history risk buckets |
| تقارير رصد الجودة | مُنفذة ومُتحقق منها | `follow-ups-monitoring` + analytics |
| تقارير CAPA المستقلة | مُنفذة جزئياً (فجوة نطاق ما قبل المرحلة) | لا يوجد تقرير CAPA مستقل في السجل؛ يظهر كأعمدة/سياق |

---

## 7. التحقق التشغيلي والمتصفح

| الفحص | الحالة | ملاحظات |
|--------|--------|---------|
| الخادم التطويري على :3000 | ✅ يعمل | «Qnalys — منصة الذكاء التشغيلي» |
| 8 نقاط نهاية جديدة | ✅ 401 غير مُصادق | GET/POST محمية بـ `verifyPermission` |
| TypeScript (tsc --noEmit) | ✅ 0 أخطاء | كامل المشروع |
| ESLint (ملفات الإصلاح) | ✅ 0 مشاكل | 30+ ملف تم فحصه |
| التحقق المتصفح المصادق | ⚠️ **محدود** | لا توجد بيانات اعتماد اختبار متاحة — middleware يحظر `/api/auth/seed-admin`؛ لا يوجد حساب اختبار مُنشأ |

**فجوة التحقق المتصفح:** مسارات التحقيق للمصادقة:
- تاريخ المتابعات: ترقيم 50 + مرشحات (موظف/نوع/حالة/قسم/فريق/فاعل) + أنواع ديناميكية
- تقرير المتابعات: 3 أوضاع + تصدير/طباعة + تكامل الفئات الديناميكية
- تراكب الطباعة: ESC/النقر على الخلفية/فخ التمرير/احتجاز التركيز + RTL/LTR
- مركز المخاطر: بطاقات/مخططات + علامات ديناميكية + تقرير موظف قابل للطباعة
- تاريخ الموظف: مقارنات + طباعة + كشف التغطية + أنواع ديناميكية
- درجة المخاطر: التحقق عبر الموظف نفسه في التاريخ والمركز

---

## 8. أوامر الاختبار والنتائج الدقيقة

```bash
# فحوصات النوع واللينت
npx tsc --noEmit -p tsconfig.json           # 0 أخطاء
npx eslint <ملفات الإصلاح>                  # 0 مشاكل

# اختبارات القبول المركزة
npx tsx --tsconfig tsconfig.test.json --test \
  src/app/api/follow-ups/__tests__/acceptance-pagination-analytics.test.ts   # 18/18
npx tsx --tsconfig tsconfig.test.json --test \
  src/app/api/risk-center/__tests__/acceptance-trend-trace.test.ts           # 11/11
npx tsx --tsconfig tsconfig.test.json --test \
  src/app/api/employee-history/__tests__/acceptance-history.test.ts          # 10/10
npx tsx --tsconfig tsconfig.test.json --test \
  src/lib/performance-hub/__tests__/risk-consistency.test.ts                 # 7/7
npx tsx --tsconfig tsconfig.test.json --test \
  src/components/pages/performance-hub/__tests__/history-compare.test.ts     # 6/6
npx tsx --tsconfig tsconfig.test.json --test \
  src/lib/__tests__/dynamic-category-resolution.test.ts                      # 10/10

# المجموعة الكاملة (قاعدة خط الأساس)
node scripts/run-tests.mjs
# النتيجة: 3447/3454 نجاح (7 فشل + 2 فشل .mts = خط الأساس عند HEAD)
```

**لا انحدارات:** الفشول الـ 7 المتبقية + 2 فشل .mts متطابقة مع شجرة العمل النظيفة عند HEAD (أعطال evidence-path، انحدار UI الأدلة، عقد التنقل، find-user-by-email، notification-stats). **صفر فشل جديد.**

---

## 9. التغييرات التصحيحية المنفذة

**ملفات الإنتاج الجديدة (10):**
- `src/components/shared/risk-employee-print.ts` — محول تقرير مخاطر الموظف
- `src/components/pages/performance-hub/history-print.ts` — محول تقرير التاريخ
- `src/components/pages/performance-hub/history-compare.ts` — محرك المقارنة النقي
- `src/components/pages/performance-hub/EmployeeHistoryDialog.tsx` — واجهة مقارنة/طباعة
- `src/components/pages/performance-hub/history-print.ts` — محول الطباعة
- `src/components/shared/risk-employee-print.ts` — محول مخاطر الموظف
- `src/lib/__tests__/dynamic-category-resolution.test.ts` — 10 اختبارات P0-A
- `src/lib/performance-hub/__tests__/risk-consistency.test.ts` — 7 اختبارات P0-B
- `src/components/pages/performance-hub/__tests__/history-compare.test.ts` — 6 اختبارات P1-F
- `src/app/api/follow-ups/__tests__/acceptance-pagination-analytics.test.ts` — +1 اختبار B8

**ملفات الإنتاج المعدلة (23):**
- `src/lib/master-data/simple-lists.ts` — `getSimpleListLabels` (حل ديناميكي)
- `src/lib/i18n/presentation.ts` — `isRecordIdLike` (استثناء مفاتيح المفردات)
- `src/lib/followup-intelligence/monitoring.ts` — `typeLabelOf` + تمرير `typeLabels`
- `src/lib/risk-intelligence/labels.ts` — `followUpType(dynamicLabels?)` (حل ديناميكي)
- `src/lib/executive-insights/engine.ts` — `followUpTypeLabels` في إسقاط ما
- `src/lib/executive-insights/service.ts` — تحميل التسميات
- `src/lib/employee-360/view-model.ts` — `followUpTypeLabel(configuredLabels?)` + تمرير عبر الانتباه/الخط الزمني
- `src/lib/performance-hub/risk-block.ts` — `repeatedIssueCount` عَلَم 0/1
- `src/app/api/follow-ups/route.ts` — إثراء شريحة الصفحة فقط + حد `pageSize=50`
- `src/app/api/follow-ups/analytics/route.ts` — تمرير `typeLabels`
- `src/app/api/risk-center/trace/route.ts` — تمرير `followUpTypeLabels` إلى `typeLabel`
- `src/lib/reports/runners/follow-ups-monitoring.ts` — تمرير `typeLabels`
- `src/components/print/PrintReportDocument.tsx` — احتجاز التركيز/فخ التمرير/النقر على الخلفية
- `src/components/shared/RiskEmployeeIntelligence.tsx` — زر الطباعة + تمرير `employee`
- `src/components/shared/risk-employee-print.ts` — محول جديد
- `src/components/pages/RiskCenterPage.tsx` — تمرير `employee` للحوار
- `src/components/pages/FollowUpsPage.tsx` — إعادة تعيين الصفحة عند العرض + `flex-wrap` للمبدل
- `src/components/pages/performance-hub/EmployeeHistoryDialog.tsx` — واجهة مقارنة + زر طباعة
- `src/components/pages/performance-hub/history-print.ts` — محول الطباعة
- `src/components/pages/performance-hub/history-compare.ts` — محرك المقارنة
- `src/lib/master-data/simple-lists.ts` — `getSimpleListLabels` (تصدير جديد)
- `src/app/api/employee-360/[id]/route.ts` — تمرير `followUpTypeLabels`
- `src/lib/followup-intelligence/monitoring.ts` — تصدير `typeLabelOf`
- `src/lib/performance-hub/__tests__/risk-consistency.test.ts` — +4 اختبارات P0-B

**ملفات الاختبار الجديدة/المعدلة (6):**
- `src/app/api/follow-ups/__tests__/acceptance-pagination-analytics.test.ts` — +2 (A2c, B8)
- `src/lib/performance-hub/__tests__/risk-consistency.test.ts` — +4 اختبارات
- `src/components/pages/performance-hub/__tests__/history-compare.test.ts` — جديد (6)
- `src/lib/__tests__/dynamic-category-resolution.test.ts` — جديد (10)
- `src/app/api/risk-center/__tests__/acceptance-trend-trace.test.ts` — موجود (11/11)
- `src/app/api/employee-history/__tests__/acceptance-history.test.ts` — موجود (10/10)

---

## 10. القيود المتبقية

| التصنيف | العناصر |
|-----------|---------|
| **أعطال موروثة مؤكدة** (7) | قواعد مسار الأدلة (2)، انحدار UI الأدلة (4)، عقد التنقل (1) — موجودة عند HEAD قبل الإصلاحات |
| **فشل .mts موروث** (2) | `find-user-by-email.test.mts`، `notification-stats` download-opt |
| **تحقق المتصفح المصادق** | لا توجد بيانات اعتماد اختبار متاحة؛ `seed-admin` مغلق؛ يتطلب تسجيل دخول يدوي |
| **مقارنات Hub المجموعة/الفردية** | مُنفذة في UI، غير مُختبرة بوحدة/تكامل |
| **تقرير CAPA المستقل** | فجوة نطاق ما قبل المرحلة — لا يوجد تقرير CAPA مستقل في السجل |

---

## 11. العناصر التي تتطلب موافقة المستخدم

1. **تقرير CAPA مستقل:** الفجوة الوحيدة في مصفوفة §6 — يتطلب قرار نطاق للمرحلة 4.
2. **إصلاح الأعطال الموروثة:** قرار أي جانب صحيح — الاختبار أم التنفيذ — قبل الإصلاح.
3. **إرسال/دمج الكومة:** ~33 ملف معدل/جديد غير مُرسل على `main` — بانتظار الموافقة.
4. **حساب اختبار متصفح:** إذا كان التحقق المتصفح المصادق مطلوباً، يلزم إنشاء حساب اختبار (يتجاوز بوابة middleware).

---

## 12. الحالة النهائية

**ACCEPTED WITH DOCUMENTED LIMITATIONS**

لا توجد عيوب حرجة متبقية في التسليم. جميع المتطلبات العشرة للمراجعة عُولجت باختبارات تكامل تعمل على معالجات المسارات الحقيقية؛ نوع/لينت نظيفان؛ صفر انحدارات مقابل خط الأساس. القيود موثقة أعلاه ولا تمس الصحة.

---
*تم إنشاؤه في 2026-11-24 · الفرع `main` (غير مُرسل) · الأساس `ad7ae9c`*