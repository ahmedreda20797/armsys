// src/lib/sharing/__tests__/share-forward.test.ts
// ══════════════════════════════════════════════════════════════
//  QNALYS Sharing — FORWARD / RESOLVE / AUDIT ROUTE CONTRACTS
//
//  The REAL route handlers run against the in-memory layers:
//    • Forward stores the POINTER only (entity + id) — never a
//      title, description or preview snapshot.
//    • A sender without CURRENT record access cannot forward
//      (Scenario 7) — one neutral denial, no existence leak.
//    • Per-viewer resolve: members of the SAME group see DIFFERENT
//      cards (Scenario 6) — the message payload itself carries no
//      display data to leak (Scenario: unauthorized previews).
//    • Ordinary messages are unaffected (no share field).
//    • Audit entries carry metadata only (no record content), and
//      the success entry names the destination conversation.
// ══════════════════════════════════════════════════════════════

import '../../__tests__/connect-test-support';
import { describe, it, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  seedUsers, tokenFor, jsonRequest, getUrl, resetConnectData, setTable,
  registerUser, createdRecords,
} from '../../__tests__/connect-test-support';
import { CONNECT_DB_ROOT } from '@/lib/connect/constants';
import type { MessageView } from '@/lib/connect/types';

import { POST as createConversation } from '@/app/api/connect/conversations/route';
import { POST as sendMessageRoute } from '@/app/api/connect/conversations/[conversationId]/messages/route';
import { POST as forwardRoute } from '@/app/api/share/forward/route';
import { POST as resolveRoute } from '@/app/api/share/resolve/route';
import { POST as shareAuditRoute } from '@/app/api/share/audit/route';

let tokens: Record<string, string>;
const GA_NODE = { id: 'ga', name: 'الإدارة العامة', type: 'company', status: 'active', parentId: null };

function registerQualityUser(id: string, name: string): void {
  registerUser({ id, name, email: `${id}@t.local`, role: 'quality', isSuspended: false, permissions: null, orgBoundaryNodeIds: ['ga'] });
}

before(async () => {
  const users = seedUsers();
  tokens = {
    admin: await tokenFor(users.admin),
    rana: await tokenFor(users.rana),
    omar: await tokenFor(users.omar),
  };
});

beforeEach(() => {
  resetConnectData();
  seedUsers();
  // The quality-role sharer + the org graph + one in-scope record.
  registerQualityUser('usr_quality_fwd', 'فهد الجودة');
  setTable('orgNodes', [GA_NODE]);
  setTable('employees', [{ id: 'emp_ga', name: 'أحمد', orgNodeId: 'ga' }]);
  setTable('qualityDeductions', [
    { id: 'ded_fwd', employeeId: 'emp_ga', employeeName: 'أحمد', type: 'quality_issue', description: 'تأخر تسليم تقرير', date: '22/12/2026', days: 1 },
  ]);
});

async function createGroupWith(ownerToken: string, memberIds: string[]): Promise<string> {
  const res = await createConversation(
    jsonRequest('POST', getUrl('/api/connect/conversations'), ownerToken, {
      type: 'group', title: 'فريق المشاركة', memberUserIds: memberIds,
    }) as never,
  );
  assert.equal(res.status, 201);
  return (await res.json()).data.id as string;
}

async function forwardAs(token: string, conversationId: string, body: Record<string, unknown>): Promise<Response> {
  return forwardRoute(
    jsonRequest('POST', getUrl('/api/share/forward'), token, { conversationId, ...body }) as never,
  ) as unknown as Promise<Response>;
}

