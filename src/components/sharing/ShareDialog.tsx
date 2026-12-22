// src/components/sharing/ShareDialog.tsx
// ══════════════════════════════════════════════════════════════
//  QNALYS Sharing — THE UNIVERSAL SHARE DIALOG
//
//  One consistent dialog for every shareable record (§UX):
//    • Record identification (type + the label the user is viewing).
//    • Copy Link — stable internal link to the ORIGINAL record
//      (fragment pointer only); clipboard write + sonner feedback;
//      the copy attempt is audited (metadata only).
//    • Forward to Chat — search the user's OWN conversations,
//      select one, optional personal note, explicit send.
//  The dialog never sends display data: the server receives the
//  pointer (entity + id) and re-derives everything per viewer.
//  RTL + responsive + keyboard accessible (Radix Dialog).
// ══════════════════════════════════════════════════════════════

'use client';

import React, { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Loader2, MessageSquare, Search, Share2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { apiFetch } from '@/lib/query-provider';
import { useConnectConversations } from '@/hooks/use-connect';
import { buildShareLink } from '@/lib/sharing/share-links';
import { shareEntityDescriptor } from '@/lib/sharing/share-entities';
import type { SharedRecordRef } from '@/lib/sharing/types';
import { useShareDialogStore } from './share-dialog-store';

type SendState = 'idle' | 'sending';

/**
 * Clipboard write with a legacy fallback — the async Clipboard API
 * exists only on secure contexts; QNALYS may be served over plain
 * HTTP inside the organization's network.
 */
async function copyTextToClipboard(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  if (typeof document === 'undefined') throw new Error('no document');
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', 'true');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(area);
  if (!ok) throw new Error('copy rejected');
}

export function ShareDialog() {
  const queryClient = useQueryClient();
  const open = useShareDialogStore((s) => s.open);
  const ref_ = useShareDialogStore((s) => s.ref);
  const displayName = useShareDialogStore((s) => s.displayName);
  const close = useShareDialogStore((s) => s.closeShareDialog);

  // Per-open state: the dialog is a single mounted instance, so every
  // share target starts from a CLEAN slate (§UX "confirm the
  // destination before sending" — a previous share's selection must
  // never leak into the next share of a different record). Keying the
  // interactive section by the pointer remounts it whenever the target
  // record changes.
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [sendState, setSendState] = useState<SendState>('idle');
  const [copied, setCopied] = useState(false);

  // The dialog polls the conversation list ONLY while open.
  const conversationsQuery = useConnectConversations(false, open);
  const conversations = useMemo(() => conversationsQuery.data ?? [], [conversationsQuery.data]);

  const descriptor = ref_ ? shareEntityDescriptor(ref_.entity) : null;
  const link = useMemo(() => (ref_ ? buildShareLink(ref_) : ''), [ref_]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return conversations.slice(0, 12);
    return conversations
      .filter((c) => (c.displayTitle ?? c.title ?? '').toLowerCase().includes(q))
      .slice(0, 12);
  }, [conversations, query]);

  const selected = selectedId
    ? conversations.find((c) => c.id === selectedId) ?? null
    : null;

  if (!open || !ref_ || !descriptor) return null;

  // Fresh per-target identity for the interactive sections.
  const sessionKey = `${ref_.entity}-${ref_.id}`;

  const handleCopy = async () => {
    try {
      await copyTextToClipboard(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      toast.success('تم نسخ الرابط');
      // §AUDIT — metadata only, fire-and-forget, never breaks the UX.
      apiFetch('/api/share/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'copy_link', share: ref_, result: 'success' }),
      }).catch(() => undefined);
    } catch {
      toast.error('تعذر نسخ الرابط');
      apiFetch('/api/share/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'copy_link', share: ref_, result: 'failure' }),
      }).catch(() => undefined);
    }
  };

  const handleForward = async () => {
    if (!selected || sendState === 'sending') return;
    setSendState('sending');
    try {
      await apiFetch('/api/share/forward', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversationId: selected.id,
          share: ref_,
          message: note.trim() || undefined,
        }),
      });
      toast.success(`تمت إعادة التوجيه إلى «${selected.displayTitle ?? selected.title ?? 'المحادثة'}»`);
      // The destination conversation refreshes immediately (an open
      // window / the panel pick the card up without waiting for the
      // next sync round).
      queryClient.invalidateQueries({ queryKey: ['connect', 'messages', selected.id] });
      queryClient.invalidateQueries({ queryKey: ['connect', 'conversations'] });
      close();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'تعذر إعادة التوجيه');
    } finally {
      setSendState('idle');
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) close(); }}>
      <DialogContent className="bg-slate-900 border-slate-700 text-slate-200 max-w-md gap-0 p-0 overflow-hidden">
        <DialogHeader className="px-5 pt-5 pb-3 border-b border-slate-800">
          <DialogTitle className="flex items-center gap-2 text-base">
            <Share2 className="w-4 h-4 text-emerald-400" />
            مشاركة السجل
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <Badge variant="outline" className="h-4 px-1.5 text-[10px] border-emerald-500/40 text-emerald-300">
                {descriptor.recordType}
              </Badge>
              {displayName && <span className="truncate max-w-[220px]">{displayName}</span>}
            </span>
          </DialogDescription>
        </DialogHeader>

        <div className="px-5 py-4 space-y-5 max-h-[70vh] overflow-y-auto" key={sessionKey}>
          {/* ── Copy link ── */}
          <section>
            <p className="text-xs font-bold text-slate-300 mb-1.5">رابط داخلي</p>
            <div className="flex gap-1.5">
              <Input
                readOnly
                value={link}
                onFocus={(e) => e.currentTarget.select()}
                className="bg-slate-800/60 border-slate-700 text-[11px] text-slate-400 font-mono"
                aria-label="رابط السجل الداخلي"
              />
              <Button
                size="sm"
                onClick={handleCopy}
                className="h-9 px-3 bg-emerald-600 hover:bg-emerald-500 text-white shrink-0"
                aria-label="نسخ الرابط"
              >
                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              </Button>
            </div>
            <p className="text-[10px] text-slate-500 mt-1.5 leading-relaxed">
              الرابط مرجع للسجل الأصلي فقط — فتحه يتطلب نفس صلاحيات الوصول العادية.
            </p>
          </section>

          {/* ── Forward to chat (fresh state per open — see sessionKey) ── */}
          <section key={sessionKey}>
            <p className="text-xs font-bold text-slate-300 mb-1.5 flex items-center gap-1.5">
              <MessageSquare className="w-3.5 h-3.5 text-slate-400" />
              إعادة التوجيه إلى محادثة
            </p>

            {/* Conversation search */}
            <div className="relative mb-2">
              <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-500" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="ابحث في محادثاتك..."
                className="pr-9 bg-slate-800/50 border-slate-700 text-sm"
                aria-label="بحث في المحادثات"
              />
            </div>

            {/* Selected destination confirmation */}
            {selected && (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 mb-2">
                <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="text-xs text-emerald-200 truncate flex-1">
                  {selected.displayTitle ?? selected.title ?? 'محادثة'}
                </span>
                <Badge variant="outline" className="h-4 px-1.5 text-[9px] border-slate-600 text-slate-400 shrink-0">
                  {selected.type === 'direct' ? 'مباشرة' : 'مجموعة'}
                </Badge>
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="text-[10px] text-slate-400 hover:text-slate-200 shrink-0"
                  aria-label="تغيير المحادثة الوجهة"
                >
                  تغيير
                </button>
              </div>
            )}

            {/* Conversation list */}
            {!selected && (
              <div className="rounded-lg border border-slate-700 max-h-44 overflow-y-auto divide-y divide-slate-800">
                {conversationsQuery.isLoading ? (
                  <div className="flex items-center justify-center py-6 text-xs text-slate-500">
                    <Loader2 className="w-3.5 h-3.5 animate-spin ml-1.5" /> جارٍ التحميل...
                  </div>
                ) : filtered.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500">
                    {query.trim() ? 'لا توجد محادثات مطابقة' : 'لا توجد محادثات بعد'}
                  </p>
                ) : (
                  filtered.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSelectedId(c.id)}
                      className="w-full flex items-center gap-2 px-3 py-2 text-right hover:bg-slate-800/70 focus-visible:bg-slate-800/70 transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-slate-200 truncate">
                          {c.displayTitle ?? c.title ?? 'محادثة'}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          {c.type === 'direct' ? 'محادثة مباشرة' : `${c.memberCount} عضو`}
                        </p>
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}

            {/* Optional note + send */}
            {selected && (
              <>
                <Textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="رسالة اختصارية (اختياري)..."
                  rows={2}
                  className="bg-slate-800/50 border-slate-700 text-sm resize-none"
                  aria-label="رسالة اختصارية مرفقة"
                />
                <Button
                  onClick={handleForward}
                  disabled={sendState === 'sending' || note.trim().length > 4000}
                  className="w-full mt-2 bg-emerald-600 hover:bg-emerald-500 text-white"
                >
                  {sendState === 'sending'
                    ? <Loader2 className="w-4 h-4 animate-spin ml-1.5" />
                    : <Share2 className="w-4 h-4 ml-1.5" />}
                  إرسال إلى المحادثة
                </Button>
              </>
            )}
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
