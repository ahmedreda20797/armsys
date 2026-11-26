# تقرير تسليم — QNALYS Phase 3 (ذكاء المخاطر والمتابعات والتاريخ التنفيذي)

**التاريخ:** 2026-11-22 · **الفرع:** `main` (غير مُرسل — بانتظار المراجعة)
**قاعدة المقارنة:** HEAD = `ad7ae9c` (Add Connect & Conversations)

---

## 1. النطاق المسلَّم

أربعة أجسام عمل (WS) فوق نفس المحركات الحتمية القانونية، بدون أي حساب موازٍ أو مصدر حقيقة ثانٍ:

| WS | التسليم | الأهمية |
|----|---------|---------|
| **C** | إعادة هيكلة محرك المخاطر (`src/lib/risk-intelligence/`) + `/api/risk-center/trend` + `/api/risk-center/trace` + حوار ذكاء الموظف (`RiskEmployeeIntelligence.tsx`) | الاتجاه الشهري والتتبع لكل موظف من نفس حسابات computeRisk |
| **B** | ذكاء المتابعات (`src/lib/followup-intelligence/`) + `/api/follow-ups/analytics` + تقرير `follow-ups-monitoring` في السجل + ترقيم صفحات خادمي + فرق العمل | لوحة مراقبة + تقرير رسمي + سلة كاملة قابلة للتنقل |
| **A** | تاريخ الأداء الكامل (`src/lib/employee-history/`) + `/api/employee-history` + تقرير `employee-history` في السجل | أقدم شهر مسجّل → الحالي، بتجميع (شهر/ربع/نصف/سنوي/كامل) |
| **G** | محرك الرؤى التنفيذية (`src/lib/executive-insights/`) + `/api/executive-insights` + لوحة `ExecutiveInsightsPanel` في التقارير | رؤى حتمية بأدلة وقيود ومراجعة مقترحة — لا استنتاج ولا سببية |
| **H** | ملخص AI استشاري (`src/lib/ai/insights/`) + `/api/ai/insights-summary` + زر في اللوحة | طبقة استشارية فوق الرؤى الحتمية فقط — لا تحسب ولا تقرر |
| **E** | مدخل «التاريخ الكامل» في مركز الأداء (`EmployeeHistoryDialog.tsx` + `useEmployeeHistory`) | بوابة `employee360:view` + نطاق الموظف (404 فشل-مغلق) |

---

## 2. الملفات

### تعديل (20)
- `src/app/api/follow-ups/route.ts` — ترقيم خادمي اختياري (`page`/`pageSize`)؛ الرد القديم بدون `page` بقي كما هو، وخريطة المخاطر/مجموعة الانتباه تُحسب على المجموعة الكاملة المخوّلة دائماً.
- `src/app/api/risk-center/route.ts` — استهلاك محرك risk-intelligence المشترك.
- `src/components/pages/FollowUpsPage.tsx` — أدوات ترقيم الصفحات (تظهر فقط مع `meta.totalPages > 1`) + وضع تقرير «monitoring».
- `src/components/pages/ReportsPage.tsx` — لوحة الرؤى التنفيذية خلف `kpiReports:view`.
- `src/components/pages/RiskCenterPage.tsx` — اتجاه/تتبع + حوار ذكاء الموظف.
- `src/components/pages/performance-hub/PerformanceHubPage.tsx` — زر «التاريخ الكامل» + الحوار (WS E).
- `src/hooks/use-kpi-queries.ts` — `useEmployeeHistory` (identity: employeeId + granularity).
- `src/hooks/use-queries.ts` — `useFollowUpsList(page, pageSize)` + تمرير `meta`.
- `src/lib/i18n/en-map.ts` — ~40 نصاً جديداً (رؤى/تاريخ/تغطية/اتجاهات).
- `src/lib/reports/registry.ts` — تسجيل `follow-ups-monitoring` و`employee-history`.
- بقية الملفات (photo/profile/connect/permissions/types) من التسليم السابق للمستخدم — غير مماسة في هذه الجلسة.

### جديد (هندسة)
- `src/lib/risk-intelligence/` · `src/lib/followup-intelligence/` · `src/lib/employee-history/` · `src/lib/executive-insights/` · `src/lib/ai/insights/`
- `src/app/api/risk-center/trend/` · `trace/` · `src/app/api/follow-ups/analytics/` · `src/app/api/employee-history/` · `src/app/api/executive-insights/` · `src/app/api/ai/insights-summary/`
- `src/lib/reports/runners/follow-ups-monitoring.ts` · `employee-history.ts`
- `src/components/shared/ExecutiveInsightsPanel.tsx` · `RiskEmployeeIntelligence.tsx` · `src/components/pages/performance-hub/EmployeeHistoryDialog.tsx`