describe('POST /api/share/forward', () => {
  it('a permitted sender forwards → 201; the message stores the POINTER ONLY', async () => {
    const qualityToken = await tokenFor({ id: 'usr_quality_fwd', email: 'q@t.local', role: 'quality' });
    const convId = await createGroupWith(qualityToken, []);

    const res = await forwardAs(qualityToken, convId, {
      share: { entity: 'qualityDeductions', id: 'ded_fwd' },
      message: 'انظروا إلى هذا الخصم',
    });
    assert.equal(res.status, 201);
    const { data } = await res.json();
    const message: MessageView = data.message;

    // The pointer — exactly two fields.
    assert.deepEqual(message.share, { entity: 'qualityDeductions', id: 'ded_fwd' });
    // NO display data ever persists on the message.
    const rawMessage = (await import('../../__tests__/connect-test-support')).fakeDb()
      .dump(`${CONNECT_DB_ROOT}/conversations/${convId}/messages/${message.id}`) as Record<string, unknown>;
    const storedShare = rawMessage.share as Record<string, unknown>;
    assert.deepEqual(Object.keys(storedShare).sort(), ['entity', 'id'], 'the stored pointer carries entity+id ONLY');
    assert.ok(!JSON.stringify(rawMessage).includes('تأخر تسليم تقرير'), 'record content must never persist in the message');
    assert.ok(!JSON.stringify(rawMessage).includes('أحمد'), 'the employee name must never persist in the message');
    // The optional note IS the body.
    assert.equal(message.body, 'انظروا إلى هذا الخصم');
  });

  it('without a note the body falls back to the TYPE-ONLY neutral text (member-wide surfaces never carry record data)', async () => {
    const qualityToken = await tokenFor({ id: 'usr_quality_fwd', email: 'q@t.local', role: 'quality' });
    const convId = await createGroupWith(qualityToken, []);
    const res = await forwardAs(qualityToken, convId, { share: { entity: 'qualityDeductions', id: 'ded_fwd' } });
    assert.equal(res.status, 201);
    const message = (await res.json()).data.message as MessageView;
    assert.equal(message.body, 'مشاركة خصم جودة');
    // The neutral body names the CATEGORY only — never the record's
    // own title/employee (those surfaces are member-wide: list preview,
    // search, notifications).
    assert.ok(!message.body.includes('تأخر تسليم تقرير'));
    assert.ok(!message.body.includes('أحمد'));
  });

  it('Scenario 7 — a sender without CURRENT record access cannot forward (neutral denial)', async () => {
    // rana is a plain 'user' role: quality page 'none'.
    const convId = await createGroupWith(tokens.rana, []);
    const res = await forwardAs(tokens.rana, convId, { share: { entity: 'qualityDeductions', id: 'ded_fwd' } });
    assert.equal(res.status, 403);
    const payload = await res.json();
    assert.equal(payload.error.message, 'لا تملك صلاحية مشاركة هذا السجل');
    // A denied attempt is audited (metadata only).
    const denied = createdRecords.filter((r) => r.table === 'shareAuditLog' && r.data.action === 'share_forward' && r.data.after?.result === 'denied');
    assert.equal(denied.length, 1);
  });

  it('a MISSING record produces the SAME neutral denial (no existence leak)', async () => {
    const qualityToken = await tokenFor({ id: 'usr_quality_fwd', email: 'q@t.local', role: 'quality' });
    const convId = await createGroupWith(qualityToken, []);
    const res = await forwardAs(qualityToken, convId, { share: { entity: 'qualityDeductions', id: 'ded_missing' } });
    assert.equal(res.status, 403);
    assert.equal(((await res.json()).error as { message: string }).message, 'لا تملك صلاحية مشاركة هذا السجل');
  });

  it('an unsupported entity type is rejected with 400 (allowlist)', async () => {
    const qualityToken = await tokenFor({ id: 'usr_quality_fwd', email: 'q@t.local', role: 'quality' });
    const convId = await createGroupWith(qualityToken, []);
    const res = await forwardAs(qualityToken, convId, { share: { entity: 'notAType', id: 'x1' } });
    assert.equal(res.status, 400);
  });

  it('a malformed id is rejected with 400', async () => {
    const qualityToken = await tokenFor({ id: 'usr_quality_fwd', email: 'q@t.local', role: 'quality' });
    const convId = await createGroupWith(qualityToken, []);
    const res = await forwardAs(qualityToken, convId, { share: { entity: 'qualityDeductions', id: 'bad id' } });
    assert.equal(res.status, 400);
  });

  it('a NON-MEMBER destination denies with 404 (membership gate — enumeration-safe)', async () => {
    const qualityToken = await tokenFor({ id: 'usr_quality_fwd', email: 'q@t.local', role: 'quality' });
    const convId = await createGroupWith(tokens.rana, []); // rana's group — the quality user is NOT a member
    const res = await forwardAs(qualityToken, convId, { share: { entity: 'qualityDeductions', id: 'ded_fwd' } });
    assert.equal(res.status, 404);
  });

  it('Scenario 6 (sender side) — forwarding into a group succeeds; each member re-resolves later', async () => {
    const qualityToken = await tokenFor({ id: 'usr_quality_fwd', email: 'q@t.local', role: 'quality' });
    const convId = await createGroupWith(qualityToken, [users_omar()]);
    const res = await forwardAs(qualityToken, convId, { share: { entity: 'qualityDeductions', id: 'ded_fwd' } });
    assert.equal(res.status, 201);
    // The audit success entry names the destination (§AUDIT) and carries no content.
    const success = createdRecords.find((r) => r.table === 'shareAuditLog' && r.data.action === 'share_forward' && r.data.after?.result === 'success');
    assert.ok(success, 'a success audit entry exists');
    assert.equal((success!.data.after as Record<string, unknown>).conversationId, convId);
    assert.ok(!JSON.stringify(success!.data).includes('تأخر تسليم تقرير'));
  });
});

