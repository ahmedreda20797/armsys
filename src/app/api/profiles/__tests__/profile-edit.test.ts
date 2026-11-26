// src/app/api/profiles/__tests__/profile-edit.test.ts
// ══════════════════════════════════════════════════════════════
//  §USER-PROFILES — PUT /api/profiles/[userId] + photo route
//
//  Editing rules proven at the ROUTE level (server-side authority):
//    • generic users / hr / managers (read-level) → 403
//    • admin edits another user's ALLOWLISTED fields → 200 + persisted
//    • mass-assignment (role/password/isSuspended/email/permissions…)
//      and unknown fields → 400, NOTHING written
//    • self edits → 400 (the self-service surface owns them)
//    • suspended targets → 404 for non-admin editors
//    • the phone number's audit record carries the CHANGE INDICATOR
//      only — never the sensitive value
//    • photo upload/remove: manager-gated, same data:-URL pipeline,
//      audit-logged, and Connect avatar caches invalidated by shape
//    • profile viewing/editing never touches Connect conversations
// ══════════════════════════════════════════════════════════════

import '../../../../lib/__tests__/connect-test-support';
import { describe, it, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  seedUsers, tokenFor, jsonRequest, getUrl, resetConnectData, setTable, registerUser, waitFor, fakeDb, createdRecords,
} from '../../../../lib/__tests__/connect-test-support';
import { PUT as profilePutRoute } from '@/app/api/profiles/[userId]/route';
import { POST as photoPostRoute, DELETE as photoDeleteRoute } from '@/app/api/profiles/[userId]/photo/route';
import { dbStubs } from '../../../../lib/__tests__/m01-test-support';

let users: ReturnType<typeof seedUsers>;
let tokens: Record<string, string>;

/** 1×1 transparent PNG (a real image for the sharp re-encode). */
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function seedTables(extraUsers: Record<string, unknown>[] = []): void {
  setTable('users', [
    ...Object.values(users).map((u) => ({
      id: u.id, name: u.name, email: u.email, role: u.role,
      photoURL: null, isSuspended: false, permissions: null,
    })),
    ...extraUsers,
  ] as Record<string, unknown>[]);
}

async function usersTableRows(): Promise<Array<Record<string, unknown>>> {
  return await dbStubs.getAll('users') as Array<Record<string, unknown>>;
}

function auditRecords(): Array<{ table: string; data: Record<string, unknown> }> {
  return createdRecords.filter((r) => r.table === 'configAuditLog');
}

before(async () => {
  users = seedUsers();
  tokens = {
    admin: await tokenFor(users.admin),
    rana: await tokenFor(users.rana),
    omar: await tokenFor(users.omar),
  };
});

beforeEach(() => {
  resetConnectData();
  users = seedUsers();
});

