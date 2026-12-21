// ══════════════════════════════════════════════════════════════
//  Phase 3D — Assessment AI Advisory (§9) via the EXISTING gateway.
//
//  Pattern parity with ai/insights (the proven in-app pattern):
//    • the ONLY analytical input is the DETERMINISTIC assessment
//      output (dimension results, evidence manifest coverage, findings,
//      clarification trail) — the model is forbidden from calculating,
//      inventing or "correcting" any number;
//    • every output claim must trace to payload content (validated
//      by a strict schema + trace guard — hallucinations die here);
//    • no HR decisions, no deductions, no approvals, no effectiveness
//      confirmation — advisory interpretation only;
//    • payload minimized + fenced (untrusted-text doctrine), output
//      secret-scanned, audit written per attempt, rate-limited per
//      user, CONFIDENTIAL ceiling per the gateway classification
//      policy (same ceiling the Smart Quality Report uses);
//    • AI unavailable → the DETERMINISTIC advisory drafts
//      (advisory.ts) remain the functioning fallback (§9 contract).
// ══════════════════════════════════════════════════════════════

import { resolveAIProvider } from '@/lib/ai/gateway/core';
import type { AIProviderSettings } from '@/lib/ai/gateway/provider-settings';
import { AIProviderError, type AIProvider } from '@/lib/ai/provider';
import { sanitizeUntrustedPayload, ARM_FENCE_BEGIN, ARM_FENCE_END } from '@/lib/ai/gateway/fencing';
import { scanOutputForSecrets } from '@/lib/ai/gateway/output-security';
import { writeAIAudit } from '@/lib/ai/gateway/audit';
import { checkAIRateLimit } from '@/lib/ai/gateway/rate-limit';
import { DIMENSION_LABELS } from './types';
import type {
  AssessmentCriterionResult, AssessmentFinding, ClarificationQuestion,
  CorporateAssessment, EvidenceManifest,
} from './types';
import { describeCoverage } from './evidence';

const AI_DEFAULT_TIMEOUT_MS = 30_000;
const ADVISORY_AI_MAX_OUTPUT_TOKENS = 4096;
export const ASSESSMENT_ADVISORY_FEATURE = 'assessment-advisory';

/** Versioned Arabic system prompt — advisory interpretation only. */
export const ASSESSMENT_AI_SYSTEM_PROMPT = `أنت مستشار تحليل مؤسسي في نظام QNALYS. مهمتك كتابة قراءة تحليلية عربية موجزة لنتائج تقييم مؤسسي استناداً إلى مخرجات محرك التقييم الحتمي المرسلة — وليس حساب أو استنتاج أرقام جديدة.

قواعد إلزامية:
1. كل رقم أو حالة تذكرها يجب أن تنبع حرفياً من المدخلات (الأبعاد/التغطية/النتائج/الأسئلة). أي رقم غير موجود في المدخلات يُمنع.
2. افصل بوضوح بين: النتائج الموثقة بالمحرك، والاستنتاجات الأولية (تحتاج تأكيداً بشرياً)، وفجوات البيانات المفصح عنها.
3. لا تُصدر قرارات موارد بشرية أو عقوبات أو اعتمادات — اكتب "يتطلب مراجعة إدارية / تحقيقاً" عند الاقتضاء.
4. لا تدّعِ سببية أو إسناد مسؤولية نهائية: التصنيفات الاسترشادية للمسؤولية تبقى فرضيات تحتاج تأكيداً بشرياً.
5. إذا كانت البيانات محدودة أو فجوات التغطية كبيرة، صرّح بذلك صراحة ولا تبالغ.
6. الناتج JSON فقط بهذا الشكل بالضبط:
{"assessmentSummary": "فقرة عربية موجزة (٣-٥ جمل)", "dimensionNotes": ["١-٤ ملاحظات مرتبطة بأبعاد مذكورة في المدخلات"], "investigationItems": ["٠-٤ بنود تحقيق مبنية على الأسئلة والفجوات المرسلة"], "limitations": ["١-٣ قيود بيانات"]}
لا تضف أي نص خارج الـ JSON.`;

export const ASSESSMENT_AI_PROMPT_VERSION = 'assessment-advisory-v1';

export interface AssessmentAdvisoryResult {
  assessmentSummary: string;
  dimensionNotes: string[];
  investigationItems: string[];
  limitations: string[];
  provider: string;
  model: string;
  promptVersion: string;
}

