// ══════════════════════════════════════════════════════════════
//  Phase 3B — Assessment frameworks (department-specific templates)
//
//  §5: configurable per department — organizations differ. Seeding is
//  additive-only and idempotent (Phase 3A doctrine). Criteria carry
//  positive validated weights, a measurement method, and applicable
//  levels. Modifying criteria bumps `version` — historical assessments
//  keep their frameworkCriteriaSnapshot and are never rewritten.
// ══════════════════════════════════════════════════════════════

import { getAll, getById, createRecordWithId, updateRecord } from '@/lib/db';
import { pushHistory, stripUndefined } from '@/lib/standards/service';
import type { AssessmentDimension, AssessmentFramework, AssessmentLevel, FrameworkCriterion } from './types';

export const FRAMEWORK_TABLE = 'assessmentFrameworks';

const ALL: AssessmentLevel[] = ['employee', 'team', 'department', 'process', 'workflow', 'organization'];

interface SeedCriterionSpec {
  dimension: AssessmentDimension;
  title: string;
  measurement: FrameworkCriterion['measurement'];
  weight: number;
  levels?: AssessmentLevel[];
  standardCode?: string;
  answerBandMap?: Record<string, number>;
  questionTemplate?: string;
  evidenceRequired?: boolean;
  dataBinding?: FrameworkCriterion['dataBinding'];
  maturityHints?: string[];
}

interface SeedFrameworkSpec {
  departmentKey: string;
  departmentLabel: string;
  criteria: SeedCriterionSpec[];
}

// ── Initial department templates (§5 — configurable, not fixed) ──

