// src/app/api/profiles/[userId]/photo — §USER-PROFILES
// ══════════════════════════════════════════════════════════════
//  POST   — an AUTHORIZED editor (userProfiles 'edit' + 'update';
//           admin bypass) uploads a profile photo for ANOTHER user.
//  DELETE — removes it (back to the initials avatar).
//
//  Storage approach: REUSED unchanged from the existing photo
//  workflow — sharp re-encode to a 256×256 WebP data: URL stored
//  inline on the user record (RTDB). No second upload system, no
//  storage provider, no Base64 duplication, no public exposure: the
//  picture travels only inside authorized JSON responses, exactly
//  like /api/profile/photo and /api/dashboard/users/[id]/photo.
//
//  Self photos belong to the EXISTING self-service route
//  (/api/profile/photo). Input capped at 4 MB; the original image is
//  never retained. Every change is audit-logged (existing
//  config-audit mechanism, same 'userPhoto' entity type).
// ══════════════════════════════════════════════════════════════

import { NextResponse } from 'next/server';
import { requireAuth, authorize } from '@/lib/verify-permission';
import { getById, updateRecord } from '@/lib/db';
import { resolveActor } from '@/lib/auth/actor-resolver';
import { writeConfigAudit } from '@/lib/audit/config-audit';

const MAX_INPUT_BYTES = 4 * 1024 * 1024; // 4 MB
const AVATAR_SIZE = 256;

interface UserRecord {
  id: string;
  name?: string | null;
  photoURL?: string | null;
  isSuspended?: boolean;
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ userId: string }> },
) {
  try {
    const auth = await requireAuth(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { userId } = await params;
    if (auth.userId === userId) {
      // Self uploads use the EXISTING self-service photo route.
      return NextResponse.json(
        { error: 'تغيير صورتك الشخصية يتم من صفحة الملف الشخصي' },
        { status: 400 },
      );
    }

    const decision = authorize(auth, { page: 'userProfiles', action: 'update' });
    if (!decision.allowed) {
      return NextResponse.json({ error: decision.reason }, { status: 403 });
    }

    const target = await getById<UserRecord>('users', userId);
    if (!target) {
      return NextResponse.json({ error: 'المستخدم غير موجود' }, { status: 404 });
    }
    if (target.isSuspended === true && auth.role !== 'admin') {
      return NextResponse.json({ error: 'المستخدم غير موجود' }, { status: 404 });
    }

    const form = await request.formData().catch(() => null);
    const file = form?.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'ملف الصورة مطلوب', field: 'file' }, { status: 400 });
    }
    if (!file.type.startsWith('image/')) {
      return NextResponse.json({ error: 'الملف يجب أن يكون صورة', field: 'file' }, { status: 400 });
    }
    if (file.size > MAX_INPUT_BYTES) {
      return NextResponse.json(
        { error: 'حجم الصورة يتجاوز 4 ميجابايت', field: 'file' },
        { status: 400 },
      );
    }

    // The EXISTING defensive pipeline: rotate (EXIF) → square 256×256
    // → WebP → inline data: URL on the user record.
    const sharp = (await import('sharp')).default;
    const input = Buffer.from(await file.arrayBuffer());
    const output = await sharp(input)
      .rotate()
      .resize(AVATAR_SIZE, AVATAR_SIZE, { fit: 'cover', position: 'attention' })
      .webp({ quality: 82 })
      .toBuffer();
    const photoURL = `data:image/webp;base64,${output.toString('base64')}`;

    await updateRecord('users', userId, { photoURL });

    const actor = await resolveActor(auth.userId);
    await writeConfigAudit({
      actorId: actor.id,
      actorName: actor.name,
      action: 'update',
      entityType: 'userPhoto',
      entityId: userId,
      monthKey: null,
      // §AUDIT-NO-IMAGE-PAYLOAD — the audit record NEVER carries the
      // image bytes / data: URL: only whether an image existed before
      // and after the operation (identity metadata only).
      before: { photoExisted: Boolean(target.photoURL) },
      after: { photoExisted: true },
      details: `تحديث صورة المستخدم ${target.name ?? userId}`,
    });

    return NextResponse.json({ success: true, photoURL });
  } catch (error) {
    console.error('Upload user profile photo error:', error);
    return NextResponse.json({ error: 'حدث خطأ أثناء رفع الصورة' }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ userId: string }> },
) {
  try {
    const auth = await requireAuth(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { userId } = await params;
    if (auth.userId === userId) {
      return NextResponse.json(
        { error: 'تغيير صورتك الشخصية يتم من صفحة الملف الشخصي' },
        { status: 400 },
      );
    }

    const decision = authorize(auth, { page: 'userProfiles', action: 'update' });
    if (!decision.allowed) {
      return NextResponse.json({ error: decision.reason }, { status: 403 });
    }

    const target = await getById<UserRecord>('users', userId);
    if (!target) {
      return NextResponse.json({ error: 'المستخدم غير موجود' }, { status: 404 });
    }
    if (target.isSuspended === true && auth.role !== 'admin') {
      return NextResponse.json({ error: 'المستخدم غير موجود' }, { status: 404 });
    }

    await updateRecord('users', userId, { photoURL: null });

    const actor = await resolveActor(auth.userId);
    await writeConfigAudit({
      actorId: actor.id,
      actorName: actor.name,
      action: 'update',
      entityType: 'userPhoto',
      entityId: userId,
      monthKey: null,
      // §AUDIT-NO-IMAGE-PAYLOAD — existence flags only, never the image.
      before: { photoExisted: Boolean(target.photoURL) },
      after: { photoExisted: false },
      details: `حذف صورة المستخدم ${target.name ?? userId}`,
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Delete user profile photo error:', error);
    return NextResponse.json({ error: 'حدث خطأ أثناء حذف الصورة' }, { status: 500 });
  }
}
