// ══════════════════════════════════════════════════════════════
//  EXECUTIVE INSIGHTS — Deterministic Engine (Phase 3 §10/§G)
//
//  Turns VERIFIED operational data into management-facing insight
//  FACTS. Every insight carries: what was detected, the period, the
//  affected population, evidence (record ids/counts), why it matters,
//  limitations, and suggested management attention.
//
//  HARD RULES (§10):
//    • Arithmetic only — no AI, no narrative invention, no causation.
//    • Correlation is never presented as causation; interpretations
//      are limited to what the records show.
//    • Descriptive observations never become accusations — the tone
//      stays "pattern + evidence + suggested investigation".
//    • Missing data is a stated limitation, never a negative verdict.
//
//  Deterministic thresholds are exported constants (test-pinned).
// ══════════════════════════════════════════════════════════════

import { isActiveFollowUp, isOverdueFollowUp } from '@/lib/metrics/followUpMetrics';
import { isOverdueCAPA, isTerminalCAPA } from '@/lib/metrics/capaMetrics';
import { isEffectiveDeduction } from '@/lib/quality-deductions/domain';

export type InsightLevel = 'info' | 'attention' | 'urgent';

export type InsightKind =
  | 'RISK_TREND_WORSENING'
  | 'RISK_MONITORING_GAP'
  | 'KPI_NOTABLE_DROP'
  | 'KPI_NOTABLE_RISE'
  | 'RECURRING_QUALITY_OBSERVATIONS'
  | 'RECURRING_FOLLOW_UP_PATTERNS'
  | 'OVERDUE_CAPA_CONCENTRATION'
  | 'ACTIVE_CASES_AGING'
  | 'DEDUCTIONS_CONCENTRATION';

export interface ExecutiveInsight {
  kind: InsightKind;
  level: InsightLevel;
  /** Arabic headline (facts only). */
  title: string;
  /** What was detected — the deterministic fact, with numbers. */
  what: string;
  /** The reporting window (label). */
  period: string;
  /** Affected population (employees / departments / org). */
  population: string;
  /** Evidence: record counts + ids (traceability, bounded). */
  evidence: {
    recordCount: number;
    recordIds: string[];
    employeeIds: string[];
    departments: string[];
  };
  /** Why this deserves management attention (Arabic, factual). */
  whyItMatters: string;
  /** Missing data / scope limitations (Arabic). */
  limitations: string[];
  /** Suggested investigation — never an automated decision. */
  suggestedAttention: string;
}

// ── Deterministic thresholds (documented, test-pinned) ──
export const INSIGHT_THRESHOLDS = {
  /** Risk-level band entry for "urgent" trend calls (canonical band). */
  riskHighBand: 26,
  /** KPI percentage-point drop/rise to flag (kpi-reporting parity). */
  kpiDeltaPoints: 5,
  /** Same issue key occurrences to count as recurring. */
  recurringOccurrences: 3,
  /** Days an active follow-up may age before "aging" is flagged. */
  agingDays: 30,
  /** Overdue CAPAs in one department to flag concentration. */
  overdueCapaPerDepartment: 3,
  /** Effective quality deductions in one department to flag concentration. */
  deductionsPerDepartment: 5,
  /** Zero-follow-up months in the window to flag a monitoring gap. */
  monitoringGapMonths: 1,
  /** Max record ids carried per insight (bounded payload). */
  maxEvidenceIds: 12,
} as const;

function daysBetween(fromIso: unknown, toIso: unknown): number | null {
  if (typeof fromIso !== 'string' || typeof toIso !== 'string') return null;
  const a = Date.parse(fromIso);
  const b = Date.parse(toIso);
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return null;
  return Math.floor((b - a) / 86_400_000);
}

function departmentOf(record: Record<string, any>, fallback: string): string {
  return typeof record.department === 'string' && record.department ? record.department : fallback;
}

// ─────────────────────────────────────────────────────────────
//  Input — scope-filtered records + precomputed canonical series
// ─────────────────────────────────────────────────────────────

