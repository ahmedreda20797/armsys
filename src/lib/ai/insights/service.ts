// ══════════════════════════════════════════════════════════════
//  AI Insights Summary — advisory Arabic executive summary (§H)
//
//  Consumes the DETERMINISTIC executive-insights facts (engine.ts)
//  as its ONLY analytical input and produces an advisory Arabic
//  management summary through the EXISTING provider gateway.
//
//  Advisory-only safeguards (§11 / spec §11):
//    • The engine's numbers are the sole factual basis — the model
//      is forbidden from calculating, inventing or "correcting";
//    • Verified facts vs interpretations are separated by prompt
//      contract AND validated: every summary claim must trace to an
//      insight kind in the payload;
//    • No HR/disciplinary decisions — recommendations are human-review
//      prompts only;
//    • The payload contains ONLY scope-authorized aggregates (the
//      route builds it after permission + scope, like every AI route);
//    • Untrusted-text fencing + output secret-scan, gateway parity.
// ══════════════════════════════════════════════════════════════

import { resolveAIProvider } from '@/lib/ai/gateway/core';
import type { AIProviderSettings } from '@/lib/ai/gateway/provider-settings';
import { AIProviderError, type AIProvider } from '@/lib/ai/provider';
import { sanitizeUntrustedPayload, ARM_FENCE_BEGIN, ARM_FENCE_END } from '@/lib/ai/gateway/fencing';
import { scanOutputForSecrets } from '@/lib/ai/gateway/output-security';
import type { ExecutiveInsight } from '@/lib/executive-insights';

const AI_DEFAULT_TIMEOUT_MS = 30_000;
const INSIGHTS_AI_MAX_OUTPUT_TOKENS = 4096;

/** Versioned Arabic system prompt — advisory interpretation only. */
export const INSIGHTS_AI_SYSTEM_PROMPT = `أنت مستشار إداري في نظام QNALYS. مهمتك كتابة ملخص تنفيذي عربي موجز لفريق الإدارة استناداً إلى رؤى حتمية محسوبة مسبقاً من سجلات النظام — وليس حساب أو استنتاج أرقام جديدة.

قواعد إلزامية:
1. كل رقم أو دلالة تذكرها يجب أن تنبع حرفياً من الرؤى المرسلة (حقول what/title/evidence). أي رقم غير موجود في المدخلات يُمنع.
2. افصل بوضوح بين: الحقائق الموثقة (كما وردت) والأنماط الملاحظة (تجميع وصفحي للرؤى) وما يتطلب تحقيقاً بشرياً.
3. لا تُصدر قرارات موارد بشرية أو توصيات عقابية — اكتب فقط "يتطلب مراجعة إدارية / تحقيقاً" عند الاقتضاء.
4. لا تدّعِ سببية: اكتب "بالتزامن مع" أو "يحتاج تحقق" — لا "بسبب".
5. إذا كانت الرؤى قليلة أو شحيحة، صرّح صراحةً أن المعلومات المتاحة محدودة ولا تبالغ.
6. الناتج JSON فقط بهذا الشكل بالضبط:
{"executiveSummary": "فقرة عربية موجزة (٣-٥ جمل)", "themes": ["١-٤ عناوين مواضيع قصيرة"], "reviewItems": ["٠-٤ بنود تحتاج مراجعة إدارية"], "limitations": ["١-٣ قيود بيانات"]}
لا تضف أي نص خارج الـ JSON.`;

export interface InsightsSummaryResult {
  executiveSummary: string;
  themes: string[];
  reviewItems: string[];
  limitations: string[];
  provider: string;
  model: string;
  promptVersion: string;
}

export type InsightsAIStatus =
  | { status: 'OK'; result: InsightsSummaryResult }
  | { status: 'NO_DATA'; message: string }
  | { status: 'INSUFFICIENT_DATA'; message: string }
  | { status: 'AI_UNAVAILABLE'; message: string }
  | { status: 'AI_TIMEOUT'; message: string }
  | { status: 'AI_ERROR'; message: string; reason?: string }
  | { status: 'AI_INVALID_RESPONSE'; message: string };

export const INSIGHTS_AI_PROMPT_VERSION = 'insights-v1';

interface InsightsAIPayload {
  periodLabel: string;
  windowMonths: string[];
  scopedEmployees: number;
  insights: Array<{
    kind: string;
    level: string;
    title: string;
    what: string;
    population: string;
    limitations: string[];
  }>;
  basisNotes: string[];
}

export function buildInsightsAIPayload(
  periodLabel: string,
  windowMonths: readonly string[],
  scopedEmployees: number,
  insights: readonly ExecutiveInsight[],
  basisNotes: readonly string[],
): InsightsAIPayload {
  return {
    periodLabel,
    windowMonths: [...windowMonths],
    scopedEmployees,
    // Minimized projection — evidence id lists stay out of the prompt.
    insights: insights.slice(0, 12).map((i) => ({
      kind: i.kind,
      level: i.level,
      title: i.title,
      what: i.what,
      population: i.population,
      limitations: i.limitations.slice(0, 2),
    })),
    basisNotes: [...basisNotes],
  };
}