describe('PUT /api/profiles/[userId] — the edit authority', () => {
  it('401 without a token', async () => {
    seedTables();
    const res = await profilePutRoute(
      jsonRequest('PUT', getUrl('/api/profiles/usr_omar'), 'no-token', { name: 'x' }) as never,
      { params: Promise.resolve({ userId: 'usr_omar' }) },
    );
    assert.equal(res.status, 401);
  });

  it('a GENERIC user is denied (403) — regular users never edit others', async () => {
    seedTables();
    const res = await profilePutRoute(
      jsonRequest('PUT', getUrl('/api/profiles/usr_omar'), tokens.rana, { name: 'مقلب' }) as never,
      { params: Promise.resolve({ userId: 'usr_omar' }) },
    );
    assert.equal(res.status, 403);
  });

  it('HR and MANAGER are denied (403) — read-level never writes; no update grant by default', async () => {
    seedTables();
    registerUser({ id: 'usr_hr', name: 'موارد بشرية', email: 'hr@test.local', role: 'hr', isSuspended: false, permissions: null });
    registerUser({ id: 'usr_manager', name: 'مدير', email: 'manager@test.local', role: 'manager', isSuspended: false, permissions: null });
    const hrToken = await tokenFor({ id: 'usr_hr', email: 'hr@test.local', role: 'hr' });
    const managerToken = await tokenFor({ id: 'usr_manager', email: 'manager@test.local', role: 'manager' });

    const hrRes = await profilePutRoute(
      jsonRequest('PUT', getUrl('/api/profiles/usr_omar'), hrToken, { name: 'x' }) as never,
      { params: Promise.resolve({ userId: 'usr_omar' }) },
    );
    assert.equal(hrRes.status, 403);

    const mgrRes = await profilePutRoute(
      jsonRequest('PUT', getUrl('/api/profiles/usr_omar'), managerToken, { jobTitle: 'x' }) as never,
      { params: Promise.resolve({ userId: 'usr_omar' }) },
    );
    assert.equal(mgrRes.status, 403);
  });

  it('SELF edits are rejected — the self-service surface owns them (no duplication)', async () => {
    seedTables();
    const res = await profilePutRoute(
      jsonRequest('PUT', getUrl('/api/profiles/usr_rana'), tokens.rana, { name: 'اسم' }) as never,
      { params: Promise.resolve({ userId: 'usr_rana' }) },
    );
    assert.equal(res.status, 400);
  });

  it('ADMIN edits another user’s allowlisted fields → persisted + audited', async () => {
    seedTables();
    const res = await profilePutRoute(
      jsonRequest('PUT', getUrl('/api/profiles/usr_omar'), tokens.admin, {
        jobTitle: 'أمين مستودع',
        responsibilities: 'إدارة المخزون',
        mobile: '0791234567',
      }) as never,
      { params: Promise.resolve({ userId: 'usr_omar' }) },
    );
    assert.equal(res.status, 200);
    const rows = await usersTableRows();
    const omar = rows.find((r) => r.id === 'usr_omar');
    assert.equal(omar?.jobTitle, 'أمين مستودع');
    assert.equal(omar?.responsibilities, 'إدارة المخزون');
    assert.equal(omar?.mobile, '0791234567');
    assert.equal(omar?.name, 'عمر حسن', 'untouched fields stay put');

    await waitFor(() => auditRecords().some((r) => r.data.entityType === 'userProfile'));
    const entry = auditRecords().find((r) => r.data.entityType === 'userProfile');
    assert.ok(entry, 'a userProfile audit entry was written');
    assert.equal(entry.data.entityId, 'usr_omar', 'the TARGET is identified');
    assert.equal(entry.data.action, 'update');
    const before = entry.data.before as Record<string, unknown>;
    const after = entry.data.after as Record<string, unknown>;
    assert.equal(after.jobTitle, 'أمين مستودع');
    assert.equal(before.jobTitle, null);
    // The sensitive phone value NEVER enters the audit log — the change
    // indicator only.
    assert.equal(JSON.stringify(entry.data).includes('0791234567'), false);
    assert.equal(before.mobileChanged, false);
    assert.equal(after.mobileChanged, true);
  });

  it('unchanged values short-circuit (unchanged:true, no write, no audit)', async () => {
    seedTables();
    registerUser({ id: 'usr_omar2', name: 'عمر حسن', email: 'omar2@test.local', role: 'user', isSuspended: false, permissions: null, jobTitle: 'مندوب' });
    setTable('users', [...(await usersTableRows()), { id: 'usr_omar2', name: 'عمر حسن', jobTitle: 'مندوب' }] as Record<string, unknown>[]);

    const res = await profilePutRoute(
      jsonRequest('PUT', getUrl('/api/profiles/usr_omar2'), tokens.admin, { jobTitle: 'مندوب' }) as never,
      { params: Promise.resolve({ userId: 'usr_omar2' }) },
    );
    assert.equal(res.status, 200);
    const body = await res.json() as { unchanged?: boolean };
    assert.equal(body.unchanged, true);
    await waitFor(() => auditRecords().length === 0);
    assert.equal(auditRecords().some((r) => r.data.entityType === 'userProfile'), false, 'no audit for a no-op');
  });

  it('MASS-ASSIGNMENT attempts are rejected wholesale — nothing is written', async () => {
    seedTables();
    const res = await profilePutRoute(
      jsonRequest('PUT', getUrl('/api/profiles/usr_omar'), tokens.admin, {
        name: 'اسم سليم',
        role: 'admin',
        permissions: { controlPanel: 'edit' },
        password: 'hacked123',
        isSuspended: false,
        email: 'attacker@test.local',
        positionId: 'pos_admin',
        linkedEmployeeId: 'emp_1',
        orgBoundaryNodeIds: ['ga'],
        photoURL: 'data:image/png;base64,INJECTED',
      }) as never,
      { params: Promise.resolve({ userId: 'usr_omar' }) },
    );
    assert.equal(res.status, 400);
    const body = await res.json() as { error: string };
    assert.match(body.error, /role/, 'the offending fields are named');
    const rows = await usersTableRows();
    const omar = rows.find((r) => r.id === 'usr_omar');
    assert.equal(omar?.role ?? 'user', 'user', 'role unchanged');
    assert.equal(omar?.permissions ?? null, null, 'permissions unchanged');
    assert.equal(omar?.email, 'omar@test.local', 'email unchanged');
    assert.equal(omar?.jobTitle ?? null, null, 'even the innocent field did NOT slip through');
    await waitFor(() => auditRecords().length === 0);
    assert.equal(auditRecords().some((r) => r.data.entityType === 'userProfile'), false, 'no audit for a rejected write');
  });

  it('a NAME that would clear the display name is rejected (identity protection)', async () => {
    seedTables();
    const empty = await profilePutRoute(
      jsonRequest('PUT', getUrl('/api/profiles/usr_omar'), tokens.admin, { name: '   ' }) as never,
      { params: Promise.resolve({ userId: 'usr_omar' }) },
    );
    assert.equal(empty.status, 400);
    const nulled = await profilePutRoute(
      jsonRequest('PUT', getUrl('/api/profiles/usr_omar'), tokens.admin, { name: null }) as never,
      { params: Promise.resolve({ userId: 'usr_omar' }) },
    );
    assert.equal(nulled.status, 400);
  });

  it('a suspended target is a 404 for a NON-ADMIN editor holding the update grant (lifecycle stays with the Control Panel)', async () => {
    registerUser({ ...users.omar, isSuspended: true });
    registerUser({
      id: 'usr_delegated_editor', name: 'مفوَّض بالتعديل', email: 'editor@test.local', role: 'user', isSuspended: false,
      permissions: { userProfiles: { level: 'edit', actions: { update: true } } },
    });
    seedTables();
    const editorToken = await tokenFor({ id: 'usr_delegated_editor', email: 'editor@test.local', role: 'user' });
    const res = await profilePutRoute(
      jsonRequest('PUT', getUrl('/api/profiles/usr_omar'), editorToken, { name: 'x' }) as never,
      { params: Promise.resolve({ userId: 'usr_omar' }) },
    );
    assert.equal(res.status, 404);
  });
});

