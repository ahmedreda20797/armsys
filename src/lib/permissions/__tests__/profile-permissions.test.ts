// src/lib/permissions/__tests__/profile-permissions.test.ts
// ══════════════════════════════════════════════════════════════
//  §USER-PROFILES — FIELD-VISIBILITY MATRIX (pure layer)
//  §FINAL-ACCEPTANCE — approved default visibility policy
//
//  Proves the profile field-visibility contract WITHOUT any I/O:
//    • the 'userProfiles' page key exists with the 6 registered
//      sections (identity/professional/contact/phone/additional/
//      restricted)
//    • APPROVED DEFAULTS for the regular user:
//        view       → picture, full name, job title, department,
//                     team, work email
//        restricted → phone number, responsibilities (explicit
//                     permission required)
//        denied     → employment date, residential address,
//                     sensitive administrative information
//    • staff presets: HR reads everything; manager reads minus
//      phone/restricted; quality identity+professional; the admin
//      bypass reads and edits
//    • overrides: explicit phone GRANT works, explicit REVOKE works,
//      deny beats grant (the Permission Manager path)
//    • the employees.mobile sensitive rule is UNTOUCHED for the
//      employee directory (no employee-management drift)
//    • the assembled view serializes ONLY permitted sections
// ══════════════════════════════════════════════════════════════

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  ADMIN_PERMISSIONS,
  APP_PAGES,
  DEFAULT_PERMISSIONS,
  HR_PERMISSIONS,
  MANAGER_PERMISSIONS,
  PAGE_SECTIONS,
  QUALITY_PERMISSIONS,
  resolveEffectivePermissions,
  resolveFieldAccess,
} from '@/config/permissions';
import {
  USER_PROFILES_PAGE_KEY,
  USER_PROFILE_SECTION_IDS,
  USER_PROFILE_EDITABLE_FIELDS,
  assembleUserProfileView,
  canEditOtherProfile,
  resolveUserProfileSectionGate,
  validateUserProfileUpdate,
  type UserProfileSourceData,
} from '@/lib/profiles/profile-fields';

const SOURCE: UserProfileSourceData = {
  user: {
    id: 'usr_target',
    name: 'عمر حسن',
    email: 'omar@test.local',
    role: 'user',
    rank: 'موظف',
    photoURL: 'data:image/webp;base64,PHOTO',
    jobTitle: 'مندوب مبيعات',
    mobile: '0790000000',
    responsibilities: 'متابعة العملاء',
    linkedEmployeeId: 'emp_1',
    isSuspended: false,
  },
  employee: {
    code: 'EMP-004',
    department: 'المبيعات',
    position: 'مندوب',
    mobile: '0791111111',
    hireDate: '2024-01-15',
    residence: 'عمّان',
    status: 'active',
    orgNodeId: 'node_team_1',
  },
  positionTitle: 'مندوب مبيعات أول',
  orgLabels: { department: 'المبيعات', team: 'فريق الجولات' },
  orgNodeName: 'فريق الجولات',
};

describe('§USER-PROFILES registry — the page key + section vocabulary', () => {
  it("the 'userProfiles' page is registered with the 'update' action (profiles.edit.any)", () => {
    const page = APP_PAGES.find((p) => p.permissionKey === USER_PROFILES_PAGE_KEY);
    assert.ok(page, 'userProfiles must exist in APP_PAGES');
    assert.equal(page.overlayOnly, true, 'an overlay surface, never a sidebar destination');
    assert.deepEqual(page.availableActions, ['update']);
  });

  it('the 6 field-visibility sections are registered (incl. the PHONE knob)', () => {
    const sections = PAGE_SECTIONS[USER_PROFILES_PAGE_KEY];
    assert.ok(sections, 'userProfiles sections must be registered');
    assert.deepEqual(
      sections.map((s) => s.id),
      ['identity', 'professional', 'contact', 'phone', 'additional', 'restricted'],
    );
    assert.deepEqual([...USER_PROFILE_SECTION_IDS], sections.map((s) => s.id));
  });

  it('§APPROVED DEFAULTS — the regular user views identity + professional + work email ONLY', () => {
    const gate = resolveUserProfileSectionGate(DEFAULT_PERMISSIONS);
    // VIEW by default:
    assert.equal(gate.identity, true, 'profile picture + full name → view');
    assert.equal(gate.professional, true, 'job title + department + team → view');
    assert.equal(gate.contact, true, 'work email → view');
    // RESTRICTED by default (explicit permission required):
    assert.equal(gate.phone, false, 'phone number → explicit permission required');
    assert.equal(gate.additional, false, 'responsibilities → explicit permission required');
    // DENIED by default:
    assert.equal(gate.restricted, false, 'employment date / residence / admin info → denied');
  });

  it('staff presets grant explicit section matrices (phone restricted outside HR)', () => {
    const hr = resolveUserProfileSectionGate(HR_PERMISSIONS);
    assert.deepEqual(hr, { identity: true, professional: true, contact: true, phone: true, additional: true, restricted: true });

    const manager = resolveUserProfileSectionGate(MANAGER_PERMISSIONS);
    assert.equal(manager.phone, false, 'phone is restricted — explicit permission required');
    assert.equal(manager.restricted, false, 'managers never see the restricted employment block');
    assert.equal(manager.contact, true);

    const quality = resolveUserProfileSectionGate(QUALITY_PERMISSIONS);
    assert.equal(quality.identity, true);
    assert.equal(quality.professional, true);
    assert.equal(quality.contact, false);
    assert.equal(quality.phone, false);
    assert.equal(quality.additional, false);
    assert.equal(quality.restricted, false);
  });

  it('§REGRESSION — the employees.mobile sensitive rule is untouched for the DIRECTORY', () => {
    // The employee-management field rule keeps its exact behavior —
    // the profile change must not drift employee-directory permissions.
    assert.equal(resolveFieldAccess(HR_PERMISSIONS, 'employees', 'mobile'), 'editable');
    assert.equal(resolveFieldAccess(MANAGER_PERMISSIONS, 'employees', 'mobile'), 'hidden');
    assert.equal(resolveFieldAccess(DEFAULT_PERMISSIONS, 'employees', 'mobile'), 'hidden');
  });
});

