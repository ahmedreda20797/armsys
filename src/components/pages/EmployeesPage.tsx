'use client';

import { useState, useEffect, useRef, useCallback, useMemo, memo, Fragment } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { usePermissions } from '@/hooks/usePermissions';
import { usePageState } from '@/hooks/use-page-state';
import { useAppStore } from '@/lib/store';
import {
  useEmployees,
  useCreateEmployee,
  useUpdateEmployee,
  useDeleteEmployee,
  useOrgNodesForAssignment,
  useMoveEmployeeOrg,
} from '@/hooks/use-queries';
import { cn } from '@/lib/utils';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Archive, Target, UserCircle } from 'lucide-react';
import { SmartActionMenu } from '@/components/shared/SmartActionMenu';
import { EmployeeLink } from '@/components/shared/EmployeeLink';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from '@/components/ui/table';
import {
  Upload,
  Search,
  Plus,
  Pencil,
  Trash2,
  Users,
  FileSpreadsheet,
  X,
  Loader2,
  ArrowRightLeft,
  Building2,
  Layers,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  AlertTriangle,
} from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useQueryClient } from '@tanstack/react-query';
import { invalidateDomains } from '@/lib/cache/invalidation';
import OrgAssignmentPicker from '@/components/shared/OrgAssignmentPicker';
import {
  projectAssignmentForPicker,
  buildNodePathLabel,
  type OrgAssignmentNode,
} from '@/lib/organization/assignment';
import {
  useMarkState,
  useFavoriteToggleAction,
  usePinToggleAction,
} from '@/components/shared/NavigationMarks';
import type { NavigationDescriptor } from '@/lib/personalization';
import { Star, Pin as PinIcon, Share2 } from 'lucide-react';
import { openShareDialog } from '@/components/sharing/share-dialog-store';
import { PageHeaderBar } from '@/components/shared/PageHeaderBar';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import {
  EMPLOYEE_STATUSES,
  EMPLOYEE_STATUS_LABELS_AR,
  normalizeEmployeeStatus,
  ASSESSMENT_CLASSIFICATIONS,
  ASSESSMENT_CLASSIFICATION_LABELS_AR,
  normalizeAssessmentClassification,
  buildOrgIndex,
  resolveEmployeeCompanyNodeId,
  type EmployeeStatus,
  type OrgNode,
} from '@/lib/organization';
import type { Employee } from '@/types';
import { logCreate, logUpdate, logDelete } from '@/lib/activity-logger';
import { toast } from 'sonner';
import { authFetch } from '@/lib/api-fetch';
import { T } from '@/lib/i18n/T';
import { translateUIText } from '@/lib/i18n/ui-text';
import { useLanguage } from '@/lib/i18n/language-context';

// ── Employee form shape ──
// The free-text department field is GONE: department/team are selected
// from the Organization Tree (OrgAssignmentPicker) and stored as the
// canonical node id — `orgNodeId = teamNodeId ?? departmentId`.
// `departmentId`/`teamNodeId` are FORM-ONLY state and are stripped
// before any API call. The stored display `department` string is
// derived server-side from the selected node at creation and is never
// rewritten here (historical integrity — same doctrine as org moves).
interface EmployeeFormData {
  code: string;
  name: string;
  departmentId: string | null;
  teamNodeId: string | null;
  position: string;
  shiftStart: string;
  shiftEnd: string;
  hireDate: string;
  mobile: string;
  residence: string;
  status: string;
  /** Explicit assessment eligibility (never inferred from title/role). */
  assessmentClassification: string;
}

const emptyForm: EmployeeFormData = {
  code: '',
  name: '',
  departmentId: null,
  teamNodeId: null,
  position: '',
  shiftStart: '',
  shiftEnd: '',
  hireDate: '',
  mobile: '',
  residence: '',
  status: 'active',
  assessmentClassification: 'subject_to_assessment',
};

/** Canonical org node the current picker state resolves to. */
const pickerOrgNodeId = (f: Pick<EmployeeFormData, 'departmentId' | 'teamNodeId'>): string | null =>
  f.teamNodeId ?? f.departmentId ?? null;

// M0.6-A lifecycle badges (display only)
const STATUS_BADGE_CLASS: Record<EmployeeStatus, string> = {
  active: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
  inactive: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
  archived: 'bg-slate-500/15 text-slate-400 border-slate-500/30',
};

// ═══════════════════════════════════════════════════════════════
//  §3 EMPLOYEE ROW ACTIONS — EVERY action lives inside the ONE
//  SmartActionMenu: View · Edit · Favorite · Pin · Delete. The old
//  external ⭐/📌/👤 buttons are gone (no duplicates, no hidden
//  layout placeholders). The menu reflects CURRENT state:
//    إضافة للمفضلة ⇄ إزالة من المفضلة
//    تثبيت ⇄ إلغاء التثبيت
//  and permission filters items declaratively (hidden flags).
// ═══════════════════════════════════════════════════════════════
const EmployeeRowActions = memo(function EmployeeRowActions({
  emp,
  canOpenEmployee360,
  canUpdate,
  canDelete,
  onOpen360,
  onEdit,
  onDelete,
  onArchive,
}: {
  emp: Employee;
  canOpenEmployee360: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  onOpen360: (id: string) => void;
  onEdit: (emp: Employee) => void;
  onDelete: (id: string) => void;
  onArchive: (emp: Employee, archive: boolean) => void;
}) {
  const descriptor = useMemo<NavigationDescriptor>(() => ({
    targetType: 'record',
    targetId: emp.id,
    route: 'employees',
    label: emp.name,
    navigationContext: normalizeEmployeeStatus(emp.status) !== 'active'
      ? { status: normalizeEmployeeStatus(emp.status) }
      : undefined,
  }), [emp.id, emp.name, emp.status]);
  const { favoriteActive, pinActive } = useMarkState(descriptor);
  const toggleFavorite = useFavoriteToggleAction();
  const togglePin = usePinToggleAction();

  return (
    <SmartActionMenu
      label={`إجراءات الموظف ${emp.name}`}
      actions={[
        { key: 'view', label: 'الملف الشخصي', icon: <UserCircle className="size-3.5" />, onSelect: () => onOpen360(emp.id), hidden: !canOpenEmployee360 },
        // §EMPLOYEE-PERFORMANCE-HUB — the analytical workspace entry.
        { key: 'performanceHub', label: 'مركز أداء الموظف', icon: <Target className="size-3.5" />, onSelect: () => useAppStore.getState().navigateTo('employeePerformanceHub', undefined, { employeeId: emp.id }), hidden: !canOpenEmployee360 },
        // §SHARING — available to every viewer (a share is a reference).
        { key: 'share', label: 'مشاركة', icon: <Share2 className="size-3.5" />, onSelect: () => openShareDialog({ entity: 'employees', id: emp.id }, emp.name) },
        { key: 'edit', label: 'تعديل', icon: <Pencil className="size-3.5" />, onSelect: () => onEdit(emp), hidden: !canUpdate },
        {
          key: 'favorite',
          label: favoriteActive ? 'إزالة من المفضلة' : 'إضافة للمفضلة',
          icon: <Star className={cn('size-3.5', favoriteActive && 'fill-amber-400 text-amber-400')} />,
          onSelect: () => void toggleFavorite(descriptor),
        },
        {
          key: 'pin',
          label: pinActive ? 'إلغاء التثبيت' : 'تثبيت',
          icon: <PinIcon className={cn('size-3.5', pinActive && 'fill-cyan-400 text-cyan-400')} />,
          onSelect: () => void togglePin(descriptor),
        },
        // §19 — Archive directly from the three-dot menu (with
        // confirmation); restore is offered for archived employees.
        // No "Edit → change status → save" detour.
        {
          key: 'archive',
          label: normalizeEmployeeStatus(emp.status) === 'archived' ? 'استعادة من الأرشيف' : 'أرشفة',
          icon: <Archive className="size-3.5" />,
          onSelect: () => onArchive(emp, normalizeEmployeeStatus(emp.status) !== 'archived'),
          hidden: !canUpdate,
        },
        { key: 'delete', label: 'حذف', icon: <Trash2 className="size-3.5" />, destructive: true, onSelect: () => onDelete(emp.id), hidden: !canDelete },
      ]}
    />
  );
});