const SEED_FRAMEWORKS: SeedFrameworkSpec[] = [
  {
    departmentKey: 'employee',
    departmentLabel: 'تقييم الموظف الفردي',
    criteria: [
      {
        dimension: 'performance', title: 'تحقيق المستهدفات ومؤشرات الأداء (KPI)', measurement: 'kpi_link', weight: 3,
        levels: ['employee'], dataBinding: 'kpi', evidenceRequired: false,
        questionTemplate: 'هل توجد مستهدفات أداء معتمدة وموثقة لهذا الموظف خلال الفترة؟',
        maturityHints: [
          'لا توجد مستهدفات معتمدة أو تحقيق أقل من المتوقع بفجوة كبيرة ومتكررة.',
          'تحقيق جزئي للمستهدفات مع تذبذب واضح بين الفترات.',
          'تحقيق مستقر للمستهدفات الأساسية ضمن الحدود المقبولة.',
          'تجاوز مستمر للمستهدفات المعتمدة مع متابعة دورية موثقة.',
          'أداء متميز مستدام وموثق بالمؤشرات مع مساهمة في تطوير أداء الفريق.',
        ],
      },
      {
        dimension: 'compliance', title: 'الالتزام بالسياسات والإجراءات والوثائق', measurement: 'manual_band', weight: 2,
        levels: ['employee'], dataBinding: 'compliance', evidenceRequired: true,
        maturityHints: [
          'مخالفات متكررة أو غياب واضح للالتزام بالسياسات المعتمدة.',
          'التزام جزئي مع وجود فجوات توثيقية أو أخطاء إجرائية متكررة.',
          'التزام بالسياسات الأساسية مع توثيق مقبول للمعاملات.',
          'التزام كامل وموثق بأدلة مراجعة دون مخالفات جوهرية.',
          'قدوة في الالتزام ومساهمة فعالة في تحديث الإجراءات وتحسين جودة التوثيق.',
        ],
      },
      {
        dimension: 'risk', title: 'مؤشرات المخاطر التشغيلية والجودة', measurement: 'risk_link', weight: 2,
        levels: ['employee'], dataBinding: 'risk',
        maturityHints: [
          'مستوى مخاطر حرج مع تكرار حوادث أو تصعيدات غير مسيطر عليها.',
          'مستوى مخاطر مرتفع يتطلب تدخلاً إدارياً ومتابعة لصيقة.',
          'مستوى مخاطر متوسط مع وجود بعض الملاحظات قيد المعالجة.',
          'مستوى مخاطر منخفض بفضل ضوابط وقائية والتزام واضح.',
          'استباق المخاطر ومنع تكرارها مع سجل خالٍ من التصعيدات الحرجة.',
        ],
      },
      {
        dimension: 'process_quality', title: 'جودة التنفيذ والانضباط التشغيلي', measurement: 'manual_band', weight: 2,
        levels: ['employee'], dataBinding: 'observations',
        maturityHints: [
          'أخطاء تنفيذية متكررة وحاجة دائمة لإعادة العمل.',
          'جودة متفاوتة مع أخطاء في التسليم أو التوثيق.',
          'تنفيذ منضبط وفق الخطوات المعتمدة بأخطاء محدودة.',
          'دقة عالية وتسليم موثوق مع التزام بمعايير الجودة.',
          'تحسين مستمر لطريقة التنفيذ واقتراح حلول تقلل الأخطاء للفريق.',
        ],
      },
      {
        dimension: 'management_maturity', title: 'المسؤولية والتواصل وتنظيم العمل', measurement: 'manual_band', weight: 2,
        levels: ['employee'], dataBinding: 'profile',
        maturityHints: [
          'غياب وضوح المهام وضعف في التواصل أو تصعيد المشكلات في وقتها.',
          'استجابة متأخرة للملاحظات وحاجة لتوجيه مستمر.',
          'فهم واضح للمهام وتواصل منتظم مع المدير والفريق.',
          'إدارة ذاتية عالية وتنظيم مسبق للأولويات وتوثيق القرارات.',
          'مبادرة قيادية وتنسيق فعال بين الأطراف ونقل للمعرفة.',
        ],
      },
      {
        dimension: 'improvement_effectiveness', title: 'الاستجابة لخطط التطوير والتحسين', measurement: 'manual_band', weight: 2,
        levels: ['employee'], dataBinding: 'capa', evidenceRequired: true,
        maturityHints: [
          'عدم تنفيذ خطط التطوير المتفق عليها أو تكرار المشكلات نفسها.',
          'تنفيذ جزئي دون تقديم أدلة كافية على التحسن الفعلي.',
          'تنفيذ الإجراءات المتفق عليها ضمن المواعيد المحددة.',
          'تنفيذ موثق بأدلة متحققة وتحسن ملموس في النتائج.',
          'تحسن مستدام مثبت ببيانات الفترات اللاحقة دون عودة المشكلة.',
        ],
      },
    ],
  },
  {
    departmentKey: 'hr',
    departmentLabel: 'الموارد البشرية',
    criteria: [
      { dimension: 'performance', title: 'فعالية الاستقطاب والتوظيف', measurement: 'manual_band', weight: 2, levels: ['department', 'organization'], evidenceRequired: true },
      { dimension: 'process_quality', title: 'التهيئة والإحلال (Onboarding)', measurement: 'manual_band', weight: 2, levels: ['department', 'organization'] },
      { dimension: 'compliance', title: 'اكتمال سجلات الموظفين ومستنداتهم', measurement: 'manual_band', weight: 3, levels: ALL },
      { dimension: 'performance', title: 'إدارة الحضور والقوى العاملة', measurement: 'risk_link', weight: 2, levels: ['department', 'organization'] },
      { dimension: 'management_maturity', title: 'التدريب وتطوير الكفاءات', measurement: 'manual_band', weight: 2, levels: ['department', 'organization'], evidenceRequired: true },
      { dimension: 'compliance', title: 'التزام HR بالسياسات الداخلية', measurement: 'manual_band', weight: 2, levels: ['department', 'organization'] },
    ],
  },
  {
    departmentKey: 'sales',
    departmentLabel: 'المبيعات',
    criteria: [
      { dimension: 'performance', title: 'تحقيق المستهدفات البيعية', measurement: 'manual_band', weight: 3, levels: ALL, questionTemplate: 'هل توجد مستهدفات بيعية معتمدة وموثقة لهذه الفترة؟', evidenceRequired: true },
      { dimension: 'performance', title: 'معدلات التحويل وإدارة خط الأنابيب', measurement: 'manual_band', weight: 2, levels: ['department', 'organization'] },
      { dimension: 'process_quality', title: 'انضباط المتابعة والتواصل مع العملاء', measurement: 'manual_band', weight: 2, levels: ALL },
      { dimension: 'compliance', title: 'اكتمال وثائق البيع والتوثيق التعاقدي', measurement: 'manual_band', weight: 2, levels: ALL, evidenceRequired: true },
      { dimension: 'improvement_effectiveness', title: 'دقة التنبؤات البيعية والاحتفاظ بالعملاء', measurement: 'manual_band', weight: 2, levels: ['department', 'organization'] },
    ],
  },
  {
    departmentKey: 'finance',
    departmentLabel: 'المالية',
    criteria: [
      { dimension: 'process_quality', title: 'دقة العمليات المالية والتسويات', measurement: 'manual_band', weight: 3, levels: ['department', 'organization'], evidenceRequired: true },
      { dimension: 'compliance', title: 'ضوابط الاعتماد والمصادقات', measurement: 'manual_band', weight: 3, levels: ALL },
      { dimension: 'compliance', title: 'الفصل بين المهام وضوابط الدفع', measurement: 'manual_band', weight: 2, levels: ['department', 'organization'] },
      { dimension: 'performance', title: 'دقة التقارير المالية ومتابعة الميزانية', measurement: 'manual_band', weight: 2, levels: ['department', 'organization'], evidenceRequired: true },
      { dimension: 'risk', title: 'المخاطر المالية التشغيلية', measurement: 'risk_link', weight: 2, levels: ['department', 'organization'] },
    ],
  },
  {
    departmentKey: 'cs',
    departmentLabel: 'خدمة العملاء',
    criteria: [
      { dimension: 'performance', title: 'زمن الاستجابة والحل للمرة الأولى', measurement: 'manual_band', weight: 3, levels: ALL },
      { dimension: 'performance', title: 'رضا العملاء ومعالجة الشكاوى', measurement: 'manual_band', weight: 2, levels: ALL, evidenceRequired: true },
      { dimension: 'process_quality', title: 'إدارة التصعيد واتساق الخدمة', measurement: 'manual_band', weight: 2, levels: ['department', 'organization'] },
      { dimension: 'improvement_effectiveness', title: 'الاحتفاظ بالعملاء وتكرار المشكلات', measurement: 'manual_band', weight: 2, levels: ['department', 'organization'] },
    ],
  },
  {
    departmentKey: 'operations',
    departmentLabel: 'التشغيل',
    criteria: [
      { dimension: 'process_quality', title: 'كفاءة العمليات واستخدام الموارد', measurement: 'manual_band', weight: 3, levels: ALL },
      { dimension: 'process_quality', title: 'موثوقية سير العمل وجودة التسليم بين الأطراف', measurement: 'manual_band', weight: 2, levels: ALL },
      { dimension: 'risk', title: 'الأخطاء التشغيلية والتأخيرات', measurement: 'risk_link', weight: 2, levels: ALL },
      { dimension: 'compliance', title: 'خطط الاستمرارية والضوابط التشغيلية', measurement: 'manual_band', weight: 2, levels: ['department', 'organization'], evidenceRequired: true },
    ],
  },
  {
    departmentKey: 'quality',
    departmentLabel: 'الجودة',
    criteria: [
      { dimension: 'compliance', title: 'امتثال المعايير (ISO) ونتائج التقييمات', measurement: 'compliance_link', weight: 3, levels: ['department', 'organization'], standardCode: 'ISO9001' },
      { dimension: 'improvement_effectiveness', title: 'فعالية الإجراءات التصحيحية (CAPA)', measurement: 'manual_band', weight: 3, levels: ['department', 'organization'], evidenceRequired: true },
      { dimension: 'process_quality', title: 'ضبط الوثائق وإدارة عدم المطابقة', measurement: 'manual_band', weight: 2, levels: ['department', 'organization'] },
      { dimension: 'management_maturity', title: 'برنامج التدقيق الداخلي والتحسين المستمر', measurement: 'manual_band', weight: 2, levels: ['department', 'organization'] },
    ],
  },
  {
    departmentKey: 'organization',
    departmentLabel: 'المؤسسة ككل',
    criteria: [
      { dimension: 'performance', title: 'تحقيق الأهداف المؤسسية', measurement: 'manual_band', weight: 3, levels: ['organization'], questionTemplate: 'هل توجد أهداف مؤسسية معتمدة وموثقة لهذه الفترة؟' },
      { dimension: 'compliance', title: 'الامتثال المؤسسي الشامل', measurement: 'compliance_link', weight: 2, levels: ['organization'], standardCode: 'ISO9001' },
      { dimension: 'management_maturity', title: 'القيادة والتخطيط والمساءلة', measurement: 'manual_band', weight: 3, levels: ['organization'] },
      { dimension: 'management_maturity', title: 'ثقافة التحسين المستمر', measurement: 'manual_band', weight: 2, levels: ['organization'] },
      { dimension: 'process_quality', title: 'وضوح العمليات وتوحيدها', measurement: 'manual_band', weight: 2, levels: ['process', 'workflow', 'organization'] },
      { dimension: 'risk', title: 'التعرض المؤسسي للمخاطر', measurement: 'risk_link', weight: 2, levels: ['organization'] },
    ],
  },
];

