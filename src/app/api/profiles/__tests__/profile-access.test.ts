// src/app/api/profiles/__tests__/profile-access.test.ts
// ══════════════════════════════════════════════════════════════
//  §USER-PROFILES — GET /api/profiles/[userId] ACCESS MATRIX
//
//  Route-level proof that the profile surface enforces the
//  field-visibility matrix SERVER-SIDE (the UI only renders what
//  the server serialized):
//    • self view → own data in full (works for EVERY role)
//    • generic user views another → 403 (permission-based)
//    • hr / manager / quality → the section matrix per preset
//    • admin → everything + canEdit
//    • stored overrides grant AND restrict (Permission Manager path)
//    • suspended targets: enumeration-safe 404 for non-admin viewers
//    • unknown ids → 404; unauthenticated → 401
//    • NO Connect side effects (viewing never creates a conversation)
//    • regression: the existing self-service /api/profile routes
//      keep working unchanged
// ══════════════════════════════════════════════════════════════

import '../../../../lib/__tests__/connect-test-support';
import { describe, it, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  seedUsers, tokenFor, jsonRequest, getUrl, resetConnectData, setTable, fakeDb, registerUser,
} from '../../../../lib/__tests__/connect-test-support';
import { GET as profileRoute, PUT as profilePutRoute } from '@/app/api/profiles/[userId]/route';
import { GET as selfProfileRoute, PUT as selfProfileNameRoute } from '@/app/api/profile/route';
import type { UserProfileView } from '@/lib/profiles/profile-fields';

let users: ReturnType<typeof seedUsers>;
let tokens: Record<string, string>;

const TARGET_EMAIL = 'omar@test.local';

/** Seed the users TABLE (search/directory view of the same accounts). */
function seedTables(extraUsers: Record<string, unknown>[] = []): void {
  const base = Object.values(users).map((u) => ({
    id: u.id, name: u.name, email: u.email, role: u.role,
    photoURL: null, isSuspended: false, permissions: null,
  }));
  setTable('users', [...base, ...extraUsers] as Record<string, unknown>[]);
  setTable('employees', [
    {
      id: 'emp_omar', code: 'EMP-004', name: 'عمر حسن', department: 'المبيعات (قديم)',
      position: 'مندوب', shiftStart: null, shiftEnd: null, hireDate: '2024-01-15',
      mobile: '0791111111', residence: 'عمّان', createdById: 'usr_admin',
      createdAt: '2024-01-15T00:00:00.000Z', updatedAt: '2024-01-15T00:00:00.000Z',
      orgNodeId: 'node_team_1', status: 'active',
    },
  ] as Record<string, unknown>[]);
  setTable('orgNodes', [
    { id: 'node_company', name: 'الشركة', type: 'company', parentId: null, status: 'active' },
    { id: 'node_dept_1', name: 'المبيعات', type: 'department', parentId: 'node_company', status: 'active' },
    { id: 'node_team_1', name: 'فريق الجولات', type: 'team', parentId: 'node_dept_1', status: 'active' },
  ] as Record<string, unknown>[]);
  setTable('positions', [
    { id: 'pos_sales', title: 'مندوب مبيعات أول', permissions: null, status: 'active' },
  ] as Record<string, unknown>[]);
}