// ═══════════════════════════════════════════════════════════════
//  §EMPLOYEES-DIRECTORY — per-company, per-department read model
//
//  The directory renders ONE SEPARATE TABLE GROUP PER COMPANY (each
//  company's workforce is its own card/table, never mixed with
//  another company's) and, inside it, department/team bands so each
//  department's employees stay together. The grouping is DISPLAY
//  only: it consumes the canonical companyId/company/department
//  enrichment resolved SERVER-SIDE from the Organization Tree (GET
//  /api/employees) and never mutates data.
//
//  Bucket conventions (mirror the server's §CODE-UNIQUE-PER-COMPANY):
//    • companyId null → the "بدون شركة" card (legacy/unassigned).
//    • department null → a "بدون قسم" band; an assignment made
//      DIRECTLY on the company node (department resolves to the
//      company's own name) → a distinct "إسناد مباشر" band.
// ═══════════════════════════════════════════════════════════════

interface DepartmentEmployeeGroup {
  key: string;
  label: string;
  employees: Employee[];
}

interface CompanyEmployeeGroup {
  key: string;
  companyId: string | null;
  companyName: string;
  departments: DepartmentEmployeeGroup[];
  total: number;
}

const UNASSIGNED_COMPANY_KEY = '__unassigned__';
const DIRECT_ASSIGNMENT_LABEL = 'إسناد مباشر';
const NO_DEPARTMENT_LABEL = 'بدون قسم';
const NO_TEAM_LABEL = 'بدون فريق';
const NO_TEAM_KEY = '__no_team__';

type EnrichedEmployee = Employee & {
  companyId?: string | null;
  company?: string | null;
};

/** Pure grouping: employees → company buckets → department bands. */
function buildCompanyGroups(employees: Employee[]): CompanyEmployeeGroup[] {
  const companyMap = new Map<string, {
    companyId: string | null;
    companyName: string;
    employees: Employee[];
  }>();
  for (const emp of employees) {
    const e = emp as EnrichedEmployee;
    const companyId = e.companyId ?? null;
    const companyName = e.company?.trim() || 'بدون شركة';
    const bucketKey = companyId ?? UNASSIGNED_COMPANY_KEY;
    const bucket = companyMap.get(bucketKey)
      ?? { companyId, companyName, employees: [] };
    bucket.employees.push(emp);
    companyMap.set(bucketKey, bucket);
  }

  const groups: CompanyEmployeeGroup[] = [];
  for (const bucket of companyMap.values()) {
    const deptMap = new Map<string, DepartmentEmployeeGroup>();
    for (const emp of bucket.employees) {
      const rawLabel = (emp.department ?? '').trim();
      const label = !rawLabel
        ? NO_DEPARTMENT_LABEL
        : rawLabel === bucket.companyName
          ? DIRECT_ASSIGNMENT_LABEL
          : rawLabel;
      const dept = deptMap.get(label) ?? { key: label, label, employees: [] };
      dept.employees.push(emp);
      deptMap.set(label, dept);
    }
    const departments = [...deptMap.values()].sort((a, b) => {
      const aMisc = a.label === NO_DEPARTMENT_LABEL || a.label === DIRECT_ASSIGNMENT_LABEL;
      const bMisc = b.label === NO_DEPARTMENT_LABEL || b.label === DIRECT_ASSIGNMENT_LABEL;
      if (aMisc !== bMisc) return aMisc ? 1 : -1;
      return a.label.localeCompare(b.label, 'ar');
    });
    groups.push({
      key: bucket.companyId ?? UNASSIGNED_COMPANY_KEY,
      companyId: bucket.companyId,
      companyName: bucket.companyName,
      departments,
      total: bucket.employees.length,
    });
  }

  // Named companies first (alphabetical), the unassigned bucket last.
  return groups.sort((a, b) => {
    if (!a.companyId && b.companyId) return 1;
    if (a.companyId && !b.companyId) return -1;
    return a.companyName.localeCompare(b.companyName, 'ar');
  });
}

interface TeamEmployeeGroup {
  key: string;
  /** The team label; null → the "بدون فريق" band (teamless employees). */
  label: string | null;
  employees: Employee[];
}

/**
 * Pure grouping: one department's employees → team bands so each
 * team stays together inside its department's table. Teamless
 * employees fall into a single "بدون فريق" band, kept LAST.
 */
function groupDepartmentByTeam(employees: Employee[]): TeamEmployeeGroup[] {
  const map = new Map<string, TeamEmployeeGroup>();
  for (const emp of employees) {
    const team = ((emp as Employee & { team?: string | null }).team ?? '').trim() || null;
    const key = team ?? NO_TEAM_KEY;
    const group = map.get(key) ?? { key, label: team, employees: [] };
    group.employees.push(emp);
    map.set(key, group);
  }
  return [...map.values()].sort((a, b) => {
    if (!a.label && b.label) return 1;
    if (a.label && !b.label) return -1;
    if (!a.label && !b.label) return 0;
    return (a.label as string).localeCompare(b.label as string, 'ar');
  });
}

// ── Shared per-row context threaded into the section components ──
interface EmployeeDirectoryShared {
  highlightId: string | null;
  highlightRowRef: React.RefObject<HTMLTableRowElement | null>;
  swipeId: string | null;
  canOpenEmployee360: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  canSeeMobile: boolean;
  onOpen360: (id: string) => void;
  onEdit: (emp: Employee) => void;
  onDelete: (id: string) => void;
  onArchive: (emp: Employee, archive: boolean) => void;
  onSwipeStart: (e: React.TouchEvent, id: string) => void;
  onSwipeMove: (e: React.TouchEvent, id: string) => void;
  onSwipeEnd: () => void;
}

