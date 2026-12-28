// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Management recommendations (§12 of the spec)
//
//  Deterministic rule table — Arabic, business language, no technical
//  internals. Every rule has one trigger; the order is the display
//  order. No AI involvement: the deterministic engine stays the
//  source of truth.
// ══════════════════════════════════════════════════════════════

import { DIMENSION_AR } from './labels';
import type {
  AssessmentStatus,
  Confidence,
  CorrectiveEffectiveness,
  DimensionResult,
  KpiSignal,
} from './types';

export interface RecommendationInput {
  status: AssessmentStatus;
  /** Only the classification and dimension are read — projections pass their visible subset. */
  dimensions: ReadonlyArray<Pick<DimensionResult, 'dimension' | 'classification'>>;
  pendingCount: number;
  confidence: Confidence;
  correctiveEffectiveness: CorrectiveEffectiveness;
  kpiSignal: KpiSignal;
  undeterminedCount: number;
}

export function buildRecommendations(input: RecommendationInput): string[] {
  const out: string[] = [];

  // Pending verification is the primary action for unresolved evidence.
  if (input.pendingCount > 0) {
    out.push(`مراجعة ${input.pendingCount} سجلًا بانتظار التحقق: توثيق الحادثة أو إسنادها أو استبعادها`);
  }

  // Attribution work — undetermined verified incidents need a decision.
  if (input.undeterminedCount > 0) {
    out.push(`إسناد ${input.undeterminedCount} حادثة موثقة بمسؤولية غير محددة (تحليل سبب جذري أو مراجعة إشرافية)`);
  }

  // Dimension-specific follow-up, worst first.
  for (const dimension of input.dimensions) {
    if (!dimension.classification || dimension.classification === 'low') continue;
    const label = DIMENSION_AR[dimension.dimension];
    if (dimension.classification === 'critical') {
      out.push(`تصعيد فوري: مخاطر حرجة في بُعد ${label} — مراجعة إدارة وموارد بشرية`);
    } else if (dimension.classification === 'high') {
      out.push(`تدخل عاجل في بُعد ${label} — خطة معالجة موثقة ومتابعة دورية`);
    } else {
      out.push(`متابعة بُعد ${label} — مخاطر متوسطة تتطلب مراقبة`);
    }
  }

  // Corrective-action effectiveness.
  if (input.correctiveEffectiveness === 'FAILED') {
    out.push('مراجعة فشل الإجراءات التصحيحية (تكرار أو إعادة فتح) وإعادة تحليل السبب الجذري');
  } else if (input.correctiveEffectiveness === 'NOT_EFFECTIVE') {
    out.push('إجراء تصحيحي غير فعّال — تعديل الإجراء وإعادة التحقق من الفعالية');
  } else if (input.correctiveEffectiveness === 'OVERDUE') {
    out.push('حالات كابا متأخرة عن الموعد — إغلاق أو جدولة فورية مطلوبة');
  } else if (input.correctiveEffectiveness === 'NOT_VERIFIED') {
    out.push('إجراء مكتمل دون تحقق من الفعالية — جدولة فحص فعالية');
  }

  // KPI supporting signal.
  if (input.kpiSignal === 'UNSUPPORTED_SIGNAL') {
    out.push('تراجع مستمر في الأداء دون حوادث موثقة — مراجعة إدارية للأسباب (بيئة عمل، أهداف، تدريب)');
  }

  // Confidence follow-up.
  if (input.confidence.level === 'LOW' && input.status === 'ASSESSED') {
    out.push('ثقة الأدلة منخفضة — استكمال التغطية (نتيجة حضور/نتيجة أداء) قبل الاعتماد على التقييم');
  }

  // Status-specific guidance.
  if (input.status === 'PENDING_VERIFICATION' && input.pendingCount === 0) {
    out.push('حالة التقييم «بانتظار التحقق» — راجع سجلات الإسناد غير المحسومة');
  }
  if (input.status === 'INSUFFICIENT_DATA') {
    out.push('لا توجد تغطية منهجية — توليد نتيجة الحضور الشهرية وتسجيل نتائج الأداء مطلوب قبل التقييم');
  }

  return out;
}