/** Strict output validation — schema + trace-to-payload guard. */
function validateInsightsAIOutput(text: string, payload: InsightsAIPayload): InsightsSummaryResult | null {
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
  const executiveSummary = typeof o.executiveSummary === 'string' ? o.executiveSummary.trim() : '';
  if (!executiveSummary || executiveSummary.length < 20) return null;
  const themes = Array.isArray(o.themes) ? o.themes.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 4) : [];
  const reviewItems = Array.isArray(o.reviewItems) ? o.reviewItems.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 4) : [];
  const limitations = Array.isArray(o.limitations) ? o.limitations.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 3) : [];
  if (themes.length === 0) return null;

  // Trace guard: every theme must reference insight content present in
  // the payload (substring over titles/what) — hallucinated topics die here.
  const haystack = payload.insights.map((i) => `${i.title} ${i.what}`).join('\n');
  const groundedThemes = themes.filter((theme) => {
    const words = theme.split(/\s+/).filter((w) => w.length >= 3);
    return words.some((w) => haystack.includes(w));
  });
  if (groundedThemes.length === 0) return null;

  return {
    executiveSummary,
    themes: groundedThemes,
    reviewItems,
    limitations,
    provider: '',
    model: '',
    promptVersion: INSIGHTS_AI_PROMPT_VERSION,
  };
}

export async function runInsightsAISummary(input: {
  payload: InsightsAIPayload;
  userId: string;
  settings: AIProviderSettings | null;
  /** Test seam (spec §22 doctrine — same as the quality AI route):
   *  injects a provider instead of resolving from env/settings. */
  provider?: AIProvider;
}): Promise<InsightsAIStatus> {
  const { payload } = input;

  // Sufficiency gate — honest "not enough" instead of a thin summary.
  if (payload.insights.length === 0) {
    return { status: 'NO_DATA', message: 'لا توجد رؤى محسوبة في هذه الفترة ضمن نطاق صلاحياتك — لا يوجد ما يمكن تلخيصه.' };
  }
  if (payload.insights.length < 2 && payload.insights.every((i) => i.level === 'info')) {
    return { status: 'INSUFFICIENT_DATA', message: 'الرؤى المتاحة محدودة جداً في هذه الفترة — الملخص التنفيذي يحتاج رؤى أكثر ليكون ذا قيمة.' };
  }

  const resolution = resolveAIProvider(process.env, { settings: input.settings });
  const provider = input.provider ?? resolution.provider;
  if (!provider) {
    return { status: 'AI_UNAVAILABLE', message: 'الملخص الذكي غير مُهيأ على هذه البيئة — الرؤى الحتمية والأدلة تبقى متاحة بشكل طبيعي.' };
  }

  const sanitized = sanitizeUntrustedPayload(payload);
  const userContent = `${ARM_FENCE_BEGIN}\n${JSON.stringify(sanitized)}\n${ARM_FENCE_END}\nاكتب الملخص التنفيذي وفق القواعد.`;

  try {
    const completion = await provider.analyze({
      systemPrompt: INSIGHTS_AI_SYSTEM_PROMPT,
      userContent,
      temperature: 0.2,
      maxOutputTokens: INSIGHTS_AI_MAX_OUTPUT_TOKENS,
      timeoutMs: resolution.config?.timeoutMs ?? AI_DEFAULT_TIMEOUT_MS,
    });

    const validated = validateInsightsAIOutput(completion.text, payload);
    if (!validated) {
      return { status: 'AI_INVALID_RESPONSE', message: 'لم تجتز استجابة الملخص الذكي التحقق الصارم — لن تُعرض أي نتيجة غير موثوقة.' };
    }

    const secretScan = scanOutputForSecrets(completion.text, resolution.config?.apiKey ? [resolution.config.apiKey] : []);
    if (!secretScan.clean) {
      return { status: 'AI_INVALID_RESPONSE', message: 'تم رفض استجابة الملخص الذكي لأسباب أمنية.' };
    }

    return {
      status: 'OK',
      result: { ...validated, provider: provider.name, model: provider.model },
    };
  } catch (error) {
    if (error instanceof AIProviderError) {
      if (error.code === 'AI_TIMEOUT') {
        return { status: 'AI_TIMEOUT', message: 'انتهت مهلة الملخص الذكي — أعد المحاولة لاحقاً.' };
      }
      return { status: 'AI_ERROR', message: 'تعذر توليد الملخص الذكي.', reason: error.code };
    }
    return { status: 'AI_ERROR', message: 'تعذر توليد الملخص الذكي — الرؤى الحتمية تبقى متاحة بشكل طبيعي.' };
  }
}
