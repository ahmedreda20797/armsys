// src/app/api/share/forward/route.ts
// ══════════════════════════════════════════════════════════════
//  POST /api/share/forward — forward a record into a conversation
//
//  §AUTHORIZATION — the sender must, AT SEND TIME:
//    1. hold the 'connect' page gate (the same authorizeRequest entry
//       every Connect route uses),
//    2. be an ACTIVE member of the destination conversation,
//    3. hold full current access to the record itself — the reference
//       resolves 'granted' through lib/sharing/share-records (source
//       page permission + scope + record). A sender who lost access
//       cannot forward (Scenario 7).
//  The stored message carries the POINTER ONLY (entity + id). Every
//  member's card is re-authorized per viewer at read time — forwarding
//  to a group never grants the record to anyone (Scenario 6).
//  §ANTI-ENUMERATION — all sender-side failures (restricted,
//  unavailable, missing) produce ONE identical neutral denial.
//  §INPUT-SAFETY — every client-supplied identifier (conversation id,
//  entity type, record id) is validated against a strict grammar
//  BEFORE it can reach a database path.
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { authorizeRequest } from '@/lib/verify-permission';
import { connectErrorResponse } from '@/lib/connect/api-helpers';
import { loadSendContext, sendMessage } from '@/lib/connect/message-service';
import { notifyNewMessage } from '@/lib/connect/notification-bridge';
import { filterMutedRecipients } from '@/lib/connect/conversation-service';
import { loadUserProfiles } from '@/lib/connect/membership';
import { validateMessageBody, isJsonObject } from '@/lib/connect/validation';
import { apiError, ErrorCode, unauthorizedError, validationError } from '@/lib/api-error';
import { resolveSharedRecordCards } from '@/lib/sharing/share-records';
import { parseSharedRecordRef, shareEntityDescriptor } from '@/lib/sharing/share-entities';
import { isValidShareId } from '@/lib/sharing/share-links';
import { writeShareAudit } from '@/lib/sharing/audit';
import { neutralShareBody } from '@/lib/sharing/types';

/** The ONE neutral sender-side denial (restricted ≡ unavailable ≡ missing). */
const NEUTRAL_DENIAL = 'لا تملك صلاحية مشاركة هذا السجل';

export async function POST(request: NextRequest) {
  try {
    // ── 1. Connect page gate (same entry as every Connect route) ──
    const { caller, decision } = await authorizeRequest(request, { page: 'connect', action: 'view' });
    if (!caller) return unauthorizedError();
    if (!decision.allowed) {
      return apiError(403, ErrorCode.FORBIDDEN, decision.reason);
    }

    // ── 2. Validate the body (strict grammars — never trusted) ──
    const raw = await request.json().catch(() => null);
    if (!isJsonObject(raw)) return validationError('صيغة الطلب غير صالحة');

    // The conversation id reaches an RTDB path: the entity-id grammar
    // (no '/', '.', '#', '$', '[' …) is what makes that path safe.
    const conversationId = raw.conversationId;
    if (!isValidShareId(conversationId)) {
      return validationError('المحادثة الوجهة مطلوبة');
    }

    const refCheck = parseSharedRecordRef(raw.share, isValidShareId);
    if (!refCheck.ok) return validationError(refCheck.error);
    const share = refCheck.ref;

    // Optional personal note (same bounds as a message body). Without
    // one, the body is the TYPE-ONLY neutral text — never record data.
    let body: string;
    if (raw.message === undefined || raw.message === null || raw.message === '') {
      body = neutralShareBody(shareEntityDescriptor(share.entity).recordType);
    } else {
      const bodyCheck = validateMessageBody(raw.message);
      if (!bodyCheck.ok) return validationError(bodyCheck.error);
      body = bodyCheck.body;
    }

    // ── 3. The sender's OWN access to the record (live, current) ──
    const cards = await resolveSharedRecordCards(caller, [share]);
    if (cards[0]?.access !== 'granted') {
      const actor = await loadUserProfiles([caller.userId]);
      void writeShareAudit({
        action: 'share_forward',
        actorId: caller.userId,
        actorName: actor.get(caller.userId)?.name ?? null,
        entity: share.entity,
        entityId: share.id,
        result: 'denied',
        conversationId,
        details: 'محاولة إعادة توجيه سجل — مرفوضة (لا تملك صلاحية الوصول إلى السجل)',
      }).catch(() => undefined);
      // ONE neutral denial for restricted / unavailable / missing.
      return apiError(403, ErrorCode.FORBIDDEN, NEUTRAL_DENIAL);
    }

    // ── 4. Destination conversation membership (enumeration-safe 404) ──
    const { ctx, activeMemberIds } = await loadSendContext(conversationId, caller.userId);

    // ── 5. Send through the EXISTING message service (idempotent,
    //       atomic view updates) — the pointer only is persisted. ──
    const result = await sendMessage({
      conversationId,
      senderId: caller.userId,
      senderName: null, // resolved fresh inside the service
      body,
      clientKey: null,
      replyToId: null,
      mentions: null,
      references: null,
      share: { entity: share.entity, id: share.id },
      activeMemberIds,
      conversation: ctx.conversation,
    });

    // Fresh display name on the response (same convention as the
    // messages route).
    const profiles = await loadUserProfiles([caller.userId]);
    const actorName = profiles.get(caller.userId)?.name ?? result.message.senderName;
    result.message.senderName = actorName;

    // ── 6. Notification bridge (direct conversations; fire-and-forget,
    //       excerpt = the note / neutral text only — never record content) ──
    void (async () => {
      try {
        const otherMembers = activeMemberIds.filter((uid) => uid !== caller.userId);
        const notifyTargets = await filterMutedRecipients(conversationId, otherMembers);
        await notifyNewMessage({
          kind: 'new_message',
          conversationId,
          conversationTitle: ctx.conversation.title,
          conversationType: ctx.conversation.type,
          recipientUserIds: ctx.conversation.type === 'direct' ? notifyTargets : [],
          senderUserId: caller.userId,
          senderName: actorName,
          excerpt: result.message.body?.slice(0, 140) || null,
          messageId: result.message.id,
        });
      } catch { /* bridge failures never break forwarding */ }
    })();

    // ── 7. Audit (metadata only — §AUDIT) ──
    void writeShareAudit({
      action: 'share_forward',
      actorId: caller.userId,
      actorName,
      entity: share.entity,
      entityId: share.id,
      result: 'success',
      conversationId,
      details: `إعادة توجيه سجل إلى محادثة (${ctx.conversation.type})`,
    }).catch(() => undefined);

    return NextResponse.json({ data: { message: result.message } }, { status: 201 });
  } catch (error) {
    // Membership denials (404/403/410), validation (400) and unknown
    // failures (structured 500) all map through the ONE Connect mapper.
    return connectErrorResponse(error, 'POST /api/share/forward');
  }
}
