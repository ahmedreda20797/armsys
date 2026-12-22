// src/app/api/share/audit/route.ts
// ══════════════════════════════════════════════════════════════
//  POST /api/share/audit — client-side share-action logging
//
//  Audit sink for share actions the CLIENT performs locally
//  (copy-link: the clipboard write itself never reaches the server).
//  Authentication required; the reference is validated against the
//  registry allowlist; the entry carries METADATA ONLY (actor, action,
//  entity + id, result) — never record content (§AUDIT).
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/verify-permission';
import { apiError, ErrorCode, logServerFailure, unauthorizedError, validationError } from '@/lib/api-error';
import { getById } from '@/lib/db';
import { parseSharedRecordRef } from '@/lib/sharing/share-entities';
import { isValidShareId } from '@/lib/sharing/share-links';
import { writeShareAudit } from '@/lib/sharing/audit';

const AUDITABLE_ACTIONS: ReadonlySet<string> = new Set(['copy_link']);

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return unauthorizedError();

    const body = await request.json().catch(() => null);
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return validationError('جسم الطلب غير صالح');
    }
    const { action, share, result } = body as { action?: unknown; share?: unknown; result?: unknown };

    if (typeof action !== 'string' || !AUDITABLE_ACTIONS.has(action)) {
      return validationError('نوع الحدث غير مدعوم');
    }
    if (result !== 'success' && result !== 'failure') {
      return validationError('نتيجة الحدث غير صالحة');
    }
    const refCheck = parseSharedRecordRef(share, isValidShareId);
    if (!refCheck.ok) return validationError(refCheck.error);

    void (async () => {
      try {
        const actor = await getById<{ name?: string }>('users', auth.userId);
        await writeShareAudit({
          action: 'copy_link',
          actorId: auth.userId,
          actorName: actor?.name ?? null,
          entity: refCheck.ref.entity,
          entityId: refCheck.ref.id,
          result: result === 'success' ? 'success' : 'denied',
          conversationId: null,
          details: result === 'success'
            ? 'نسخ رابط سجل داخلي'
            : 'فشل نسخ رابط السجل الداخلي',
        });
      } catch { /* never breaks the response */ }
    })();

    return NextResponse.json({ ok: true });
  } catch (error) {
    logServerFailure('share/audit', 'POST', error);
    return apiError(500, ErrorCode.INTERNAL, 'حدث خطأ داخلي في الخادم');
  }
}