// ── Per-viewer resolve ───────────────────────────────────────────

describe('POST /api/share/resolve — per-viewer cards', () => {
  it('Scenario 6 — members of the SAME group receive DIFFERENT authorized cards', async () => {
    // rana ('user' role): quality 'none' → restricted, zero fields.
    const ranaRes = await resolveRoute(
      jsonRequest('POST', getUrl('/api/share/resolve'), tokens.rana, { refs: [{ entity: 'qualityDeductions', id: 'ded_fwd' }] }) as never,
    );
    assert.equal(ranaRes.status, 200);
    const ranaCards = (await ranaRes.json()).cards;
    assert.equal(ranaCards[0].access, 'restricted');
    assert.equal(ranaCards[0].title, undefined);
    assert.equal(ranaCards[0].recordType, undefined);

    // The quality sharer: granted with the display projection.
    const qualityToken = await tokenFor({ id: 'usr_quality_fwd', email: 'q@t.local', role: 'quality' });
    const qRes = await resolveRoute(
      jsonRequest('POST', getUrl('/api/share/resolve'), qualityToken, { refs: [{ entity: 'qualityDeductions', id: 'ded_fwd' }] }) as never,
    );
    const qCards = (await qRes.json()).cards;
    assert.equal(qCards[0].access, 'granted');
    assert.ok(qCards[0].title);
    assert.equal(qCards[0].subtitle, 'أحمد');
  });

  it('via:"link" audits the link-open result (metadata only)', async () => {
    const qualityToken = await tokenFor({ id: 'usr_quality_fwd', email: 'q@t.local', role: 'quality' });
    const res = await resolveRoute(
      jsonRequest('POST', getUrl('/api/share/resolve'), qualityToken, { refs: [{ entity: 'qualityDeductions', id: 'ded_fwd' }], via: 'link' }) as never,
    );
    assert.equal(res.status, 200);
    await new Promise((r) => setTimeout(r, 60)); // fire-and-forget audit lands
    const entry = createdRecords.find((r) => r.table === 'shareAuditLog' && r.data.action === 'link_open');
    assert.ok(entry);
    assert.equal((entry!.data.after as Record<string, unknown>).result, 'success');
  });

  it('unauthenticated access is denied (a link in a browser is never authorization)', async () => {
    const res = await resolveRoute(
      new Request(getUrl('/api/share/resolve'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refs: [{ entity: 'qualityDeductions', id: 'ded_fwd' }] }),
      }) as never,
    );
    assert.equal(res.status, 401);
  });

  it('more than the bounded reference count is rejected', async () => {
    const qualityToken = await tokenFor({ id: 'usr_quality_fwd', email: 'q@t.local', role: 'quality' });
    const refs = Array.from({ length: 26 }, (_, i) => ({ entity: 'qualityDeductions' as const, id: `ded_${i}` }));
    const res = await resolveRoute(
      jsonRequest('POST', getUrl('/api/share/resolve'), qualityToken, { refs }) as never,
    );
    assert.equal(res.status, 400);
  });
});

