// ══════════════════════════════════════════════════════════════
//  Phase 3D — Historical comparison intelligence (§10).
//
//  PURE module — deterministic comparison between two assessments of
//  the SAME subject. Doctrine:
//    • only COMPATIBLE pairs are compared — same framework id AND
//      version (a criteria edit changes what a band means), and the
//      same scope refId (never compare different subjects);
//    • an incompatible pair is EXPLAINED, never silently compared;
//    • finalized assessments are never modified — comparison is a
//      read-time projection;
//    • historical facts vs current conditions stay explicit: the note
//      always names the two periods it is reading.
// ══════════════════════════════════════════════════════════════

import { DIMENSION_LABELS } from './types';
import type { CorporateAssessment, DimensionResult } from './types';
import type { AdvisoryDraft } from './advisory';

/** Dimensions whose band moved by at least this much between two runs. */
const MATERIAL_DELTA = 0.5;

function rowsOf(a: CorporateAssessment): DimensionResult[] {
  return Array.isArray(a.dimensionResults) ? a.dimensionResults : [];
}

/** True when two assessments may be compared (same framework version + subject). */
export function isComparablePair(prev: CorporateAssessment, next: CorporateAssessment): boolean {
  return prev.frameworkId === next.frameworkId
    && prev.frameworkVersion === next.frameworkVersion
    && prev.level === next.level
    && (prev.scope?.refId ?? null) === (next.scope?.refId ?? null);
}

/**
 * Explain the dimension movement between two assessments of the same
 * subject — cites both assessments; never compares incompatible
 * framework versions. Returns null when nothing material moved.
 */
export function explainDifference(
  prev: CorporateAssessment,
  next: CorporateAssessment,
): AdvisoryDraft | null {
  if (!isComparablePair(prev, next)) {
    return {
      kind: 'trend_note',
      basedOn: [prev.id, next.id],
      text: 'لا مقارنة: إطارا التقييمين بنسختي معايير مختلفتين — المقارنة التاريخية تتم بين نسخ متوافقة فقط.',
      source: 'clarification_engine',
      requiresValidation: false,
    };
  }
  const moved: Array<{ dimension: DimensionResult['dimension']; prev: number; next: number }> = [];
  for (const d of rowsOf(next)) {
    const p = rowsOf(prev).find((x) => x.dimension === d.dimension);
    if (p?.band != null && d.band != null && Math.abs(d.band - p.band) >= MATERIAL_DELTA) {
      moved.push({ dimension: d.dimension, prev: p.band, next: d.band });
    }
  }
  if (moved.length === 0) return null;
  const text = moved.map((m) =>
    `${DIMENSION_LABELS[m.dimension]}: ${m.prev} → ${m.next} (${m.next > m.prev ? 'تحسن' : 'تراجع'})`,
  ).join('؛ ');
  return {
    kind: 'pattern_explanation',
    basedOn: [prev.id, next.id],
    text: `تغيرات دالة بين التقييمين (نفس نسخة الإطار؛ فترة «${String(prev.periodLabel ?? '—')}» ← «${String(next.periodLabel ?? '—')}»): ${text}. اقرأها مع نتائج المعايير وأسئلة التوضيح قبل استخلاص السبب.`,
    source: 'clarification_engine',
    requiresValidation: false,
  };
}

/**
 * Pick the most recent PRIOR assessment of the same subject that is
 * comparable with `next` (same framework id + version + scope). Returns
 * null when none exists — the caller then reports "first assessment".
 */
export function latestComparableAssessment(
  next: CorporateAssessment,
  all: CorporateAssessment[],
): CorporateAssessment | null {
  return all
    .filter((a) => a.id !== next.id && isComparablePair(a, next))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0] ?? null;
}
