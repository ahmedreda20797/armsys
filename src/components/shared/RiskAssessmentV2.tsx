'use client';

// ══════════════════════════════════════════════════════════════
//  Risk Assessment risk-v2 — presentation components
//
//  Renders the canonical `riskAssessment` envelope the three Risk
//  Center routes return. This component NEVER computes a risk value:
//  classification, index, status, confidence and counts are displayed
//  verbatim from the engine, and null is displayed as "not assessed" —
//  never as zero.
//
//  The index is مؤشر الخطر — a position on the risk matrix (0–100),
//  explicitly NOT a probability (the explanation is shown once per
//  surface, §6.7).
//
//  §I18N-BOUNDARY — every label here is an application-owned enum
//  caption ([ar, en] pairs picked by the active locale). Business data
//  (names, categories from records) renders as-is.
// ══════════════════════════════════════════════════════════════

import { Info, ShieldAlert, ShieldCheck, ShieldQuestion, Zap } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { T } from '@/lib/i18n/T';
import { translateUIText } from '@/lib/i18n/ui-text';
import { useLanguage } from '@/lib/i18n/language-context';
import { formatInteger, formatMonthKey } from '@/lib/i18n/format';
import type { Locale } from '@/lib/i18n/dictionary';
import type {
  TraceIncident,
  TraceRecordSummaries,
  V2CountSummary,
  V2DimensionRow,
  V2EmployeeRow,
  V2ListAssessment,
  V2TraceAssessment,
} from '@/lib/risk-assessment/contract';
import type {
  AssessmentStatus,
  ConfidenceLevel,
  CorrectiveEffectiveness,
  EvidenceReason,
  KpiSignal,
  RiskClassification,
  RiskDimension,
  RiskSource,
} from '@/lib/risk-assessment/types';
import { categoryLabel, capaIssueCategoryLabel, capaRootCauseLabel, sourceLabel } from '@/lib/risk-assessment/presentation';

// ─────────────────────────────────────────────────────────────
//  §1.4 presentation — raw ids / keys never render as labels
//
//  The server resolves labels AFTER the restricted-source projection
//  and ships them beside every key (`categoryLabel`, `rootCauseLabel`,
//  `*Label` on record summaries). The client NEVER resolves a key the
//  server did not label — a missing label means a restricted source,
//  so the raw key must not be printed either.
// ─────────────────────────────────────────────────────────────

/** Business label of a category key — server label, else a readable fallback (never the raw key). */
function shownCategory(incident: TraceIncident, locale?: Locale): string {
  const key = incident.scenarioCategory ?? incident.category;
  const serverLabel = incident.scenarioCategory === incident.category ? incident.categoryLabel : undefined;
  return serverLabel ?? categoryLabel(key, locale);
}

/** Summary table of each source inside the trace response's `records`. */
const SUMMARY_TABLE_OF: Partial<Record<RiskSource, keyof TraceRecordSummaries>> = {
  followUp: 'followUps',
  observation: 'observations',
  qualityDeduction: 'qualityDeductions',
  hrDeduction: 'hrDeductions',
  complaint: 'complaints',
  capa: 'capaCases',
};

/**
 * The display title of a traced record: its summary (resolved
 * server-side) → a localized "Source — day" fallback. The database id
 * is NEVER shown as a title (§1.4).
 */
function recordTitle(
  source: RiskSource,
  recordId: string,
  day: string | null | undefined,
  records: TraceRecordSummaries | null | undefined,
  locale?: Locale,
): string {
  const table = records && SUMMARY_TABLE_OF[source];
  const summary = table ? (records[table] as Array<Record<string, unknown>>).find((r) => r.id === recordId) : undefined;
  const summaryTitle = summary ? summaryTitleOf(source, summary, locale) : null;
  return summaryTitle ?? `${SOURCE_LABEL[source]?.[locale === 'en' ? 1 : 0] ?? sourceLabel(source, locale)} — ${day ?? '—'}`;
}

function summaryTitleOf(source: RiskSource, summary: Record<string, unknown>, locale?: Locale): string | null {
  const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const day = text(summary.date) ?? text(summary.observationDate) ?? text(summary.deductionDate) ?? text(summary.createdAt)?.slice(0, 10);
  switch (source) {
    case 'followUp':
      return text(summary.subject) ?? sourceLabel(source, locale);
    case 'observation':
      return text(summary.categoryLabel) ?? sourceLabel(source, locale);
    case 'qualityDeduction':
      return text(summary.description) ?? text(summary.typeLabel) ?? sourceLabel(source, locale);
    case 'hrDeduction':
      return text(summary.reason) ?? text(summary.typeLabel) ?? sourceLabel(source, locale);
    case 'complaint':
      return text(summary.title) ?? text(summary.complaintTypeLabel) ?? sourceLabel(source, locale);
    case 'capa':
      return text(summary.title) ?? sourceLabel(source, locale);
    default:
      return null;
  }
}