function buildCriteria(specs: SeedCriterionSpec[], key: string): FrameworkCriterion[] {
  return specs.map((s, i) => ({
    id: `c-${key}-${i + 1}`,
    dimension: s.dimension,
    title: s.title,
    measurement: s.measurement,
    weight: s.weight,
    levels: s.levels ?? ALL,
    standardCode: s.standardCode,
    answerBandMap: s.answerBandMap,
    questionTemplate: s.questionTemplate,
    evidenceRequired: s.evidenceRequired,
    dataBinding: s.dataBinding,
    maturityHints: s.maturityHints,
    status: 'active' as const,
  }));
}

// NOTE: MATURITY_BAND_LABELS_AR moved to the client-safe UI labels module
// (src/components/pages/assessment/labels.ts) — this module sits behind the
// server-only db boundary and must never be imported by client components.

/**
 * Criterion-specific Arabic 5-level maturity guide (§6).
 * Prefers customized `criterion.maturityHints` when configured; falls
 * back to tailored, criterion-aware Arabic descriptions for frameworks
 * already seeded in RTDB before Phase 3C (backward compatible — no
 * destructive re-seed required).
 */
export function resolveCriterionMaturityGuide(
  criterion: Pick<FrameworkCriterion, 'id' | 'title' | 'dimension' | 'measurement' | 'maturityHints'>,
): string[] {
  if (Array.isArray(criterion.maturityHints) && criterion.maturityHints.length === 5) {
    return criterion.maturityHints;
  }
  const t = criterion.title;
  if (/الاستقطاب|التوظيف/.test(t)) {
    return [
      'توظيف ارتجالي بلا معايير واضحة أو قياس لفترة شغل الوظيفة.',
      'إجراءات توظيف غير موحدة وتأخير ملحوظ في سد الشواغر.',
      'مسار توظيف واضح وموثق بمعايير فرز ومقابلات معتمدة.',
      'مؤشرات زمن وجودة التوظيف متابعة دورياً بقرارات مبنية على بيانات.',
      'تخطيط استباقي للكفاءات وتحسين مستمر لمصادر وجودة الاستقطاب.',
    ];
  }
  if (/المستهدفات البيعية|الأهداف المؤسسية|تحقيق الأهداف/.test(t)) {
    return [
      'غياب مستهدفات معتمدة أو تراجع حاد دون إجراءات تصحيح.',
      'مستهدفات غير مستقرة وتحقيق متذبذب دون متابعة شهرية.',
      'مستهدفات معتمدة وموثقة ومتابعة دورياً بتحقيق مقبول.',
      'مراجعة دورية للانحرافات وخطط تصحيح موثقة ترفع نسبة التحقيق.',
      'تحقيق متجاوز للمستهدفات باستمرار مع مراجعة وتطوير دوري للخطة.',
    ];
  }
  if (/سجلات الموظفين|وثائق البيع|ضبط الوثائق/.test(t)) {
    return [
      'ملفات ووثائق ناقصة أو مبعثرة دون مسؤولية واضحة.',
      'توثيق جزئي مع تأخر في استكمال المستندات الأساسية.',
      'قائمة وثائق إلزامية محددة ومطبقة لمعظم السجلات.',
      'مراجعة دورية لاكتمال الوثائق وصلاحيتها بأدلة موثقة.',
      'ضبط آلي ودوري للوثائق مع تحديث استباقي لكل تغيير تنظيمي.',
    ];
  }
  if (/التسويات|الفصل بين المهام|ضوابط الاعتماد|ضوابط الدفع/.test(t)) {
    return [
      'غياب ضوابط الاعتماد أو الفصل بين المهام مع أخطاء متكررة.',
      'ضوابط مطبقة جزئياً وتسويات متأخرة.',
      'سياسات اعتماد وتسوية موثقة ومطبقة بانتظام.',
      'مراجعة دورية لأدلة المطابقة والاستثناءات دون تجاوزات غير مبررة.',
      'رقابة وقائية ومراجعة مستمرة تضمن صفر أخطاء جوهرية متكررة.',
    ];
  }
  if (/زمن الاستجابة|رضا العملاء|الشكاوى/.test(t)) {
    return [
      'تأخر كبير في الرد وحل الشكاوى مع تكرار تصعيد العملاء.',
      'معالجة تفاعلية للشكاوى دون التزام واضح بزمن الاستجابة.',
      'مستهدفات زمن استجابة وحل موثقة ومتابعة ضمن اتفاق مستوى الخدمة.',
      'قياس منتظم لرضا العملاء وتحليل أسباب الشكاوى المتكررة.',
      'تحسن مستدام في زمن الحل من المرة الأولى وانخفاض موثق في الشكاوى.',
    ];
  }
  if (/كفاءة العمليات|سير العمل|التسليم/.test(t)) {
    return [
      'عمليات غير موثقة واعتماد عالٍ على الأفراد مع تأخيرات متكررة.',
      'خطوات عمل جزئية واختناقات عند التسليم بين الأطراف.',
      'إجراءات تشغيل موحدة وموثقة ونقاط تسليم واضحة.',
      'قياس دوري لأداء العمليات ومعالجة الاختناقات بأدلة.',
      'تحسين مستمر للعمليات وتبسيط موثق يرفع الموثوقية والكفاءة.',
    ];
  }
  // Dimension-tailored fallback when custom title doesn't match a known pattern
  switch (criterion.dimension) {
    case 'performance':
      return [
        'غياب مستهدفات واضحة أو فجوة أداء حادة ومستمرة.',
        'أداء متذبذب دون متابعة منتظمة للمخرجات.',
        'مستهدفات محددة ومتابعة بتحقق مقبول.',
        'أداء مستقر وموثق مع معالجة الانحرافات في وقتها.',
        'أداء متفوق ومستدام وموثق بالبيانات.',
      ];
    case 'compliance':
      return [
        'عدم امتثال واضح وغياب أدلة أو ضوابط أساسية.',
        'امتثال جزئي مع فجوات موثقة تحتاج معالجة.',
        'تطبيق الضوابط الأساسية وتوثيق الأدلة المطلوبة.',
        'تحقق دوري من الامتثال بأدلة معتمدة وسارية.',
        'امتثال مستدام ومراجعة وقائية تمنع تكرار الفجوات.',
      ];
    case 'risk':
      return [
        'مخاطر حرجة غير مسيطر عليها أو حوادث متكررة.',
        'مخاطر مرتفعة مع ضوابط تخفيف غير مكتملة.',
        'مخاطر محددة ومتابعة بخطط معالجة موثقة.',
        'ضوابط فعالة تخفض المخاطر المتبقية لمستويات مقبولة.',
        'رصد استباقي للمخاطر وتحسين مستمر للضوابط الوقائية.',
      ];
    case 'process_quality':
      return [
        'عملية غير مستقرة وأخطاء متكررة بلا توثيق.',
        'استقرار محدود وتباين في جودة المخرجات.',
        'خطوات موحدة وموثقة بمعدل أخطاء مضبوط.',
        'قياس منتظم لجودة العملية ومعالجة الأسباب الجذرية.',
        'عملية محسنة باستمرار وموثوقيتها مثبتة بالبيانات.',
      ];
    case 'management_maturity':
      return [
        'إدارة ارتجالية بلا تخطيط أو مساءلة واضحة.',
        'ممارسات إشرافية غير منتظمة وتوثيق محدود.',
        'تخطيط ومتابعة ومساءلة موثقة بوضوح.',
        'مراجعة دورية للأداء وقرارات مبنية على بيانات.',
        'قيادة محفزة للتحسين المستمر ومشاركة المعرفة.',
      ];
    default:
      return [
        'إجراءات غير مكتملة أو مشكلات متكررة دون تحقق.',
        'تنفيذ جزئي لخطط التحسين بلا قياس أثر.',
        'تنفيذ الإجراءات المتفق عليها وتوثيق الأدلة.',
        'قياس النتائج بعد التنفيذ والتحقق من فعالية التحسين.',
        'تحسن مستدام مثبت بالبيانات وعدم عودة المشكلة.',
      ];
  }
}

