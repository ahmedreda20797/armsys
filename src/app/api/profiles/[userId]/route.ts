// src/app/api/profiles/[userId]/route.ts
// ══════════════════════════════════════════════════════════════
//  /api/profiles/[userId] — §USER-PROFILES permission-based access
//
//  GET — view ONE user's profile, filtered SERVER-SIDE to the
//        viewer's effective permissions (explicit allowlist per
//        section — an omitted section never serializes; hiding in
//        the UI is UX, never authorization). The SAME endpoint
//        serves Connect (conversation headers, member lists, account
//        search) and the account directory — there is no separate,
//        weaker chat profile surface.
//          • self view → the caller's own data in full (the
//            un-gated 'profile' self-service floor).
//          • other view → 'userProfiles' page gate + per-section
//            allowlist + the EXISTING employees.mobile sensitive
//            rule for phone numbers. Suspended targets are
//            enumeration-safe 404s for non-admin viewers.
//  PUT — an AUTHORIZED editor (userProfiles level 'edit' + 'update'
//        action; admin bypass) updates an allowlisted subset of
//        ANOTHER user's profile fields. Self updates belong to the
//        existing self-service route (/api/profile). Every submitted
//        field is validated against the explicit allowlist — unknown
//        or protected fields are rejected (mass-assignment/privilege
//        escalation structurally impossible). Changes are audited
//        through the existing config-audit mechanism.
// ══════════════════════════════════════════════════════════════

import { NextResponse } from 'next/server';
import { getAll, getById, updateRecord } from '@/lib/db';
import { requireAuth, authorize } from '@/lib/verify-permission';
import { assembleUserProfileView, validateUserProfileUpdate } from '@/lib/profiles/profile-fields';
import { resolveActor } from '@/lib/auth/actor-resolver';
import { writeConfigAudit } from '@/lib/audit/config-audit';
import {
  ORG_NODES_TABLE,
  POSITIONS_TABLE,
  type OrgNode,
  type Position,
} from '@/lib/organization';
import {
  buildEmployeeOrgIndex,
  resolveEmployeeOrgLabels,
} from '@/lib/reports/employee-org';
import type { Employee } from '@/types';

