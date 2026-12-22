// src/app/api/share/resolve/route.ts
// ══════════════════════════════════════════════════════════════
//  POST /api/share/resolve — per-viewer shared-record cards
//
//  THE authorization boundary of every shared-record card and link:
//    • Authentication is required (JWT Bearer — middleware + this
//      route). Possession of a link/URL is NEVER authorization.
//    • The caller's entity types/ids are validated against the
//      registry allowlist (never trusted).
//    • Every reference is resolved through the canonical chain in
//      lib/sharing/share-records (source page permission → scope →
//      record → projection) for the CURRENT viewer. No card, title,
//      name or metadata exists for a restricted/unavailable ref.
//    • via === 'link' (the ShareLinkReceiver) audits the link-open
//      result (metadata only — §AUDIT).
//    • Read-only; nothing is cached across users.
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/verify-permission';
import { apiError, ErrorCode, logServerFailure, unauthorizedError, validationError } from '@/lib/api-error';
import { getById } from '@/lib/db';
import { resolveSharedRecordCards } from '@/lib/sharing/share-records';
import { parseSharedRecordRef } from '@/lib/sharing/share-entities';
import { isValidShareId } from '@/lib/sharing/share-links';
import { writeShareAudit } from '@/lib/sharing/audit';
import { MAX_SHARE_REFS_PER_REQUEST, type SharedRecordRef } from '@/lib/sharing/types';

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return unauthorizedError();

    const body = await request.json().catch(() => null);
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return validationError('جسم الطلب غير صالح');
    }
    const { refs, via } = body as { refs?: unknown; via?: unknown };

    if (!Array.isArray(refs) || refs.length === 0) {
      return validationError('قائمة المراجع مطلوبة');
    }
    if (refs.length > MAX_SHARE_REFS_PER_REQUEST) {
      return validationError(`الحد الأقصى ${MAX_SHARE_REFS_PER_REQUEST} مرجعاً لكل طلب`);
    }

    const parsed: SharedRecordRef[] = [];
    for (const raw of refs) {
      const check = parseSharedRecordRef(raw, isValidShareId);
      if (!check.ok) return validationError(check.error);
      parsed.push(check.ref);
    }

    const cards = await resolveSharedRecordCards(auth, parsed);

    // §AUDIT — the link-open path logs the result (metadata only).
    // Fire-and-forget: audit failures never break the resolution.
    if (via === 'link' && parsed.length === 1) {
      void (async () => {
        try {
          const card = cards[0];
          const actor = await getById<{ name?: string }>('users', auth.userId);
          await writeShareAudit({
            action: 'link_open',
            actorId: auth.userId,
            actorName: actor?.name ?? null,
            entity: parsed[0].entity,
            entityId: parsed[0].id,
            result: card?.access === 'granted' ? 'success' : 'denied',
            conversationId: null,
            details: card?.access === 'granted'
              ? 'فتح رابط سجل مشترك — مسموح'
              : 'فتح رابط سجل مشترك — مرفوض (صلاحية غير كافية أو السجل غير متوفر)',
          });
        } catch { /* never breaks the response */ }
      })();
    }

    return NextResponse.json({ cards });
  } catch (error) {
    logServerFailure('share/resolve', 'POST', error);
    return apiError(500, ErrorCode.INTERNAL, 'حدث خطأ داخلي في الخادم');
  }
}
