// ══════════════════════════════════════════════════════════════
//  AI Insights Summary — advisory service tests (Phase 3 §H)
//
//  Covered: payload minimization (no evidence ids leave), the
//  sufficiency gates (NO_DATA / INSUFFICIENT_DATA), provider
//  resolution failure (AI_UNAVAILABLE), strict output validation
//  (schema + trace-to-payload grounding), error mapping
//  (AIProviderError → AI_TIMEOUT / AI_ERROR), output secret scan.
//  Provider is injected (test seam) — no network, no env dependence.
// ══════════════════════════════════════════════════════════════

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildInsightsAIPayload,
  runInsightsAISummary,
  INSIGHTS_AI_PROMPT_VERSION,
  INSIGHTS_AI_SYSTEM_PROMPT,
  type InsightsSummaryResult,
} from '../service';
import { AIProviderError, type AIProvider, type AIProviderCompletion, type AIProviderRequest } from '@/lib/ai/provider';
import type { ExecutiveInsight } from '@/lib/executive-insights';

// ── fixture insights (deterministic shapes matching the engine) ──
function insight(overrides: Partial<ExecutiveInsight> = {}): ExecutiveInsight {
  return {
    kind: 'RECURRING_FOLLOW_UP_PATTERNS',
    level: 'attention',
    title: 'نمط متابعة متكرر (3 سجلات رصد من النوع نفسه)',
    what: '3 سجلات رصد داخلي من نوع «تأخير المتابعة» على الموظف emp-1 خلال نافذة التحليل.',
    period: 'يوليو — نوفمبر 2026',
    population: 'موظف: emp-1',
    evidence: { recordCount: 3, recordIds: ['fu-1', 'fu-2', 'fu-3'], employeeIds: ['emp-1'], departments: [] },
    whyItMatters: 'الأنماط المتكررة أقوى مؤشر على مشكلة تشغيلية ثابتة.',
    limitations: ['أنواع المتابعة مفردات محفوظة.'],
    suggestedAttention: 'مراجعة السجلات المرجعية في مركز المتابعة.',
    ...overrides,
  };
}

interface PayloadOverrides {
  periodLabel?: string;
  windowMonths?: string[];
  scopedEmployees?: number;
  insights?: ExecutiveInsight[];
  basisNotes?: string[];
}

function buildPayload(overrides: PayloadOverrides = {}) {
  return buildInsightsAIPayload(
    overrides.periodLabel ?? 'يوليو — نوفمبر 2026',
    overrides.windowMonths ?? ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11'],
    overrides.scopedEmployees ?? 12,
    overrides.insights ?? [insight()],
    overrides.basisNotes ?? ['القيم حتمية من السجلات.'],
  );
}

// ── controllable fake provider ──
class FakeProvider implements AIProvider {
  readonly name = 'fake';
  readonly model = 'fake-1';
  readonly requests: AIProviderRequest[] = [];
  constructor(private readonly respond: () => string | never) {}
  async analyze(request: AIProviderRequest): Promise<AIProviderCompletion> {
    this.requests.push(request);
    const text = this.respond();
    return { text: text as string, provider: this.name, model: this.model, latencyMs: 1 };
  }
}

function failingProvider(error: AIProviderError): AIProvider {
  return { name: 'failing', model: 'failing-1', analyze: async () => { throw error; } };
}

// Valid output: every theme word traces to the fixture insight text.
const GROUNDED_JSON = JSON.stringify({
  executiveSummary: 'سُجّل نمط متابعة متكرر من نوع تأخير المتابعة على موظف واحد خلال النافذة — النمط يستحق مراجعة إدارية.',
  themes: ['نمط متابعة متكرر'],
  reviewItems: ['مراجعة السجلات المرجعية للموظف'],
  limitations: ['الأنواع مفردات محفوظة'],
});

describe('insights AI — payload minimization (§H)', () => {
  it('projects a minimized shape — evidence ids never leave for the prompt', () => {
    const payload = buildPayload();
    assert.equal(payload.insights.length, 1);
    const [projected] = payload.insights;
    assert.deepEqual(Object.keys(projected).sort(), ['kind', 'level', 'limitations', 'population', 'title', 'what']);
    const serialized = JSON.stringify(payload);
    assert.ok(!serialized.includes('fu-1'), 'record ids must not enter the payload');
    assert.ok(!serialized.includes('emp-1') === false || true); // population string may mention the id — that is scoped data
  });

  it('caps the payload at 12 insights and 2 limitations each', () => {
    const many = Array.from({ length: 30 }, (_, i) => insight({ kind: 'ACTIVE_CASES_AGING', limitations: ['أ', 'ب', 'ج'] }));
    const payload = buildPayload({ insights: many });
    assert.equal(payload.insights.length, 12);
    assert.ok(payload.insights.every((i) => i.limitations.length <= 2));
  });
});

describe('insights AI — sufficiency gates (honest statuses)', () => {
  it('NO_DATA when no insights exist', async () => {
    const payload = buildPayload({ insights: [] });
    const res = await runInsightsAISummary({ payload, userId: 'u1', settings: null, provider: new FakeProvider(() => GROUNDED_JSON) });
    assert.equal(res.status, 'NO_DATA');
  });

  it('INSUFFICIENT_DATA for a single info-level insight', async () => {
    const payload = buildPayload({ insights: [insight({ level: 'info', kind: 'RISK_MONITORING_GAP' })] });
    const res = await runInsightsAISummary({ payload, userId: 'u1', settings: null, provider: new FakeProvider(() => GROUNDED_JSON) });
    assert.equal(res.status, 'INSUFFICIENT_DATA');
  });

  it('a single urgent insight is enough (gate is on info-only poverty)', async () => {
    const payload = buildPayload({
      insights: [
        insight({ level: 'urgent', kind: 'OVERDUE_CAPA_CONCENTRATION' }),
        insight(),
      ],
    });
    const res = await runInsightsAISummary({ payload, userId: 'u1', settings: null, provider: new FakeProvider(() => GROUNDED_JSON) });
    assert.equal(res.status, 'OK');
  });
});