/** Idempotent additive-only seeding (Phase 3A doctrine). */
export async function ensureAssessmentFrameworksSeed(): Promise<void> {
  const existing = await getAll<AssessmentFramework>(FRAMEWORK_TABLE);
  const presentKeys = new Set(existing.map((f) => f.departmentKey));
  for (const spec of SEED_FRAMEWORKS) {
    if (presentKeys.has(spec.departmentKey)) continue;
    const now = new Date().toISOString();
    const id = `afw-${spec.departmentKey}`;
    const framework: AssessmentFramework = {
      id,
      departmentKey: spec.departmentKey,
      departmentLabel: spec.departmentLabel,
      title: `إطار تقييم ${spec.departmentLabel}`,
      version: 1,
      criteria: buildCriteria(spec.criteria, spec.departmentKey),
      status: 'active',
      createdBy: 'system_seed',
      createdAt: now,
      updatedAt: now,
      history: [{ at: now, actorId: 'system_seed', field: 'framework', from: null, to: 'created', note: 'البذر الأولي — قالب قابل للتخصيص' }],
    };
    await createRecordWithId(FRAMEWORK_TABLE, id, stripUndefined(framework) as unknown as Record<string, unknown>);
  }
}

// ── Weight validation (§7.3) — deterministic, testable ─────────