// ── Ordinary messages remain unaffected ─────────────────────────

describe('Connect messaging regression (share-adjacent)', () => {
  it('an ordinary text message carries NO share pointer', async () => {
    const convId = await createGroupWith(tokens.rana, []);
    const res = await sendMessageRoute(
      jsonRequest('POST', getUrl(`/api/connect/conversations/${convId}/messages`), tokens.rana, { body: 'رسالة عادية' }) as never,
      { params: Promise.resolve({ conversationId: convId }) } as never,
    );
    assert.equal(res.status, 201);
    const message = (await res.json()).data.message as MessageView;
    assert.equal(message.share, null);
    assert.equal(message.body, 'رسالة عادية');
  });

  it('deleting (tombstoning) a forwarded message clears its pointer too', async () => {
    const qualityToken = await tokenFor({ id: 'usr_quality_fwd', email: 'q@t.local', role: 'quality' });
    const convId = await createGroupWith(qualityToken, []);
    const sent = await forwardAs(qualityToken, convId, { share: { entity: 'qualityDeductions', id: 'ded_fwd' } });
    const messageId = ((await sent.json()).data.message as MessageView).id;
    const del = await import('@/app/api/connect/conversations/[conversationId]/messages/[messageId]/route').then(
      (m) => m.DELETE(
        jsonRequest('DELETE', getUrl(`/api/connect/conversations/${convId}/messages/${messageId}`), qualityToken) as never,
        { params: Promise.resolve({ conversationId: convId, messageId }) } as never,
      ),
    );
    assert.equal(del.status, 200);
    const raw = (await import('../../__tests__/connect-test-support')).fakeDb()
      .dump(`${CONNECT_DB_ROOT}/conversations/${convId}/messages/${messageId}`) as Record<string, unknown>;
    assert.ok(raw.deletedAt, 'tombstoned');
    assert.equal(raw.share ?? null, null, 'the pointer dies with the content');
    assert.equal(raw.body, '');
  });
});

// ── copy-link audit sink ─────────────────────────────────────────

describe('POST /api/share/audit', () => {
  it('records a copy_link attempt (metadata only; authenticated callers only)', async () => {
    const qualityToken = await tokenFor({ id: 'usr_quality_fwd', email: 'q@t.local', role: 'quality' });
    const res = await shareAuditRoute(
      jsonRequest('POST', getUrl('/api/share/audit'), qualityToken, { action: 'copy_link', share: { entity: 'qualityDeductions', id: 'ded_fwd' }, result: 'success' }) as never,
    );
    assert.equal(res.status, 200);
    await new Promise((r) => setTimeout(r, 60));
    const entry = createdRecords.find((r) => r.table === 'shareAuditLog' && r.data.action === 'copy_link');
    assert.ok(entry);
    assert.ok(!JSON.stringify(entry!.data).includes('تأخر تسليم تقرير'), 'no record content in the audit entry');
  });

  it('rejects unknown actions and unauthenticated callers', async () => {
    const qualityToken = await tokenFor({ id: 'usr_quality_fwd', email: 'q@t.local', role: 'quality' });
    const badAction = await shareAuditRoute(
      jsonRequest('POST', getUrl('/api/share/audit'), qualityToken, { action: 'self_destruct', share: { entity: 'qualityDeductions', id: 'ded_fwd' }, result: 'success' }) as never,
    );
    assert.equal(badAction.status, 400);
    const noAuth = await shareAuditRoute(
      new Request(getUrl('/api/share/audit'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }) as never,
    );
    assert.equal(noAuth.status, 401);
  });
});

function users_omar(): string {
  return 'usr_omar';
}