// ─────────────────────────────────────────────────────────────
//  Enum labels — application-owned system vocabulary
// ─────────────────────────────────────────────────────────────

const CLASS_LABEL: Record<RiskClassification, [string, string]> = {
  low: ['منخفض', 'Low'],
  medium: ['متوسط', 'Medium'],
  high: ['مرتفع', 'High'],
  critical: ['حرج', 'Critical'],
};

const STATUS_LABEL: Record<AssessmentStatus, [string, string]> = {
  ASSESSED: ['تم التقييم', 'Assessed'],
  NO_IDENTIFIED_RISK: ['لا توجد مخاطر محددة', 'No identified risk'],
  PENDING_VERIFICATION: ['بانتظار التحقق', 'Pending verification'],
  INSUFFICIENT_DATA: ['بيانات غير كافية', 'Insufficient data'],
};

const STATUS_HINT: Record<AssessmentStatus, [string, string]> = {
  ASSESSED: ['التقييم مبني على حوادث موثقة ضمن الفترة', 'Based on verified incidents in the frame'],
  NO_IDENTIFIED_RISK: ['توجد تغطية منهجية ولا حوادث موثقة — وليست «صفر خطر»', 'Systematic coverage exists with no verified incidents — not “zero risk”'],
  PENDING_VERIFICATION: ['توجد سجلات غير محسومة تحتاج تحققًا', 'Unresolved records await verification'],
  INSUFFICIENT_DATA: ['لا توجد تغطية منهجية كافية لإصدار تقييم', 'No systematic coverage to assess'],
};

const CONFIDENCE_LABEL: Record<ConfidenceLevel, [string, string]> = {
  HIGH: ['ثقة مرتفعة', 'High confidence'],
  MEDIUM: ['ثقة متوسطة', 'Medium confidence'],
  LOW: ['ثقة منخفضة', 'Low confidence'],
};

const DIMENSION_LABEL: Record<RiskDimension, [string, string]> = {
  quality: ['الجودة', 'Quality'],
  operational: ['التشغيل', 'Operations'],
  attendance: ['الحضور والالتزام', 'Attendance'],
  conduct: ['السلوك', 'Conduct'],
  customer: ['العملاء', 'Customers'],
  process: ['العملية والتنظيم', 'Process'],
};

const KPI_SIGNAL_LABEL: Record<KpiSignal, [string, string]> = {
  SUSTAINED_DECLINE: ['تراجع مستمر في نتائج الأداء', 'Sustained performance decline'],
  UNSUPPORTED_SIGNAL: ['تراجع في الأداء دون حادثة موثقة مرافقة', 'Performance decline without a verified incident'],
  INSUFFICIENT_DATA: ['نتائج أداء غير كافية لتحديد اتجاه', 'Not enough scored months'],
  NONE: ['لا يوجد اتجاه تراجع مستمر', 'No sustained decline'],
};

const CORRECTIVE_LABEL: Record<CorrectiveEffectiveness, [string, string]> = {
  NOT_VERIFIED: ['إجراء مكتمل دون تحقق من الفعالية', 'Completed, effectiveness unverified'],
  EFFECTIVE: ['إجراء فعّال (تم التحقق)', 'Verified effective'],
  NOT_EFFECTIVE: ['إجراء غير فعّال', 'Verified not effective'],
  FAILED: ['فشل الإجراء التصحيحي (تكرار/إعادة فتح)', 'Corrective action failed (recurrence/reopened)'],
  OVERDUE: ['إجراء متأخر عن الموعد', 'Corrective action overdue'],
  NONE: ['لا توجد إجراءات مرتبطة', 'No linked corrective actions'],
};

const SOURCE_LABEL: Record<RiskSource, [string, string]> = {
  followUp: ['متابعة يومية', 'Follow-up'],
  observation: ['ملاحظة جودة', 'Observation'],
  qualityDeduction: ['خصم جودة', 'Quality deduction'],
  hrDeduction: ['خصم موارد بشرية', 'HR deduction'],
  attendance: ['نتيجة حضور', 'Attendance result'],
  complaint: ['شكوى عميل', 'Complaint'],
  capa: ['كابا', 'CAPA'],
};

