// ══════════════════════════════════════════════════════════════
//  GET /api/assessment/reports/[id]?type=employee|process — the
//  structured Employee / Process assessment report (§11).
//  Employee reports carry sensitive data — owner, in-scope employee,
//  or approve authority only (§13).
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { getAll } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import {
  assessmentSubjectInScope, getAssessment, loadActions, loadCriterionResults, loadFindings, loadQuestions,
  normalizeAssessment, TABLES,
} from '@/lib/assessment/service';
import { buildEmployeeReport, buildProcessReport } from '@/lib/assessment/dashboard';
import { collectEvidenceManifest, describeCoverage } from '@/lib/assessment/evidence';
import { normalizeAssessmentPeriod } from '@/lib/assessment/period';
import { classifyResponsibilityFromAnswers } from '@/lib/assessment/responsibility';
import { explainDifference, latestComparableAssessment } from '@/lib/assessment/comparison';
import type { CorporateAssessment } from '@/lib/assessment/types';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'corporateAssessment', 'view');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const { id } = await params;
    const { searchParams } = new URL(request.url);
    const type = searchParams.get('type') === 'process' ? 'process' : 'employee';

    const assessment = await getAssessment(id);
    if (!assessment) return NextResponse.json({ error: 'التقييم غير موجود' }, { status: 404 });

    // §3/§16 — the subject must be inside the caller's scope (central guard).
    const approveGate = await verifyPermission(request, 'corporateAssessment', 'approve');
    const allowed = await assessmentSubjectInScope({ auth, assessment, approveAllowed: approveGate.allowed });
    if (!allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const [results, findings, questions, actions] = await Promise.all([
      loadCriterionResults(id),
      loadFindings(id),
      loadQuestions(id),
      loadActions(id),
    ]);
    const reportRows = results.map((r) => ({
      criterionTitle: r.criterionTitle,
      dimension: r.dimension,
      band: r.band,
      dataState: r.dataState,
      justification: r.justification,
    }));

    // §10 — period details, collection coverage, historical attribution,
    // advisory responsibility, and a compatible-pair comparison.
    const hrGate = await verifyPermission(request, 'hrDeductions', 'view');
    const [manifest, prior] = await Promise.all([
      collectEvidenceManifest({
        level: assessment.level,
        refId: assessment.scope?.refId ?? null,
        period: normalizeAssessmentPeriod(assessment.period, assessment.periodLabel),
        hrAuthorized: hrGate.allowed,
      }).catch(() => null),
      (async () => {
        // §10 — only a COMPATIBLE prior run (same subject + framework
        // version) is comparable; anything else is explained, not compared.
        const all = await getAll<CorporateAssessment>(TABLES.assessments);
        return latestComparableAssessment(assessment, all.map(normalizeAssessment));
      })(),
    ]);
    const comparisonNote = prior ? explainDifference(prior, assessment) : null;
    const comparison = prior
      ? {
        previousAssessmentId: prior.id,
        previousTitle: prior.title,
        previousPeriodLabel: prior.periodLabel,
        note: comparisonNote ? { kind: comparisonNote.kind, text: comparisonNote.text } : null,
      }
      : null;

    const report = type === 'process'
      ? buildProcessReport({
        assessment, results: reportRows, findings, questions, actions,
        ownerName: assessment.ownerId,
        period: {
          label: assessment.periodLabel,
          kind: assessment.period?.kind ?? 'month',
          fromMonth: assessment.period?.fromMonth ?? null,
          toMonth: assessment.period?.toMonth ?? null,
        },
        coverage: manifest ? { summary: describeCoverage(manifest.coverage), ...manifest.coverage } : null,
        historicalAttribution: manifest?.historicalAttribution ?? null,
        responsibility: classifyResponsibilityFromAnswers(questions),
        preliminaryFindings: manifest?.preliminaryFindings ?? null,
        comparison,
      })
      : buildEmployeeReport({
        assessment, results: reportRows, findings, questions, actions,
        period: {
          label: assessment.periodLabel,
          kind: assessment.period?.kind ?? 'month',
          fromMonth: assessment.period?.fromMonth ?? null,
          toMonth: assessment.period?.toMonth ?? null,
        },
        coverage: manifest ? { summary: describeCoverage(manifest.coverage), ...manifest.coverage } : null,
        historicalAttribution: manifest?.historicalAttribution ?? null,
        responsibility: classifyResponsibilityFromAnswers(questions),
        preliminaryFindings: manifest?.preliminaryFindings ?? null,
        comparison,
      });
    return NextResponse.json(report);
  } catch (error) {
    console.error('[GET /api/assessment/reports/[id]] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