export interface InsightsInput {
  windowMonths: readonly string[];
  periodLabel: string;
  /** Monthly canonical risk series (risk-intelligence trend output). */
  riskTrend: ReadonlyArray<{ monthKey: string; averageScore: number | null; monitoredEmployees: number; sourceCounts: { followUps: number } }>;
  /** Monthly frozen KPI score per employee (snapshot-derived). */
  kpiSeries: ReadonlyArray<{ employeeId: string; employeeName: string; month: string; score: number | null }>;
  followUps: ReadonlyArray<Record<string, any>>;
  observations: ReadonlyArray<Record<string, any>>;
  qualityDeductions: ReadonlyArray<Record<string, any>>;
  capaCases: ReadonlyArray<Record<string, any>>;
  /** §DYNAMIC-LABELS — configured follow-up-type labels (key → label)
   *  from the master-data table, so dynamically added/renamed
   *  categories present their configured label in management-facing
   *  insight text. Unknown keys fall back to the stored value. */
  followUpTypeLabels?: Readonly<Record<string, string>>;
  now: Date;
}

export function buildExecutiveInsights(input: InsightsInput): ExecutiveInsight[] {
  const insights: ExecutiveInsight[] = [];
  const t = INSIGHT_THRESHOLDS;
  const push = (i: ExecutiveInsight) => insights.push(i);

  // ── 1) Risk trend worsening (org average over scored months) ──
  const scored = input.riskTrend.filter((m) => m.averageScore !== null);
  if (scored.length >= 2) {
    const a = scored[scored.length - 2];
    const b = scored[scored.length - 1];
    const delta = Math.round(((b.averageScore ?? 0) - (a.averageScore ?? 0)) * 10) / 10;
    if (delta > 0) {
      push({
        kind: 'RISK_TREND_WORSENING',
        level: (b.averageScore ?? 0) >= t.riskHighBand ? 'urgent' : 'attention',
        title: `ارتفاع متوسط درجات الخطر التنظيمية بمقدار ${delta} نقطة`,
        what: `متوسط درجات الخطر الشهرية ارتفع من ${a.averageScore} في ${a.monthKey} إلى ${b.averageScore} في ${b.monthKey} (حساب قانوني شهر-مُنسب عبر محرك المخاطر القانوني).`,
        period: input.periodLabel,
        population: 'الموظفون ضمن نطاق صلاحياتك',
        evidence: {
          recordCount: b.sourceCounts.followUps + (input.riskTrend[input.riskTrend.length - 1]?.sourceCounts.followUps ?? 0),
          recordIds: [],
          employeeIds: [],
          departments: [],
        },
        whyItMatters: 'ارتفاع متوسط الخطر يعني تزايد العوامل المسجلة (متابعات/خصومات/شكاوى/كابا) — يحتاج توجيهاً إدارياً قبل تحوله لحالات حرجة.',
        limitations: [
          'المقارنة بين شهرين مسجلين فقط — الأشهر الأخرى قد تكون بدون بيانات.',
          'الأرقام تعتمد على التغطية الرصدية: شهر بمتابعات أقل قد يبدو أفضل زوراً.',
        ],
        suggestedAttention: 'مراجعة أعلى عوامل الخطر لكل قسم في مركز المخاطر مع فتح سجلات المصدر لكل موظف.',
      });
    }
  }

  // ── 2) Monitoring gap (zero follow-up months — honesty disclosure) ──
  const gapMonths = input.riskTrend.filter((m) => m.sourceCounts.followUps === 0).map((m) => m.monthKey);
  if (gapMonths.length >= t.monitoringGapMonths) {
    push({
      kind: 'RISK_MONITORING_GAP',
      level: 'info',
      title: `${gapMonths.length} شهر بدون أي سجلات متابعة جودة مسجلة`,
      what: `الأشهر التالية لا تحتوي أي سجلات متابعة ضمن نطاق صلاحياتك: ${gapMonths.join('، ')}.`,
      period: input.periodLabel,
      population: 'النطاق المؤسسي ضمن صلاحياتك',
      evidence: { recordCount: 0, recordIds: [], employeeIds: [], departments: [] },
      whyItMatters: 'غياب سجلات الرصد يجعل أي قراءة للأداء أو الخطر في هذه الأشهر غير موثوقة — لا يمكن تمييز عدم وجود مشكلات من عدم تسجيلها.',
      limitations: ['قد يكون الرصد يتم خارج صلاحياتك أو فعلاً متوقفاً — الرقابة نفسها غير مرئية من هذه النافذة.'],
      suggestedAttention: 'التأكد من استمرارية نشاط فريق الجودة في هذه الفترات قبل الاعتماد على مؤشراتها.',
    });
  }

  // ── 3) KPI notable drops / rises (frozen scores, point deltas) ──
  {
    const byEmployee = new Map<string, { name: string; byMonth: Map<string, number> }>();
    for (const k of input.kpiSeries) {
      if (k.score === null) continue;
      let entry = byEmployee.get(k.employeeId);
      if (!entry) { entry = { name: k.employeeName, byMonth: new Map() }; byEmployee.set(k.employeeId, entry); }
      entry.byMonth.set(k.month, k.score);
    }
    const months = [...input.windowMonths].sort();
    for (let i = 1; i < months.length; i++) {
      const prev = months[i - 1];
      const cur = months[i];
      for (const [employeeId, entry] of byEmployee) {
        const a = entry.byMonth.get(prev);
        const b = entry.byMonth.get(cur);
        if (a === undefined || b === undefined) continue;
        const delta = Math.round((b - a) * 10) / 10;
        if (delta <= -t.kpiDeltaPoints) {
          push({
            kind: 'KPI_NOTABLE_DROP',
            level: delta <= -(t.kpiDeltaPoints * 2) ? 'urgent' : 'attention',
            title: `تراجع ملحوظ في درجة KPI لـ ${entry.name} (${delta} نقطة)`,
            what: `درجة KPI المجمدة (لقطة الشهر) انتقلت من ${a} في ${prev} إلى ${b} في ${cur}.`,
            period: `${prev} → ${cur}`,
            population: `موظف: ${entry.name}`,
            evidence: { recordCount: 2, recordIds: [prev, cur], employeeIds: [employeeId], departments: [] },
            whyItMatters: 'تراجع الدرجة المجمدة يعني زيادة الخصومات المعتمدة أو تراجع الجودة المسجلة في الشهرين — يستحق مراجعة السبب قبل أثره على التقييم السنوي.',
            limitations: ['الدرجات تجميدات لقطات رسمية — لا تعاد صياغتها؛ نقص اعتماد الملاحظات قد يرفع الدرجة ظاهرياً.'],
            suggestedAttention: 'فتح تقرير الموظف الشهري ومراجعة الملاحظات المعتمدة وخصومات النقاط مع المسؤول المباشر.',
          });
        } else if (delta >= t.kpiDeltaPoints) {
          push({
            kind: 'KPI_NOTABLE_RISE',
            level: 'info',
            title: `تحسن ملحوظ في درجة KPI لـ ${entry.name} (+${delta} نقطة)`,
            what: `درجة KPI المجمدة انتقلت من ${a} في ${prev} إلى ${b} في ${cur}.`,
            period: `${prev} → ${cur}`,
            population: `موظف: ${entry.name}`,
            evidence: { recordCount: 2, recordIds: [prev, cur], employeeIds: [employeeId], departments: [] },
            whyItMatters: 'تحسن مستند إلى لقطات رسمية — قابل للاعتماد في تقييم الأثر الإيجابي للإجراءات التصحيحية السابقة.',
            limitations: ['قد يعكس التحسن غياب ملاحظات سلبية مسجلة وليس تغيراً فعلياً في الأداء.'],
            suggestedAttention: 'التحقق من استمرارية التغطية الرصدية للتحقق من استدامة التحسن.',
          });
        }
      }
    }
  }

  // ── 4) Recurring quality observations (employee + category ≥ N) ──
  {
    const groups = new Map<string, { employeeId: string; categoryName: string; ids: string[]; departments: Set<string> }>();
    for (const o of input.observations) {
      const employeeId = typeof o.employeeId === 'string' ? o.employeeId : '';
      if (!employeeId) continue;
      const categoryName = typeof o.categoryName === 'string' && o.categoryName ? o.categoryName : (typeof o.categoryId === 'string' ? o.categoryId : 'غير مصنفة');
      const key = `${employeeId}|${categoryName}`;
      let g = groups.get(key);
      if (!g) { g = { employeeId, categoryName, ids: [], departments: new Set() }; groups.set(key, g); }
      g.ids.push(String(o.id ?? ''));
      g.departments.add(departmentOf(o, 'غير محدد'));
    }
    for (const [, g] of groups) {
      if (g.ids.length < t.recurringOccurrences) continue;
      push({
        kind: 'RECURRING_QUALITY_OBSERVATIONS',
        level: g.ids.length >= t.recurringOccurrences * 2 ? 'urgent' : 'attention',
        title: `تكرار ملاحظات الجودة نفسها ${g.ids.length} مرات (نمط متكرر)`,
        what: `تكرار ${g.ids.length} ملاحظة جودة من التصنيف «${g.categoryName}» على الموظف ${g.employeeId} خلال نافذة التحليل.`,
        period: input.periodLabel,
        population: `موظف: ${g.employeeId}`,
        evidence: { recordCount: g.ids.length, recordIds: g.ids.slice(0, t.maxEvidenceIds), employeeIds: [g.employeeId], departments: [...g.departments] },
        whyItMatters: 'التكرار عبر فترة طويلة يشير إلى مشكلة لم تُحل جذرياً رغم المتابعة المستمرة.',
        limitations: ['التصنيف كما هو محفوظ في السجلات — التصنيفات القديمة قد تختلف عن الحالية.'],
        suggestedAttention: 'تحليل السبب الجذري وفتح/مراجعة إجراء تصحيحي (CAPA) لهذا النمط تحديداً.',
      });
    }
  }

  // ── 5) Recurring follow-up patterns (employee + type ≥ N) ──
  {
    const groups = new Map<string, { employeeId: string; type: string; ids: string[] }>();
    for (const f of input.followUps) {
      const employeeId = typeof f.employeeId === 'string' ? f.employeeId : '';
      if (!employeeId) continue;
      const type = typeof f.followUpType === 'string' && f.followUpType ? f.followUpType : 'other';
      const key = `${employeeId}|${type}`;
      let g = groups.get(key);
      if (!g) { g = { employeeId, type, ids: [] }; groups.set(key, g); }
      g.ids.push(String(f.id ?? ''));
    }
    for (const [, g] of groups) {
      if (g.ids.length < t.recurringOccurrences) continue;
      // §DYNAMIC-LABELS — the configured label when resolvable; the raw
      // stored value stays the fallback (never invented, never merged).
      const typeLabel = (g.type && input.followUpTypeLabels?.[g.type]) || g.type;
      push({
        kind: 'RECURRING_FOLLOW_UP_PATTERNS',
        level: 'attention',
        title: `نمط متابعة متكرر (${g.ids.length} سجلات رصد من النوع نفسه)`,
        what: `${g.ids.length} سجلات رصد داخلي من نوع «${typeLabel}» على الموظف ${g.employeeId} خلال نافذة التحليل.`,
        period: input.periodLabel,
        population: `موظف: ${g.employeeId}`,
        evidence: { recordCount: g.ids.length, recordIds: g.ids.slice(0, t.maxEvidenceIds), employeeIds: [g.employeeId], departments: [] },
        whyItMatters: 'الأنماط المتكررة هي أقوى مؤشر على مشكلة تشغيلية ثابتة تحتاج تدخلاً منظماً لا متابعات فردية.',
        limitations: ['أنواع المتابعة مفردات محفوظة — قد تحمل معانٍ مختلفة بين الفترات.'],
        suggestedAttention: 'مراجعة السجلات المرجعية في مركز المتابعة وتقييم الحاجة لإجراء تصحيحي رسمي.',
      });
    }
  }

  // ── 6) Overdue CAPA concentration per department ──
  {
    const byDept = new Map<string, { ids: string[]; employees: Set<string> }>();
    for (const c of input.capaCases) {
      if (isTerminalCAPA(c) || !isOverdueCAPA(c, input.now)) continue;
      const dept = departmentOf(c, 'غير محدد');
      let g = byDept.get(dept);
      if (!g) { g = { ids: [], employees: new Set() }; byDept.set(dept, g); }
      g.ids.push(String(c.id ?? ''));
      if (typeof c.employeeId === 'string') g.employees.add(c.employeeId);
    }
    for (const [dept, g] of byDept) {
      if (g.ids.length < t.overdueCapaPerDepartment) continue;
      push({
        kind: 'OVERDUE_CAPA_CONCENTRATION',
        level: 'urgent',
        title: `تركّز حالات CAPA متأخرة في «${dept}» (${g.ids.length} حالات)`,
        what: `${g.ids.length} إجراءات تصحيحية تجاوزت تاريخ الاستحقاق في القسم.`,
        period: 'عند وقت التوليد (حالة حالية)',
        population: `القسم: ${dept}`,
        evidence: { recordCount: g.ids.length, recordIds: g.ids.slice(0, t.maxEvidenceIds), employeeIds: [...g.employees].slice(0, t.maxEvidenceIds), departments: [dept] },
        whyItMatters: 'الإجراءات التصحيحية المتأخرة تعني مخاطر مفتوحة بدون معالجة — أعلى أولوية تصعيد إداري.',
        limitations: ['التأخير يحسب من تاريخ الاستحقاق المحفوظ أو قاعدة SLA القانونية.'],
        suggestedAttention: 'إعادة جدولة المسؤوليات وتعيين مالك واضح وتاريخ استحقاق جديد لكل حالة متأخرة.',
      });
    }
  }

  // ── 7) Active follow-up cases aging (≥ N days active) ──
  {
    const aging = input.followUps.filter((f) => {
      if (!isActiveFollowUp(f)) return false;
      const age = daysBetween(f.createdAt, input.now.toISOString());
      return age !== null && age >= INSIGHT_THRESHOLDS.agingDays;
    });
    if (aging.length >= 3) {
      push({
        kind: 'ACTIVE_CASES_AGING',
        level: 'attention',
        title: `${aging.length} متابعة نشطة تجاوزت ${t.agingDays} يوماً بدون إغلاق`,
        what: `متابعات مفتوحة عمرها ${t.agingDays} يوماً أو أكثر منذ إنشائها.`,
        period: 'عند وقت التوليد (حالة حالية)',
        population: 'الموظفون المرصودون ضمن نطاق صلاحياتك',
        evidence: {
          recordCount: aging.length,
          recordIds: aging.slice(0, t.maxEvidenceIds).map((f) => String(f.id ?? '')),
          employeeIds: [...new Set(aging.map((f) => f.employeeId).filter(Boolean))].slice(0, t.maxEvidenceIds),
          departments: [...new Set(aging.map((f) => departmentOf(f, 'غير محدد')))],
        },
        whyItMatters: 'المتابعات المفتوحة طويلاً تفقد أثرها التصحيحي وتشير إلى اختناق في دورة الإغلاق.',
        limitations: ['العمر يحسب من تاريخ الإنشاء — بعض الحالات طويلة الأمد بالتصميم.'],
        suggestedAttention: 'مراجعة المسؤول عن الإغلاق لكل حالة وتحديد خطة إنهاء أو إغلاق مع مبرر موثق.',
      });
    }
  }

  // ── 8) Quality deductions concentration per department ──
  {
    const byDept = new Map<string, { ids: string[]; totalDays: number }>();
    for (const d of input.qualityDeductions) {
      const dept = departmentOf(d, 'غير محدد');
      let g = byDept.get(dept);
      if (!g) { g = { ids: [], totalDays: 0 }; byDept.set(dept, g); }
      g.ids.push(String(d.id ?? ''));
      g.totalDays += typeof d.deductionDays === 'number' ? d.deductionDays : 0;
    }
    for (const [dept, g] of byDept) {
      if (g.ids.length < t.deductionsPerDepartment) continue;
      push({
        kind: 'DEDUCTIONS_CONCENTRATION',
        level: 'attention',
        title: `تركّز خصومات الجودة في «${dept}» (${g.ids.length} خصومات، ${g.totalDays} أيام)`,
        what: `${g.ids.length} خصم جودة فعّال (معتمد وغير مؤرشف) في القسم خلال نافذة التحليل.`,
        period: input.periodLabel,
        population: `القسم: ${dept}`,
        evidence: { recordCount: g.ids.length, recordIds: g.ids.slice(0, t.maxEvidenceIds), employeeIds: [], departments: [dept] },
        whyItMatters: 'تركّز الخصومات في قسم واحد يشير إلى مشكلة عملية أو معيارية تحتاج تدخلاً جماعياً لا فردياً.',
        limitations: ['الخصومات المعلقة/المرفوضة مستبعدة (قاعدة WORKFLOW القانونية).'],
        suggestedAttention: 'ورشة مراجعة مع إدارة القسم لتحليل الأسباب المشتركة وتحديث التدريب أو الإجراءات.',
      });
    }
  }

  // Stable order: urgent first, then attention, then info; kind as tiebreak.
  const levelRank = { urgent: 0, attention: 1, info: 2 } as const;
  return insights.sort((a, b) => levelRank[a.level] - levelRank[b.level] || a.kind.localeCompare(b.kind));
}