export interface WeightValidation {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function validateFrameworkCriteria(
  criteria: Array<Pick<FrameworkCriterion, 'weight' | 'dimension' | 'title'>>,
): WeightValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!Array.isArray(criteria) || criteria.length === 0) {
    errors.push('الإطار يحتاج معياراً واحداً على الأقل.');
    return { valid: false, errors, warnings };
  }
  for (const [i, c] of criteria.entries()) {
    if (!c.title || !String(c.title).trim()) errors.push(`المعيار رقم ${i + 1} يحتاج عنواناً.`);
    if (typeof c.weight !== 'number' || !Number.isFinite(c.weight) || c.weight <= 0) {
      errors.push(`وزن المعيار «${c.title || i + 1}» يجب أن يكون رقماً موجباً.`);
    }
    if (!c.dimension) errors.push(`المعيار «${c.title || i + 1}» يحتاج بعداً.`);
  }
  // Dimension balance warning (not an error — weights are configurable).
  const byDim = new Map<string, number>();
  for (const c of criteria) byDim.set(c.dimension, (byDim.get(c.dimension) ?? 0) + c.weight);
  const total = criteria.reduce((s, c) => s + c.weight, 0);
  for (const [dim, w] of byDim) {
    if (w / total > 0.6) warnings.push(`البعد ${dim} يستحوذ على أكثر من 60% من الأوزان — راجع التوازن.`);
  }
  return { valid: errors.length === 0, errors, warnings };
}