/** Why a record is pending / excluded — [ar, en] pairs; unknown codes render raw. */
const REASON_LABEL: Record<string, [string, string]> = {
  // §4 RECORD-DOCTRINE — a follow-up is a documented internal record;
  // attachments are supporting evidence, never a condition.
  UNCORROBORATED: ['متابعة داخلية مسجلة — بانتظار التحقق', 'Internal follow-up recorded — awaiting verification'],
  INTERNAL_PENDING_VERIFICATION: ['متابعة داخلية مسجلة — بانتظار التحقق', 'Internal follow-up recorded — awaiting verification'],
  MISSING_EMPLOYEE_ATTRIBUTION: ['لا يوجد موظف محدد على السجل', 'Missing employee attribution'],
  INSUFFICIENT_INCIDENT_DETAILS: ['تفاصيل الحادثة غير كافية', 'Insufficient incident details'],
  CANCELLED: ['متابعة ملغاة', 'Cancelled'],
  NON_INCIDENT_TYPE: ['نوع تطويري/إيجابي — ليست حادثة', 'Development/positive type — not an incident'],
  AWAITING_APPROVAL: ['بانتظار الاعتماد', 'Awaiting approval'],
  REJECTED: ['مرفوض', 'Rejected'],
  ARCHIVED: ['مؤرشف — سجل تاريخي', 'Archived'],
  MIGRATED_DUPLICATE: ['نسخة مكررة بعد الترحيل', 'Migration duplicate'],
  BONUS: ['ملاحظة مكافأة', 'Bonus'],
  NOT_A_DEDUCTION: ['ملاحظة إرشادية دون خصم', 'Non-deduction note'],
  ATTRIBUTION_UNDETERMINED: ['المسؤولية غير محددة في السجل', 'Responsibility undetermined'],
  UNLINKED: ['غير مرتبطة بموظف', 'Unlinked to any person'],
  RCA_PENDING: ['تحليل السبب الجذري غير مكتمل', 'Root-cause analysis pending'],
  NO_ASSOCIATED_EMPLOYEE: ['سبب بشري دون موظف مرتبط', 'Human cause with no associated employee'],
  AWAITING_FINALIZATION: ['يوم محسوم بطلب معلق', 'Day held by a pending request'],
  APPROVED: ['إجازة/إذن معتمد', 'Approved leave'],
  WAIVED: ['يوم معفى', 'Waived'],
  ALLOWANCE: ['ضمن بدل الغياب الشهري', 'Within the free absence allowance'],
  NO_RECORD: ['لا يوجد سجل حضور', 'No attendance record'],
  NON_EVENT: ['يوم حضور طبيعي', 'Normal presence day'],
  FUTURE_DATED: ['تاريخ السجل لاحق لليوم', 'Dated after today'],
  SOURCE_UNAVAILABLE: ['المصدر غير متاح', 'Source unavailable'],
  SOURCE_UNAUTHORIZED: ['المصدر غير مصرح لك بعرضه', 'Source not authorized for you'],
};

const label = (locale: Locale | undefined, pair: [string, string]): string =>
  locale === 'en' ? pair[1] : pair[0];

const INDEX_EXPLANATION = 'موضع مصفوفة الخطر (الخطورة × الاحتمال) على مقياس 0–100 — ليس احتمال وقوع';

/** The classification palette — same colors the v1 bands use. */
function classColor(classification: RiskClassification): { color: string; bg: string; border: string; dot: string } {
  switch (classification) {
    case 'critical': return { color: 'text-red-400', bg: 'bg-red-500/10', border: 'border-red-500/25', dot: 'bg-red-500' };
    case 'high': return { color: 'text-orange-400', bg: 'bg-orange-500/10', border: 'border-orange-500/25', dot: 'bg-orange-400' };
    case 'medium': return { color: 'text-yellow-400', bg: 'bg-yellow-500/10', border: 'border-yellow-500/25', dot: 'bg-yellow-400' };
    default: return { color: 'text-green-400', bg: 'bg-green-500/10', border: 'border-green-500/25', dot: 'bg-green-400' };
  }
}

function statusColor(status: AssessmentStatus): { color: string; bg: string; border: string } {
  switch (status) {
    case 'ASSESSED': return { color: 'text-slate-200', bg: 'bg-slate-700/40', border: 'border-slate-600/50' };
    case 'NO_IDENTIFIED_RISK': return { color: 'text-emerald-300', bg: 'bg-emerald-500/10', border: 'border-emerald-500/25' };
    case 'PENDING_VERIFICATION': return { color: 'text-amber-200', bg: 'bg-amber-500/10', border: 'border-amber-500/25' };
    default: return { color: 'text-slate-400', bg: 'bg-slate-800/60', border: 'border-slate-700/50' };
  }
}

function confidenceColor(level: ConfidenceLevel): string {
  switch (level) {
    case 'HIGH': return 'text-emerald-300';
    case 'MEDIUM': return 'text-sky-300';
    default: return 'text-amber-300';
  }
}

// ─────────────────────────────────────────────────────────────
//  Badge — classification + index
// ─────────────────────────────────────────────────────────────

export function V2ClassificationBadge({
  classification,
  index,
  locale,
}: {
  classification: RiskClassification | null;
  index: number | null;
  locale?: Locale;
}) {
  if (!classification) {
    return <span className="text-[10px] text-slate-600">—</span>;
  }
  const c = classColor(classification);
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[10px] font-medium ${c.bg} ${c.color} ${c.border}`}
      title={translateIndexTitle(locale)}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${c.dot}`} />
      {label(locale, CLASS_LABEL[classification])}
      {index !== null && <span className="tabular-nums opacity-80">· {formatInteger(index, locale)}</span>}
    </span>
  );
}

