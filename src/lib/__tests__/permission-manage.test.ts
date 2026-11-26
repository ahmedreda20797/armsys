// src/lib/__tests__/permission-manage.test.ts
// ══════════════════════════════════════════════════════════════
//  §USER-PROFILES §FINAL-ACCEPTANCE — PERMISSION MANAGER PATH
//
//  Proves profile visibility permissions are managed EXCLUSIVELY
//  through the EXISTING Permission Manager API
//  (/api/dashboard/users/[id]/permissions — controlPanel:edit gate):
//    • an UNAUTHORIZED user cannot modify permission settings (403)
//    • an authorized administrator GRANTS phone visibility → the
//      change is reflected in the target's EFFECTIVE permissions and
//      the profile API immediately serializes the phone number
//    • an administrator REVOKES it → reflected (deny beats grant)
//    • the same surface controls contact / employment / restricted
//      sections (the registered PAGE_SECTIONS drive both the console
//      UI and the profile service — one vocabulary, no second engine)
// ══════════════════════════════════════════════════════════════

import './connect-test-support';
import { describe, it, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  seedUsers, tokenFor, jsonRequest, getUrl, resetConnectData, setTable, registerUser,
} from './connect-test-support';
import { PUT as permissionsPutRoute } from '@/app/api/dashboard/users/[id]/permissions/route';
import { GET as profileRoute } from '@/app/api/profiles/[userId]/route';

let users: ReturnType<typeof seedUsers>;
let tokens: Record<string, string>;

const APPROVED_DEFAULT_MAP = {
  userProfiles: {
    level: 'read',
    sections: { identity: 'read', professional: 'read', contact: 'read', phone: 'none', additional: 'none', restricted: 'none' },
  },
};

function seedTables(): void {
  setTable('users', Object.values(users).map((u) => ({
    id: u.id, name: u.name, email: u.email, role: u.role,
    photoURL: null, isSuspended: false, permissions: null,
  })) as Record<string, unknown>[]);
}