/** Give the TARGET user a linked employee + position + rich fields. */
function enrichTarget(): void {
  registerUser({
    id: 'usr_omar', name: 'عمر حسن', email: TARGET_EMAIL, role: 'user',
    isSuspended: false, permissions: null,
    photoURL: 'data:image/webp;base64,PHOTO',
    jobTitle: 'مندوب مبيعات', mobile: '0790000000',
    responsibilities: 'متابعة العملاء',
    linkedEmployeeId: 'emp_omar', positionId: 'pos_sales',
    rank: 'موظف',
  });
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

async function getView(res: Response): Promise<UserProfileView> {
  const body = await res.json() as { data: UserProfileView };
  return body.data;
}

describe('self view (own profile — allowed for every authenticated user)', () => {
  it('a generic user sees their OWN data in full, read-only dialog authority', async () => {
    enrichTarget();
    seedTables();
    const res = await profileRoute(jsonRequest('GET', getUrl('/api/profiles/usr_omar'), tokens.omar) as never, { params: Promise.resolve({ userId: 'usr_omar' }) });
    assert.equal(res.status, 200);
    const view = await getView(res);
    assert.equal(view.isSelf, true);
    assert.equal(view.canEdit, false, 'self edits belong to the self-service page');
    assert.deepEqual(view.sections, { identity: true, professional: true, contact: true, phone: true, additional: true, restricted: true });
    assert.equal(view.email, TARGET_EMAIL);
    assert.equal(view.mobile, '0790000000');
    assert.equal(view.hireDate, '2024-01-15');
    assert.equal(view.jobTitle, 'مندوب مبيعات');
    assert.equal(view.department, 'المبيعات', 'org-tree label resolution (canonical resolver)');
    assert.equal(view.team, 'فريق الجولات');
  });

  it('self view works even WITHOUT the userProfiles page grant (self ≠ directory)', async () => {
    seedTables();
    // The generic preset denies userProfiles entirely — the self path
    // bypasses the page gate (§ own profile is requireAuth-scoped).
    const res = await profileRoute(jsonRequest('GET', getUrl('/api/profiles/usr_rana'), tokens.rana) as never, { params: Promise.resolve({ userId: 'usr_rana' }) });
    assert.equal(res.status, 200);
    const view = await getView(res);
    assert.equal(view.isSelf, true);
    assert.equal(view.email, 'rana@test.local');
  });
});

describe("other users' profiles — the permission matrix", () => {
  it('401 without a token', async () => {
    enrichTarget();
    seedTables();
    const res = await profileRoute(new Request(getUrl('/api/profiles/usr_omar')) as never, { params: Promise.resolve({ userId: 'usr_omar' }) });
    assert.equal(res.status, 401);
  });

  it('404 for an unknown id (enumeration-safe)', async () => {
    seedTables();
    const res = await profileRoute(jsonRequest('GET', getUrl('/api/profiles/usr_missing'), tokens.admin) as never, { params: Promise.resolve({ userId: 'usr_missing' }) });
    assert.equal(res.status, 404);
  });

  it('§APPROVED DEFAULTS — a REGULAR user views picture/name/job/department/team/email and NOTHING else', async () => {
    enrichTarget();
    seedTables();
    const res = await profileRoute(jsonRequest('GET', getUrl('/api/profiles/usr_omar'), tokens.rana) as never, { params: Promise.resolve({ userId: 'usr_omar' }) });
    assert.equal(res.status, 200, 'the approved defaults grant view');
    const view = await getView(res);
    // VIEW:
    assert.equal(view.photoURL, 'data:image/webp;base64,PHOTO', 'profile picture → view');
    assert.equal(view.name, 'عمر حسن', 'full name → view');
    assert.equal(view.jobTitle, 'مندوب مبيعات', 'job title → view');
    assert.equal(view.department, 'المبيعات', 'department → view');
    assert.equal(view.team, 'فريق الجولات', 'team → view');
    assert.equal(view.email, TARGET_EMAIL, 'work email → view');
    // RESTRICTED — absent from the serialized payload entirely:
    assert.equal(view.mobile, undefined, 'phone → explicit permission required');
    assert.equal(view.responsibilities, undefined, 'responsibilities → explicit permission required');
    assert.equal(view.employeeCode, undefined);
    assert.equal(view.linkedEmployeeId, undefined);
    // DENIED by default:
    assert.equal(view.hireDate, undefined, 'employment date → denied');
    assert.equal(view.residence, undefined, 'residential address → denied');
    assert.equal(view.employmentStatus, undefined, 'employment status → denied');
    assert.equal(view.isSuspended, undefined, 'sensitive administrative flag → denied');
    assert.equal(view.canEdit, false);
  });

  it('403 for a user whose stored override DENIES the page (deny beats the preset)', async () => {
    enrichTarget();
    seedTables();
    registerUser({
      id: 'usr_denied', name: 'محجوب', email: 'denied@test.local', role: 'user', isSuspended: false,
      permissions: { userProfiles: 'none' },
    });
    const deniedToken = await tokenFor({ id: 'usr_denied', email: 'denied@test.local', role: 'user' });
    const res = await profileRoute(jsonRequest('GET', getUrl('/api/profiles/usr_omar'), deniedToken) as never, { params: Promise.resolve({ userId: 'usr_omar' }) });
    assert.equal(res.status, 403);
    const body = await res.json() as { error: string };
    assert.ok(body.error, 'the canonical Arabic denial reason is returned');
  });

  it('HR sees every section incl. restricted + phone (employees edit-level), but cannot edit', async () => {
    enrichTarget();
    seedTables();
    registerUser({ id: 'usr_hr', name: 'موارد بشرية', email: 'hr@test.local', role: 'hr', isSuspended: false, permissions: null });
    const hrToken = await tokenFor({ id: 'usr_hr', email: 'hr@test.local', role: 'hr' });

    const res = await profileRoute(jsonRequest('GET', getUrl('/api/profiles/usr_omar'), hrToken) as never, { params: Promise.resolve({ userId: 'usr_omar' }) });
    assert.equal(res.status, 200);
    const view = await getView(res);
    assert.equal(view.isSelf, false);
    assert.deepEqual(view.sections, { identity: true, professional: true, contact: true, phone: true, additional: true, restricted: true });
    assert.equal(view.email, TARGET_EMAIL);
    assert.equal(view.mobile, '0790000000', 'HR holds the phone section grant');
    assert.equal(view.hireDate, '2024-01-15');
    assert.equal(view.residence, 'عمّان');
    assert.equal(view.employeeCode, 'EMP-004');
    assert.equal(view.canEdit, false);
  });

  it('MANAGER sees professional + email + additional, but NOT restricted and NOT phone', async () => {
    enrichTarget();
    seedTables();
    registerUser({ id: 'usr_manager', name: 'مدير', email: 'manager@test.local', role: 'manager', isSuspended: false, permissions: null });
    const managerToken = await tokenFor({ id: 'usr_manager', email: 'manager@test.local', role: 'manager' });

    const res = await profileRoute(jsonRequest('GET', getUrl('/api/profiles/usr_omar'), managerToken) as never, { params: Promise.resolve({ userId: 'usr_omar' }) });
    assert.equal(res.status, 200);
    const view = await getView(res);
    assert.deepEqual(view.sections, { identity: true, professional: true, contact: true, phone: false, additional: true, restricted: false });
    assert.equal(view.jobTitle, 'مندوب مبيعات');
    assert.equal(view.email, TARGET_EMAIL);
    assert.equal(view.mobile, undefined, 'phone → explicit permission required (approved default)');
    assert.equal(view.hireDate, undefined);
    assert.equal(view.residence, undefined);
    assert.equal(view.canEdit, false, 'read level never grants edit controls');
  });

  it('QUALITY sees identity + professional only (contact/additional/restricted withheld)', async () => {
    enrichTarget();
    seedTables();
    registerUser({ id: 'usr_quality', name: 'جودة', email: 'quality@test.local', role: 'quality', isSuspended: false, permissions: null });
    const qualityToken = await tokenFor({ id: 'usr_quality', email: 'quality@test.local', role: 'quality' });

    const res = await profileRoute(jsonRequest('GET', getUrl('/api/profiles/usr_omar'), qualityToken) as never, { params: Promise.resolve({ userId: 'usr_omar' }) });
    assert.equal(res.status, 200);
    const view = await getView(res);
    assert.deepEqual(view.sections, { identity: true, professional: true, contact: false, phone: false, additional: false, restricted: false });
    assert.equal(view.email, undefined);
    assert.equal(view.mobile, undefined);
    assert.equal(view.hireDate, undefined);
  });

  it('ADMIN sees everything + edit authority + the suspension flag', async () => {
    enrichTarget();
    seedTables();
    const res = await profileRoute(jsonRequest('GET', getUrl('/api/profiles/usr_omar'), tokens.admin) as never, { params: Promise.resolve({ userId: 'usr_omar' }) });
    assert.equal(res.status, 200);
    const view = await getView(res);
    assert.deepEqual(view.sections, { identity: true, professional: true, contact: true, phone: true, additional: true, restricted: true });
    assert.equal(view.canEdit, true, 'admin bypass carries the update action');
    assert.equal(view.isSuspended, false);
    assert.equal(view.mobile, '0790000000');
    assert.equal(view.positionTitle, 'مندوب مبيعات أول');
  });

  it('§OVERRIDES — an explicit PHONE grant reaches the API; nothing extra leaks', async () => {
    enrichTarget();
    seedTables();
    registerUser({
      id: 'usr_phone_granted', name: 'ممنوح الجوال', email: 'phone@test.local', role: 'user', isSuspended: false,
      permissions: {
        userProfiles: {
          level: 'read',
          sections: { identity: 'read', professional: 'read', contact: 'read', phone: 'read', additional: 'none', restricted: 'none' },
        },
      },
    });
    const grantedToken = await tokenFor({ id: 'usr_phone_granted', email: 'phone@test.local', role: 'user' });

    const res = await profileRoute(jsonRequest('GET', getUrl('/api/profiles/usr_omar'), grantedToken) as never, { params: Promise.resolve({ userId: 'usr_omar' }) });
    assert.equal(res.status, 200);
    const view = await getView(res);
    assert.equal(view.mobile, '0790000000', 'the explicit phone grant serializes the number');
    assert.deepEqual(view.sections, { identity: true, professional: true, contact: true, phone: true, additional: false, restricted: false });
    assert.equal(view.responsibilities, undefined, 'no leak beyond the grant');
    assert.equal(view.hireDate, undefined, 'no leak beyond the grant');
  });

  it('§OVERRIDES — revoking contact for a regular user hides the email (deny beats default)', async () => {
    enrichTarget();
    seedTables();
    registerUser({
      id: 'usr_revoked', name: 'سحبت التواصل', email: 'revoked@test.local', role: 'user', isSuspended: false,
      permissions: {
        userProfiles: {
          level: 'read',
          sections: { identity: 'read', professional: 'read', contact: 'none', phone: 'none', additional: 'none', restricted: 'none' },
        },
      },
    });
    const revokedToken = await tokenFor({ id: 'usr_revoked', email: 'revoked@test.local', role: 'user' });

    const res = await profileRoute(jsonRequest('GET', getUrl('/api/profiles/usr_omar'), revokedToken) as never, { params: Promise.resolve({ userId: 'usr_omar' }) });
    assert.equal(res.status, 200);
    const view = await getView(res);
    assert.equal(view.email, undefined, 'the stored revocation withholds the email');
    assert.equal(view.mobile, undefined);
    assert.equal(view.jobTitle, 'مندوب مبيعات', 'unrestricted sections keep the page level');
  });

  it('a stored per-user override RESTRICTS a role preset section (deny beats grant)', async () => {
    enrichTarget();
    seedTables();
    registerUser({
      id: 'usr_manager2', name: 'مدير مقيد', email: 'manager2@test.local', role: 'manager', isSuspended: false,
      permissions: { userProfiles: { level: 'read', sections: { contact: 'none', phone: 'none' } } },
    });
    const managerToken = await tokenFor({ id: 'usr_manager2', email: 'manager2@test.local', role: 'manager' });

    const res = await profileRoute(jsonRequest('GET', getUrl('/api/profiles/usr_omar'), managerToken) as never, { params: Promise.resolve({ userId: 'usr_omar' }) });
    assert.equal(res.status, 200);
    const view = await getView(res);
    assert.equal(view.email, undefined, 'the stored restriction withholds contact');
    assert.equal(view.mobile, undefined, 'the stored restriction withholds phone');
    assert.equal(view.jobTitle, 'مندوب مبيعات', 'unrestricted sections inherit the page level');
  });

  it('suspended targets are enumeration-safe 404s for other permissioned viewers', async () => {
    enrichTarget();
    registerUser({ ...users.omar, isSuspended: true });
    seedTables([{ id: 'usr_omar', name: 'عمر حسن', email: TARGET_EMAIL, role: 'user', isSuspended: true, permissions: null }]);

    // A PLAIN regular user holds the approved default view grant.
    const res = await profileRoute(jsonRequest('GET', getUrl('/api/profiles/usr_omar'), tokens.rana) as never, { params: Promise.resolve({ userId: 'usr_omar' }) });
    assert.equal(res.status, 404, 'same shape as an unknown id — no account-state leak');

    // Suspended users cannot even hold a session — a suspended TOKEN
    // holder is rejected at authentication (401), not 403.
    const suspendedToken = await tokenFor({ id: 'usr_omar', email: TARGET_EMAIL, role: 'user' });
    const selfRes = await profileRoute(jsonRequest('GET', getUrl('/api/profiles/usr_omar'), suspendedToken) as never, { params: Promise.resolve({ userId: 'usr_omar' }) });
    assert.equal(selfRes.status, 401);
  });

  it('an ADMIN can view a suspended account (with the flag, lifecycle is theirs)', async () => {
    enrichTarget();
    registerUser({ ...users.omar, isSuspended: true });
    seedTables([{ id: 'usr_omar', name: 'عمر حسن', email: TARGET_EMAIL, role: 'user', isSuspended: true, permissions: null }]);

    const res = await profileRoute(jsonRequest('GET', getUrl('/api/profiles/usr_omar'), tokens.admin) as never, { params: Promise.resolve({ userId: 'usr_omar' }) });
    assert.equal(res.status, 200);
    const view = await getView(res);
    assert.equal(view.isSuspended, true);
  });
});

describe('§CONNECT-INTEGRATION — viewing a profile has NO conversation side effects', () => {
  it('GET /api/profiles never creates conversations, directIndex or member rows', async () => {
    enrichTarget();
    seedTables();
    const db = fakeDb();
    const res = await profileRoute(jsonRequest('GET', getUrl('/api/profiles/usr_omar'), tokens.admin) as never, { params: Promise.resolve({ userId: 'usr_omar' }) });
    assert.equal(res.status, 200);
    assert.equal(db.dump('arm_erp/connect/conversations'), null, 'no conversation created');
    assert.equal(db.dump('arm_erp/connect/directIndex'), null, 'no direct index written');
    assert.equal(db.dump('arm_erp/connect/userConversations'), null, 'no per-user index written');
  });
});

describe('§REGRESSION — the existing self-service profile surface is untouched', () => {
  it('GET /api/profile still assembles the self profile', async () => {
    enrichTarget();
    seedTables();
    const res = await selfProfileRoute(jsonRequest('GET', getUrl('/api/profile'), tokens.omar) as never);
    assert.equal(res.status, 200);
    const body = await res.json() as { user: { id: string; email: string }; employee: { code: string } | null };
    assert.equal(body.user.id, 'usr_omar');
    assert.equal(body.user.email, TARGET_EMAIL);
    assert.equal(body.employee?.code, 'EMP-004');
  });

  it('PUT /api/profile still updates the self display name', async () => {
    seedTables();
    const res = await selfProfileNameRoute(
      jsonRequest('PUT', getUrl('/api/profile'), tokens.rana, { name: 'رنا علي محمد' }) as never,
    );
    assert.equal(res.status, 200);
    // The name lands through the same updateRecord path as before
    // (the stub persists the patch onto the users TABLE row).
    const { dbStubs } = await import('../../../../lib/__tests__/m01-test-support');
    const rows = await dbStubs.getAll('users') as Array<{ id: string; name?: string }>;
    assert.equal(rows.find((r) => r.id === 'usr_rana')?.name, 'رنا علي محمد');
  });

  it('PUT /api/profiles/[self] is REJECTED — self edits stay on the self-service route', async () => {
    seedTables();
    const res = await profilePutRoute(
      jsonRequest('PUT', getUrl('/api/profiles/usr_rana'), tokens.rana, { name: 'اسم جديد' }) as never,
      { params: Promise.resolve({ userId: 'usr_rana' }) },
    );
    assert.equal(res.status, 400);
    const body = await res.json() as { error: string };
    assert.match(body.error, /الملف الشخصي/, 'the denial names the self-service surface');
  });
});