function translateIndexTitle(locale?: Locale): string {
  return locale === 'en'
    ? 'Risk matrix position (severity × likelihood), 0–100 — not a probability'
    : INDEX_EXPLANATION;
}

// ─────────────────────────────────────────────────────────────
//  Page-level summary strip
// ─────────────────────────────────────────────────────────────

export function V2SummaryStrip({ v2 }: { v2: V2ListAssessment }) {
  const { locale } = useLanguage();
  const summary = v2.summary;
  if (!summary) return null;

  return (
    <Card className="border-brand-500/25 bg-brand-500/3">
      <CardHeader className="pb-1.5 pt-3 px-4">
        <CardTitle className="text-slate-200 text-sm flex items-center gap-2 flex-wrap">
          <ShieldCheck className="size-4 text-brand-400" />
          <T>التقييم المنهجي للمخاطر</T>
          <span className="text-[10px] font-normal text-slate-500" dir="ltr">
            {v2.methodologyVersion} · {v2.configFingerprint}
          </span>
          <span className="text-[10px] font-normal text-slate-500">
            {label(locale, ['الفترة', 'Frame'])}: {formatMonthKey(v2.frame?.from ?? '', locale)} → {formatMonthKey(v2.frame?.to ?? '', locale)}
            {' · '}
            {v2.assessmentMode === 'CURRENT'
              ? <T>تقييم حالي</T>
              : <T>إعادة بناء تاريخية</T>}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="px-4 pb-3 space-y-2">
        {/* Classification counts — over ASSESSED only; status counts beside. */}
        <div className="flex flex-wrap gap-1.5">
          {(['critical', 'high', 'medium', 'low'] as const).map((c) => (
            <V2CountChip key={c} count={summary.byClassification[c]} label={label(locale, CLASS_LABEL[c])} dot={classColor(c).dot} locale={locale} />
          ))}
          <span className="mx-1 w-px self-stretch bg-slate-700/50" aria-hidden />
          <V2CountChip count={summary.byStatus.ASSESSED} label={label(locale, STATUS_LABEL.ASSESSED)} locale={locale} />
          <V2CountChip count={summary.byStatus.NO_IDENTIFIED_RISK} label={label(locale, STATUS_LABEL.NO_IDENTIFIED_RISK)} locale={locale} />
          <V2CountChip count={summary.byStatus.PENDING_VERIFICATION} label={label(locale, STATUS_LABEL.PENDING_VERIFICATION)} locale={locale} />
          <V2CountChip count={summary.byStatus.INSUFFICIENT_DATA} label={label(locale, STATUS_LABEL.INSUFFICIENT_DATA)} locale={locale} />
          <span className="mx-1 w-px self-stretch bg-slate-700/50" aria-hidden />
          <V2CountChip count={summary.pendingVerification} label={translateUITextSafe('بسجلات غير محسومة', locale)} locale={locale} />
          <V2CountChip count={summary.breadthRaised} label={translateUITextSafe('أكثر بعد واحد', locale)} locale={locale} />
        </div>
        {/* Confidence + the restricted-sources notice — a viewer constant. */}
        <div className="flex flex-wrap items-center gap-2 text-[10px]">
          <span className="text-slate-500">{translateUITextSafe('الثقة:', locale)}</span>
          {(['HIGH', 'MEDIUM', 'LOW'] as const).map((level) => (
            <span key={level} className={confidenceColor(level)}>
              {formatInteger(summary.byConfidence[level], locale)} {label(locale, CONFIDENCE_LABEL[level])}
            </span>
          ))}
        </div>
        {v2.notice && (
          <div className="rounded-md border border-amber-500/25 bg-amber-500/8 px-2.5 py-1.5 text-[10px] text-amber-200 flex items-start gap-1.5">
            <ShieldQuestion className="size-3.5 shrink-0 mt-0.5" />
            <span>{v2.notice}</span>
          </div>
        )}
        <p className="text-[9px] text-slate-600 flex items-center gap-1">
          <Info className="size-3" />
          {translateUITextSafe('المؤشر موضع على مصفوفة الخطر (الخطورة × الاحتمال) وليس احتمال وقوع — والتصنيف والحالة والمؤشر نفسها لكل المشاهدين.', locale)}
        </p>
      </CardContent>
    </Card>
  );
}

function translateUITextSafe(text: string, locale?: Locale): string {
  // Claimed UI caption; <T> cannot be used inside a .map callback —
  // translateUIText is the same engine T uses.
  return translateUIText(text, locale);
}

function V2CountChip({
  count,
  label: text,
  dot,
  locale,
}: {
  count: number;
  label: string;
  dot?: string;
  locale?: Locale;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border border-slate-700/50 bg-slate-800/40 text-[10px] text-slate-300">
      {dot && <span className={`w-1.5 h-1.5 rounded-full ${dot}`} />}
      {text}
      <span className="text-white font-semibold tabular-nums">{formatInteger(count, locale)}</span>
    </span>
  );
}

