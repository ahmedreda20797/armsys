// src/components/profile/UserProfileDialog.tsx
// ══════════════════════════════════════════════════════════════
//  §USER-PROFILES — the ONE reusable profile-viewing surface
//
//  A Radix Dialog overlay (portaled to body — above the Connect
//  overlays) used by EVERY entry point: Connect direct-conversation
//  headers, group member lists, account-search results. The
//  underlying conversation never unmounts, so the current
//  conversation, scroll position and draft all survive.
//
//  Authorization mirror: the server serializes ONLY the sections the
//  viewer may see (`view.sections`) and computes `view.canEdit` —
//  this dialog renders exactly that and NO permission math of its
//  own. Viewing another profile is read-only unless the server says
//  otherwise; self profiles link to the existing self-service page.
//
//  Photo editing reuses the SHARED PhotoCropDialog (same crop UX and
//  server pipeline as self-service), pointed at the manager upload
//  endpoint. Server re-encode → the same 256×256 WebP data: URL.
// ══════════════════════════════════════════════════════════════

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Briefcase, Building2, Camera, CalendarDays, Hash, IdCard, Loader2,
  Lock, Mail, MapPin, Phone, ScrollText, Trash2, UserCircle, X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { PhotoCropDialog } from '@/components/shared/PhotoCropDialog';
import { initialsOf } from '@/components/connect/ConversationList';
import { useUserProfile, useUserProfileEdit, useUserProfilePhoto } from '@/hooks/use-user-profiles';
import { useAuth } from '@/contexts/AuthContext';
import { useAppStore } from '@/lib/store';
import { EMPLOYEE_STATUS_LABELS_AR, type EmployeeStatus } from '@/lib/organization';
import { T } from '@/lib/i18n/T';
import { formatDate as localeDate, displayLocale } from '@/lib/i18n/format';
import type { Locale } from '@/lib/i18n/dictionary';
import { cn } from '@/lib/utils';
import type { UserProfileView } from '@/lib/profiles/profile-fields';

const fmtDate = (iso: string | null | undefined, locale: Locale = displayLocale()): string => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return localeDate(d, locale, { year: 'numeric', month: 'long', day: 'numeric' });
};

function SectionCard({ icon, title, children, className }: {
  icon: React.ReactNode;
  title: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('rounded-xl border border-slate-700/50 bg-slate-800/30 p-3.5', className)}>
      <div className="flex items-center gap-2 mb-2.5">
        <span className="text-emerald-400 shrink-0">{icon}</span>
        <p className="text-xs font-bold text-slate-300">{title}</p>
      </div>
      <div className="space-y-2">{children}</div>
    </div>
  );
}

function InfoRow({ icon, label, value, ltr }: {
  icon: React.ReactNode;
  label: React.ReactNode;
  value: string | null | undefined;
  ltr?: boolean;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <span className="text-slate-500 shrink-0 mt-0.5">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-[10px] text-slate-500">{label}</p>
        <p
          className={cn('text-xs font-medium text-slate-200 break-words', ltr && 'text-right')}
          dir={ltr ? 'ltr' : undefined}
        >
          {typeof value === 'string' && value.trim() ? value : '—'}
        </p>
      </div>
    </div>
  );
}

/** Has the server serialized ANY field of this section with content? */
function sectionHasContent(view: UserProfileView, section: 'professional' | 'contact' | 'additional' | 'restricted'): boolean {
  switch (section) {
    case 'professional':
      return [view.jobTitle, view.positionTitle, view.department, view.team, view.orgNodeName]
        .some((v) => typeof v === 'string' && v.trim() !== '');
    case 'contact':
      return [view.email, view.mobile].some((v) => typeof v === 'string' && v.trim() !== '');
    case 'additional':
      return [view.responsibilities, view.employeeCode, view.linkedEmployeeId]
        .some((v) => typeof v === 'string' && v.trim() !== '');
    case 'restricted':
      return [view.hireDate, view.employmentStatus, view.residence]
        .some((v) => typeof v === 'string' && v.trim() !== '');
  }
}

