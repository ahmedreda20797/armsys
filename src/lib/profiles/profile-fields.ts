// src/lib/profiles/profile-fields.ts
// ══════════════════════════════════════════════════════════════
//  §USER-PROFILES — FIELD-LEVEL VISIBILITY (the allowlist engine)
//
//  ONE canonical field-visibility matrix for viewing ANOTHER user's
//  profile. Pure and client-safe: the API route and the UI consume
//  the SAME functions, so the client can never render a section the
//  server would have withheld (and vice versa).
//
//  Permission mapping (adapted to this codebase's page+section
//  vocabulary — no second authorization engine):
//    profiles.view               → 'userProfiles' page level ≠ 'none'
//    profiles.view.contact       → section 'contact' (work email)
//    profiles.view.phone         → section 'phone' (§FINAL-ACCEPTANCE:
//                                  the phone number is restricted —
//                                  explicit permission required, its
//                                  own grantable knob)
//    profiles.view.employment    → section 'professional'
//    profiles.view.additional    → section 'additional'
//    profiles.view.sensitive     → section 'restricted'
//    profiles.edit.any           → 'userProfiles' level 'edit' +
//                                  actions.update === true
//    profiles.edit.own           → the EXISTING self-service surface
//                                  (/api/profile — requireAuth only,
//                                  unchanged)
//    profiles.permissions.manage → the EXISTING Control Panel gate
//                                  (controlPanel:edit on
//                                  /api/dashboard/users/[id]/permissions)
//
//  Sections resolve through the SINGLE section rule
//  (resolveSectionAccess in config/permissions): page 'none' hides
//  every section, an explicit sections override replaces inheritance,
//  no override inherits the page level — so per-user overrides and
//  position templates configured in the Permission Manager apply
//  without any profile-specific code.
//
//  §FINAL-ACCEPTANCE — the phone number is controlled EXCLUSIVELY by
//  the 'phone' section of the profile visibility permission (approved
//  default: denied). The employees.mobile SENSITIVE-FIELD rule is
//  untouched and keeps governing the employee DIRECTORY — this module
//  no longer derives profile phone visibility from it.
// ══════════════════════════════════════════════════════════════

import {
  resolveSectionAccess,
  canDoAction,
  type PermissionsMap,
} from '@/config/permissions';

/** The permission page key that gates viewing OTHER users' profiles. */
export const USER_PROFILES_PAGE_KEY = 'userProfiles';

/** Registered section ids (PAGE_SECTIONS.userProfiles — stable contract). */
export const USER_PROFILE_SECTION_IDS = [
  'identity', 'professional', 'contact', 'phone', 'additional', 'restricted',
] as const;

export type UserProfileSectionId = (typeof USER_PROFILE_SECTION_IDS)[number];

/**
 * Server-enforced section gate — which field groups of a profile the
 * viewer may receive. `identity` is the floor of every granted view
 * (page 'read' at minimum): a profile that shows nothing is not a
 * profile.
 */
export type UserProfileSectionGate = Record<UserProfileSectionId, boolean>;

/**
 * Resolve the section gate from an EFFECTIVE permission map. Pure —
 * no reads; runs on the map the caller already carries.
 */
export function resolveUserProfileSectionGate(
  permissions: PermissionsMap | null | undefined,
): UserProfileSectionGate {
  const gate = {} as UserProfileSectionGate;
  for (const id of USER_PROFILE_SECTION_IDS) {
    gate[id] = resolveSectionAccess(permissions, USER_PROFILES_PAGE_KEY, id) !== 'none';
  }
  return gate;
}

/**
 * May this viewer EDIT another user's profile fields (profiles.edit.any)?
 * The canonical action resolution — page 'edit' + explicit 'update'
 * grant, admin bypass included. Own-profile editing is NOT this
 * function (self service is requireAuth-scoped and unchanged).
 */
export function canEditOtherProfile(
  permissions: PermissionsMap | null | undefined,
  role?: string | null,
): boolean {
  return canDoAction(permissions, USER_PROFILES_PAGE_KEY, 'update', role ?? undefined);
}

// ─── View model ────────────────────────────────────────────────

/**
 * The serialized profile of ONE user for ONE viewer. Field presence
 * IS the authorization: a section the viewer may not see leaves its
 * fields `undefined` (never serialized — the backend is
 * authoritative). A permitted-but-empty field is `null`.
 */