// ─────────────────────────────────────────────────────────────
//  Employee assessment card (details dialog section)
// ─────────────────────────────────────────────────────────────

export function V2EmployeeAssessmentCard({ row }: { row: V2EmployeeRow }) {
  const { locale } = useLanguage();
  const c = row.classification ? classColor(row.classification) : null;
  const s = statusColor(row.status);

  return (
    <Card className="border-slate-700/40 bg-slate-800/30">
      <CardHeader className="pb-2 pt-3 px-4">
        <CardTitle className="text-white text-sm flex items-center gap-2 flex-wrap">
          <ShieldCheck className="size-4 text-brand-400" />
          <T>التقييم المنهجي</T>
          <span className="text-[10px] font-normal text-slate-500" dir="ltr">risk-v2</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="px-4 pb-3 space-y-2.5">
        {/* Status + classification + confidence — the canonical triple. */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[10px] font-medium ${s.bg} ${s.color} ${s.border}`}
            title={label(locale, STATUS_HINT[row.status])}
          >
            {label(locale, STATUS_LABEL[row.status])}
          </span>
          <V2ClassificationBadge classification={row.classification} index={row.index} locale={locale} />
          <span className={`text-[10px] ${confidenceColor(row.confidence.level)}`}>
            {label(locale, CONFIDENCE_LABEL[row.confidence.level])}
          </span>
          {row.breadthRaised && (
            <span className="text-[10px] text-orange-300"><T>أكثر بعد واحد (قاعدة الاتساع)</T></span>
          )}
        </div>

        {/* Unresolved counts — a pending assessment is NOT a low one. */}
        {(row.pendingCount > 0 || row.undeterminedCount > 0) && (
          <div className="flex flex-wrap gap-2 text-[10px] text-amber-200">
            {row.pendingCount > 0 && (
              <span className="inline-flex items-center gap-1">
                <ShieldAlert className="size-3" />
                {formatInteger(row.pendingCount, locale)} <T>سجل غير محسوم</T>
              </span>
            )}
            {row.undeterminedCount > 0 && (
              <span className="inline-flex items-center gap-1">
                <ShieldQuestion className="size-3" />
                {formatInteger(row.undeterminedCount, locale)} <T>حادثة بمسؤولية غير محددة</T>
              </span>
            )}
          </div>
        )}

        {/* §1.1 — the COMPLETE five-dimension set, one explicit state
            each. A missing scenario is never "no risk": states derive
            from actual evidence + coverage facts, and the overall
            classification above stays canonical. */}
        <div className="space-y-1">
          {(row.dimensionStates ?? []).map((d) => (
            <DimensionStateRow key={d.dimension} row={d} locale={locale} />
          ))}
        </div>

        {/* Source-derived indicators. */}
        <div className="flex flex-wrap gap-2 text-[10px] text-slate-400 pt-1 border-t border-slate-700/30">
          {row.kpiSignal && (
            <span><T>الأداء: </T>{label(locale, KPI_SIGNAL_LABEL[row.kpiSignal])}</span>
          )}
          {row.correctiveEffectiveness && (
            <span><T>الإجراءات: </T>{label(locale, CORRECTIVE_LABEL[row.correctiveEffectiveness])}</span>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function DimensionRow({ row, locale }: { row: V2DimensionRow; locale?: Locale }) {
  return (
    <div className="flex items-center justify-between py-1 px-2 rounded-lg bg-slate-800/50">
      <span className="text-slate-300 text-xs">{label(locale, DIMENSION_LABEL[row.dimension])}</span>
      <span className="flex items-center gap-2">
        {row.scenarioCount > 0 && (
          <span className="text-slate-600 text-[10px]">×{formatInteger(row.scenarioCount, locale)}</span>
        )}
        <V2ClassificationBadge classification={row.classification} index={row.index} locale={locale} />
      </span>
    </div>
  );
}

/** The four approved dimension states — badge + explanation text. */
const DIMENSION_STATE_LABEL: Record<string, [string, string]> = {
  ASSESSED_WITH_RISK: ['مُقيَّم بخطر', 'Assessed with risk'],
  NO_IDENTIFIED_RISK: ['لا توجد مخاطر محددة', 'No identified risk'],
  PENDING_VERIFICATION: ['بانتظار التحقق', 'Pending verification'],
  INSUFFICIENT_DATA: ['بيانات غير كافية', 'Insufficient data'],
};

const DIMENSION_STATE_HINT: Record<string, [string, string]> = {
  ASSESSED_WITH_RISK: ['حوادث موثقة نشطة في هذه الفئة', 'Active verified incidents in this dimension'],
  NO_IDENTIFIED_RISK: ['تغطية منهجية دون حوادث موثقة — وليست صفر خطر', 'Systematic coverage with no verified incidents — not zero risk'],
  PENDING_VERIFICATION: ['سجلات غير محسومة بانتظار التحقق', 'Unresolved records await verification'],
  INSUFFICIENT_DATA: ['لا توجد تغطية منهجية كافية لهذا البعد', 'No systematic coverage for this dimension'],
};

const DIMENSION_STATE_CLASS: Record<string, string> = {
  ASSESSED_WITH_RISK: '',
  NO_IDENTIFIED_RISK: 'text-emerald-300',
  PENDING_VERIFICATION: 'text-amber-300',
  INSUFFICIENT_DATA: 'text-slate-500',
};

function stateBadgeClass(state: string, classification: RiskClassification | null): { bg: string; color: string; border: string } {
  if (state === 'ASSESSED_WITH_RISK' && classification) {
    const c = classColor(classification);
    return { bg: c.bg, color: c.color, border: c.border };
  }
  switch (state) {
    case 'NO_IDENTIFIED_RISK': return { bg: 'bg-emerald-500/10', color: 'text-emerald-300', border: 'border-emerald-500/25' };
    case 'PENDING_VERIFICATION': return { bg: 'bg-amber-500/10', color: 'text-amber-200', border: 'border-amber-500/25' };
    default: return { bg: 'bg-slate-800/60', color: 'text-slate-400', border: 'border-slate-700/50' };
  }
}

/** One dimension display row — state badge + counts + why. */
function DimensionStateRow({ row, locale }: { row: import('@/lib/risk-assessment/dimension-display').DimensionDisplayRow; locale?: Locale }) {
  const badge = stateBadgeClass(row.state, row.classification);
  return (
    <div className="flex items-center justify-between py-1 px-2 rounded-lg bg-slate-800/50" title={label(locale, DIMENSION_STATE_HINT[row.state])}>
      <span className="text-slate-300 text-xs">{label(locale, DIMENSION_LABEL[row.dimension])}</span>
      <span className="flex items-center gap-1.5">
        {row.pendingCount > 0 && row.state !== 'PENDING_VERIFICATION' && (
          <span className="text-[10px] text-amber-300">⚠ {formatInteger(row.pendingCount, locale)}</span>
        )}
        {row.state === 'ASSESSED_WITH_RISK' && row.scenarioCount > 0 && (
          <span className="text-slate-600 text-[10px]">×{formatInteger(row.scenarioCount, locale)}</span>
        )}
        {row.state === 'ASSESSED_WITH_RISK' ? (
          <V2ClassificationBadge classification={row.classification} index={row.index} locale={locale} />
        ) : (
          <span className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[10px] ${badge.bg} ${badge.color} ${badge.border}`}>
            {label(locale, DIMENSION_STATE_LABEL[row.state])}
          </span>
        )}
      </span>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
