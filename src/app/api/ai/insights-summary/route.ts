import { NextRequest } from 'next/server';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { forbiddenError, internalError, logServerFailure, unauthorizedError, validationError } from '@/lib/api-error';
import { asScopeViewer, resolveEmployeeScopeFromDb } from '@/lib/scope/server';
import { resolveEmployee360SectionGate } from '@/lib/permissions/employee360-access';
import { checkQualityAIRateLimit } from '@/lib/ai/quality/cache';
import { getAIProviderSettings, type AIProviderSettings } from '@/lib/ai/gateway/provider-settings';
import {
  buildExecutiveInsightsForScope,
  insightsMonthWindow,
} from '@/lib/executive-insights';
import {
  buildInsightsAIPayload,
  runInsightsAISummary,
} from '@/lib/ai/insights/service';

// Provider round-trips measured ~30s — same declaration intent as the
// existing AI route (the platform clamps to the plan's real maximum).
export const maxDuration = 60;

/**
 * POST /api/ai/insights-summary — Phase 3 §H advisory Arabic
 * executive summary over the DETERMINISTIC executive-insights facts.
 *
 * Advisory-only: the model never computes or overwrites KPI/risk
 * values, never decides, never recommends discipline; its input is
 * built AFTER permission + scope from the same authorized aggregates
 * the insights route serves; output passes strict validation +
 * secret-scan. Business outcomes are 200 envelopes (NO_DATA /
 * INSUFFICIENT_DATA / AI_UNAVAILABLE / ...).
 *
 * Body: { months?: number (3..12, default 6) } — strict allow-list.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return unauthorizedError();

    const permCheck = await verifyPermission(request, 'kpiReports', 'view');
    if (!permCheck.allowed || !permCheck.user) {
      return forbiddenError(permCheck.error);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return validationError('جسم الطلب غير صالح');
    }
    const monthsParam = body && typeof body === 'object' && !Array.isArray(body)
      ? Number((body as Record<string, unknown>).months)
      : NaN;
    const months = Number.isFinite(monthsParam) && monthsParam >= 3 && monthsParam <= 12
      ? Math.trunc(monthsParam)
      : 6;

    // ── Rate protection (§34 — shared per-user sliding window) ──
    if (!checkQualityAIRateLimit(permCheck.user.id)) {
      return Response.json({
        status: 'AI_RATE_LIMITED',
        message: 'عدد كبير من طلبات التحليل الذكي — انتظر قليلاً ثم أعد المحاولة.',
      });
    }

    // ── ONE verified insights dataset (same path as the insights route) ──
    const now = new Date();
    const scopeCtx = await resolveEmployeeScopeFromDb(asScopeViewer(permCheck.user), undefined, permCheck.user.permissions);
    const gate = resolveEmployee360SectionGate(permCheck.user.permissions);
    const insights = await buildExecutiveInsightsForScope({
      windowMonths: insightsMonthWindow(months, now),
      scopeCtx,
      now,
      hrAuthorized: gate.hrDeductions === true,
    });

    let settings: AIProviderSettings | null = null;
    try {
      settings = await getAIProviderSettings();
    } catch {
      settings = null; // store unavailable → env-only resolution
    }

    const payload = buildInsightsAIPayload(
      insights.periodLabel,
      insights.windowMonths,
      insights.scopedEmployees,
      insights.insights,
      insights.basisNotes,
    );
    const response = await runInsightsAISummary({ payload, userId: permCheck.user.id, settings });
    return Response.json(response);
  } catch (error) {
    logServerFailure('ai-insights-summary', 'POST', error);
    return internalError();
  }
}