describe('section gate + edit authority (resolveUserProfileSectionGate / canEditOtherProfile)', () => {
  it('a page level of none hides EVERY section (fail-closed)', () => {
    const gate = resolveUserProfileSectionGate({ userProfiles: 'none' });
    assert.deepEqual(gate, { identity: false, professional: false, contact: false, phone: false, additional: false, restricted: false });
  });

  it('§OVERRIDES — explicitly GRANTING phone visibility works (Permission Manager path)', () => {
    const map = resolveEffectivePermissions('user', {
      userProfiles: {
        level: 'read',
        sections: { identity: 'read', professional: 'read', contact: 'read', phone: 'read', additional: 'none', restricted: 'none' },
      },
    });
    const gate = resolveUserProfileSectionGate(map);
    assert.equal(gate.phone, true, 'explicit phone grant → visible');
    assert.equal(gate.contact, true);
    assert.equal(gate.restricted, false, 'the grant does not leak beyond phone');
  });

  it('§OVERRIDES — explicitly REVOKING phone visibility works (deny beats grant)', () => {
    // HR's preset grants phone; a stored override revokes it.
    const map = resolveEffectivePermissions('hr', {
      userProfiles: { level: 'read', sections: { phone: 'none' } },
    });
    const gate = resolveUserProfileSectionGate(map);
    assert.equal(gate.phone, false, 'the stored restriction wins over the preset');
    assert.equal(gate.contact, true, 'unset sections inherit the page level');
    assert.equal(gate.restricted, true, 'unset sections inherit the page level');
  });

  it('a stored override can scope a narrower set for a specific user', () => {
    const map = resolveEffectivePermissions('user', {
      userProfiles: {
        level: 'read',
        sections: { identity: 'read', contact: 'read', professional: 'none', phone: 'none', additional: 'none', restricted: 'none' },
      },
    });
    const gate = resolveUserProfileSectionGate(map);
    assert.deepEqual(
      gate,
      { identity: true, professional: false, contact: true, phone: false, additional: false, restricted: false },
    );
  });

  it("edit authority requires level 'edit' + the explicit 'update' action", () => {
    assert.equal(canEditOtherProfile(MANAGER_PERMISSIONS, 'manager'), false, 'read-level can never edit');
    assert.equal(canEditOtherProfile(HR_PERMISSIONS, 'hr'), false, 'HR reads — editing others stays admin by default');
    assert.equal(canEditOtherProfile(DEFAULT_PERMISSIONS, 'user'), false, 'the approved defaults grant VIEW, never edit');
    assert.equal(canEditOtherProfile(QUALITY_PERMISSIONS, 'quality'), false);
    // The admin bypass is the ONE role-based rule.
    assert.equal(canEditOtherProfile({}, 'admin'), true);
    // An explicit stored grant works without any role logic.
    const granted = resolveEffectivePermissions('user', {
      userProfiles: { level: 'edit', actions: { update: true } },
    });
    assert.equal(canEditOtherProfile(granted, 'user'), true);
    // Edit level WITHOUT the action flag stays denied (fail-closed).
    const editNoFlag = resolveEffectivePermissions('user', { userProfiles: { level: 'edit', actions: {} } });
    assert.equal(canEditOtherProfile(editNoFlag, 'user'), false);
  });
});