export interface UserProfileView {
  id: string;
  isSelf: boolean;
  /** Present ONLY for self/admin viewers — suspended accounts are
   *  invisible to other non-admin viewers (enumeration-safe 404). */
  isSuspended?: boolean;
  /**
   * Server-computed authority to edit THIS profile through
   * /api/profiles/[userId] (manager editing of others). Always false
   * for self — self edits go through the existing self-service
   * profile page (/api/profile).
   */
  canEdit: boolean;
  /** The sections the server included (drives UI rendering only). */
  sections: UserProfileSectionGate;
  // ── identity (photo/full name/rank) ──
  photoURL: string | null;
  name: string;
  rank: string | null;
  // ── professional (job/department/team/org) ──
  jobTitle?: string | null;
  positionTitle?: string | null;
  department?: string | null;
  team?: string | null;
  orgNodeName?: string | null;
  // ── contact (work email) + phone (own restricted knob) ──
  email?: string | null;
  /** Only serialized when the 'phone' section of the PROFILE
   *  visibility permission is granted (§FINAL-ACCEPTANCE approved
   *  default: denied — explicit permission required). */
  mobile?: string | null;
  // ── additional (non-sensitive profile fields) ──
  responsibilities?: string | null;
  employeeCode?: string | null;
  /** The User ↔ Employee bridge (lets authorized viewers open the
   *  linked employee's Employee 360 — its own gates apply there). */
  linkedEmployeeId?: string | null;
  // ── restricted (employment/HR data) ──
  hireDate?: string | null;
  employmentStatus?: string | null;
  residence?: string | null;
}

/** Canonical source records the view assembles from (route-supplied). */
export interface UserProfileSourceData {
  /** The target user record (arm_erp/users/{id}). */
  user: {
    id: string;
    name?: string | null;
    email?: string | null;
    role?: string | null;
    rank?: string | null;
    photoURL?: string | null;
    photoUrl?: string | null;
    jobTitle?: string | null;
    mobile?: string | null;
    responsibilities?: string | null;
    linkedEmployeeId?: string | null;
    isSuspended?: boolean;
  };
  /** The target's LINKED employee record, when one exists. */
  employee?: {
    code?: string | null;
    department?: string | null;
    position?: string | null;
    mobile?: string | null;
    hireDate?: string | null;
    residence?: string | null;
    status?: string | null;
    orgNodeId?: string | null;
  } | null;
  /** Position template title (users.positionId → positions.title). */
  positionTitle?: string | null;
  /** Org-tree labels for the linked employee (canonical resolver). */
  orgLabels?: { department: string | null; team: string | null } | null;
  /** The org node display name (linked.orgNodeId → orgNodes.name). */
  orgNodeName?: string | null;
}

/** Viewer context the assembly needs (already resolved server-side). */
export interface UserProfileViewerContext {
  /** The viewer IS the target (self view — everything visible). */
  isSelf: boolean;
  /** Effective permissions of the VIEWER (never the target's). */
  permissions: PermissionsMap;
  /** Viewer's role (the single admin-bypass tier). */
  role: string;
}

/**
 * Assemble the allowlisted profile view. PURE — the route resolves
 * all records, this function decides what may be serialized.
 *
 * Contract:
 *  • self view → every section + every field (the caller's own data).
 *  • other view → page gate first (caller must hold userProfiles
 *    'read'), then per-section allowlist; `mobile` additionally
 *    requires the EXISTING employees.mobile field rule.
 */
export function assembleUserProfileView(
  viewer: UserProfileViewerContext,
  source: UserProfileSourceData,
): UserProfileView {
  const { isSelf } = viewer;
  const isAdmin = viewer.role === 'admin';
  const userPhoto = source.user.photoURL ?? source.user.photoUrl ?? null;

  // ── Identity — the floor of every granted view ──
  const view: UserProfileView = {
    id: source.user.id,
    isSelf,
    ...(isSelf || isAdmin ? { isSuspended: source.user.isSuspended === true } : {}),
    canEdit: !isSelf && canEditOtherProfile(viewer.permissions, viewer.role),
    sections: { identity: true, professional: false, contact: false, phone: false, additional: false, restricted: false },
    photoURL: userPhoto,
    name: source.user.name ?? '',
    rank: source.user.rank ?? null,
  };

  if (isSelf) {
    // Self view: the caller's own data in full (same canonical chains
    // the self-service profile page assembles).
    const employee = source.employee ?? null;
    return {
      ...view,
      sections: { identity: true, professional: true, contact: true, phone: true, additional: true, restricted: true },
      jobTitle: source.user.jobTitle ?? null,
      positionTitle: source.positionTitle ?? null,
      department: source.orgLabels?.department ?? employee?.department ?? null,
      team: source.orgLabels?.team ?? null,
      orgNodeName: source.orgNodeName ?? null,
      email: source.user.email ?? null,
      mobile: source.user.mobile ?? employee?.mobile ?? null,
      responsibilities: source.user.responsibilities ?? null,
      employeeCode: employee?.code ?? null,
      linkedEmployeeId: source.user.linkedEmployeeId ?? null,
      hireDate: employee?.hireDate ?? null,
      employmentStatus: employee?.status ?? null,
      residence: employee?.residence ?? null,
    };
  }

  // ── Other view — explicit allowlist per section ──
  const gate = resolveUserProfileSectionGate(viewer.permissions);
  const employee = source.employee ?? null;

  view.sections = gate;

  if (gate.professional) {
    view.jobTitle = source.user.jobTitle ?? null;
    view.positionTitle = source.positionTitle ?? null;
    view.department = source.orgLabels?.department ?? employee?.department ?? null;
    view.team = source.orgLabels?.team ?? null;
    view.orgNodeName = source.orgNodeName ?? null;
  }
  if (gate.contact) {
    // Work email — default-view per the approved policy.
    view.email = source.user.email ?? null;
  }
  if (gate.phone) {
    // §FINAL-ACCEPTANCE — the phone number serializes ONLY under an
    // explicit 'phone' grant (approved default: denied). Self and the
    // admin bypass reach their own/all gates respectively.
    view.mobile = source.user.mobile ?? employee?.mobile ?? null;
  }
  if (gate.additional) {
    view.responsibilities = source.user.responsibilities ?? null;
    view.employeeCode = employee?.code ?? null;
    view.linkedEmployeeId = source.user.linkedEmployeeId ?? null;
  }
  if (gate.restricted) {
    view.hireDate = employee?.hireDate ?? null;
    view.employmentStatus = employee?.status ?? null;
    view.residence = employee?.residence ?? null;
  }
  return view;
}