//  Trace evidence — WHY the assessment is what it is
// ─────────────────────────────────────────────────────────────

function weightLabel(weight: number, locale?: Locale): string {
  if (weight >= 1) return translateUITextSafe('مسؤولية الموظف', locale);
  if (weight > 0) return translateUITextSafe('مسؤولية مشتركة', locale);
  return translateUITextSafe('مُنسب لغير الموظف', locale);
}

/** SPA page id each source record lives on (the destination revalidates authorization). */
const SOURCE_PAGE_ID: Record<RiskSource, string> = {
  followUp: 'followUps',
  observation: 'observations',
  qualityDeduction: 'quality',
  hrDeduction: 'hrDeductions',
  attendance: 'attendance',
  complaint: 'complaints',
  capa: 'capa',
};

/**
 * "View Source Record" — navigates to the record's module. The
 * destination page re-checks permission + scope itself (the same gates
 * as any manual navigation), so a link can never widen access; a
 * deleted record simply opens the module without a highlight.
 */
function ViewSourceButton({ source, recordId }: { source: RiskSource; recordId: string }) {
  const { locale } = useLanguage();
  const onClick = () => {
    void import('@/lib/store').then(({ useAppStore }) => {
      useAppStore.getState().navigateTo(SOURCE_PAGE_ID[source], recordId, { highlightId: recordId });
    });
  };
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-[9px] text-brand-300 hover:text-brand-200 underline underline-offset-2 shrink-0"
    >
      {locale === 'en' ? 'View source record' : 'عرض السجل المصدر'}
    </button>
  );
}