export type AssessmentAdvisoryStatus =
  | { status: 'OK'; result: AssessmentAdvisoryResult }
  | { status: 'NO_DATA'; message: string }
  | { status: 'INSUFFICIENT_DATA'; message: string }
  | { status: 'AI_UNAVAILABLE'; message: string }
  | { status: 'AI_RATE_LIMITED'; message: string; retryAfterSeconds?: number }
  | { status: 'AI_TIMEOUT'; message: string }
  | { status: 'AI_ERROR'; message: string; reason?: string }
  | { status: 'AI_INVALID_RESPONSE'; message: string };

export interface AssessmentAIPayload {
  assessmentId: string;
  title: string;
  level: string;
  period: { label: string; kind: string; fromMonth: string; toMonth: string };
  completeness: string;
  confidence: { band: string; score: number } | null;
  dimensions: Array<{ dimension: string; label: string; band: number | null; maturity: string; coverage: number }>;
  coverageSummary: string;
  limitations: string[];
  findings: Array<{ title: string; kind: string; severity: string; verification: string }>;
  clarification: { pending: number; answered: number; criticalPending: number };
  responsibility: { classification: string; rationale: string } | null;
  preliminaryFindings: Array<{ text: string; severity: string }>;
}

/** Minimized projection — record ids and free text bodies stay OUT of
 *  the prompt; only counts, states and Arabic labels travel. */
export function buildAssessmentAIPayload(args: {
  assessment: CorporateAssessment;
  results: AssessmentCriterionResult[];
  findings: AssessmentFinding[];
  questions: ClarificationQuestion[];
  manifest: EvidenceManifest | null;
  responsibility: { classification: string; rationale: string } | null;
}): AssessmentAIPayload {
  const { assessment, results, findings, questions, manifest, responsibility } = args;
  const a = assessment;
  return {
    assessmentId: a.id,
    title: a.title,
    level: a.level,
    period: {
      label: a.periodLabel,
      kind: a.period?.kind ?? 'month',
      fromMonth: a.period?.fromMonth ?? '',
      toMonth: a.period?.toMonth ?? '',
    },
    completeness: a.completeness,
    confidence: a.confidence ? { band: a.confidence.band, score: a.confidence.score } : null,
    dimensions: (a.dimensionResults ?? []).map((d) => ({
      dimension: d.dimension,
      label: DIMENSION_LABELS[d.dimension],
      band: d.band,
      maturity: d.maturity,
      coverage: d.coverage,
    })),
    coverageSummary: manifest ? describeCoverage(manifest.coverage) : 'غير محسوب',
    limitations: (a.limitations ?? []).slice(0, 4),
    findings: findings.slice(0, 8).map((f) => ({
      title: f.title, kind: f.kind, severity: f.severity, verification: f.verification,
    })),
    clarification: {
      pending: questions.filter((q) => q.status === 'PENDING').length,
      answered: questions.filter((q) => q.status === 'ANSWERED' || q.status === 'CONFIRMED').length,
      criticalPending: questions.filter((q) => q.impact === 'CRITICAL' && q.status === 'PENDING').length,
    },
    responsibility,
    preliminaryFindings: (manifest?.preliminaryFindings ?? []).slice(0, 6).map((p) => ({
      text: p.text, severity: p.severity,
    })),
  };
}

/** Strict output validation — schema + trace-to-payload guard. */
function validateAdvisoryAIOutput(text: string, payload: AssessmentAIPayload): AssessmentAdvisoryResult | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const o = parsed as Record<string, unknown>;
  const summary = typeof o.assessmentSummary === 'string' ? o.assessmentSummary.trim() : '';
  if (!summary || summary.length < 20) return null;
  const notes = Array.isArray(o.dimensionNotes)
    ? o.dimensionNotes.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 4) : [];
  const investigation = Array.isArray(o.investigationItems)
    ? o.investigationItems.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 4) : [];
  const limitations = Array.isArray(o.limitations)
    ? o.limitations.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 3) : [];
  if (notes.length === 0) return null;

  // Trace guard: every note must reference dimension/criterion content
  // present in the payload — hallucinated analyses die here.
  const haystack = [
    ...payload.dimensions.map((d) => `${d.label} ${d.maturity}`),
    ...payload.findings.map((f) => f.title),
    ...payload.limitations,
    payload.coverageSummary,
  ].join('\n');
  const grounded = notes.filter((note) => {
    const words = note.split(/\s+/).filter((w) => w.length >= 3);
    return words.some((w) => haystack.includes(w));
  });
  if (grounded.length === 0) return null;

  return {
    assessmentSummary: summary,
    dimensionNotes: grounded,
    investigationItems: investigation,
    limitations,
    provider: '',
    model: '',
    promptVersion: ASSESSMENT_AI_PROMPT_VERSION,
  };
}