describe('assembleUserProfileView — the allowlist serializer', () => {
  it('SELF view serializes everything (the caller’s own data, all sections)', () => {
    const view = assembleUserProfileView(
      { isSelf: true, permissions: DEFAULT_PERMISSIONS, role: 'user' },
      SOURCE,
    );
    assert.equal(view.isSelf, true);
    assert.equal(view.canEdit, false, 'self edits belong to the self-service surface');
    assert.deepEqual(
      view.sections,
      { identity: true, professional: true, contact: true, phone: true, additional: true, restricted: true },
    );
    assert.equal(view.mobile, '0790000000', 'own phone is always visible to self');
    assert.equal(view.hireDate, '2024-01-15');
    assert.equal(view.isSuspended, false);
  });

  it('ADMIN viewer sees every section + edit authority + suspension flag', () => {
    const view = assembleUserProfileView(
      { isSelf: false, permissions: ADMIN_PERMISSIONS, role: 'admin' },
      SOURCE,
    );
    assert.equal(view.canEdit, true);
    assert.equal(view.isSuspended, false);
    assert.equal(view.email, 'omar@test.local');
    assert.equal(view.mobile, '0790000000');
    assert.equal(view.hireDate, '2024-01-15');
    assert.equal(view.residence, 'عمّان');
    assert.equal(view.employeeCode, 'EMP-004');
  });

  it('HR viewer: everything except edit authority (read-only presentation)', () => {
    const view = assembleUserProfileView(
      { isSelf: false, permissions: HR_PERMISSIONS, role: 'hr' },
      SOURCE,
    );
    assert.equal(view.canEdit, false, 'no edit controls for a read-level viewer');
    assert.equal(view.mobile, '0790000000', 'HR holds the phone grant');
    assert.equal(view.hireDate, '2024-01-15');
    assert.equal(view.email, 'omar@test.local');
  });

  it('MANAGER viewer: professional + email + additional, NO phone, NO restricted', () => {
    const view = assembleUserProfileView(
      { isSelf: false, permissions: MANAGER_PERMISSIONS, role: 'manager' },
      SOURCE,
    );
    assert.equal(view.jobTitle, 'مندوب مبيعات');
    assert.equal(view.department, 'المبيعات');
    assert.equal(view.team, 'فريق الجولات');
    assert.equal(view.email, 'omar@test.local');
    assert.equal(view.mobile, undefined, 'phone withheld — explicit permission required');
    assert.equal(view.responsibilities, 'متابعة العملاء');
    assert.equal(view.hireDate, undefined, 'restricted block never serializes');
    assert.equal(view.employmentStatus, undefined);
    assert.equal(view.residence, undefined);
    assert.equal(view.canEdit, false);
  });

  it('QUALITY viewer: identity + professional only', () => {
    const view = assembleUserProfileView(
      { isSelf: false, permissions: QUALITY_PERMISSIONS, role: 'quality' },
      SOURCE,
    );
    assert.equal(view.name, 'عمر حسن');
    assert.equal(view.photoURL, 'data:image/webp;base64,PHOTO');
    assert.equal(view.jobTitle, 'مندوب مبيعات');
    assert.equal(view.email, undefined, 'contact section withheld');
    assert.equal(view.mobile, undefined);
    assert.equal(view.hireDate, undefined);
  });

  it('§APPROVED DEFAULTS — the REGULAR user sees picture/name/job/department/team/email and NOTHING else', () => {
    const view = assembleUserProfileView(
      { isSelf: false, permissions: DEFAULT_PERMISSIONS, role: 'user' },
      SOURCE,
    );
    // VIEW:
    assert.equal(view.photoURL, 'data:image/webp;base64,PHOTO', 'profile picture → view');
    assert.equal(view.name, 'عمر حسن', 'full name → view');
    assert.equal(view.jobTitle, 'مندوب مبيعات', 'job title → view');
    assert.equal(view.department, 'المبيعات', 'department → view');
    assert.equal(view.team, 'فريق الجولات', 'team → view');
    assert.equal(view.email, 'omar@test.local', 'work email → view');
    // RESTRICTED — not serialized without explicit permission:
    assert.equal(view.mobile, undefined, 'phone → explicit permission required');
    assert.equal(view.responsibilities, undefined, 'responsibilities → explicit permission required');
    assert.equal(view.employeeCode, undefined);
    assert.equal(view.linkedEmployeeId, undefined);
    // DENIED by default:
    assert.equal(view.hireDate, undefined, 'employment date → denied');
    assert.equal(view.residence, undefined, 'residential address → denied');
    assert.equal(view.employmentStatus, undefined, 'employment status → denied');
    assert.equal(view.isSuspended, undefined, 'sensitive administrative flag → denied');
    assert.equal(view.canEdit, false, 'defaults never grant edit');
  });

  it('§PHONE GRANT — an explicit phone permission serializes the number, nothing extra', () => {
    const map = resolveEffectivePermissions('user', {
      userProfiles: {
        level: 'read',
        sections: { identity: 'read', professional: 'read', contact: 'read', phone: 'read', additional: 'none', restricted: 'none' },
      },
    });
    const view = assembleUserProfileView(
      { isSelf: false, permissions: map, role: 'user' },
      SOURCE,
    );
    assert.equal(view.mobile, '0790000000', 'phone visible under the explicit grant');
    assert.equal(view.responsibilities, undefined, 'additional stays withheld');
    assert.equal(view.hireDate, undefined, 'restricted stays denied');
  });

  it('a fully-denied viewer: every section gate closed; identity fields stay the floor', () => {
    // The ROUTE 403s page-none viewers before assembly — the gate is
    // fully closed, and the unconditional identity fields (name/photo)
    // are the floor the header renders from, nothing more.
    const view = assembleUserProfileView(
      { isSelf: false, permissions: { userProfiles: 'none' }, role: 'user' },
      SOURCE,
    );
    assert.deepEqual(
      view.sections,
      { identity: false, professional: false, contact: false, phone: false, additional: false, restricted: false },
    );
    assert.equal(view.name, 'عمر حسن');
    assert.equal(view.photoURL, 'data:image/webp;base64,PHOTO');
    assert.equal(view.email, undefined);
    assert.equal(view.jobTitle, undefined);
    assert.equal(view.mobile, undefined);
  });

  it('a null/missing linked employee degrades to nulls, never a crash', () => {
    const view = assembleUserProfileView(
      { isSelf: false, permissions: HR_PERMISSIONS, role: 'hr' },
      { ...SOURCE, employee: null, orgLabels: null, orgNodeName: null },
    );
    assert.equal(view.department, null);
    assert.equal(view.team, null);
    assert.equal(view.employeeCode, null);
    assert.equal(view.hireDate, null);
  });
});

