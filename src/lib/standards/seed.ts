// ══════════════════════════════════════════════════════════════
//  Standards seed — Phase 3A initial mapping
//
//  §COPYRIGHT — the content below is QNALYS-authored ORIGINAL material:
//  paraphrased implementation guidance and assessment criteria written
//  for this platform. It deliberately does NOT reproduce ISO full text.
//  Each requirement stores only its public clause identifier and a
//  short original title/summary, with licensing metadata on the
//  standard record. The system distinguishes official reference
//  identity (clause code) from QNALYS interpretation (summary/guidance)
//  and never presents the latter as official ISO wording.
//
//  §IDEMPOTENT — ensureStandardsSeed() is additive-only: it creates the
//  library when absent and never rewrites existing records (same
//  doctrine as ensureSimpleMasterData).
// ══════════════════════════════════════════════════════════════

import { getAll, createRecordWithId } from '@/lib/db';
import type { StandardRecord, StandardRequirement } from './types';

interface SeedRequirement {
  clauseCode: string;
  title: string;
  summary: string;
  intent: string;
  expectedControls?: string[];
  evidenceExamples?: string[];
  guidance?: string;
  level?: 'clause' | 'subclause' | 'requirement';
  /** ISO 27001 Annex A group the control belongs to. */
  annexGroup?: string;
}

interface SeedStandard {
  code: string;
  name: string;
  nameEn: string;
  version: string;
  issuer: string;
  description: string;
  scope: string;
  sourceReference: string;
  requirements: SeedRequirement[];
}