function IncidentLine({
  incident,
  locale,
  records,
}: {
  incident: TraceIncident;
  locale?: Locale;
  /** Server-resolved record summaries (presentation labels + titles). */
  records?: TraceRecordSummaries | null;
}) {
  return (
    <div className="rounded-md border border-slate-700/40 bg-slate-800/40 px-2.5 py-1.5">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="text-slate-300">
          {incident.isoDay ?? '—'}
          <span className="text-slate-500"> · {shownCategory(incident, locale)}</span>
        </span>
        <span className="flex items-center gap-1.5 shrink-0">
          <span className={`text-[10px] ${incident.weight > 0 ? 'text-slate-300' : 'text-slate-500'}`}>
            {weightLabel(incident.weight, locale)}
          </span>
          {incident.possibleOverlap && (
            <span className="text-[9px] text-amber-300" title={translateUITextSafe('سجلات غير مرتبطة في اليوم نفسه — لم تُدمج', locale)}>
              ⚠
            </span>
          )}
        </span>
      </div>
      <div className="flex flex-wrap gap-1 mt-1">
        {incident.members.map((m) => (
          <span key={m.key} className="inline-flex items-center gap-1.5 rounded bg-slate-900/60 px-1.5 py-0.5 text-[9px] text-slate-400">
            {/* §1.4 — the record's TITLE, never its database id. */}
            <span className="text-slate-300 truncate max-w-[220px]">{recordTitle(m.source, m.recordId, incident.isoDay, records, locale)}</span>
            <span className="text-slate-600">· {translateUITextSafe(SOURCE_LABEL[m.source]?.[0] ?? m.source, locale)}</span>
            {m.state === 'EXCLUDED' && m.stateReason && (
              <span className="text-slate-600">({translateUITextSafe(REASON_LABEL[m.stateReason]?.[0] ?? m.stateReason, locale)})</span>
            )}
            {m.legacyNoApproval && (
              <span className="text-amber-400/70" title={translateUITextSafe('سجل قديم دون حدث اعتماد', locale)}>⏣</span>
            )}
            <ViewSourceButton source={m.source} recordId={m.recordId} />
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * The full evidence breakdown from the trace response: incidents
 * behind the score, the recurrence context, organizational
 * attributions, unresolved records and excluded records with their
 * reasons. Everything the viewer may not see is already omitted by
 * the server — this component renders what it receives verbatim.
 */
export function V2TraceEvidenceSection({ v2 }: { v2: V2TraceAssessment }) {
  const { locale } = useLanguage();
  const evidence = v2.evidence;
  const assessment = v2.assessment;
  if (!evidence || !assessment) return null;

  const excludedChips = Object.entries(evidence.excludedByReason) as Array<[EvidenceReason, number]>;

  return (
    <div className="space-y-2 pt-1">
      {/* The canonical triple for THIS trace — identical to the list row. */}
      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
        <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[10px] font-medium ${statusColor(assessment.status).bg} ${statusColor(assessment.status).color} ${statusColor(assessment.status).border}`}>
          {label(locale, STATUS_LABEL[assessment.status])}
        </span>
        <V2ClassificationBadge classification={assessment.classification} index={assessment.index} locale={locale} />
        <span className={confidenceColor(assessment.confidence.level)}>
          {label(locale, CONFIDENCE_LABEL[assessment.confidence.level])}
        </span>
        <span className="text-slate-600">
          {translateUITextSafe('النافذة', locale)}: {formatMonthKey(evidence.window.from, locale)} → {formatMonthKey(evidence.window.to, locale)}
        </span>
      </div>

      {/* Incidents the frame counts. */}
      <div>
        <p className="text-[10px] text-slate-500 mb-1">
          <T>الحوادث التي يحتسبها هذا التقييم:</T>
          {' '}
          <span className="text-slate-300">({formatInteger(evidence.included.length, locale)})</span>
        </p>
        {evidence.included.length === 0 ? (
          <p className="text-[10px] text-slate-600"><T>لا توجد حوادث موثقة قابلة للإسناد في إطار الفترة.</T></p>
        ) : (
          <div className="space-y-1">
            {evidence.included.map((incident) => (
              <IncidentLine key={incident.key} incident={incident} locale={locale} records={v2.records} />
            ))}
          </div>
        )}
      </div>

      {/* Recurrence context — counted in earlier frames only (R2). */}
      {evidence.history.length > 0 && (
        <p className="text-[10px] text-slate-500">
          <T>سياق التكرار: </T>
          {formatInteger(evidence.history.length, locale)}
          {' '}
          <T>حادثة موثقة في الإطارين السابقين (لا تدخل هذا التقييم).</T>
        </p>
      )}
      {evidence.organizational.length > 0 && (
        <p className="text-[10px] text-slate-500">
          {formatInteger(evidence.organizational.length, locale)}
          {' '}
          <T>حادثة أُنسبت لعملية/إدارة/نظام — لا تدخل مخاطر الموظف.</T>
        </p>
      )}

      {/* Unresolved records — a pending assessment is not a low one. */}
      {evidence.pending.length > 0 && (
        <div>
          <p className="text-[10px] text-amber-200 mb-1">
            <T>سجلات غير محسومة:</T> {formatInteger(evidence.pending.length, locale)}
          </p>
          <div className="space-y-1">
            {evidence.pending.slice(0, 6).map((p) => (
              <div key={p.key} className="flex items-center justify-between gap-2 rounded bg-amber-500/5 border border-amber-500/15 px-2 py-1 text-[10px]">
                {/* §1.4 — title + day, never the database id. */}
                <span className="text-amber-200/90 truncate">
                  {recordTitle(p.source, p.recordId, p.isoDay, v2.records, locale)}
                  <span className="text-slate-500"> · {translateUITextSafe(SOURCE_LABEL[p.source]?.[0] ?? p.source, locale)}{p.isoDay ? ` · ${p.isoDay}` : ''}</span>
                </span>
                <span className="flex items-center gap-1.5 shrink-0">
                  <span className="text-slate-500">{translateUITextSafe(REASON_LABEL[p.reason]?.[0] ?? p.reason, locale)}</span>
                  <ViewSourceButton source={p.source} recordId={p.recordId} />
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Excluded records — counts per reason, the list itself bounded. */}
      {excludedChips.length > 0 && (
        <div>
          <p className="text-[10px] text-slate-500 mb-1">
            <T>سجلات لا تُعد دليل خطر (مستبعدة بسبب موثق):</T>
          </p>
          <div className="flex flex-wrap gap-1">
            {excludedChips.map(([reason, count]) => (
              <span key={reason} className="inline-flex items-center gap-1 rounded border border-slate-700/50 bg-slate-800/40 px-1.5 py-0.5 text-[9px] text-slate-500">
                {translateUITextSafe(REASON_LABEL[reason]?.[0] ?? reason, locale)}
                <span className="text-slate-300 tabular-nums">{formatInteger(count, locale)}</span>
              </span>
            ))}
          </div>
        </div>
      )}
      {evidence.outsideWindow > 0 && (
        <p className="text-[10px] text-slate-600">
          {formatInteger(evidence.outsideWindow, locale)}
          {' '}
          <T>سجل أقدم من نافذة التكرار — محفوظ ولا يدخل هذا التقييم.</T>
        </p>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
//  Organizational view (domain C — separate numbers, §10)
// ─────────────────────────────────────────────────────────────

export function V2OrganizationalCard({ v2 }: { v2: V2ListAssessment }) {
  const { locale } = useLanguage();
  const org = v2.organizationalRisk;
  if (!org || (org.departments.length === 0 && org.processView.length === 0 && org.unattributed.length === 0)) {
    return null;
  }

  return (
    <Card className="border-teal-500/25 bg-teal-500/3">
      <CardHeader className="pb-1.5 pt-3 px-4">
        <CardTitle className="text-slate-200 text-sm flex items-center gap-2">
          <Zap className="size-4 text-teal-400" />
          <T>مخاطر الإدارة والعملية</T>
          <span className="text-[10px] font-normal text-slate-500">
            {translateUITextSafe('أرقام منفصلة عن مخاطر الموظفين', locale)}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="px-4 pb-3 space-y-3">
        {org.departments.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-700/40 text-slate-500 text-[10px]">
                  <th className="text-right px-2 py-1.5 font-medium"><T>القسم</T></th>
                  <th className="text-center px-2 py-1.5 font-medium"><T>التصنيف</T></th>
                  <th className="text-center px-2 py-1.5 font-medium"><T>المؤشر</T></th>
                  <th className="text-center px-2 py-1.5 font-medium"><T>السيناريوهات</T></th>
                </tr>
              </thead>
              <tbody>
                {org.departments.map((d) => (
                  <tr key={d.department} className="border-b border-slate-800/40">
                    <td className="px-2 py-1.5 text-slate-200">{d.department}</td>
                    <td className="px-2 py-1.5 text-center">
                      <V2ClassificationBadge classification={d.classification} index={null} locale={locale} />
                    </td>
                    <td className="px-2 py-1.5 text-center text-slate-300 tabular-nums">
                      {d.index === null ? '—' : formatInteger(d.index, locale)}
                    </td>
                    <td className="px-2 py-1.5 text-center text-slate-500">{formatInteger(d.scenarios.length, locale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {org.processView.length > 0 && (
          <div>
            <p className="text-[10px] text-slate-500 mb-1"><T>عرض العملية — حسب فئة المشكلة والسبب الجذري:</T></p>
            <div className="space-y-1">
              {org.processView.slice(0, 8).map((g, i) => (
                <div key={`${g.category}|${g.rootCause ?? ''}|${i}`} className="flex items-center justify-between rounded bg-slate-800/40 px-2 py-1 text-[10px]">
                  <span className="text-slate-300 truncate">
                    {/* §1.4 — resolved labels; raw CAPA keys never render. */}
                    {g.categoryLabel ?? categoryLabel(g.category, locale)}
                    {g.rootCause ? <span className="text-slate-600"> · {g.rootCauseLabel ?? capaRootCauseLabel(g.rootCause, locale)}</span> : null}
                  </span>
                  <span className="text-slate-400 shrink-0">
                    ×{formatInteger(g.incidentCount, locale)}
                    {' · '}
                    <V2ClassificationBadge classification={g.classification} index={g.index} locale={locale} />
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {org.unattributed.length > 0 && (
          <p className="text-[10px] text-amber-200/80">
            {formatInteger(org.unattributed.length, locale)}
            {' '}
            <T>سجل بمسؤولية غير محددة أو غير مرتبط بموظف — معروض ولا يُحتسب.</T>
          </p>
        )}
      </CardContent>
    </Card>
  );
}