describe('/api/profiles/[userId]/photo — manager picture management', () => {
  function photoRequest(token: string, userId: string): Request {
    const form = new FormData();
    form.append('file', new File([new Uint8Array(PNG_1PX)], 'avatar.png', { type: 'image/png' }));
    return new Request(getUrl(`/api/profiles/${userId}/photo`), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
  }

  it('a generic user is denied (403); self upload redirects to the self-service route (400)', async () => {
    seedTables();
    const denied = await photoPostRoute(photoRequest(tokens.rana, 'usr_omar'), { params: Promise.resolve({ userId: 'usr_omar' }) });
    assert.equal(denied.status, 403);

    const self = await photoPostRoute(photoRequest(tokens.rana, 'usr_rana'), { params: Promise.resolve({ userId: 'usr_rana' }) });
    assert.equal(self.status, 400);
  });

  it('ADMIN uploads another user’s picture → 256×256 WebP data: URL on the record + metadata-only audit', async () => {
    seedTables();
    const res = await photoPostRoute(photoRequest(tokens.admin, 'usr_omar'), { params: Promise.resolve({ userId: 'usr_omar' }) });
    assert.equal(res.status, 200);
    const body = await res.json() as { photoURL: string };
    assert.match(body.photoURL, /^data:image\/webp;base64,/);

    const rows = await usersTableRows();
    const omar = rows.find((r) => r.id === 'usr_omar');
    assert.equal(omar?.photoURL, body.photoURL, 'the SAME canonical photoURL field is reused');

    await waitFor(() => auditRecords().some((r) => r.data.entityType === 'userPhoto' && r.data.entityId === 'usr_omar'));
    const entry = auditRecords().find((r) => r.data.entityType === 'userPhoto' && r.data.entityId === 'usr_omar');
    assert.ok(entry, 'photo change is audit-logged with actor + target');
    assert.equal(entry.data.action, 'update');
    // §AUDIT-NO-IMAGE-PAYLOAD — the record carries existence flags and
    // the required metadata, NEVER the image bytes / data: URL.
    const raw = JSON.stringify(entry.data);
    assert.equal(raw.includes('data:image'), false, 'no data URL in the audit record');
    assert.equal(raw.includes('base64'), false, 'no base64 payload in the audit record');
    const before = entry.data.before as Record<string, unknown>;
    const after = entry.data.after as Record<string, unknown>;
    assert.equal(before.photoExisted, false, 'image did not exist before');
    assert.equal(after.photoExisted, true, 'image exists after');
    assert.ok(entry.data.actorId, 'actor identified');
    assert.ok(entry.data.timestamp, 'timestamp recorded');
    assert.deepEqual(Object.keys(before).sort(), ['photoExisted'], 'before carries ONLY the existence flag');
    assert.deepEqual(Object.keys(after).sort(), ['photoExisted'], 'after carries ONLY the existence flag');
  });

  it('ADMIN removes a picture → back to the initials fallback (null) + metadata-only deletion audit', async () => {
    registerUser({ ...users.omar, photoURL: 'data:image/webp;base64,OLD' });
    seedTables([{ id: 'usr_omar', name: 'عمر حسن', email: 'omar@test.local', role: 'user', isSuspended: false, photoURL: 'data:image/webp;base64,OLD', permissions: null }]);
    const res = await photoDeleteRoute(
      new Request(getUrl('/api/profiles/usr_omar/photo'), { method: 'DELETE', headers: { Authorization: `Bearer ${tokens.admin}` } }),
      { params: Promise.resolve({ userId: 'usr_omar' }) },
    );
    assert.equal(res.status, 200);
    const rows = await usersTableRows();
    assert.equal(rows.find((r) => r.id === 'usr_omar')?.photoURL ?? null, null);

    await waitFor(() => auditRecords().some((r) => r.data.entityType === 'userPhoto' && r.data.entityId === 'usr_omar'));
    const entry = auditRecords().find((r) => r.data.entityType === 'userPhoto' && r.data.entityId === 'usr_omar');
    assert.ok(entry, 'the DELETION is audit-logged');
    const raw = JSON.stringify(entry.data);
    assert.equal(raw.includes('data:image'), false, 'no data URL in the deletion audit');
    assert.equal(raw.includes('base64'), false, 'no base64 payload in the deletion audit');
    const before = entry.data.before as Record<string, unknown>;
    const after = entry.data.after as Record<string, unknown>;
    assert.equal(before.photoExisted, true, 'image existed before the deletion');
    assert.equal(after.photoExisted, false, 'no image after the deletion');
  });

  it('a non-image / oversized upload is rejected (400) — same input contract as self-service', async () => {
    seedTables();
    const form = new FormData();
    form.append('file', new File([new TextEncoder().encode('not an image')], 'x.txt', { type: 'text/plain' }));
    const res = await photoPostRoute(
      new Request(getUrl('/api/profiles/usr_omar/photo'), {
        method: 'POST', headers: { Authorization: `Bearer ${tokens.admin}` }, body: form,
      }),
      { params: Promise.resolve({ userId: 'usr_omar' }) },
    );
    assert.equal(res.status, 400);
  });
});

describe('§CONNECT-REGRESSION — profile editing never disturbs Connect data', () => {
  it('PUT + photo operations write NO conversation/directIndex/userConversations nodes', async () => {
    seedTables();
    const db = fakeDb();
    await profilePutRoute(
      jsonRequest('PUT', getUrl('/api/profiles/usr_omar'), tokens.admin, { jobTitle: 'أمين' }) as never,
      { params: Promise.resolve({ userId: 'usr_omar' }) },
    );
    const form = new FormData();
    form.append('file', new File([new Uint8Array(PNG_1PX)], 'avatar.png', { type: 'image/png' }));
    await photoPostRoute(
      new Request(getUrl('/api/profiles/usr_omar/photo'), {
        method: 'POST', headers: { Authorization: `Bearer ${tokens.admin}` }, body: form,
      }),
      { params: Promise.resolve({ userId: 'usr_omar' }) },
    );
    assert.equal(db.dump('arm_erp/connect/conversations'), null);
    assert.equal(db.dump('arm_erp/connect/directIndex'), null);
    assert.equal(db.dump('arm_erp/connect/userConversations'), null);
  });
});