// ── ISO 9001:2015 — Quality Management Systems (clauses 4–10) ──
const ISO9001: SeedStandard = {
  code: 'ISO9001',
  name: 'نظام إدارة الجودة — متطلبات عامة',
  nameEn: 'Quality Management Systems — Requirements',
  version: 'ISO 9001:2015',
  issuer: 'ISO',
  description: 'معيار دولي يحدد متطلبات نظام إدارة الجودة: نهج العمليات، التفكير القائم على المخاطر، ودورة التحسين المستمر (خطّط — نفّذ — تحقّق — عالج).',
  scope: 'منظمة بأكملها أو وحداتها التشغيلية المؤثرة على جودة المنتج/الخدمة.',
  sourceReference: 'ISO 9001:2015 — هيكل البنود (4–10) مرجع هوية عام فقط؛ المحتوى التفسيري أداء أصلي من QNALYS.',
  requirements: [
    { clauseCode: '4.1', title: 'فهم المنظمة وسياقها', level: 'subclause', summary: 'تحديد القضايا الخارجية والداخلية المؤثرة على قدرة المنظمة على تحقيق نتائج نظام إدارة الجودة المقصودة.', intent: 'أساس التخطيط الاستراتيجي للنظام.', expectedControls: ['تحليل SWOT/PESTLE دوري', 'سجل السياق المعتمد'], evidenceExamples: ['محضر مراجعة السياق', 'مصفوفة القضايا الداخلية/الخارجية'], guidance: 'ابنِ سجل سياق يربط كل قضية بعناصر النظام المتأثرة، وراجعه سنوياً وبعند التغييرات الجوهرية.' },
    { clauseCode: '4.2', title: 'فهم احتياجات وتوقعات الأطراف المعنية', level: 'subclause', summary: 'تحديد أصحاب المصلحة ذات الصلة بال نظام ومتطلباتهم، وترتيب ما يخضع للرقابة.', intent: 'تحويل توقعات الأطراف إلى متطلبات تشغيلية.', expectedControls: ['سجل أصحاب المصلحة', 'خريطة المتطلبات'], evidenceExamples: ['سجل أصحاب المصلحة المعتمد'], guidance: 'قيّم أثر كل طرف (قانوني/تعاقدي/تشغيلي) وحدد المتطلبات الخاضعة للرقابة صراحة.' },
    { clauseCode: '4.3', title: 'تحديد نطاق نظام إدارة الجودة', level: 'subclause', summary: 'توثيق نطاق النظام بما يشمل المنتجات/الخدمات والعمليات والمواقع، مع مبررات لأي استثناء.', intent: 'حدود واضحة للتطبيق.', expectedControls: ['وثيقة النطاق المعتمدة'], evidenceExamples: ['وثيقة نطاق موقعة'], guidance: 'اربط النطاق بالوحدات التنظيمية والعمليات الفعلية — لا تعمم.' },
    { clauseCode: '4.4', title: 'نظام إدارة الجودة وعملياته', level: 'subclause', summary: 'بناء العمليات اللازمة للنظام وتفاعلاتها، وتحديد المدخلات/المخرجات والمسؤوليات والمقاييس.', intent: 'نهج العمليات موثقاً ومُداراً.', expectedControls: ['خريطة العمليات', 'إجراءات تشغيل للعمليات الحرجة'], evidenceExamples: ['خريطة عمليات معتمدة', 'إجراءات موثقة'], guidance: 'ابدأ بالعمليات المؤثرة مباشرة على العميل ثم توسع تدريجياً.' },
    { clauseCode: '5.1', title: 'القيادة والالتزام', level: 'subclause', summary: 'الإدارة العليا تتحمل المسؤولية عن فعالية النظام: التوجه، السياسة، الأدوار، والموارد.', intent: 'القيادة هي محرك النظام لا قسم الجودة وحده.', expectedControls: ['سياسة جودة معتمدة ومعلنة', 'مصفوفة المسؤوليات والصلاحيات'], evidenceExamples: ['سياسة موقعة', 'مصفوفة صلاحيات محدثة'], guidance: 'وثّق مراجعات الإدارة العليا كأدلة التزام، واربط الأهداف الاستراتيجية بأهداف الجودة.' },
    { clauseCode: '5.2', title: 'سياسة الجودة', level: 'subclause', summary: 'سياسة جودة موثقة مناسبة للغرض، معلنة، ومُراجعة.', intent: 'إطار التزام واضح.', expectedControls: ['سياسة معتمدة', 'قنوات نشر'], evidenceExamples: ['وثيقة السياسة مع سجل النشر'], guidance: 'اجعل السياسة قابلة للقياس عبر أهداف مشتقة منها.' },
    { clauseCode: '5.3', title: 'الأدوار والمسؤوليات والصلاحيات', level: 'subclause', summary: 'توزيع واضح وموثق للمسؤوليات والصلاحيات ضمن النظام.', intent: 'لا فجوات أو تضارب مسؤوليات.', expectedControls: ['مصفوفة RACI'], evidenceExamples: ['مصفوفة مسؤوليات معتمدة'], guidance: 'اربط كل متطلب رئيسي بمالك مسؤول واحد على الأقل.' },
    { clauseCode: '6.1', title: 'المخاطر والفرص', level: 'subclause', summary: 'تحديد المخاطر والفرص المرتبطة بال نظام والتخطيط للإجراءات اللازمة.', intent: 'تفكير قائم على المخاطر بدل إجراءات وقائية منفصلة.', expectedControls: ['سجل مخاطر الجودة', 'خطة معالجة'], evidenceExamples: ['سجل مخاطر محدث'], guidance: 'أعد استخدام محرك المخاطر القائم في المنصة واربط كل خطر بمتطلب/عملية.' },
    { clauseCode: '6.2', title: 'أهداف الجودة والتخطيط لتحقيقها', level: 'subclause', summary: 'أهداف جودة قابلة للقياس ومتسقة مع السياسة، مع خطة تحقق وموارد.', intent: 'أهداف واقعية قابلة للتتبع.', expectedControls: ['سجل الأهداف ومؤشراتها'], evidenceExamples: ['لوحة متابعة الأهداف'], guidance: 'حدد وحدة قياس وخط أساس ومسؤولاً وتاريخاً لكل هدف.' },
    { clauseCode: '6.3', title: 'التخطيط للتغييرات', level: 'subclause', summary: 'تحديد التغييرات الجوهرية على النظام وتنفيذها بشكل مُدار.', intent: 'لا تغييرات ارتجالية على النظام.', expectedControls: ['نموذج إدارة تغيير'], evidenceExamples: ['سجلات تقييم تغيير'], guidance: 'قيّم المخاطر والموارد لكل تغيير جوهري قبل التنفيذ.' },
    { clauseCode: '7.1', title: 'الموارد', level: 'subclause', summary: 'توفير الموارد اللازمة: البشر، البنية التحتية، بيئة التشغيل، الموارد الرصدية والقياسية، المعرفة التنظيمية.', intent: 'النظام مدعوم فعلياً لا نظرياً.', expectedControls: ['قائمة الأصول والمعايرات', 'خطة التدريب'], evidenceExamples: ['شهادات معايرة', 'سجلات تدريب'], guidance: 'ابنِ جرداً للموارد الحرجة واربطها بالعمليات المتأثرة.' },
    { clauseCode: '7.2', title: 'الكفاءة', level: 'subclause', summary: 'تحديد الكفاءة اللازمة وضمانها وتوثيق الأدلة.', intent: 'الموظفون قادرون على أداء أدوارهم.', expectedControls: ['مصفوفة كفاءة', 'خطة تدريب'], evidenceExamples: ['سجلات تدريب وتقييم'], guidance: 'اربط الكفاءة المطلوبة بكل دور تشغيلي حرج.' },
    { clauseCode: '7.3', title: 'الوعي', level: 'subclause', summary: 'ضمان وعي العاملين بسياسة الجودة وأهدافهم ودورهم.', intent: 'الوعي شرط فعالية.', expectedControls: ['خطة توعية'], evidenceExamples: ['محاضر توعية'], guidance: 'أدرج التوعية في التهيئة الافتتاحية للعاملين الجدد.' },
    { clauseCode: '7.4', title: 'التواصل', level: 'subclause', summary: 'تحديد ما يجب تواصله ومتى وبمعنى وكيف ومع من داخل وخارج النظام.', intent: 'تواصل منظم لا ارتجالي.', expectedControls: ['خطة التواصل الداخلي/الخارجي'], evidenceExamples: ['خطة تواصل معتمدة'], guidance: 'وثّق قنوات التواصل للحوادث والقرارات والتحديثات.' },
    { clauseCode: '7.5', title: 'المعلومات الموثقة', level: 'subclause', summary: 'إنشاء وتحديث والتحكم في المعلومات الموثقة المطلوبة (إنشاء/تحديث/تحكم في التوزيع والحفظ).', intent: 'الوثائق الصحيحة في يد الأشخاص الصحيحين.', expectedControls: ['نظام تحكم بالوثائق', 'سجل وثائق رئيسية'], evidenceExamples: ['سجل وثائق رئيسية مع الإصدارات'], guidance: 'استخدم مستودع الوثائق القائم واربط كل متطلب بوثائقه.' },
    { clauseCode: '8.1', title: 'التخطيط والتحكم التشغيلي', level: 'subclause', summary: 'تخطيط العمليات التشغيلية وتحكمها وفق المعايير المحددة.', intent: 'تشغيل تحت سيطرة موثقة.', expectedControls: ['معايير قبول', 'خطط تشغيل'], evidenceExamples: ['سجلات تشغيل'], guidance: 'وثّق معايير القبول للخدمات/المنتجات الرئيسية.' },
    { clauseCode: '8.2', title: 'متطلبات المنتجات والخدمات', level: 'subclause', summary: 'التواصل مع العملاء وتحديد ومراجعة متطلبات المنتج/الخدمة قبل الالتزام.', intent: 'لا التزام قبل مراجعة القدرة.', expectedControls: ['مراجعة العقود/الطلبات'], evidenceExamples: ['سجلات مراجعة الطلبات'], guidance: 'وثّق مراجعة الطلبات غير القياسية أيضاً (التعديلات والتغييرات).' },
    { clauseCode: '8.3', title: 'تصميم وتطوير المنتجات والخدمات', level: 'subclause', summary: 'التحكم في التصميم والتطوير: مدخلات، مخرجات، مراجعات، تحقق، تحصيد.', intent: 'مخرجات تصميم تلبي المتطلبات.', expectedControls: ['خطة تصميم', 'سجلات مراجعة التصميم'], evidenceExamples: ['ملف تصميم'], guidance: 'طبّق على التخصيصات والخدمات الجديدة لا على المنتجات القياسية فقط.' },
    { clauseCode: '8.4', title: 'التحكم في العمليات والمنتجات والخدمات الموفرة من طرف خارجي', level: 'subclause', summary: 'تقييم واختيار ومراقبة الموردين الخارجيين والتحكم في مخرجاتهم.', intent: 'المورد امتداد لعملية المنظمة.', expectedControls: ['قائمة موردين معتمدين', 'تقييم موردين دوري'], evidenceExamples: ['تقييمات موردين', 'سجلات فحص مدخلات'], guidance: 'صنف الموردين حسب الأثر وحدد آلية تقييم دوري موثقة.' },
    { clauseCode: '8.5', title: 'الإنتاج وتقديم الخدمة', level: 'subclause', summary: 'التحكم في الإنتاج والتقديم، تحديد الهوية والتتبع، ممتلكات العميل، الحفظ، أنشطة ما بعد التسليم.', intent: 'تحكم تشغيلي شامل حتى ما بعد التسليم.', expectedControls: ['إجراءات تشغيل', 'سجلات تتبع'], evidenceExamples: ['سجلات تشغيل وتتبع'], guidance: 'ركز على نقاط التتبع الحرجة (الدفعات، الطلبات، الممتلكات).' },
    { clauseCode: '8.6', title: 'الإفراج عن المنتجات والخدمات', level: 'subclause', summary: 'الإفراج فقط بعد اكتمال الترتيبات المخططة وبتوثيق مناسب.', intent: 'لا تسليم دون تحقق موثق.', expectedControls: ['سجلات الإفراج', 'معايير قبول'], evidenceExamples: ['سجلات فحص نهائي واعتماد تسليم'], guidance: 'اربط الإفراج بمسؤول معتمد ومسؤولية واضحة عن القرار.' },
    { clauseCode: '8.7', title: 'التحكم في المخرجات غير المطابقة', level: 'subclause', summary: 'تحديد وضبط المخرجات غير المطابقة لمنع الاستخدام غير المقصود، مع تسوية موثقة.', intent: 'الخطأ محصور ومُدار.', expectedControls: ['إجراء عدم المطابقة', 'سجل غير المطابقات'], evidenceExamples: ['سجلات غير المطابقة والتصرفات'], guidance: 'اربط غير المطابقات بالإجراءات التصحيحية (كابا) عند التكرار.' },
    { clauseCode: '9.1', title: 'المراقبة والقياس والتحليل والتقييم', level: 'subclause', summary: 'تحديد ما يجب مراقبته وقياسه وتحليله وتقييمه لضمان فعالية النظام.', intent: 'قرارات مبنية على بيانات.', expectedControls: ['خطة مراقبة وقياس', 'تحليلات دورية'], evidenceExamples: ['تقارير تحليل دورية'], guidance: 'استخدم مؤشرات المنصة القائمة كمصادر قياس بدل بناء قياسات موازية.' },
    { clauseCode: '9.2', title: 'التدقيق الداخلي', level: 'subclause', summary: 'تنفيذ تدقيق داخلي مخطط لضمان مطابقة النظام ومتطلبات المنظمة وفعاليته.', intent: 'تحقق مستقل ومخطط.', expectedControls: ['برنامج تدقيق داخلي', 'مدققون مؤهلون'], evidenceExamples: ['برنامج وتقارير تدقيق'], guidance: 'استخدم وحدة التدقيق الداخلي في هذا النموذج لتوثيق النتائج والفجوات.' },
    { clauseCode: '9.3', title: 'مراجعة الإدارة', level: 'subclause', summary: 'مراجعة الإدارة العليا للنظام على فترات مخططة: المدخلات، النتائج، القرارات.', intent: 'حلقة تحسين عليا.', expectedControls: ['محاضر مراجعة الإدارة'], evidenceExamples: ['محاضر مراجعة إدارة معتمدة'], guidance: 'أدخل مخرجات لوحات الامتثال كمدخلات ثابتة لمراجعة الإدارة.' },
    { clauseCode: '10.2', title: 'عدم المطابقة والإجراء التصحيحي', level: 'subclause', summary: 'التفاعل مع عدم المطابقات: تصحيح، تقييم أسباب، إجراء تصحيحي، مراجعة فعالية.', intent: 'معالجة الأسباب لا الأعراض.', expectedControls: ['ربط بكابا', 'تحقق فعالية'], evidenceExamples: ['سجلات كابا وتحقق'], guidance: 'استخدم نموذج كابا القائم واربطه بالمتطلب/السجل.' },
    { clauseCode: '10.3', title: 'التحسين المستمر', level: 'subclause', summary: 'التحسين المستمر لملاءمة وفعالية النظام.', intent: 'النظام يتطور.', expectedControls: ['سجل مبادرات تحسين'], evidenceExamples: ['سجلات تحسين منفذة'], guidance: 'اجعل الفرص المستخلصة من التحليلات مصدر مبادرات التحسين.' },
  ],
};