export interface UserProfileDialogProps {
  userId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function UserProfileDialog({ userId, open, onOpenChange }: UserProfileDialogProps) {
  const { user: me } = useAuth();
  const navigateTo = useAppStore((s) => s.navigateTo);
  const isSelf = Boolean(userId && me?.id === userId);

  const viewQuery = useUserProfile(userId, open);
  const view = viewQuery.data ?? null;
  const viewError = viewQuery.error as (Error & { status?: number }) | null;

  // ── Edit mode (ONLY when the server granted canEdit — never self) ──
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ name: '', jobTitle: '', mobile: '', responsibilities: '' });
  const editMutation = useUserProfileEdit(userId ?? '');

  // ── Photo (manager path — shared crop dialog, manager endpoint) ──
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [cropOpen, setCropOpen] = useState(false);
  const [cropImageSrc, setCropImageSrc] = useState<string | null>(null);
  const photoMutations = useUserProfilePhoto(userId ?? '');
  const [removingPhoto, setRemovingPhoto] = useState(false);


  const startEditing = useCallback(() => {
    if (!view) return;
    setForm({
      name: view.name ?? '',
      jobTitle: view.jobTitle ?? '',
      mobile: view.mobile ?? '',
      responsibilities: view.responsibilities ?? '',
    });
    setEditing(true);
  }, [view]);

  const handleSave = useCallback(() => {
    if (!view) return;
    const trimmedName = form.name.trim();
    if (!trimmedName) {
      toast.error('الاسم مطلوب');
      return;
    }
    editMutation.mutate(
      {
        patch: {
          name: trimmedName,
          jobTitle: form.jobTitle.trim() || null,
          mobile: form.mobile.trim() || null,
          responsibilities: form.responsibilities.trim() || null,
        },
      },
      {
        onSuccess: () => {
          toast.success('تم حفظ التغييرات');
          setEditing(false);
        },
        onError: (err) => toast.error(err.message || 'تعذر حفظ التعديلات'),
      },
    );
  }, [form, editMutation, view]);

  const handleFilePicked = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-picking the same file
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('الملف يجب أن يكون صورة');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      toast.error('حجم الصورة يتجاوز 4 ميجابايت');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setCropImageSrc(typeof reader.result === 'string' ? reader.result : null);
      setCropOpen(true);
    };
    reader.readAsDataURL(file);
  }, []);

  const handlePhotoRemove = useCallback(() => {
    if (!userId) return;
    setRemovingPhoto(true);
    photoMutations.remove.mutate(undefined, {
      onSuccess: () => {
        toast.success('تمت إزالة الصورة الشخصية');
        setRemovingPhoto(false);
      },
      onError: (err) => {
        toast.error(err.message || 'تعذر حذف الصورة');
        setRemovingPhoto(false);
      },
    });
  }, [userId, photoMutations]);

  const canEdit = Boolean(view?.canEdit) && !isSelf;

  // Event-driven transient-state reset — Radix routes EVERY close
  // (Escape, overlay click, close button) through onOpenChange, so no
  // effect-driven cascading render is needed.
  const handleOpenChange = useCallback((next: boolean) => {
    if (!next) {
      setEditing(false);
      setCropOpen(false);
      setCropImageSrc(null);
    }
    onOpenChange(next);
  }, [onOpenChange]);

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="bg-slate-900 border-slate-700/70 text-slate-200 max-w-md w-[calc(100%-2rem)] p-0 gap-0 overflow-hidden">
          {viewQuery.isLoading && (
            <div className="flex items-center justify-center py-14 gap-2 text-slate-400 text-sm">
              <Loader2 className="size-4 animate-spin" /> <T>جارٍ تحميل الملف الشخصي...</T>
            </div>
          )}

          {!viewQuery.isLoading && viewError && (
            <div className="flex flex-col items-center py-12 px-6 text-center gap-2">
              <div className="w-12 h-12 rounded-2xl bg-slate-800/60 border border-slate-700 flex items-center justify-center mb-1">
                <Lock className="w-5 h-5 text-amber-400" />
              </div>
              <p className="text-sm font-semibold text-amber-400"><T>تعذر عرض الملف الشخصي</T></p>
              <p className="text-xs text-slate-500">{viewError.message}</p>
            </div>
          )}

          {!viewQuery.isLoading && !viewError && !view && (
            <div className="flex flex-col items-center py-12 px-6 text-center gap-2">
              <UserCircle className="w-10 h-10 text-slate-600" />
              <p className="text-sm text-slate-400"><T>لا توجد بيانات لعرضها</T></p>
            </div>
          )}

          {view && (
            <div className="max-h-[80vh] overflow-y-auto">
              {/* ── Header ── */}
              <div className="relative px-5 pt-5 pb-4 border-b border-slate-800 bg-slate-900/60">
                <div className="flex items-start gap-3.5">
                  <div className="relative shrink-0">
                    <Avatar className="h-16 w-16 border border-slate-700">
                      {view.photoURL && <AvatarImage src={view.photoURL} alt={view.name} />}
                      <AvatarFallback className="bg-slate-700/60 text-slate-200 text-lg font-bold">
                        {initialsOf(view.name)}
                      </AvatarFallback>
                    </Avatar>
                    {canEdit && (
                      <>
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={handleFilePicked}
                        />
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          disabled={removingPhoto || photoMutations.upload.isPending}
                          className="absolute -bottom-1 -left-1 h-7 w-7 rounded-full bg-brand-600 border-2 border-slate-900 flex items-center justify-center text-white hover:bg-brand-500 transition-colors disabled:opacity-60"
                          aria-label="تغيير الصورة الشخصية"
                          title="تغيير الصورة الشخصية"
                        >
                          {photoMutations.upload.isPending
                            ? <Loader2 className="w-3 h-3 animate-spin" />
                            : <Camera className="w-3.5 h-3.5" />}
                        </button>
                      </>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-base font-bold text-slate-100 truncate">{view.name || '—'}</p>
                      {view.isSuspended === true && (
                        <Badge className="bg-red-500/15 text-red-400 border-red-500/30"><T>معلق</T></Badge>
                      )}
                      {view.isSelf && (
                        <Badge variant="outline" className="border-emerald-500/30 text-emerald-400"><T>أنت</T></Badge>
                      )}
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5 truncate">
                      {view.jobTitle?.trim() || view.positionTitle?.trim() || (view.sections.professional && view.department?.trim()) || <T>لا يوجد مسمى وظيفي</T>}
                    </p>
                    {view.sections.professional && (view.department?.trim() || view.team?.trim() || view.orgNodeName?.trim()) && (
                      <p className="text-[11px] text-slate-500 mt-0.5 truncate flex items-center gap-1">
                        <Building2 className="w-3 h-3 shrink-0" />
                        {[view.department?.trim(), view.team?.trim(), view.orgNodeName?.trim()].filter(Boolean).join(' · ')}
                      </p>
                    )}
                    {view.isSelf && (
                      <button
                        type="button"
                        onClick={() => { onOpenChange(false); navigateTo('profile'); }}
                        className="mt-1.5 text-[11px] text-emerald-400 hover:text-emerald-300 underline underline-offset-2"
                      >
                        <T>تعديل بياناتك من صفحة الملف الشخصي</T>
                      </button>
                    )}
                  </div>
                </div>

                {/* Manager actions */}
                {canEdit && (
                  <div className="mt-3 flex items-center gap-2">
                    {editing ? (
                      <>
                        <Button
                          size="sm"
                          className="bg-emerald-600 hover:bg-emerald-500 text-white h-8"
                          onClick={handleSave}
                          disabled={editMutation.isPending}
                        >
                          {editMutation.isPending
                            ? <Loader2 className="w-3.5 h-3.5 animate-spin ml-1" />
                            : null}
                          <T>حفظ التغييرات</T>
                        </Button>
                        <Button size="sm" variant="ghost" className="text-slate-400 h-8" onClick={() => setEditing(false)}>
                          <T>إلغاء</T>
                        </Button>
                        {view.photoURL && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-red-400 hover:text-red-300 h-8 mr-auto"
                            onClick={handlePhotoRemove}
                            disabled={removingPhoto}
                            aria-label="إزالة الصورة الشخصية"
                          >
                            {removingPhoto
                              ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              : <Trash2 className="w-3.5 h-3.5" />}
                          </Button>
                        )}
                      </>
                    ) : (
                      <>
                        <Button size="sm" variant="outline" className="border-slate-700 text-slate-300 hover:text-white h-8" onClick={startEditing}>
                          <T>تعديل الملف</T>
                        </Button>
                        {view.photoURL && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-red-400 hover:text-red-300 h-8"
                            onClick={handlePhotoRemove}
                            disabled={removingPhoto}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <T>إزالة الصورة</T>
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* ── Edit form (manager, granted fields ONLY) ── */}
              {canEdit && editing && (
                <div className="px-5 py-4 border-b border-slate-800 space-y-3 bg-slate-900/40">
                  <div>
                    <Label className="text-slate-400 text-xs"><T>الاسم المعروض</T></Label>
                    <Input
                      value={form.name}
                      onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                      maxLength={80}
                      className="bg-slate-800/60 border-slate-700 text-slate-200 mt-1"
                    />
                  </div>
                  <div>
                    <Label className="text-slate-400 text-xs"><T>المسمى الوظيفي</T></Label>
                    <Input
                      value={form.jobTitle}
                      onChange={(e) => setForm((f) => ({ ...f, jobTitle: e.target.value }))}
                      maxLength={120}
                      className="bg-slate-800/60 border-slate-700 text-slate-200 mt-1"
                    />
                  </div>
                  <div>
                    <Label className="text-slate-400 text-xs"><T>رقم الجوال</T></Label>
                    <Input
                      value={form.mobile}
                      onChange={(e) => setForm((f) => ({ ...f, mobile: e.target.value }))}
                      maxLength={40}
                      dir="ltr"
                      className="bg-slate-800/60 border-slate-700 text-slate-200 mt-1 text-right"
                    />
                  </div>
                  <div>
                    <Label className="text-slate-400 text-xs"><T>المهام والمسؤوليات</T></Label>
                    <textarea
                      value={form.responsibilities}
                      onChange={(e) => setForm((f) => ({ ...f, responsibilities: e.target.value }))}
                      maxLength={2000}
                      rows={3}
                      className="w-full rounded-md bg-slate-800/60 border border-slate-700 text-slate-200 mt-1 px-3 py-2 text-sm resize-none focus-visible:outline-1 focus-visible:outline-emerald-500"
                    />
                  </div>
                </div>
              )}

              {/* ── Sections — ONLY what the server serialized ── */}
              <div className="px-5 py-4 space-y-3">
                {view.sections.professional && sectionHasContent(view, 'professional') && (
                  <SectionCard icon={<Briefcase className="w-4 h-4" />} title={<T>المعلومات المهنية</T>}>
                    {typeof view.jobTitle === 'string' && view.jobTitle.trim() && (
                      <InfoRow icon={<Briefcase className="w-3.5 h-3.5" />} label={<T>المسمى الوظيفي</T>} value={view.jobTitle} />
                    )}
                    {typeof view.positionTitle === 'string' && view.positionTitle.trim() && (
                      <InfoRow icon={<IdCard className="w-3.5 h-3.5" />} label={<T>قالب الوظيفة</T>} value={view.positionTitle} />
                    )}
                    {typeof view.department === 'string' && view.department.trim() && (
                      <InfoRow icon={<Building2 className="w-3.5 h-3.5" />} label={<T>القسم</T>} value={view.department} />
                    )}
                    {typeof view.team === 'string' && view.team.trim() && (
                      <InfoRow icon={<Building2 className="w-3.5 h-3.5" />} label={<T>الفريق</T>} value={view.team} />
                    )}
                    {typeof view.orgNodeName === 'string' && view.orgNodeName.trim() && (
                      <InfoRow icon={<Building2 className="w-3.5 h-3.5" />} label={<T>الجهة التنظيمية</T>} value={view.orgNodeName} />
                    )}
                  </SectionCard>
                )}

                {/* §FINAL-ACCEPTANCE — email ('contact') and phone
                    ('phone') are independently grantable sections; the
                    card renders when either is permitted, and each row
                    appears only when the server serialized it. */}
                {(view.sections.contact || view.sections.phone) && sectionHasContent(view, 'contact') && (
                  <SectionCard icon={<Mail className="w-4 h-4" />} title={<T>بيانات التواصل</T>}>
                    {typeof view.email === 'string' && view.email.trim() && (
                      <InfoRow icon={<Mail className="w-3.5 h-3.5" />} label={<T>البريد الإلكتروني</T>} value={view.email} ltr />
                    )}
                    {typeof view.mobile === 'string' && view.mobile.trim() && (
                      <InfoRow icon={<Phone className="w-3.5 h-3.5" />} label={<T>رقم الجوال</T>} value={view.mobile} ltr />
                    )}
                  </SectionCard>
                )}

                {view.sections.additional && sectionHasContent(view, 'additional') && (
                  <SectionCard icon={<ScrollText className="w-4 h-4" />} title={<T>معلومات إضافية</T>}>
                    {typeof view.responsibilities === 'string' && view.responsibilities.trim() && (
                      <InfoRow icon={<ScrollText className="w-3.5 h-3.5" />} label={<T>المهام والمسؤوليات</T>} value={view.responsibilities} />
                    )}
                    {typeof view.employeeCode === 'string' && view.employeeCode.trim() && (
                      <InfoRow icon={<Hash className="w-3.5 h-3.5" />} label={<T>رقم الموظف</T>} value={view.employeeCode} ltr />
                    )}
                    {typeof view.linkedEmployeeId === 'string' && view.linkedEmployeeId.trim() && (
                      <InfoRow icon={<IdCard className="w-3.5 h-3.5" />} label={<T>مرتبط بسجل موظف</T>} value="✓" />
                    )}
                  </SectionCard>
                )}

                {view.sections.restricted && sectionHasContent(view, 'restricted') && (
                  <SectionCard icon={<Lock className="w-4 h-4" />} title={<T>معلومات مقيدة</T>}>
                    {typeof view.hireDate === 'string' && view.hireDate.trim() && (
                      <InfoRow icon={<CalendarDays className="w-3.5 h-3.5" />} label={<T>تاريخ التعيين</T>} value={fmtDate(view.hireDate)} />
                    )}
                    {typeof view.employmentStatus === 'string' && view.employmentStatus.trim() && (
                      <InfoRow
                        icon={<IdCard className="w-3.5 h-3.5" />}
                        label={<T>حالة التوظيف</T>}
                        value={EMPLOYEE_STATUS_LABELS_AR[view.employmentStatus as EmployeeStatus] ?? view.employmentStatus}
                      />
                    )}
                    {typeof view.residence === 'string' && view.residence.trim() && (
                      <InfoRow icon={<MapPin className="w-3.5 h-3.5" />} label={<T>مكان الإقامة</T>} value={view.residence} />
                    )}
                  </SectionCard>
                )}

                {/* Nothing beyond identity is permitted or present */}
                {!view.sections.professional && !view.sections.contact && !view.sections.phone && !view.sections.additional && !view.sections.restricted && (
                  <p className="text-[11px] text-slate-500 text-center py-2 flex items-center justify-center gap-1.5">
                    <X className="w-3.5 h-3.5" />
                    <T>لا توجد أقسام إضافية مصرح لك بعرضها</T>
                  </p>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Shared crop dialog → manager upload endpoint (server re-encode) */}
      <PhotoCropDialog
        open={cropOpen}
        onOpenChange={setCropOpen}
        imageSrc={cropImageSrc}
        uploadUrl={`/api/profiles/${encodeURIComponent(userId ?? '')}/photo`}
        savedMessage="تم تحديث صورة المستخدم"
        onSaved={() => {
          // The hook invalidates the profile view + Connect identity caches.
        }}
      />
    </>
  );
}
