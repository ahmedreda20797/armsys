// src/components/connect/SharedRecordCard.tsx
// ══════════════════════════════════════════════════════════════
//  QNALYS Connect — SHARED-RECORD CARD (per-viewer)
//
//  The structured message card for a forwarded QNALYS record (§CARDS):
//    • The message stores a POINTER (entity + id) only. Everything
//      displayed here comes from the per-viewer server resolution
//      (/api/share/resolve via useSharedRecordCards) — never from the
//      sender's permissions at forwarding time, and never from data
//      embedded in the message.
//    • granted     → lightweight display projection + «فتح السجل»
//                    (through the canonical deep-link machinery).
//    • restricted  → NEUTRAL card: no type, no title, no name, no
//                    metadata — nothing about the record leaks.
//    • unavailable → same neutral card (missing ≡ out-of-scope).
//    • loading/failure → skeleton until resolved; failures deny
//                    closed (neutral card, never a fabricated one).
//  Visually distinct from ordinary messages (bordered card + «سجل
//  Qnalys» tag). RTL + responsive; keyboard accessible.
// ══════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import {
  Banknote, CalendarCog, ClipboardCheck, Clock, Eye, FileText, FileWarning,
  Gauge, Landmark, ListChecks, Lock, MessageSquareWarning, Plane,
  ShieldCheck, UserCircle,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useAppStore } from '@/lib/store';
import { usePermissions } from '@/hooks/usePermissions';
import { buildShareNavigation } from '@/lib/sharing/share-navigation';
import { sharedRecordKey } from '@/lib/sharing/types';
import type { SharedRecordCardView, SharedRecordRef } from '@/lib/sharing/types';
import type { SharedCardsResult } from '@/hooks/use-shared-record-cards';

/** Per-entity card icon (display only). */
const ENTITY_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  qualityDeductions: FileWarning,
  hrDeductions: Banknote,
  qualityObservations: Eye,
  followUps: ClipboardCheck,
  complaints: MessageSquareWarning,
  capaCases: ShieldCheck,
  employees: UserCircle,
  requests: FileText,
  attendance: Clock,
  travelDeals: Plane,
  monthSnapshots: CalendarCog,
  corporateAssessment: Gauge,
  assessmentFinding: Landmark,
  assessmentImprovementAction: ListChecks,
};

export interface SharedRecordCardProps {
  ref_: SharedRecordRef;
  /** Per-viewer resolution for the whole visible thread (may miss keys). */
  cards: SharedCardsResult;
}

export function SharedRecordCard({ ref_, cards }: SharedRecordCardProps) {
  const key = sharedRecordKey(ref_.entity, ref_.id);
  const card = cards.cards.get(key);
  const isPending = cards.pendingKeys.has(key) || card === undefined;
  const navigateTo = useAppStore((s) => s.navigateTo);
  const { canViewPage } = usePermissions();

  if (isPending) {
    return (
      <div className="mt-1.5 rounded-xl border border-slate-600/50 bg-slate-900/50 p-3 animate-pulse" aria-busy="true">
        <div className="h-3 w-24 rounded bg-slate-700/60 mb-2" />
        <div className="h-3.5 w-2/3 rounded bg-slate-700/60 mb-1.5" />
        <div className="h-3 w-1/3 rounded bg-slate-700/40" />
      </div>
    );
  }

  // ── Neutral states — no entity type, no title, no metadata ──
  if (card.access !== 'granted') {
    const restricted = card.access === 'restricted';
    return (
      <div
        className="mt-1.5 rounded-xl border border-slate-600/60 bg-slate-900/60 px-3 py-3 flex items-start gap-2.5"
        data-shared-card="restricted"
      >
        <div className="w-8 h-8 rounded-lg bg-slate-800/80 border border-slate-700 flex items-center justify-center shrink-0">
          <Lock className="w-4 h-4 text-slate-500" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <p className="text-xs font-bold text-slate-300">
            {restricted ? 'سجل مقيد' : 'سجل غير متوفر'}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
            {restricted
              ? 'لا تملك صلاحية عرض هذا السجل — الرمز عبارة عن مرجع فقط ولا يمنح صلاحية.'
              : 'السجل المُشار إليه غير متوفر أو تم حذفه.'}
          </p>
        </div>
      </div>
    );
  }

  // ── Granted — the per-viewer authorized projection ──
  const Icon = ENTITY_ICONS[card.entity] ?? FileText;
  const intent = buildShareNavigation(ref_, { month: card.month, statusValue: card.statusValue });
  const canOpen = canViewPage(intent.page);

  const openRecord = () => {
    navigateTo(intent.page, intent.highlightId ?? undefined, intent.navParams);
  };

  return (
    <div
      className="mt-1.5 rounded-xl border border-emerald-500/30 bg-slate-900/70 overflow-hidden max-w-[320px] sm:max-w-[340px]"
      data-shared-card="granted"
    >
      {/* Header strip — a reference to an original Qnalys record */}
      <div className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-500/10 border-b border-emerald-500/20">
        <Icon className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
        <span className="text-[10px] font-bold text-emerald-300">{card.recordType}</span>
        <span className="flex-1" />
        <span className="text-[9px] font-semibold text-emerald-400/70 tracking-wide">سجل Qnalys</span>
      </div>

      <div className="px-3 py-2.5">
        {/* Title + subtitle */}
        <p className="text-sm font-bold text-slate-100 leading-snug break-words">{card.title}</p>
        {card.subtitle && (
          <p className="text-xs text-slate-400 mt-0.5 truncate">{card.subtitle}</p>
        )}

        {/* Metadata chips */}
        {card.metadata && card.metadata.length > 0 && (
          <div className="flex flex-wrap gap-1 mt-1.5">
            {card.metadata.slice(0, 3).map((m, i) => (
              <span
                key={`${i}-${m}`}
                className="inline-flex items-center rounded-md bg-slate-800/80 border border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-300"
              >
                {m}
              </span>
            ))}
          </div>
        )}

        {/* Footer: date + status + action */}
        <div className="flex items-center gap-2 mt-2.5">
          {card.date && <span className="text-[10px] text-slate-500">{card.date}</span>}
          {card.status && (
            <Badge
              variant="outline"
              className="h-4 px-1.5 text-[9px] border-slate-600 text-slate-400"
            >
              {card.status}
            </Badge>
          )}
          <span className="flex-1" />
          {canOpen && (
            <Button
              size="sm"
              variant="outline"
              onClick={openRecord}
              className="h-6 px-2 text-[11px] border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10 hover:text-emerald-200"
              aria-label={intent.exact ? 'فتح السجل الأصلي' : 'الانتقال إلى الصفحة'}
            >
              {intent.exact ? 'فتح السجل' : 'الانتقال إلى الصفحة'}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