// ── The ONE row renderer, reused by every company's tables ──
function EmployeeRows({ employees, shared }: {
  employees: Employee[];
  shared: EmployeeDirectoryShared;
}) {
  return (
    <>
      {employees.map((emp: any) => {
        const isHighlighted = emp.id === shared.highlightId;
        const st = normalizeEmployeeStatus(emp.status);
        return (
          <TableRow
            key={emp.id}
            ref={isHighlighted ? shared.highlightRowRef : undefined}
            className={`border-slate-700/50 hover:bg-slate-700/30 relative transition-all duration-500 ${
              isHighlighted ? 'ring-2 ring-blue-500 bg-blue-500/5' : ''
            }`}
            onTouchStart={(e) => shared.onSwipeStart(e, emp.id)}
            onTouchMove={(e) => shared.onSwipeMove(e, emp.id)}
            onTouchEnd={shared.onSwipeEnd}
          >
            <TableCell className="font-mono text-sm" dir="ltr">
              <EmployeeLink employeeId={emp.id} code={emp.code || '—'} compact hideAvatar textClassName="text-blue-400" />
            </TableCell>
            <TableCell>
              <div className="flex items-center gap-2 flex-wrap">
                <EmployeeLink employeeId={emp.id} name={emp.name} department={emp.department} />
                <span
                  className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] leading-none ${STATUS_BADGE_CLASS[st]}`}
                >
                  {EMPLOYEE_STATUS_LABELS_AR[st]}
                </span>
              </div>
            </TableCell>
            <TableCell className="text-slate-300 hidden md:table-cell">{emp.position || '—'}</TableCell>
            <TableCell className="text-slate-300 hidden lg:table-cell">{emp.residence || '—'}</TableCell>
            <TableCell className="text-slate-300 hidden xl:table-cell" dir="ltr">
              {emp.shiftStart && emp.shiftEnd ? `${emp.shiftStart} - ${emp.shiftEnd}` : '—'}
            </TableCell>
            <TableCell className="text-slate-300 hidden xl:table-cell" dir="ltr">
              {shared.canSeeMobile ? emp.mobile || '—' : '—'}
            </TableCell>
            <TableCell>
              <EmployeeRowActions
                emp={emp}
                canOpenEmployee360={shared.canOpenEmployee360}
                canUpdate={shared.canUpdate}
                canDelete={shared.canDelete}
                onOpen360={shared.onOpen360}
                onEdit={shared.onEdit}
                onDelete={shared.onDelete}
                onArchive={shared.onArchive}
              />
            </TableCell>
            {/* Swipe delete indicator (mobile) */}
            <AnimatePresence>
              {shared.swipeId === emp.id && (
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: 80 }}
                  exit={{ width: 0 }}
                  className="absolute left-0 top-0 h-full bg-red-500 flex items-center justify-center sm:hidden"
                  style={{ position: 'absolute' }}
                >
                  <Trash2 className="size-5 text-white" />
                </motion.div>
              )}
            </AnimatePresence>
          </TableRow>
        );
      })}
    </>
  );
}

const collapseMotion = {
  initial: { height: 0, opacity: 0 },
  animate: { height: 'auto', opacity: 1 },
  exit: { height: 0, opacity: 0 },
  transition: { duration: 0.18, ease: 'easeOut' as const },
};

// ── One department (or team) band: collapsible, own table ──
function DepartmentSection({ dep, shared, expanded, onToggle }: {
  dep: DepartmentEmployeeGroup;
  shared: EmployeeDirectoryShared;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { locale } = useLanguage();
  // §TEAMS-ROLLUP — the band shows which teams live inside it (the
  // department label already rolls subteams up). App-owned placeholder
  // labels ("بدون قسم" / "إسناد مباشر") translate; real department
  // names are business data and render as-is (§I18N-BOUNDARY).
  const bandLabel = dep.label === NO_DEPARTMENT_LABEL || dep.label === DIRECT_ASSIGNMENT_LABEL
    ? translateUIText(dep.label, locale)
    : dep.label;
  const teams = useMemo(() => {
    const seen = new Set<string>();
    for (const emp of dep.employees as Array<Employee & { team?: string | null }>) {
      const team = emp.team?.trim();
      if (team && team !== dep.label) seen.add(team);
    }
    return [...seen].sort((a, b) => a.localeCompare(b, 'ar'));
  }, [dep.employees, dep.label]);
  // §TEAM-BANDS — inside the table, each team renders its own band so
  // its employees stay together; teamless employees share one "بدون
  // فريق" band at the end. When NO team exists at all the table stays
  // flat (no bands) — small departments keep their compact look.
  const teamGroups = useMemo(() => groupDepartmentByTeam(dep.employees), [dep.employees]);
  const showTeamBands = teamGroups.some((g) => g.label !== null);

  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        className="w-full flex items-center gap-2 px-4 sm:px-7 py-2.5 bg-slate-900/40 hover:bg-slate-800/70 transition-colors border-b border-slate-700/30 text-start"
        aria-expanded={expanded}
      >
        <Layers className="size-3.5 shrink-0 text-cyan-400/80" />
        <span className="text-[13px] font-semibold text-slate-200 truncate">{bandLabel}</span>
        {teams.length > 0 && (
          <span className="text-[10px] text-slate-500 truncate hidden md:inline">
            ({teams.join(' · ')})
          </span>
        )}
        <span className="text-[10px] font-medium text-slate-400 rounded-full bg-slate-800/90 border border-slate-700/50 px-2 py-0.5 tabular-nums shrink-0">
          {dep.employees.length}
        </span>
        <ChevronDown className={cn('ms-auto size-3.5 text-slate-500 transition-transform duration-200 shrink-0', expanded && 'rotate-180')} />
      </button>
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div {...collapseMotion} className="overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow className="border-slate-700/50 hover:bg-transparent bg-slate-900/20">
                  <TableHead className="text-slate-400 text-xs font-medium"><T>الكود</T></TableHead>
                  <TableHead className="text-slate-400 text-xs font-medium"><T>الاسم</T></TableHead>
                  <TableHead className="text-slate-400 text-xs font-medium hidden md:table-cell"><T>الوظيفة</T></TableHead>
                  <TableHead className="text-slate-400 text-xs font-medium hidden lg:table-cell"><T>الإقامة</T></TableHead>
                  <TableHead className="text-slate-400 text-xs font-medium hidden xl:table-cell"><T>الدوام</T></TableHead>
                  <TableHead className="text-slate-400 text-xs font-medium hidden xl:table-cell"><T>الموبايل</T></TableHead>
                  <TableHead className="text-slate-400 text-xs font-medium"><T>إجراءات</T></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {showTeamBands
                  ? teamGroups.map((tg) => (
                    <Fragment key={tg.key}>
                      {/* Team band: full-width sub-header inside the table */}
                      <TableRow className="bg-slate-900/40 hover:bg-slate-900/40 border-slate-700/30">
                        <TableCell colSpan={7} className="px-4 sm:px-7 py-1.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Users className="size-3 shrink-0 text-teal-400/70" />
                            <span className="text-[11px] font-semibold text-slate-300 truncate">
                              {tg.label !== null ? tg.label : translateUIText(NO_TEAM_LABEL, locale)}
                            </span>
                            <span className="text-[10px] text-slate-500 tabular-nums shrink-0">
                              {tg.employees.length}
                            </span>
                          </div>
                        </TableCell>
                      </TableRow>
                      <EmployeeRows employees={tg.employees} shared={shared} />
                    </Fragment>
                  ))
                  : <EmployeeRows employees={dep.employees} shared={shared} />}
              </TableBody>
            </Table>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ── One company card: header + its departments, fully collapsible ──
function CompanySection({ group, shared, expanded, onToggle, isDeptExpanded, onToggleDept }: {
  group: CompanyEmployeeGroup;
  shared: EmployeeDirectoryShared;
  expanded: boolean;
  onToggle: () => void;
  isDeptExpanded: (deptKey: string) => boolean;
  onToggleDept: (deptKey: string) => void;
}) {
  const activeCount = group.departments.reduce(
    (n, d) => n + d.employees.filter((e) => normalizeEmployeeStatus(e.status) === 'active').length,
    0,
  );
  const isUnassigned = !group.companyId;
  const { locale } = useLanguage();
  // "بدون شركة" is an app-owned placeholder — translated; real company
  // names are business data and render as-is (§I18N-BOUNDARY).
  const displayName = isUnassigned
    ? translateUIText(group.companyName, locale)
    : group.companyName;
  return (
    <motion.section
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="rounded-2xl border border-slate-700/50 bg-slate-800/40 overflow-hidden shadow-lg shadow-black/10"
    >
      <div
        role="button"
        tabIndex={0}
        onClick={onToggle}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onToggle(); }}
        aria-expanded={expanded}
        className="w-full flex items-center gap-3 px-4 sm:px-5 py-3.5 bg-linear-to-l from-slate-800/80 via-slate-800/50 to-transparent border-b border-slate-700/50 cursor-pointer select-none hover:bg-slate-800/80 transition-colors"
      >
        <div className={cn(
          'size-10 rounded-xl grid place-items-center shrink-0 border',
          isUnassigned ? 'bg-slate-500/10 border-slate-600/40' : 'bg-brand-500/15 border-brand-500/30',
        )}>
          {isUnassigned
            ? <Users className="size-5 text-slate-400" />
            : <Building2 className="size-5 text-brand-400" />}
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="text-[15px] font-bold text-white truncate">{displayName}</h3>
          <p className="text-xs text-slate-400 mt-0.5">
            {group.departments.length}{' '}
            {translateUIText(group.departments.length === 1 ? 'قسم' : 'أقسام', locale)}
            {' · '}{activeCount} {translateUIText('نشط', locale)}
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-900/70 border border-slate-700/60 px-3 py-1 text-xs font-semibold text-slate-200 tabular-nums shrink-0">
          <Users className="size-3.5 text-slate-400" />
          {group.total}
        </span>
        <ChevronDown className={cn('size-4 text-slate-400 transition-transform duration-200 shrink-0', expanded && 'rotate-180')} />
      </div>
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div {...collapseMotion} className="overflow-hidden">
            <div className="divide-y divide-slate-700/30">
              {group.departments.map((dep) => (
                <DepartmentSection
                  key={dep.key}
                  dep={dep}
                  shared={shared}
                  expanded={isDeptExpanded(dep.key)}
                  onToggle={() => onToggleDept(dep.key)}
                />
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.section>
  );
}

export default function EmployeesPage() {
  const { locale } = useLanguage();
  const { canEdit, canCreate, canUpdate, canDelete, canExport, canUpload, canSeeField, canDoAction } = usePermissions('employees');
  const { canViewPage } = usePermissions('employee360');
  const canOpenEmployee360 = canViewPage('employee360');
  // ── ORGANIZATION TRANSFER AUTHORITY (M0.4 separation preserved) ──
  // Editing profile fields is the 'employees' permission; MOVING an
  // employee between org nodes is the privileged organization
  // operation ('organization' update — admin by stock preset). The
  // edit dialog's org picker is editable only for holders; a change
  // is applied through the SAME move route the org page uses.
  const canManageOrg = canDoAction('organization', 'update');
  // Field selectors (NOT selectorless useAppStore()): a selectorless
  // subscription re-renders this whole page on EVERY store write —
  // including the header identity registration this page performs on
  // each render (its icon is a fresh JSX element), which loops into
  // React's maximum update depth.
  const highlightId = useAppStore((s) => s.highlightId);
  const setHighlightId = useAppStore((s) => s.setHighlightId);
  const openEmployee360 = useAppStore((s) => s.openEmployee360);

  // ── React Query: data fetching with automatic caching ──
  const { data: employees = [], isLoading } = useEmployees();
  const createEmployee = useCreateEmployee();
  const updateEmployee = useUpdateEmployee();
  const deleteEmployee = useDeleteEmployee();
  
  // Phase 6.1 (Global Search §8/§13): a deep-linked archived/inactive
  // employee seeds this filter from navParams.status so the exact row
  // is reachable; the store's highlightId row mechanic does the rest.
  const navStatus = useAppStore((s) => s.navParams.status);
  // Phase 6.3 (§8/§43): work context persists per user — an explicit
  // navigation seed (navParams.status) still wins for that mount.
  const [employeesView, setEmployeesView] = usePageState<{
    search: string;
    statusFilter: 'all' | EmployeeStatus;
  }>({
    page: 'employees',
    slot: 'filters',
    version: 1,
    initial: () => ({
      search: '',
      statusFilter:
        navStatus === 'archived' || navStatus === 'inactive' ? navStatus : 'active',
    }),
    skipRestore: navStatus === 'archived' || navStatus === 'inactive',
    validate: (raw) =>
      raw && typeof raw === 'object' && typeof (raw as { statusFilter?: unknown }).statusFilter === 'string'
        ? (raw as { search: string; statusFilter: 'all' | EmployeeStatus })
        : null,
  });
  const search = employeesView.search;
  const setSearch = (v: string) => setEmployeesView((s) => ({ ...s, search: v }));
  const statusFilter = employeesView.statusFilter;
  const setStatusFilter = (v: 'all' | EmployeeStatus) =>
    setEmployeesView((s) => ({ ...s, statusFilter: v }));
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [form, setForm] = useState<EmployeeFormData>(emptyForm);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // ── Organization assignment data ──
  // Nodes load lazily with the form dialog (one cached request — no
  // per-department reads). The picker derives departments/teams from
  // these nodes with the SAME pure helpers the server validates with.
  const formOpen = isAddOpen || !!editingEmployee;
  const orgNodesQuery = useOrgNodesForAssignment(formOpen);
  const orgNodes: OrgAssignmentNode[] = useMemo(
    () => orgNodesQuery.data?.nodes ?? [],
    [orgNodesQuery.data],
  );
  const moveEmployeeOrg = useMoveEmployeeOrg();
  // Pending organization transfer (edit dialog): captured at save so
  // the ConfirmDialog can gate the privileged move explicitly.
  const [pendingTransfer, setPendingTransfer] = useState<{
    employee: Employee;
    fromNodeId: string | null;
    toNodeId: string | null;
    profilePayload: Record<string, unknown>;
  } | null>(null);
  // M0.6-A addendum §2/§20: the management list defaults to the
  // CURRENT (active) workforce — archived employees "disappear" from
  // the default list and remain reachable through this filter (the
  // archive search view). Nothing is deleted.
  const fileInputRef = useRef<HTMLInputElement>(null);
  const highlightRowRef = useRef<HTMLTableRowElement | null>(null);

  // Swipe to delete state
  const [swipeId, setSwipeId] = useState<string | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const touchStartX = useRef<number | null>(null);
  const touchCurrentX = useRef<number | null>(null);

  // Auto-clear highlight after 3 seconds and scroll into view.
  // §EMPLOYEES-DIRECTORY: the targeted row may sit inside a collapsed
  // company/department — expand everything first so the scroll lands.
  useEffect(() => {
    if (!highlightId) return;

    expandAllSections();
    const timer = setTimeout(() => {
      setHighlightId(null);
    }, 3000);

    requestAnimationFrame(() => {
      highlightRowRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    });

    return () => clearTimeout(timer);
  }, [highlightId, setHighlightId]);

  // ── Excel import (§CODE-UNIQUE-PER-COMPANY) ── the sheet is
  // imported INTO a chosen company, so update-by-code matches inside
  // that company's bucket only — never another company's employee
  // sharing the code. Empty selection keeps the legacy unassigned
  // import. Departments resolve server-side from the sheet's column.
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadCompanyId, setUploadCompanyId] = useState('unassigned');
  const queryClient = useQueryClient();

  const uploadCompanyOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const emp of employees as Array<EnrichedEmployee>) {
      if (emp.companyId && emp.company && !seen.has(emp.companyId)) seen.set(emp.companyId, emp.company);
    }
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1], 'ar'));
  }, [employees]);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      if (uploadCompanyId !== 'unassigned') formData.append('companyNodeId', uploadCompanyId);
      const res = await authFetch('/api/employees/upload', {
        method: 'POST',
        body: formData,
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        toast.success(body?.message || 'تم استيراد الموظفين');
        setUploadOpen(false);
        // Refresh every surface keyed on the workforce (directory,
        // org tree, home stats) — no full page reload needed.
        invalidateDomains(queryClient, ['employees', 'organization']);
      } else {
        const message = typeof body?.error === 'string'
          ? body.error
          : body?.error?.message || `HTTP ${res.status}`;
        toast.error('فشل استيراد الملف', { description: message });
      }
    } catch (error) {
      toast.error('فشل استيراد الملف', {
        description: error instanceof Error ? error.message : 'تحقق من الملف وحاول مجدداً',
      });
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // Form-only org fields never reach an API payload.
  const stripOrgFormFields = (f: EmployeeFormData): Record<string, unknown> => {
    const { departmentId: _d, teamNodeId: _t, ...profile } = f;
    return profile;
  };

  const handleSave = async () => {
    const profilePayload = stripOrgFormFields(form);
    if (editingEmployee) {
      const currentOrgNodeId = editingEmployee.orgNodeId ?? null;
      const requestedOrgNodeId = pickerOrgNodeId(form);
      if (requestedOrgNodeId !== currentOrgNodeId) {
        // ── ORGANIZATION TRANSFER (§7) ── a department/team change on
        // an existing employee is a transfer: profile save + the
        // privileged move, gated by an explicit confirmation.
        if (!canManageOrg) {
          toast.error('نقل الموظف بين العقد التنظيمية يتم من صفحة الهيكل التنظيمي فقط');
          return;
        }
        setPendingTransfer({
          employee: editingEmployee,
          fromNodeId: currentOrgNodeId,
          toNodeId: requestedOrgNodeId,
          profilePayload,
        });
        return;
      }
      updateEmployee.mutate(
        { id: editingEmployee.id, data: profilePayload },
        {
          onSuccess: () => {
            logUpdate('employees', 'موظف', form.name);
            setEditingEmployee(null);
            setIsAddOpen(false);
            setForm(emptyForm);
          },
          // Phase 5.3 (spec §19): a failed lifecycle update (archive/
          // restore) must never masquerade as success — the old silent
          // no-op made the archive regression invisible in the UI.
          onError: (error: Error) => {
            toast.error('فشل حفظ بيانات الموظف', {
              description: error?.message || 'لم يتم حفظ التغييرات — حاول مرة أخرى',
            });
          },
        }
      );
    } else {
      // Creation accepts the canonical node: the server validates it
      // against the live tree and derives the display department.
      createEmployee.mutate(
        { ...profilePayload, orgNodeId: pickerOrgNodeId(form) },
        {
          onSuccess: () => {
            logCreate('employees', 'موظف', form.name);
            setIsAddOpen(false);
            setForm(emptyForm);
          },
          onError: (error: Error) => {
            toast.error('فشل إنشاء الموظف', {
              description: error?.message || 'لم يتم إنشاء الموظف — حاول مرة أخرى',
            });
          },
        },
      );
    }
  };

  // Confirmed transfer: profile fields first, then the privileged
  // move (membership ledger + audit + manager notifications run
  // server-side inside that route).
  const executeConfirmedTransfer = async () => {
    const t = pendingTransfer;
    if (!t) return;
    setPendingTransfer(null);
    try {
      await updateEmployee.mutateAsync({ id: t.employee.id, data: t.profilePayload });
      await moveEmployeeOrg.mutateAsync({ employeeId: t.employee.id, orgNodeId: t.toNodeId });
      toast.success('تم حفظ البيانات ونقل الموظف تنظيمياً');
      logUpdate('employees', 'موظف', t.employee.name);
      setEditingEmployee(null);
      setIsAddOpen(false);
      setForm(emptyForm);
    } catch (error) {
      toast.error('فشل النقل التنظيمي', {
        description: error instanceof Error ? error.message : 'تم حفظ البيانات الأساسية — أعد المحاولة من صفحة الهيكل التنظيمي',
      });
    }
  };

  // Seed the edit form's org selection once the node list arrives
  // (the dialog can open before the lazy fetch resolves).
  const seededEditIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!editingEmployee || !orgNodesQuery.isSuccess) return;
    if (seededEditIdRef.current === editingEmployee.id) return;
    seededEditIdRef.current = editingEmployee.id;
    const assignment = projectAssignmentForPicker(orgNodes, editingEmployee.orgNodeId);
    setForm((prev) => ({ ...prev, departmentId: assignment.departmentId, teamNodeId: assignment.teamNodeId }));
  }, [editingEmployee, orgNodesQuery.isSuccess, orgNodes]);

  // ── §CODE-UNIQUE-PER-COMPANY (live form guard) ── while typing a
  // code, the form checks the SAME company bucket the server will
  // enforce against: the selected org node's nearest company ancestor
  // (null = unassigned bucket). Same code in ANOTHER company is fine;
  // a same-company conflict blocks the save inline instead of failing
  // at the server with a 409. Skipped until the org tree arrives so
  // buckets are never guessed.
  const orgFormIndex = useMemo(
    () => buildOrgIndex(orgNodes as unknown as OrgNode[]),
    [orgNodes],
  );
  const selectedCompanyNodeId = useMemo(
    () => resolveEmployeeCompanyNodeId(orgFormIndex, { orgNodeId: pickerOrgNodeId(form) }),
    // Intentionally narrowed: picker state change = node change; the
    // memo must not re-run on every unrelated form keystroke.
    [orgFormIndex, form.departmentId, form.teamNodeId],
  );
  const codeDuplicate = useMemo(() => {
    if (orgNodes.length === 0) return null;
    const codeKey = form.code.trim().toLowerCase();
    if (!codeKey) return null;
    for (const emp of employees as Array<Employee & { orgNodeId?: string | null; name: string }>) {
      if (editingEmployee && emp.id === editingEmployee.id) continue;
      if (String(emp.code ?? '').trim().toLowerCase() !== codeKey) continue;
      if (resolveEmployeeCompanyNodeId(orgFormIndex, { orgNodeId: emp.orgNodeId ?? null }) === selectedCompanyNodeId) {
        return emp;
      }
    }
    return null;
  }, [orgNodes, orgFormIndex, selectedCompanyNodeId, form.code, employees, editingEmployee]);

  // §19 — archive/restore straight from the row menu, with the
  // unified ConfirmDialog for the archive step. Uses the SAME
  // updateEmployee mutation as the edit dialog (one lifecycle path).
  const [archivingEmployee, setArchivingEmployee] = useState<Employee | null>(null);
  const openArchiveConfirm = useCallback((emp: Employee, archive: boolean) => {
    if (archive) {
      setArchivingEmployee(emp);
      return;
    }
    updateEmployee.mutate(
      { id: emp.id, data: { status: 'active' } },
      {
        onSuccess: () => toast.success('تم استعادة الموظف من الأرشيف'),
        onError: (error: Error) => toast.error('فشل الاستعادة', { description: error?.message }),
      },
    );
  }, [updateEmployee]);

  const handleDelete = async (id: string) => {
    const empName = employees.find((e: any) => e.id === id)?.name || '';
    setDeleteLoading(true);
    deleteEmployee.mutate(id, {
      onSuccess: () => {
        logDelete('employees', 'موظف', empName);
        setSwipeId(null);
        setDeletingId(null);
      },
      onSettled: () => setDeleteLoading(false),
    });
  };

  const openEdit = useCallback((emp: Employee) => {
    seededEditIdRef.current = null;
    setEditingEmployee(emp);
    setForm({
      ...emptyForm,
      code: emp.code || '',
      name: emp.name,
      position: emp.position || '',
      shiftStart: emp.shiftStart || '',
      shiftEnd: emp.shiftEnd || '',
      hireDate: emp.hireDate || '',
      mobile: emp.mobile || '',
      residence: (emp as any).residence || '',
      status: normalizeEmployeeStatus(emp.status),
      assessmentClassification: normalizeAssessmentClassification(emp.assessmentClassification),
    });
  }, []);

  const filtered = employees.filter(
    (emp: any) =>
      emp.name.toLowerCase().includes(search.toLowerCase()) ||
      (emp.code || '').toLowerCase().includes(search.toLowerCase()) ||
      (emp.department || '').toLowerCase().includes(search.toLowerCase()) ||
      (emp.company || '').toLowerCase().includes(search.toLowerCase()) ||
      (emp.position || '').toLowerCase().includes(search.toLowerCase()) ||
      (emp.residence || '').toLowerCase().includes(search.toLowerCase()) ||
      (emp.mobile || '').toLowerCase().includes(search.toLowerCase())
  ).filter((emp: any) =>
    statusFilter === 'all' || normalizeEmployeeStatus(emp.status) === statusFilter
  );

  // ── §EMPLOYEES-DIRECTORY grouping ── the filtered list becomes
  // company buckets → department bands. Collapse state is local UI
  // (not persisted): the directory is a browsing surface, and the
  // search auto-expands everything it touches.
  const companyGroups = useMemo(
    () => buildCompanyGroups(filtered as Employee[]),
    [filtered],
  );
  const [collapsedCompanies, setCollapsedCompanies] = useState<Record<string, boolean>>({});
  const [collapsedDepartments, setCollapsedDepartments] = useState<Record<string, boolean>>({});
  const isCompanyExpanded = useCallback((key: string) => !collapsedCompanies[key], [collapsedCompanies]);
  const toggleCompanyExpanded = useCallback((key: string) => {
    setCollapsedCompanies((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);
  const isDeptExpanded = useCallback(
    (companyKey: string, deptKey: string) => !collapsedDepartments[`${companyKey}::${deptKey}`],
    [collapsedDepartments],
  );
  const toggleDeptExpanded = useCallback((companyKey: string, deptKey: string) => {
    const composite = `${companyKey}::${deptKey}`;
    setCollapsedDepartments((prev) => ({ ...prev, [composite]: !prev[composite] }));
  }, []);
function expandAllSections() {
    setCollapsedCompanies({});
    setCollapsedDepartments({});
  }

  function collapseAllSections() {
    const companies = new Map<string, boolean>();
    const departments = new Map<string, boolean>();
    for (const g of companyGroups) {
      companies.set(g.key, true);
      for (const dep of g.departments) departments.set(`${g.key}::${dep.key}`, true);
    }
    setCollapsedCompanies(Object.fromEntries(companies));
    setCollapsedDepartments(Object.fromEntries(departments));
  }
  const setSearchAndExpand = useCallback((v: string) => {
    setSearch(v);
    if (v.trim()) expandAllSections();
  }, [expandAllSections]);

  // Touch handlers for swipe-to-delete (RTL: swipe left means swipe right visually)
  const handleTouchStart = useCallback((e: React.TouchEvent, id: string) => {
    touchStartX.current = e.touches[0].clientX;
    touchCurrentX.current = e.touches[0].clientX;
    setSwipeId(null);
  }, []);

  const handleTouchMove = useCallback((e: React.TouchEvent, id: string) => {
    if (touchStartX.current === null) return;
    touchCurrentX.current = e.touches[0].clientX;
    const diff = touchStartX.current - touchCurrentX.current;
    if (diff < -60) {
      setSwipeId(id);
    } else {
      setSwipeId(null);
    }
  }, []);

  const handleTouchEnd = useCallback(() => {
    touchStartX.current = null;
    touchCurrentX.current = null;
  }, []);

  const updateForm = useCallback((field: keyof EmployeeFormData, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  }, []);

  const isSaving = createEmployee.isPending || updateEmployee.isPending;

  // ── §EMPLOYEES-DIRECTORY shared row context ── one memoized object
  // threaded through every company card; stable identities keep the
  // section components from re-rendering on unrelated state changes.
  const shared = useMemo<EmployeeDirectoryShared>(() => ({
    highlightId,
    highlightRowRef,
    swipeId,
    canOpenEmployee360,
    canUpdate,
    canDelete,
    canSeeMobile: canSeeField('employees', 'mobile'),
    onOpen360: openEmployee360,
    onEdit: openEdit,
    onDelete: setDeletingId,
    onArchive: openArchiveConfirm,
    onSwipeStart: handleTouchStart,
    onSwipeMove: handleTouchMove,
    onSwipeEnd: handleTouchEnd,
  }), [highlightId, swipeId, canOpenEmployee360, canUpdate, canDelete, openEdit, openArchiveConfirm, handleTouchStart, handleTouchMove, handleTouchEnd]);

  const renderFormDialog = (title: string, open: boolean, onOpenChange: (v: boolean) => void) => (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="backdrop-blur-xl bg-slate-900 border-slate-700 max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-white">{title}</DialogTitle>
          <DialogDescription className="text-slate-400"><T>أدخل بيانات الموظف</T></DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label className="text-slate-300"><T>كود الموظف</T></Label>
            <Input
              value={form.code}
              onChange={(e) => updateForm('code', e.target.value)}
              className={cn(
                'bg-slate-800 border-slate-600 text-white',
                codeDuplicate && 'border-amber-500/60 focus-visible:ring-amber-500/40',
              )}
              placeholder="EMP-001"
              dir="ltr"
            />
            {/* §CODE-UNIQUE-PER-COMPANY — live same-company conflict:
                another company may hold this code freely. */}
            {codeDuplicate && (
              <p className="text-[11px] text-amber-400 flex items-center gap-1.5">
                <AlertTriangle className="size-3 shrink-0" />
                <span>
                  <T>هذا الكود مستخدم داخل نفس الشركة — الموظف:</T>{' '}
                  <span className="font-semibold">{codeDuplicate.name}</span>
                </span>
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label className="text-slate-300"><T>الاسم</T></Label>
            <Input
              value={form.name}
              onChange={(e) => updateForm('name', e.target.value)}
              className="bg-slate-800 border-slate-600 text-white"
              required
            />
          </div>
          <OrgAssignmentPicker
            nodes={orgNodes}
            departmentId={form.departmentId}
            teamNodeId={form.teamNodeId}
            onDepartmentChange={(departmentId, teamNodeId) =>
              setForm((prev) => ({ ...prev, departmentId, teamNodeId }))
            }
            onTeamChange={(teamNodeId) => setForm((prev) => ({ ...prev, teamNodeId }))}
            disabled={!!editingEmployee && !canManageOrg}
          />
          {editingEmployee && (
            <div className="sm:col-span-2 space-y-1">
              <p className="text-[10px] text-slate-500">
                <T>الإسناد الحالي:</T>{' '}
                <span className="text-slate-300">
                  {editingEmployee.orgNodeId
                    ? (buildNodePathLabel(orgNodes, editingEmployee.orgNodeId) || 'عقدة تنظيمية')
                    : 'بدون إسناد تنظيمي'}
                </span>
              </p>
              {(() => {
                const requested = pickerOrgNodeId(form);
                const changed = requested !== (editingEmployee.orgNodeId ?? null);
                if (!changed) return null;
                if (canManageOrg) {
                  return (
                    <p className="text-[11px] text-amber-400 flex items-center gap-1.5">
                      <ArrowRightLeft className="size-3 shrink-0" />
                      <T>تغيير الإسناد = نقل تنظيمي — سيُطلب التأكيد عند الحفظ</T>
                    </p>
                  );
                }
                return (
                  <p className="text-[10px] text-slate-500">
                    <T>للعرض فقط — نقل الموظف بين العقد يتم من صفحة الهيكل التنظيمي</T>
                  </p>
                );
              })()}
            </div>
          )}
          <div className="space-y-2">
            <Label className="text-slate-300"><T>الوظيفة</T></Label>
            <Input
              value={form.position}
              onChange={(e) => updateForm('position', e.target.value)}
              className="bg-slate-800 border-slate-600 text-white"
            />
          </div>
          <div className="space-y-2">
            <Label className="text-slate-300"><T>بداية الدوام</T></Label>
            <Input
              value={form.shiftStart}
              onChange={(e) => updateForm('shiftStart', e.target.value)}
              className="bg-slate-800 border-slate-600 text-white"
              placeholder="08:00"
              dir="ltr"
            />
          </div>
          <div className="space-y-2">
            <Label className="text-slate-300"><T>نهاية الدوام</T></Label>
            <Input
              value={form.shiftEnd}
              onChange={(e) => updateForm('shiftEnd', e.target.value)}
              className="bg-slate-800 border-slate-600 text-white"
              placeholder="17:00"
              dir="ltr"
            />
          </div>
          <div className="space-y-2">
            <Label className="text-slate-300"><T>تاريخ التعيين</T></Label>
            <Input
              value={form.hireDate}
              onChange={(e) => updateForm('hireDate', e.target.value)}
              className="bg-slate-800 border-slate-600 text-white"
              placeholder="DD/MM/YYYY"
              dir="ltr"
            />
          </div>
          <div className="space-y-2">
            <Label className="text-slate-300"><T>رقم الموبايل</T></Label>
            <Input
              value={form.mobile}
              onChange={(e) => updateForm('mobile', e.target.value)}
              className="bg-slate-800 border-slate-600 text-white"
              placeholder="01XXXXXXXXX"
              dir="ltr"
            />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label className="text-slate-300"><T>مكان الإقامة</T></Label>
            <Input
              value={form.residence}
              onChange={(e) => updateForm('residence', e.target.value)}
              className="bg-slate-800 border-slate-600 text-white"
              placeholder={translateUIText('المدينة / المنطقة — قابلة للبحث', locale)}
            />
          </div>
          {editingEmployee && (
            <div className="space-y-2">
              <Label className="text-slate-300"><T>حالة الموظف</T></Label>
              {/* M0.6-A lifecycle: deactivation preserves the employee and all history */}
              <Select value={form.status} onValueChange={(v) => updateForm('status', v)}>
                <SelectTrigger className="bg-slate-800 border-slate-600 text-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {EMPLOYEE_STATUSES.map((s) => (
                    <SelectItem key={s} value={s} className="text-white">
                      {EMPLOYEE_STATUS_LABELS_AR[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-2">
            <Label className="text-slate-300"><T>تصنيف التقييم</T></Label>
            {/* Explicit eligibility — a person classified "not subject"
                is outside the assessment population (never a zero score).
                Existing employees default to subject; never inferred. */}
            <Select
              value={form.assessmentClassification}
              onValueChange={(v) => updateForm('assessmentClassification', v)}
            >
              <SelectTrigger className="bg-slate-800 border-slate-600 text-white">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ASSESSMENT_CLASSIFICATIONS.map((c) => (
                  <SelectItem key={c} value={c} className="text-white">
                    {ASSESSMENT_CLASSIFICATION_LABELS_AR[c]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-[10px] text-slate-500 leading-relaxed">
              <T>يحدد ظهور الموظف في تقارير التقييم العادية — لا يُستنتج من المسمى الوظيفي أو النشاط</T>
            </p>
          </div>
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              onOpenChange(false);
              setForm(emptyForm);
              setEditingEmployee(null);
            }}
            className="border-slate-600 text-slate-300"
          >
            <T>إلغاء</T>
          </Button>
          <Button
            onClick={handleSave}
            disabled={isSaving || !form.name || !!codeDuplicate}
            className="bg-linear-to-r from-brand-600 to-brand-700 hover:from-brand-700 hover:to-brand-800 text-white h-9 px-5 shadow-lg shadow-brand-500/20 transition-all"
          >
            {isSaving ? (
              <><Loader2 className="size-4 animate-spin" /><T> جاري الحفظ...</T></>
            ) : 'حفظ'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return (
    <div className="space-y-6">
      {/* Header (§25/§26 — sticky, primary action always accessible) */}
      <PageHeaderBar
        icon={<Users className="size-5" />}
        iconClassName="bg-brand-500/15 border-brand-500/30 text-brand-400"
        title={translateUIText('إدارة الموظفين', locale)}
        description={`${filtered.length} من ${employees.length} موظف`}
        primaryAction={canCreate ? {
          label: 'إضافة موظف',
          onClick: () => {
            setForm(emptyForm);
            setEditingEmployee(null);
            setIsAddOpen(true);
          },
        } : undefined}
        actions={canUpload ? (
          <>
            <Popover open={uploadOpen} onOpenChange={setUploadOpen}>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  disabled={uploading}
                  className="border-slate-600 text-slate-300 hover:bg-slate-700"
                >
                  {uploading ? (
                    <><Loader2 className="size-4 animate-spin" /><T> جاري الرفع...</T></>
                  ) : (
                    <>
                      <Upload className="size-4" />
                      <T>رفع Excel</T>
                    </>
                  )}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-72 bg-slate-900 border-slate-700" align="end">
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <Label className="text-slate-300"><T>الشركة المستهدفة</T></Label>
                    <Select value={uploadCompanyId} onValueChange={setUploadCompanyId}>
                      <SelectTrigger className="bg-slate-800 border-slate-600 text-white w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="unassigned" className="text-white">
                          <T>— بدون شركة —</T>
                        </SelectItem>
                        {uploadCompanyOptions.map(([id, name]) => (
                          <SelectItem key={id} value={id} className="text-white">{name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-[10px] text-slate-500 leading-relaxed">
                      <T>الكود يُطابَق داخل هذه الشركة فقط. يُسند القسم تلقائياً من عمود "القسم" في الملف عند تطابق الاسم.</T>
                    </p>
                  </div>
                  <Button
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploading}
                    className="w-full bg-linear-to-r from-brand-600 to-brand-700 hover:from-brand-700 hover:to-brand-800 text-white h-9"
                  >
                    <FileSpreadsheet className="size-4" />
                    <T>اختيار ملف Excel</T>
                  </Button>
                </div>
              </PopoverContent>
            </Popover>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls"
              onChange={handleUpload}
              className="hidden"
            />
          </>
        ) : undefined}
      />

      {/* Search + M0.6-A lifecycle filter + directory expand controls */}
      <div className="flex items-center gap-3 flex-wrap">
        <div className="relative max-w-md flex-1 min-w-[240px]">
        <Search className="absolute right-3 top-1/2 -translate-y-1/2 size-4 text-slate-400" />
        <Input
          placeholder={translateUIText('بحث بالاسم، الكود، القسم، الوظيفة، أو الموبايل...', locale)}
          value={search}
          onChange={(e) => setSearchAndExpand(e.target.value)}
          className="bg-slate-800 border-slate-600 text-white pr-10 placeholder:text-slate-500"
        />
        {search && (
          <button
            onClick={() => setSearchAndExpand('')}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-300"
          >
            <X className="size-4" />
          </button>
        )}
        </div>
        <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as 'all' | EmployeeStatus)}>
          <SelectTrigger className="bg-slate-800/70 border-slate-700/70 text-white w-32 h-10 text-sm">
            <SelectValue placeholder={translateUIText('الحالة', locale)} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all" className="text-white"><T>كل الحالات</T></SelectItem>
            {EMPLOYEE_STATUSES.map((s) => (
              <SelectItem key={s} value={s} className="text-white">
                {EMPLOYEE_STATUS_LABELS_AR[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {companyGroups.length > 0 && (
          <div className="flex items-center gap-1.5 ms-auto">
            <Button
              variant="outline"
              size="sm"
              onClick={collapseAllSections}
              className="border-slate-700/60 text-slate-400 hover:text-slate-200 hover:bg-slate-800 h-9 px-3"
            >
              <ChevronsDownUp className="size-4" />
              <span className="hidden sm:inline"><T>طي الكل</T></span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={expandAllSections}
              className="border-slate-700/60 text-slate-400 hover:text-slate-200 hover:bg-slate-800 h-9 px-3"
            >
              <ChevronsUpDown className="size-4" />
              <span className="hidden sm:inline"><T>توسيع الكل</T></span>
            </Button>
          </div>
        )}
      </div>

      {/* Loading */}
      {isLoading ? (
        <div className="space-y-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-32 rounded-2xl bg-slate-800 animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <Card className="border-slate-700/50 bg-slate-800/50">
          <CardContent className="flex flex-col items-center justify-center py-16">
            <FileSpreadsheet className="size-12 text-slate-600 mb-4" />
            <p className="text-slate-400 text-lg font-medium"><T>لا يوجد موظفون</T></p>
            <p className="text-slate-500 text-sm mt-1">
              {search ? 'لم يتم العثور على نتائج' : 'ابدأ بإضافة موظفين جدد'}
            </p>
          </CardContent>
        </Card>
      ) : (
        /* §EMPLOYEES-DIRECTORY — one company card (its own table
           groups) per company; the unassigned bucket renders last as
           "بدون شركة". Nothing mixes across companies. */
        <div className="space-y-5">
          {companyGroups.map((group) => (
            <CompanySection
              key={group.key}
              group={group}
              shared={shared}
              expanded={isCompanyExpanded(group.key)}
              onToggle={() => toggleCompanyExpanded(group.key)}
              isDeptExpanded={(deptKey) => isDeptExpanded(group.key, deptKey)}
              onToggleDept={(deptKey) => toggleDeptExpanded(group.key, deptKey)}
            />
          ))}
        </div>
      )}

      {/* Add Dialog */}
      {renderFormDialog('إضافة موظف جديد', isAddOpen, setIsAddOpen)}

      {/* Edit Dialog */}
      {renderFormDialog(
        `تعديل بيانات ${editingEmployee?.name}`,
        !!editingEmployee,
        (v) => {
          if (!v) setEditingEmployee(null);
        }
      )}

      {/* §19 Archive Confirm Dialog — non-destructive (history kept) */}
      <ConfirmDialog
        open={!!archivingEmployee}
        onOpenChange={(o) => { if (!o) setArchivingEmployee(null); }}
        title={translateUIText('أرشفة الموظف', locale)}
        description={translateUIText('سيصبح الموظف مؤرشفاً: لن يظهر في القوائم النشطة، ويبقى سجله التاريخي كاملاً قابلاً للاستعادة والتدقيق.', locale)}
        itemName={archivingEmployee?.name}
        confirmLabel={translateUIText('أرشفة', locale)}
        destructive={false}
        loading={updateEmployee.isPending}
        onConfirm={() => {
          if (!archivingEmployee) return;
          const emp = archivingEmployee;
          setArchivingEmployee(null);
          updateEmployee.mutate(
            { id: emp.id, data: { status: 'archived' } },
            {
              onSuccess: () => toast.success('تم أرشفة الموظف'),
              onError: (error: Error) => toast.error('فشل أرشفة الموظف', { description: error?.message }),
            },
          );
        }}
      />

      {/* ── Organization transfer confirm (edit dialog, §7/§13) ──
              An already-assigned employee is NEVER moved silently:
              the explicit confirmation names both nodes before the
              privileged move route runs. */}
      <ConfirmDialog
        open={!!pendingTransfer}
        onOpenChange={(o) => { if (!o) setPendingTransfer(null); }}
        title={translateUIText('تأكيد النقل التنظيمي', locale)}
        description={`سيُنقل الموظف من "${
          pendingTransfer?.fromNodeId
            ? (buildNodePathLabel(orgNodes, pendingTransfer.fromNodeId) || 'عقدة تنظيمية')
            : 'بدون إسناد'
        }" إلى "${
          pendingTransfer?.toNodeId
            ? (buildNodePathLabel(orgNodes, pendingTransfer.toNodeId) || 'عقدة تنظيمية')
            : 'بدون إسناد'
        }". نطاق بياناته يتحدث تلقائياً، ولا يمس النقل أي سجل تاريخي.`}
        itemName={pendingTransfer?.employee.name}
        confirmLabel={translateUIText('تأكيد النقل', locale)}
        loading={updateEmployee.isPending || moveEmployeeOrg.isPending}
        onConfirm={() => void executeConfirmedTransfer()}
      />

      {/* Delete Confirm Dialog — unified ConfirmDialog (§4) */}
      <ConfirmDialog
        open={!!deletingId || !!swipeId}
        onOpenChange={(open) => { if (!open) { setDeletingId(null); setSwipeId(null); } }}
        description={translateUIText('هل أنت متأكد من حذف هذا الموظف؟ لا يمكن التراجع عن هذا الإجراء.', locale)}
        itemName={(() => { const id = deletingId || swipeId; return id ? employees.find((e: { id: string; name?: string }) => e.id === id)?.name : undefined; })()}
        loading={deleteLoading}
        onConfirm={async () => { const id = deletingId || swipeId; if (id) await handleDelete(id); }}
      />
    </div>
  );
}