### جديد (اختبارات)
- `src/lib/executive-insights/__tests__/engine.test.ts` — **26 اختباراً** ✓ (العتبات مثبتة، الترتيب، حدود الأدلة، الصدق: قيود إلزامية + لا عقوبات من رؤى وصفية)
- `src/lib/ai/insights/__tests__/service.test.ts` — **14 اختباراً** ✓ (تصغير الحمولة، بوابات NO_DATA/INSUFFICIENT_DATA، تحقق صارم: JSON/الطول/الارتكاز التتبعي للنصوص المهلوة، خرائط أخطاء المزوّد، عقد النص النظامي)
- `src/lib/employee-history/__tests__/build.test.ts` — (موجود، يجتاز داخل العدّاء)

---

## 3. قرارات هندسية بارزة

1. ** seam اختبار AI (§22 doctrine):** `runInsightsAISummary` يقبل `provider?` اختيارياً بنمط `runQualityAIAnalysis` نفسه — يسمح باختبارات بلا شبكة ولا اعتماد على env؛ الافتراضي يبقى حل المزوّد من env/settings.
2. **الارتكاز التتبعي (anti-hallucination):** كل `theme` في ملخص AI يجب أن يرتكس بكلمة (≥3 أحرف) إلى نص رؤية موجودة في الحمولة — أي موضوع مهلوة يرفض الرد كاملاً (`AI_INVALID_RESPONSE`)، ولا تُعرض نتيجة جزئية.
3. **تصغير الحمولة:** مُعرفات السجلات (evidence ids) لا تخرج إلى المزوّد — الإسقاط `buildInsightsAIPayload` يحمل kind/level/title/what/population/limitations فقط (12 رؤية كحد أقصى، قيدان لكل واحدة).
4. **حماية معدل مشتركة:** `checkQualityAIRateLimit` (النافذة المنزلقة لكل مستخدم) على مسار الملخص الذكي.
5. **الترقيم اختياري فبعمر رجعي:** بدون `page` يبقى الرد بالشكل الكامل المثبت — كارت العرض وخريطة المخاطر ولوحة الانتباه لم تتغير دلالياً؛ الانتباه يُحسب على المجموعة الكاملة دائماً (الترقيم لا يقلّصه).
6. **التغطية التاريخية إلزامية:** تاريخ الأداء يفصح عن `emptyMonths`/`monthsWithoutKpi` ويعرض الأشهر المفتوحة التاريخية كـ«غير متاحة» — لا تُعاد الحسابات من بيانات اليوم.
7. **فشل مغلق:** `/api/employee-history` = `employee360:view` + الموظف داخل النطاق (نفس جسم 404 لمكافحة التعداد)؛ مدخل UI لا يُرَ أصلاً دون `employee360:view`.

---

## 4. التحقق

| الفحص | النتيجة |
|-------|---------|
| `tsc --noEmit` (كامل المشروع) | **0 أخطاء** |
| العدّاء الكامل (`node scripts/run-tests.mjs`) | 3392 اختباراً: 3385 نجاح / 7 فشل (+ 117/119 في حزمة .mts) |
| خط الأساس (worktree نظيف عند HEAD) | نفس الفشل السبعة موجودة فعلاً عند HEAD (evidence-path ×2، UI-regression للأدلة ×4، عقد التنقل ×1) + فشلان في .mts (find-user-by-email، download-opt stats) + 6 فشل env-placeholder خاصة بالجهاز لا تحدث في شجرة العمل |
| **الفرق عن خط الأساس** | **صفر فشل جديد** — والشجرة أفضل بـ 6 اختبارات env |
| ESLint على الملفات المماسة | **0 مشاكل** (قاعدة المشروع 60k مشكلة قائمة قبل التسليم) |

### الفشل الموجودة مسبقاً (خارج نطاق هذا التسليم)
- `src/lib/evidence/__tests__/evidence-items.test.ts` — قواعد مسار التخزين ترفض حالة يعدها الاختبار صالحة (`evidence/pending/a/b.webp` أسماء متعددة القطاعات) — تعارض اختبار/تنفيذ قديم.
- `presentation-boundary` / `navigation-bridge` UI-regression للأدلة وعقد التنقل — قبل HEAD.
- `find-user-by-email.test.mts` + `download-opt-route-contracts.test.mts` — قبل HEAD.

---

## 5. حدود معلومة

- فشل evidence/navigation المذكور أعلاه مستمر — يحتاج جلسة إصلاح مستقلة (قرار: الاختبار أم التنفيذ هو الصحيح).
- الفحص أُجري عبر العدّاء فقط؛ لم يُشغَّل dev-server ولا فحص متصفح تفاعلي لهذه الجلسة.
- الملفات المعدّلة من التسليم السابق (photo/profile/connect) لم تُمَس هذه الجلسة وتبقى جزءاً من نفس الكومة غير المرسلة.