describe('validateUserProfileUpdate — the explicit update allowlist', () => {
  it('accepts a clean patch and trims values (empty → null clears)', () => {
    const result = validateUserProfileUpdate({ name: '  عمر حسن  ', jobTitle: ' أمين مستودع ', mobile: '' });
    assert.equal(result.ok, true);
    assert.deepEqual(result.patch, { name: 'عمر حسن', jobTitle: 'أمين مستودع', mobile: null });
  });

  it('rejects UNKNOWN fields with their names (mass-assignment attempt)', () => {
    const result = validateUserProfileUpdate({ name: 'x', nickname: 'x', orgBoundaryNodeIds: ['ga'] });
    assert.equal(result.ok, false);
    assert.match(result.error ?? '', /nickname/);
    assert.match(result.error ?? '', /orgBoundaryNodeIds/);
  });

  it('rejects PROTECTED administrative fields (privilege-escalation attempt)', () => {
    for (const field of ['role', 'email', 'password', 'isSuspended', 'permissions', 'positionId', 'linkedEmployeeId', 'photoURL', 'rank']) {
      const result = validateUserProfileUpdate({ name: 'ok', [field]: 'injected' });
      assert.equal(result.ok, false, `${field} must be rejected`);
    }
  });

  it('the display name can be changed but NEVER cleared', () => {
    assert.equal(validateUserProfileUpdate({ name: '' }).ok, false);
    assert.equal(validateUserProfileUpdate({ name: '   ' }).ok, false);
    assert.equal(validateUserProfileUpdate({ name: null }).ok, false);
    assert.equal(validateUserProfileUpdate({ name: 'اسم جديد' }).ok, true);
  });

  it('enforces the length caps', () => {
    assert.equal(validateUserProfileUpdate({ name: 'ا'.repeat(81) }).ok, false);
    assert.equal(validateUserProfileUpdate({ jobTitle: 'ا'.repeat(121) }).ok, false);
    assert.equal(validateUserProfileUpdate({ responsibilities: 'ا'.repeat(2001) }).ok, false);
    assert.equal(validateUserProfileUpdate({ name: 'ا'.repeat(80) }).ok, true);
  });

  it('rejects empty bodies and non-object payloads', () => {
    assert.equal(validateUserProfileUpdate({}).ok, false);
    assert.equal(validateUserProfileUpdate(null).ok, false);
    assert.equal(validateUserProfileUpdate('x').ok, false);
    assert.equal(validateUserProfileUpdate(['name']).ok, false);
  });

  it('only the four editable fields exist in the allowlist contract', () => {
    assert.deepEqual([...USER_PROFILE_EDITABLE_FIELDS], ['name', 'jobTitle', 'mobile', 'responsibilities']);
  });
});