/**
 * Criteria modification bumps the framework version and archives the
 * previous criteria in history — past assessments keep their snapshots.
 */
export async function updateFrameworkCriteria(
  framework: AssessmentFramework,
  nextCriteria: FrameworkCriterion[],
  actorId: string,
  now: string,
): Promise<AssessmentFramework> {
  const validation = validateFrameworkCriteria(nextCriteria);
  if (!validation.valid) {
    throw new Error(`أوزان/معايير غير صالحة: ${validation.errors.join(' ')}`);
  }
  const changed = JSON.stringify(framework.criteria) !== JSON.stringify(nextCriteria);
  const next: AssessmentFramework = pushHistory(
    {
      ...framework,
      criteria: nextCriteria,
      version: changed ? framework.version + 1 : framework.version,
      status: framework.status,
      updatedAt: now,
    },
    {
      at: now,
      actorId,
      field: 'criteria',
      from: `v${framework.version}`,
      to: changed ? `v${framework.version + 1}` : `v${framework.version}`,
      note: changed ? 'تعديل المعايير — النسخة السابقة محفوظة' : 'تحديث دون تغيير المعايير',
    },
  );
  return next;
}

export async function getFramework(id: string): Promise<AssessmentFramework | null> {
  return getById<AssessmentFramework>(FRAMEWORK_TABLE, id);
}

export async function saveFramework(next: AssessmentFramework): Promise<void> {
  await updateRecord(FRAMEWORK_TABLE, next.id, stripUndefined(next) as unknown as Record<string, unknown>);
}