interface UserRecord {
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
  positionId?: string | null;
  isSuspended?: boolean;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ userId: string }> },
) {
  try {
    const auth = await requireAuth(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { userId } = await params;
    const target = await getById<UserRecord>('users', userId);
    if (!target) {
      // Enumeration-safe: unknown ids and inaccessible accounts are
      // indistinguishable (the Connect conventions).
      return NextResponse.json({ error: 'المستخدم غير موجود' }, { status: 404 });
    }

    const isSelf = auth.userId === target.id;
    const isAdmin = auth.role === 'admin';

    if (!isSelf) {
      // The page gate — 'view' passes on the page/section gates of the
      // canonical authorizer (admin bypass included). Denial is 403
      // with the SAME reason text every other route returns.
      const decision = authorize(auth, { page: 'userProfiles', action: 'view' });
      if (!decision.allowed) {
        return NextResponse.json({ error: decision.reason }, { status: 403 });
      }
      // Suspended accounts are not accessible to other non-admin
      // viewers (account status rules apply — same doctrine as the
      // Connect account search).
      if (target.isSuspended === true && !isAdmin) {
        return NextResponse.json({ error: 'المستخدم غير موجود' }, { status: 404 });
      }
    }

    // ── Canonical context loads (the same chains /api/profile uses) ──
    const [positions, employees, orgNodes] = await Promise.all([
      getAll<Position>(POSITIONS_TABLE),
      getAll<Employee>('employees'),
      getAll<OrgNode>(ORG_NODES_TABLE),
    ]);

    const position = target.positionId
      ? positions.find((p) => p.id === target.positionId) ?? null
      : null;
    const linked = target.linkedEmployeeId
      ? employees.find((e) => e.id === target.linkedEmployeeId) ?? null
      : null;
    const orgIndex = buildEmployeeOrgIndex(orgNodes);
    const orgLabels = linked ? resolveEmployeeOrgLabels(orgIndex, linked) : null;
    const orgNodeName = linked?.orgNodeId
      ? orgNodes.find((n) => n.id === linked.orgNodeId)?.name ?? null
      : null;

    const view = assembleUserProfileView(
      { isSelf, permissions: auth.permissions, role: auth.role },
      {
        user: {
          id: target.id,
          name: target.name ?? null,
          email: target.email ?? null,
          role: target.role ?? null,
          rank: target.rank ?? null,
          photoURL: target.photoURL ?? null,
          jobTitle: target.jobTitle ?? null,
          mobile: target.mobile ?? null,
          responsibilities: target.responsibilities ?? null,
          linkedEmployeeId: target.linkedEmployeeId ?? null,
          isSuspended: target.isSuspended === true,
        },
        employee: linked
          ? {
              code: linked.code ?? null,
              department: linked.department ?? null,
              position: linked.position ?? null,
              mobile: linked.mobile ?? null,
              hireDate: linked.hireDate ?? null,
              residence: linked.residence ?? null,
              status: linked.status ?? null,
              orgNodeId: linked.orgNodeId ?? null,
            }
          : null,
        positionTitle: position?.title ?? null,
        orgLabels: orgLabels ? { department: orgLabels.department, team: orgLabels.team } : null,
        orgNodeName,
      },
    );

    return NextResponse.json({ data: view });
  } catch (error) {
    console.error('Fetch user profile error:', error);
    return NextResponse.json({ error: 'تعذر تحميل الملف الشخصي' }, { status: 500 });
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ userId: string }> },
) {
  try {
    const auth = await requireAuth(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { userId } = await params;

    // Self profile edits belong to the EXISTING self-service route
    // (/api/profile — display name + own picture). This endpoint edits
    // OTHER users' profiles only, so field ownership stays unambiguous.
    if (auth.userId === userId) {
      return NextResponse.json(
        { error: 'تعديل ملفك الشخصي يتم من صفحة الملف الشخصي' },
        { status: 400 },
      );
    }

    // The edit authority — 'userProfiles' level 'edit' + explicit
    // 'update' action (admin bypass). Read-level viewers can never
    // write, and no client-supplied role/flag can change that.
    const decision = authorize(auth, { page: 'userProfiles', action: 'update' });
    if (!decision.allowed) {
      return NextResponse.json({ error: decision.reason }, { status: 403 });
    }

    const target = await getById<UserRecord>('users', userId);
    if (!target) {
      return NextResponse.json({ error: 'المستخدم غير موجود' }, { status: 404 });
    }
    // Suspended accounts are not editable by non-admin editors
    // (account lifecycle stays with the Control Panel workflow).
    if (target.isSuspended === true && auth.role !== 'admin') {
      return NextResponse.json({ error: 'المستخدم غير موجود' }, { status: 404 });
    }

    const body = await request.json().catch(() => null);
    const validation = validateUserProfileUpdate(body);
    if (!validation.ok || !validation.patch) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }
    const patch = validation.patch;

    // Before/after audit slices — field names + changed values for
    // ordinary display fields; the phone number records the CHANGE
    // INDICATOR only (sensitive value never copied into the log).
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    const changedFields: string[] = [];
    const currentValues: Record<string, unknown> = {
      name: target.name ?? null,
      jobTitle: target.jobTitle ?? null,
      mobile: target.mobile ?? null,
      responsibilities: target.responsibilities ?? null,
    };
    const effectivePatch: Record<string, string | null> = {};
    for (const [field, next] of Object.entries(patch)) {
      const prev = currentValues[field] ?? null;
      if (prev === next) continue;
      effectivePatch[field] = next;
      if (field === 'mobile') {
        before.mobileChanged = false;
        after.mobileChanged = true;
        changedFields.push('رقم الجوال');
        continue;
      }
      before[field] = prev;
      after[field] = next;
      changedFields.push(field);
    }

    if (changedFields.length === 0) {
      return NextResponse.json({ success: true, unchanged: true });
    }

    // The validated, changed-only allowlisted patch — never the raw body.
    await updateRecord('users', userId, effectivePatch);

    const actor = await resolveActor(auth.userId);
    await writeConfigAudit({
      actorId: actor.id,
      actorName: actor.name,
      action: 'update',
      entityType: 'userProfile',
      entityId: userId,
      monthKey: null,
      before,
      after,
      details: `تعديل الملف الشخصي للمستخدم ${target.name ?? userId} — ${changedFields.join('، ')}`,
    });

    return NextResponse.json({ success: true, changedFields });
  } catch (error) {
    console.error('Update user profile error:', error);
    return NextResponse.json({ error: 'تعذر حفظ التعديلات' }, { status: 500 });
  }
}