// ─── Update allowlist (manager editing of another profile) ─────

/**
 * The EXACT fields an authorized editor may change on another user's
 * profile through /api/profiles/[userId] — mass-assignment and
 * privilege escalation are structurally impossible: anything not
 * listed here is rejected before any write. Protected/administrative
 * fields (email, role, permissions, password, suspension, position,
 * employee link) stay with the EXISTING Control Panel workflow.
 * photoURL is never accepted here — pictures change ONLY through the
 * server re-encoding upload route.
 */
export const USER_PROFILE_EDITABLE_FIELDS = ['name', 'jobTitle', 'mobile', 'responsibilities'] as const;

export type UserProfileEditableField = (typeof USER_PROFILE_EDITABLE_FIELDS)[number];

/** Length caps for manager edits (the name cap mirrors the self-service route). */
export const USER_PROFILE_FIELD_LIMITS: Record<UserProfileEditableField, number> = {
  name: 80,
  jobTitle: 120,
  mobile: 40,
  responsibilities: 2000,
};

export interface UserProfileUpdateValidation {
  ok: boolean;
  /** Validated patch (already trimmed/null-normalized) when ok. */
  patch?: Partial<Record<UserProfileEditableField, string | null>>;
  /** Arabic error message when rejected. */
  error?: string;
}

/**
 * Validate a submitted profile update against the EXPLICIT allowlist.
 * Unknown or protected fields → rejected (400 material). Values are
 * trimmed; an empty string normalizes to null (clear the field —
 * the same semantics the admin route applies).
 */
export function validateUserProfileUpdate(body: unknown): UserProfileUpdateValidation {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'صيغة الطلب غير صالحة' };
  }
  const entries = Object.entries(body as Record<string, unknown>);
  const known = new Set<string>(USER_PROFILE_EDITABLE_FIELDS);
  const unknown = entries.filter(([k]) => !known.has(k)).map(([k]) => k);
  if (unknown.length > 0) {
    return { ok: false, error: `حقول غير مسموح بها: ${unknown.join('، ')}` };
  }
  const patch: Partial<Record<UserProfileEditableField, string | null>> = {};
  for (const [field, raw] of entries) {
    const key = field as UserProfileEditableField;
    // The display name is identity — it can be CHANGED but never
    // cleared (null/empty/whitespace-only would orphan every avatar
    // and greeting).
    if (key === 'name' && (raw === null || (typeof raw === 'string' && raw.trim() === ''))) {
      return { ok: false, error: 'الاسم مطلوب' };
    }
    if (raw === null) {
      patch[key] = null;
      continue;
    }
    if (typeof raw !== 'string') {
      return { ok: false, error: `قيمة الحقل ${field} غير صالحة` };
    }
    const value = raw.trim();
    if (value.length > USER_PROFILE_FIELD_LIMITS[key]) {
      return { ok: false, error: `الحقل ${field} يتجاوز الحد المسموح (${USER_PROFILE_FIELD_LIMITS[key]} حرفاً)` };
    }
    patch[key] = value === '' ? null : value;
  }
  if (Object.keys(patch).length === 0) {
    return { ok: false, error: 'لا توجد حقول للتحديث' };
  }
  return { ok: true, patch };
}