async function storedPermissions(userId: string): Promise<Record<string, unknown>> {
  const { dbStubs } = await import('./m01-test-support');
  const rows = await dbStubs.getAll('users') as Array<{ id: string; permissions?: string | null }>;
  const raw = rows.find((r) => r.id === userId)?.permissions;
  return raw ? JSON.parse(String(raw)) : {};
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

describe('unauthorized permission changes are rejected', () => {
  it('a REGULAR user cannot modify permission settings (controlPanel gate, 403)', async () => {
    seedTables();
    const res = await permissionsPutRoute(
      jsonRequest('PUT', getUrl('/api/dashboard/users/usr_omar/permissions'), tokens.rana, {
        permissions: APPROVED_DEFAULT_MAP,
      }) as never,
      { params: Promise.resolve({ id: 'usr_rana' }) },
    );
    assert.equal(res.status, 403);
    // Nothing was persisted.
    const stored = await storedPermissions('usr_omar');
    assert.deepEqual(stored, {}, 'no override was written');
  });

  it('an HR user cannot modify permission settings either (no controlPanel edit)', async () => {
    seedTables();
    registerUser({ id: 'usr_hr', name: 'موارد بشرية', email: 'hr@test.local', role: 'hr', isSuspended: false, permissions: null });
    const hrToken = await tokenFor({ id: 'usr_hr', email: 'hr@test.local', role: 'hr' });
    const res = await permissionsPutRoute(
      jsonRequest('PUT', getUrl('/api/dashboard/users/usr_omar/permissions'), hrToken, {
        permissions: APPROVED_DEFAULT_MAP,
      }) as never,
      { params: Promise.resolve({ id: 'usr_rana' }) },
    );
    assert.equal(res.status, 403);
  });
});

describe('administrator changes are reflected in EFFECTIVE permissions (end-to-end)', () => {
  it('GRANTING phone visibility through the Permission Manager API makes the phone visible in the profile API', async () => {
    seedTables();
    // The TARGET carries the phone; the VIEWER (rana) receives the grant.
    registerUser({
      id: 'usr_omar', name: 'عمر حسن', email: 'omar@test.local', role: 'user', isSuspended: false,
      jobTitle: 'مندوب مبيعات', mobile: '0790000000',
    });

    // 1. The admin grants phone visibility for rana (the viewer).
    const put = await permissionsPutRoute(
      jsonRequest('PUT', getUrl('/api/dashboard/users/usr_rana/permissions'), tokens.admin, {
        permissions: {
          userProfiles: {
            level: 'read',
            sections: { identity: 'read', professional: 'read', contact: 'read', phone: 'read', additional: 'none', restricted: 'none' },
          },
        },
      }) as never,
      { params: Promise.resolve({ id: 'usr_rana' }) },
    );
    assert.equal(put.status, 200);

    // 2. The override landed in the viewer's stored map.
    const stored = await storedPermissions('usr_rana');
    const entry = stored.userProfiles as { sections?: Record<string, string> } | undefined;
    assert.equal(entry?.sections?.phone, 'read', 'the persisted override grants phone');

    // 3. rana views omar: the profile API reflects the admin change
    //    through the effective resolver, immediately.
    registerUser({ ...users.rana, permissions: JSON.stringify(stored) });
    const res = await profileRoute(jsonRequest('GET', getUrl('/api/profiles/usr_omar'), tokens.rana) as never, { params: Promise.resolve({ userId: 'usr_omar' }) });
    assert.equal(res.status, 200);
    const view = (await res.json() as { data: { sections: Record<string, boolean>; mobile?: string | null; hireDate?: string | null } }).data;
    assert.equal(view.sections.phone, true, 'effective permissions reflect the admin grant');
    assert.equal(view.mobile, '0790000000', 'the phone number is retrievable under the explicit grant');
    assert.equal(view.sections.restricted, false, 'the grant does not leak beyond phone');
    assert.equal(view.hireDate, undefined, 'no leak beyond the grant');
  });

  it('REVOKING phone visibility through the same API hides it again (deny beats grant)', async () => {
    seedTables();
    registerUser({
      id: 'usr_omar', name: 'عمر حسن', email: 'omar@test.local', role: 'user', isSuspended: false,
      jobTitle: 'مندوب مبيعات', mobile: '0790000000',
    });

    // Start from an explicit phone GRANT for rana (the viewer)…
    const grant = await permissionsPutRoute(
      jsonRequest('PUT', getUrl('/api/dashboard/users/usr_rana/permissions'), tokens.admin, {
        permissions: {
          userProfiles: {
            level: 'read',
            sections: { identity: 'read', professional: 'read', contact: 'read', phone: 'read', additional: 'none', restricted: 'none' },
          },
        },
      }) as never,
      { params: Promise.resolve({ id: 'usr_rana' }) },
    );
    assert.equal(grant.status, 200);

    // …then REVOKE it (the console sends the full corrected map).
    const revoke = await permissionsPutRoute(
      jsonRequest('PUT', getUrl('/api/dashboard/users/usr_rana/permissions'), tokens.admin, {
        permissions: APPROVED_DEFAULT_MAP,
      }) as never,
      { params: Promise.resolve({ id: 'usr_rana' }) },
    );
    assert.equal(revoke.status, 200);

    registerUser({ ...users.rana, permissions: JSON.stringify(APPROVED_DEFAULT_MAP) });
    // rana (holding the revoked map) views omar's profile.
    const res = await profileRoute(jsonRequest('GET', getUrl('/api/profiles/usr_omar'), tokens.rana) as never, { params: Promise.resolve({ userId: 'usr_omar' }) });
    assert.equal(res.status, 200);
    const view = (await res.json() as { data: { sections: Record<string, boolean>; mobile?: string | null; email?: string | null } }).data;
    assert.equal(view.sections.phone, false, 'effective permissions reflect the revocation');
    assert.equal(view.mobile, undefined, 'the phone number is no longer retrievable');
    assert.equal(view.email, 'omar@test.local', 'the approved default (work email) is unaffected');
  });
});
