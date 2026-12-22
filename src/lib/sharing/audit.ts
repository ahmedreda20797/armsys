// src/lib/sharing/audit.ts
// ══════════════════════════════════════════════════════════════
//  QNALYS Sharing — AUDIT BRIDGE
//
//  Writes share actions to the EXISTING audit primitive (lib/audit
//  writeAudit — the same generic logger Quality/HR/Connect use).
//  One collection: shareAuditLog.
//
//  §NO-CONTENT — audit entries carry METADATA ONLY: actor, action,
//  entity type + id, result and (for forwarding) the destination
//  conversation id. NEVER a record title, description, preview or any
//  other record content — and never anything that could turn the log
//  itself into an access path to the shared record.
//
//  Fire-and-forget: audit failures never break the primary operation
//  (the primitive already guarantees this).
// ══════════════════════════════════════════════════════════════

import 'server-only';

import { writeAudit } from '@/lib/audit';
import type { ShareEntityType } from './types';

/** The RTDB collection for sharing audit entries. */
export const SHARE_AUDIT_COLLECTION = 'shareAuditLog';

export type ShareAuditAction = 'copy_link' | 'link_open' | 'share_forward';

/** Result keys — deliberately coarse (success / denied); no leak surface. */
export type ShareAuditResult = 'success' | 'denied';

export interface ShareAuditInput {
  action: ShareAuditAction;
  actorId: string;
  actorName: string | null;
  entity: ShareEntityType;
  entityId: string;
  result: ShareAuditResult;
  /** Destination conversation — share_forward ONLY, else null. */
  conversationId?: string | null;
  /** Human-readable Arabic summary — metadata only. */
  details: string;
}

export async function writeShareAudit(input: ShareAuditInput): Promise<void> {
  await writeAudit({
    collection: SHARE_AUDIT_COLLECTION,
    actorId: input.actorId,
    actorName: input.actorName ?? 'غير معروف',
    action: input.action,
    entityType: input.entity,
    entityId: input.entityId,
    monthKey: null,
    before: null,
    // Metadata-only payload — no record content ever.
    after: {
      result: input.result,
      conversationId: input.conversationId ?? null,
    },
    details: input.details,
  });
}