// ── ISO/IEC 27001:2022 — Information Security Management (clauses 4–10
//    summarized briefly + Annex A control GROUPS with representative
//    themes; applicability of each control is SoA-driven, never automatic) ──
const ISO27001: SeedStandard = {
  code: 'ISO27001',
  name: 'نظام إدارة أمن المعلومات — متطلبات',
  nameEn: 'Information Security Management Systems — Requirements',
  version: 'ISO/IEC 27001:2022',
  issuer: 'ISO/IEC',
  description: 'معيار دولي لنظام إدارة أمن المعلومات: تقييم المخاطر وضوابط أمنية وفق ملحق أ، مع بيان إمكانية التطبيق (SoA).',
  scope: 'الأنظمة والمعلومات وأصول المعلومات ضمن النطاق المحدد في بيان الإمكانية.',
  sourceReference: 'ISO/IEC 27001:2022 — هيكل البنود (4–10) ومجموعات ملحق أ كمرجع هوية عام؛ المحتوى التفسيري أداء أصلي من QNALYS.',
  requirements: [
    { clauseCode: '4.1', title: 'السياق وأمن المعلومات', level: 'subclause', summary: 'فهم القضايا الداخلية/الخارجية المؤثرة على أمن المعلومات.', intent: 'سياق أمني واضح.', expectedControls: ['تحليل سياق أمني'], evidenceExamples: ['وثيقة سياق'], guidance: 'ركز على الأصول المعلوماتية الحرجة للعمليات.' },
    { clauseCode: '4.2', title: 'أصحاب المصلحة ومتطلباتهم الأمنية', level: 'subclause', summary: 'تحديد الأطراف المعنية ومتطلباتها الأمنية.', intent: 'متطلبات أمنية موثقة.', expectedControls: ['سجل أصحاب مصلحة أمني'], evidenceExamples: ['سجل متطلبات أمنية'], guidance: 'اربط المتطلبات التعاقدية والقانونية بالأصول.' },
    { clauseCode: '4.3', title: 'نطاق نظام إدارة أمن المعلومات', level: 'subclause', summary: 'توثيق نطاق نظام إدارة أمن المعلومات ومبرراته.', intent: 'حدود واضحة.', expectedControls: ['وثيقة نطاق SoA'], evidenceExamples: ['بيان النطاق'], guidance: 'طابق نطاق الأمن مع نطاق عمليات المنصة المعرّفة.' },
    { clauseCode: '5.1–5.4', title: 'القيادة والسياسة والأدوار', level: 'subclause', summary: 'قيادة ملتزمة بسياسة أمن معلومات موثقة وأدوار معرفة.', intent: 'قيادة أمنية فعالة.', expectedControls: ['سياسة أمن معلومات'], evidenceExamples: ['سياسة أمن معتمدة'], guidance: 'أدرج الأمن في مصفوفة الصلاحيات العامة.' },
    { clauseCode: '6.1.2', title: 'تقييم مخاطر أمن المعلومات', level: 'subclause', summary: 'منهجية تقييم مخاطر أمنية مطبقة ومتكررة.', intent: 'أساس قرارات الضوابط.', expectedControls: ['منهجية تقييم مخاطر أمنية'], evidenceExamples: ['تقارير تقييم مخاطر'], guidance: 'أعد استخدام محرك المخاطر القائم مع أبعاد أمنية (سرية/سلامة/توافر).' },
    { clauseCode: '6.1.3', title: 'معالجة المخاطر وبيان إمكانية التطبيق (SoA)', level: 'subclause', summary: 'خطة معالجة مخاطر وبيان إمكانية تطبيق يوثق قرار كل ضابط من ملحق أ ومبرراته.', intent: 'قرارات ضوابط شفافة وقابلة للتدقيق.', expectedControls: ['بيان إمكانية التطبيق (SoA)', 'خطة معالجة'], evidenceExamples: ['SoA معتمد'], guidance: 'كل قرار لا-ينطبق يحتاج مبرراً واعتماداً — لا حذف صامت.' },
    { clauseCode: '7.x', title: 'الدعم (الموارد، الكفاءة، الوعي، التواصل، المعلومات الموثقة)', level: 'subclause', summary: 'موارد وكفاءة ووعي أمني وتواصل ومعلومات موثقة تحت سيطرة.', intent: 'دعم أمني فعلي.', expectedControls: ['خطة وعي أمني'], evidenceExamples: ['سجلات تدريب أمني'], guidance: 'أدرج الوعي الأمني في خطة التدريب العامة.' },
    { clauseCode: '8', title: 'التشغيل', level: 'subclause', summary: 'التخطيط والتحكم والتنفيذ التشغيلي لإدارة مخاطر الأمن والضوابط.', intent: 'ضوابط تعمل فعلياً.', expectedControls: ['إجراءات تشغيلية أمنية'], evidenceExamples: ['سجلات تشغيل أمني'], guidance: 'اربط الضوابط بالعمليات الرقمية الفعلية في المنصة.' },
    { clauseCode: '9', title: 'تقييم الأداء (مراقبة، تدقيق داخلي، مراجعة إدارة)', level: 'subclause', summary: 'مراقبة فعالية الضوابط وتدقيق داخلي ومراجعة إدارة دورية.', intent: 'تحقق مستقل ودوري.', expectedControls: ['خطة مراقبة أمنية', 'برنامج تدقيق'], evidenceExamples: ['تقارير مراقبة وتدقيق'], guidance: 'استخدم وحدة التدقيق الداخلي في هذا النموذج.' },
    { clauseCode: '10', title: 'التحسين', level: 'subclause', summary: 'معالجة عدم المطابقات والتحسين المستمر لنظام إدارة أمن المعلومات.', intent: 'دورة تحسين أمنية.', expectedControls: ['ربط بكابا'], evidenceExamples: ['سجلات عدم مطابقة وكابا'], guidance: 'اربط نتائج التدقيق الأمني بنموذج كابا القائم.' },
    // ── Annex A control groups (SoA-driven) ──
    { clauseCode: 'A.5', title: 'الضوابط التنظيمية — المجموعة', level: 'requirement', summary: 'ضوابط الحكم الأمني: السياسات، الأدوار، الأصول الجردية، إدارة الموردين، الاستجابة للحوادث، الاستمرارية، الامتثال القانوني.', intent: 'حاكمية أمنية مؤسسية.', expectedControls: ['سجل أصول معلوماتية', 'سياسة موردين', 'خطة استجابة حوادث', 'خطة استمرارية'], evidenceExamples: ['سجل أصول', 'خطة استمرارية مجربة', 'سجل حوادث'], guidance: 'ابدأ بجرد الأصول المعلوماتية الحرجة ثم رتب السياسات المغطية لكل مجموعة.', annexGroup: 'Organizational Controls' },
    { clauseCode: 'A.6', title: 'ضوابط الأفراد — المجموعة', level: 'requirement', summary: 'أمن الموظفين: الفحص قبل التوظيف، شروط العمل، الوعي والتدريب، عملية الإنهاء والنقل.', intent: 'أمن يبدأ من الأفراد.', expectedControls: ['سياسة الفحص المسبق', 'برنامج وعي أمني', 'إجراءات إنهاء آمنة'], evidenceExamples: ['سجلات توقيعات الالتزام الأمني', 'سجلات تدريب أمني'], guidance: 'أدرج التزامات الأمن في التهيئة والإنهاء عبر آليات الموارد البشرية القائمة.', annexGroup: 'People Controls' },
    { clauseCode: 'A.7', title: 'الضوابط المادية — المجموعة', level: 'requirement', summary: 'أمن المناطق والمعدات: حدود مادية آمنة، حماية المكاتب، حياة الأصول، إزالة آمنة للوسائط.', intent: 'حماية مادية للأنظمة.', expectedControls: ['ضوابط دخول مادي', 'سجل معايرة وصيانة'], evidenceExamples: ['سجلات دخول', 'قوائم جرد معدات'], guidance: 'حدد المواقع والغرف الحرجة ووثق ضوابط الدخول فيها.', annexGroup: 'Physical Controls' },
    { clauseCode: 'A.8', title: 'الضوابط التكنولوجية — المجموعة', level: 'requirement', summary: 'ضوابط تقنية: نقاط النهايات، الصلاحيات، التشفير، النسخ الاحتياطي، التسجيل والمراقبة، إدارة الثغرات.', intent: 'ضوابط تقنية قابلة للإثبات.', expectedControls: ['سياسة صلاحيات ووصول', 'خطة نسخ احتياطي مجربة', 'إدارة ثغرات'], evidenceExamples: ['سجلات مراجعة الصلاحيات', 'تقارير نسخ احتياطي', 'تقارير ثغرات'], guidance: 'ابدأ بمراجعة صلاحيات المنصة نفسها (الأدوار والنطاقات) ثم النسخ الاحتياطي والسجلات.', annexGroup: 'Technological Controls' },
  ],
};