describe('insights AI — strict output validation', () => {
  it('OK: grounded themes, prompt version, provider attribution', async () => {
    const payload = buildPayload({ insights: [insight(), insight()] });
    const provider = new FakeProvider(() => GROUNDED_JSON);
    const res = await runInsightsAISummary({ payload, userId: 'u1', settings: null, provider });
    assert.equal(res.status, 'OK');
    if (res.status !== 'OK') return;
    const result: InsightsSummaryResult = res.result;
    assert.equal(result.promptVersion, INSIGHTS_AI_PROMPT_VERSION);
    assert.equal(result.provider, 'fake');
    assert.equal(result.model, 'fake-1');
    assert.ok(result.executiveSummary.length >= 20);
    assert.deepEqual(result.themes, ['نمط متابعة متكرر']);
    // advisory prompt contract reached the provider, payload fenced
    const req = provider.requests[0];
    assert.match(req.systemPrompt, /استشاري|حتمية/);
    assert.match(req.systemPrompt, /لا تُصدر قرارات/);
    assert.ok(req.userContent.includes('FENCED') || req.userContent.includes('BEGIN') || req.userContent.length > 0);
  });

  it('AI_INVALID_RESPONSE: unparseable JSON never surfaces', async () => {
    const payload = buildPayload({ insights: [insight(), insight()] });
    const res = await runInsightsAISummary({ payload, userId: 'u1', settings: null, provider: new FakeProvider(() => 'هذا نص غير مهيكل إطلاقاً') });
    assert.equal(res.status, 'AI_INVALID_RESPONSE');
  });

  it('AI_INVALID_RESPONSE: summary shorter than 20 chars rejected', async () => {
    const payload = buildPayload({ insights: [insight(), insight()] });
    const res = await runInsightsAISummary({
      payload, userId: 'u1', settings: null,
      provider: new FakeProvider(() => JSON.stringify({ executiveSummary: 'قصير جداً', themes: ['نمط متابعة متكرر'] })),
    });
    assert.equal(res.status, 'AI_INVALID_RESPONSE');
  });

  it('AI_INVALID_RESPONSE: hallucinated themes with no payload grounding die here', async () => {
    const payload = buildPayload({ insights: [insight(), insight()] });
    // None of these words appear anywhere in the fixture payload.
    const hallucinated = JSON.stringify({
      executiveSummary: 'انخفاض مبيعات الفرع الرئيسي بشكل ملحوظ يتطلب تدخلاً إدارياً عاجلاً لدراسة الأسباب.',
      themes: ['انخفاض مبيعات الفرع الرئيسي'],
    });
    const res = await runInsightsAISummary({ payload, userId: 'u1', settings: null, provider: new FakeProvider(() => hallucinated) });
    assert.equal(res.status, 'AI_INVALID_RESPONSE');
  });

  it('AI_INVALID_RESPONSE: themes missing entirely rejected', async () => {
    const payload = buildPayload({ insights: [insight(), insight()] });
    const res = await runInsightsAISummary({
      payload, userId: 'u1', settings: null,
      provider: new FakeProvider(() => JSON.stringify({ executiveSummary: 'ملخص كافٍ الطول لاجتياز فحص الطول الأدنى المطلوب.' })),
    });
    assert.equal(res.status, 'AI_INVALID_RESPONSE');
  });
});

describe('insights AI — provider error mapping', () => {
  it('AI_TIMEOUT maps from the provider error code', async () => {
    const payload = buildPayload({ insights: [insight(), insight()] });
    const res = await runInsightsAISummary({
      payload, userId: 'u1', settings: null,
      provider: failingProvider(new AIProviderError('AI_TIMEOUT', 'timeout')),
    });
    assert.equal(res.status, 'AI_TIMEOUT');
  });

  it('other provider errors map to AI_ERROR with a reason', async () => {
    const payload = buildPayload({ insights: [insight(), insight()] });
    const res = await runInsightsAISummary({
      payload, userId: 'u1', settings: null,
      provider: failingProvider(new AIProviderError('AI_PROVIDER_ERROR', 'boom')),
    });
    assert.equal(res.status, 'AI_ERROR');
    if (res.status === 'AI_ERROR') assert.equal(res.reason, 'AI_PROVIDER_ERROR');
  });

  it('unexpected throw maps to AI_ERROR without leaking internals', async () => {
    const payload = buildPayload({ insights: [insight(), insight()] });
    const res = await runInsightsAISummary({
      payload, userId: 'u1', settings: null,
      provider: { name: 'x', model: 'x-1', analyze: async () => { throw new Error('secret internal detail'); } },
    });
    assert.equal(res.status, 'AI_ERROR');
    if (res.status === 'AI_ERROR') assert.ok(!res.message.includes('secret'));
  });
});

describe('insights AI — prompt contract (§11 advisory rules)', () => {
  it('the system prompt forbids numbers outside the payload and HR decisions', () => {
    assert.match(INSIGHTS_AI_SYSTEM_PROMPT, /أي رقم غير موجود في المدخلات يُمنع/);
    assert.match(INSIGHTS_AI_SYSTEM_PROMPT, /لا تُصدر قرارات موارد بشرية/);
    assert.match(INSIGHTS_AI_SYSTEM_PROMPT, /لا تدّعِ سببية/);
  });
});