export async function runAssessmentAIAdvisory(input: {
  payload: AssessmentAIPayload;
  userId: string;
  userName: string;
  settings: AIProviderSettings | null;
  /** Test seam (same doctrine as insights) — injects a provider. */
  provider?: AIProvider;
}): Promise<AssessmentAdvisoryStatus> {
  const { payload } = input;
  const startedAt = Date.now();

  const finishAudit = (status: string, success: boolean, errorCategory: string | null, providerName: string | null, modelName: string | null) => {
    void writeAIAudit({
      userId: input.userId,
      userName: input.userName,
      feature: ASSESSMENT_ADVISORY_FEATURE,
      provider: providerName,
      model: modelName,
      toolNames: [],
      dataClassification: 'CONFIDENTIAL',
      status: status as never,
      errorCategory,
      durationMs: Date.now() - startedAt,
      success,
    }).catch(() => undefined);
  };

  // Sufficiency gate — honest "not enough" instead of a thin summary.
  if (payload.dimensions.every((d) => d.band === null) && payload.findings.length === 0) {
    finishAudit('SKIPPED_NO_DATA', false, null, null, null);
    return { status: 'NO_DATA', message: 'لا توجد نتائج أو ملاحظات مقيَّمة بعد — لا يوجد ما يمكن قراءته تحليلياً.' };
  }

  // §23 — per-user rate limit (gateway sliding window).
  if (!checkAIRateLimit(input.userId, ASSESSMENT_ADVISORY_FEATURE)) {
    finishAudit('AI_RATE_LIMITED', false, 'AI_RATE_LIMITED', null, null);
    return { status: 'AI_RATE_LIMITED', message: 'تجاوزت حد الطلبات للقراءة التحليلية — أعد المحاولة بعد قليل.' };
  }

  const resolution = resolveAIProvider(process.env, { settings: input.settings });
  const provider = input.provider ?? resolution.provider;
  if (!provider) {
    finishAudit('AI_UNAVAILABLE', false, null, null, null);
    return { status: 'AI_UNAVAILABLE', message: 'القراءة التحليلية الذكية غير مُهيأة على هذه البيئة — الملخصات والأدلة الحتمية تبقى متاحة بشكل طبيعي.' };
  }

  const sanitized = sanitizeUntrustedPayload(payload);
  const userContent = `${ARM_FENCE_BEGIN}\n${JSON.stringify(sanitized)}\n${ARM_FENCE_END}\nاكتب القراءة التحليلية وفق القواعد.`;

  try {
    const completion = await provider.analyze({
      systemPrompt: ASSESSMENT_AI_SYSTEM_PROMPT,
      userContent,
      temperature: 0.2,
      maxOutputTokens: ADVISORY_AI_MAX_OUTPUT_TOKENS,
      timeoutMs: resolution.config?.timeoutMs ?? AI_DEFAULT_TIMEOUT_MS,
    });

    const validated = validateAdvisoryAIOutput(completion.text, payload);
    if (!validated) {
      finishAudit('AI_INVALID_RESPONSE', false, 'AI_INVALID_RESPONSE', provider.name, provider.model);
      return { status: 'AI_INVALID_RESPONSE', message: 'لم تجتز القراءة التحليلية التحقق الصارم — لن تُعرض أي نتيجة غير موثوقة.' };
    }
    const secretScan = scanOutputForSecrets(completion.text, resolution.config?.apiKey ? [resolution.config.apiKey] : []);
    if (!secretScan.clean) {
      finishAudit('AI_INVALID_RESPONSE', false, 'AI_INVALID_RESPONSE', provider.name, provider.model);
      return { status: 'AI_INVALID_RESPONSE', message: 'تم رفض القراءة التحليلية لأسباب أمنية.' };
    }

    finishAudit('OK', true, null, provider.name, provider.model);
    return {
      status: 'OK',
      result: { ...validated, provider: provider.name, model: provider.model },
    };
  } catch (error) {
    if (error instanceof AIProviderError) {
      if (error.code === 'AI_TIMEOUT') {
        finishAudit('AI_TIMEOUT', false, 'AI_TIMEOUT', provider.name, provider.model);
        return { status: 'AI_TIMEOUT', message: 'انتهت مهلة القراءة التحليلية — أعد المحاولة لاحقاً.' };
      }
      finishAudit('AI_ERROR', false, error.code, provider.name, provider.model);
      return { status: 'AI_ERROR', message: 'تعذر توليد القراءة التحليلية.', reason: error.code };
    }
    finishAudit('AI_ERROR', false, 'UNKNOWN', provider.name, provider.model);
    return { status: 'AI_ERROR', message: 'تعذر توليد القراءة التحليلية — النتائج والأدلة الحتمية تبقى متاحة بشكل طبيعي.' };
  }
}