export const SEED_STANDARDS: SeedStandard[] = [ISO9001, ISO27001];

export const STANDARDS_SEED_VERSION = 1;

/** Idempotent, additive-only seeding of the standards library. */
export async function ensureStandardsSeed(): Promise<{ seeded: boolean; standards: number; requirements: number }> {
  const existing = await getAll<StandardRecord>('standards');
  const existingReqs = await getAll<StandardRequirement>('standardRequirements');

  let standardsCreated = 0;
  let requirementsCreated = 0;
  const now = new Date().toISOString();
  let seq = 0;
  const makeId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(seq++).toString(36)}`;

  for (const seed of SEED_STANDARDS) {
    let standard = existing.find((s) => s.code === seed.code);
    if (!standard) {
      const id = makeId('std');
      await createRecordWithId('standards', id, {
        id,
        code: seed.code,
        name: seed.name,
        nameEn: seed.nameEn,
        version: seed.version,
        issuer: seed.issuer,
        publishedAt: null,
        effectiveAt: null,
        description: seed.description,
        scope: seed.scope,
        status: 'active',
        sourceReference: seed.sourceReference,
        license: {
          contentBasis: 'original_summary',
          attribution: `${seed.issuer} — هيكل البنود كمرجع هوية عام. الشروح والإرشاد أداء أصلي من Qnalys ولا تمثل النص الرسمي للمعيار.`,
          restrictions: 'لا يجوز إعادة نشر النص الرسمي للمعيار داخل المنصة. التفسيرات أداء داخلي للاستخدام التشغيلي.',
        },
        versionHistory: [{ version: seed.version, changedAt: now, note: 'الإصدار الأول المسجل في المنصة' }],
        createdAt: now,
        updatedAt: now,
      } as unknown as Record<string, unknown>);
      standard = { id } as StandardRecord;
      standardsCreated += 1;
    }

    const seedReqs = existingReqs.filter((r) => r.standardId === standard!.id);
    const knownClauses = new Set(seedReqs.map((r) => r.clauseCode));
    for (const req of seed.requirements) {
      if (knownClauses.has(req.clauseCode)) continue; // additive-only
      const id = makeId('req');
      await createRecordWithId('standardRequirements', id, {
        id,
        standardId: standard!.id,
        clauseCode: req.clauseCode,
        reqIdentifier: `${seed.code}-${req.clauseCode}`,
        parentId: null,
        level: req.level ?? 'subclause',
        title: req.title,
        summary: req.summary,
        intent: req.intent,
        applicabilityGuidance: 'يحدد نطاق التقييم (بيان إمكانية التطبيق/النطاق التنظيمي) ما إذا كان هذا المتطلب قابلاً للتطبيق، مع مبرر موثق لأي استثناء.',
        expectedControls: req.expectedControls ?? [],
        evidenceExamples: req.evidenceExamples ?? [],
        implementationGuidance: req.guidance ?? '',
        annexGroup: (seed.code === 'ISO27001' && req.clauseCode.startsWith('A.')) ? req.clauseCode.replace(/\s*—.*$/, '') : null,
        relatedDepartments: [],
        relatedKpis: [],
        status: 'active',
        version: STANDARDS_SEED_VERSION,
        createdAt: now,
        updatedAt: now,
      } as unknown as Record<string, unknown>);
      requirementsCreated += 1;
    }
  }

  return {
    seeded: standardsCreated > 0 || requirementsCreated > 0,
    standards: standardsCreated,
    requirements: requirementsCreated,
  };
}
