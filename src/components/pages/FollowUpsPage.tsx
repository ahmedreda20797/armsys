'use client';

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { isOverdueFollowUp, isDueToday } from '@/lib/metrics/followUpMetrics';
import FollowUpsReportWorkspace from '@/components/shared/reports/FollowUpsReportWorkspace';
import { motion, AnimatePresence } from 'framer-motion';
import { useAuth } from '@/contexts/AuthContext';
import { usePermissions } from '@/hooks/usePermissions';
import { usePageState } from '@/hooks/use-page-state';
import { useMasterDataVocabulary } from '@/hooks/use-master-data';
import { useRecordHighlight } from '@/hooks/use-record-highlight';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { ScrollArea } from '@/components/ui/scroll-area';
import { EmployeeLink } from '@/components/shared/EmployeeLink';
import { PageHeaderBar } from '@/components/shared/PageHeaderBar';
import { DataPaginationBar, type PageSizeOption } from '@/components/shared/DataPaginationBar';
import { usePaginationState } from '@/hooks/use-pagination-state';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { EmployeeSearchInput } from '@/components/shared/EmployeeSearchInput';
import { UserSearchInput } from '@/components/shared/UserSearchInput';
import { CAPALinkBadge } from '@/components/shared/CAPALinkBadge';
import { DataFreshnessIndicator } from '@/components/shared/DataFreshnessIndicator';
import { SmartActionMenu, type SmartAction } from '@/components/shared/SmartActionMenu';
import type { OverflowMenuItem } from '@/components/shared/OverflowMenu';
import { InlineFormPanel } from '@/components/shared/InlineFormPanel';
// §EVIDENCE-ITEMS — unified evidence collection + read-only view
import { EvidenceCollectionInput, EvidenceItemsView } from '@/components/shared/evidence';
import { isCompleteEvidenceItem, normalizeEvidenceItems } from '@/lib/evidence-items';
import type { EvidenceItem } from '@/types';
import { CAPAInlineForm, type CapaInlineFormState } from '@/components/shared/inline-forms';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
  DialogFooter, DialogDescription,
} from '@/components/ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { BarChart3,
  Plus, Pencil, Search, X, Trash2, CalendarDays, Users,
  CheckCircle2, AlertTriangle, Clock, ClipboardList, UserCheck,
  ArrowUpCircle, ArrowDownCircle, ShieldAlert, Ban, Bell,
  ChevronDown, ChevronUp, ChevronLeft, ChevronRight, Filter, Eye, FileText,
  TrendingUp, AlertOctagon, LayoutList, Table2,
  ExternalLink, Share2,
} from 'lucide-react';
import { openShareDialog } from '@/components/sharing/share-dialog-store';
import type { FollowUp, Employee } from '@/types';
import { useLanguage } from '@/lib/i18n/language-context';
import { T } from '@/lib/i18n/T';
import { translateUIText } from '@/lib/i18n/ui-text';
import { formatInteger } from '@/lib/i18n/format';
import type { Locale } from '@/lib/i18n/dictionary';

interface SystemUser { id: string; name: string; email?: string; role?: string; }
import { logCreate, logUpdate, logDelete } from '@/lib/activity-logger';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-fetch';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useFollowUpsList, useEmployees, useDashboardUsers } from '@/hooks/use-queries';
// §UNIFIED-NOTIFICATIONS-FINAL (Improvement 3) — cross-month deep links.
import {
  planFollowUpsLocateAdoption,
  type FollowUpsLocateResponse,
} from '@/lib/followups-locate';
import { invalidateDomain } from '@/lib/cache/invalidation';
import { useAppStore } from '@/lib/store';
import { addDays, todayDayKey, currentMonthKey } from '@/lib/date-utils';
import { resolveFollowUpsMonth, followUpMonthOptions } from '@/lib/followups-period';
import { isValidMonthKey } from '@/lib/month-utils';
import { formatMonthLabelAr } from '@/lib/month-label';

// ═══════════════════════════════════════════════════
//  Animation Variants
// ═══════════════════════════════════════════════════

const containerVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { staggerChildren: 0.04 } },
} as const;

const itemVariants = {
  hidden: { opacity: 0, y: 12 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.3, ease: 'easeOut' as const } },
} as const;

// ═══════════════════════════════════════════════════
//  Constants & Helpers
// ═══════════════════════════════════════════════════

const TYPE_OPTIONS = [
  { value: 'quality', label: 'مشكلة جودة' },
  { value: 'attendance', label: 'مشكلة حضور' },
  { value: 'behavior', label: 'مشكلة سلوك' },
  { value: 'productivity', label: 'مشكلة أداء' },
  { value: 'training', label: 'تدريب' },
  { value: 'coaching', label: 'توجيه / Couching' },
  { value: 'complaint', label: 'شكوى عميل' },
  { value: 'positive', label: 'ملاحظة إيجابية' },
  { value: 'improvement', label: 'فرصة تحسين' },
  { value: 'other', label: 'أخرى' },
];

/** §MASTER-DATA — the historical static labels are the vocabulary FALLBACK;
 *  the DB list (Settings → Master Data) is the source of truth once loaded. */
const TYPE_FALLBACK: Record<string, string> = Object.fromEntries(
  TYPE_OPTIONS.map((t) => [t.value, t.label]),
);

const PRIORITY_OPTIONS = [
  { value: 'low', label: 'منخفض' },
  { value: 'medium', label: 'متوسط' },
  { value: 'high', label: 'عالي' },
  { value: 'critical', label: 'حرج' },
];

const STATUS_OPTIONS = [
  { value: 'open', label: 'مفتوح' },
  { value: 'under_review', label: 'قيد المراجعة' },
  { value: 'under_follow_up', label: 'قيد المتابعة' },
  { value: 'resolved', label: 'تم الحل' },
  { value: 'closed', label: 'مغلق' },
  { value: 'cancelled', label: 'ملغي' },
];

const ROOT_CAUSE_OPTIONS = [
  'نقص تدريب', 'ضغط عمل', 'إهمال', 'مشكلة نظام', 'مشكلة تواصل', 'أخرى',
];

const ACTION_OPTIONS = [
  'تحذير شفهي', 'جلسة توجيه', 'إعادة تدريب', 'تصحيح عملية',
  'مراقبة', 'تحذير كتابي', 'خصم', 'لا يتطلب إجراء',
];

const SCORE_MAP: Record<string, number> = { low: 1, medium: 3, high: 5, critical: 10 };

/** §P1-FIX — server pagination metadata. Always present, and the page
 *  fields are always numbers: numeric sizes are capped at 50; the
 *  'all' sentinel is resolved server-side to its documented safety cap
 *  (§PAGINATION-ALL) and echoed as the effective meta.pageSize. */
interface FollowUpsPageMeta {
  month: string | null;
  count: number;
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  stats?: {
    total: number;
    open: number;
    underFollow: number;
    resolved: number;
    highPriority: number;
    monitoredEmployees: number;
  };
}

// §PAGINATION-ALL — the page-size options, Travel's [25, 50, 100] plus
// the 'all' sentinel (resolved server-side to a hard safety cap).
const FOLLOW_UPS_PAGE_SIZE_OPTIONS: PageSizeOption[] = [25, 50, 100, 'all'];

/** §I18N-BOUNDARY — enum-label maps are locale-aware [ar, en] tuples;
 *  the value picked by `locale` at the render site. Unknown codes
 *  (the map fallbacks) always render RAW — never fed through T. */
function pickLabel(labels: [string, string], locale: Locale): string {
  return locale === 'en' ? labels[1] : labels[0];
}

function getTypeBadge(type: string, locale: Locale, resolveLabel?: (value: string) => string) {
  const map: Record<string, { label: [string, string]; color: string }> = {
    quality: { label: ['جودة', 'Quality'], color: 'bg-amber-500/15 text-amber-400 border-amber-500/30' },
    behavior: { label: ['سلوك', 'Behavior'], color: 'bg-brand-500/15 text-brand-400 border-brand-500/30' },
    attendance: { label: ['حضور', 'Present'], color: 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30' },
    productivity: { label: ['أداء', 'Performance'], color: 'bg-brand-500/15 text-brand-400 border-brand-500/30' },
    training: { label: ['تدريب', 'Training'], color: 'bg-blue-500/15 text-blue-400 border-blue-500/30' },
    coaching: { label: ['توجيه', 'Coaching'], color: 'bg-teal-500/15 text-teal-400 border-teal-500/30' },
    complaint: { label: ['شكوى عميل', 'Customer complaint'], color: 'bg-rose-500/15 text-rose-400 border-rose-500/30' },
    positive: { label: ['إيجابية', 'Positive'], color: 'bg-green-500/15 text-green-400 border-green-500/30' },
    improvement: { label: ['تحسين', 'Improvement'], color: 'bg-brand-500/15 text-brand-400 border-brand-500/30' },
    other: { label: ['أخرى', 'Other'], color: 'bg-slate-500/15 text-slate-400 border-slate-500/30' },
  };
  const hit = map[type];
  return hit
    ? { label: pickLabel(hit.label, locale), color: hit.color }
    : { label: (resolveLabel ? resolveLabel(type) : type) || type, color: 'bg-slate-500/15 text-slate-400 border-slate-500/30' };
}

function getPriorityBadge(priority: string, locale: Locale) {
  const map: Record<string, { label: [string, string]; color: string }> = {
    low: { label: ['منخفض', 'Low'], color: 'bg-green-500/15 text-green-400 border-green-500/30' },
    medium: { label: ['متوسط', 'Medium'], color: 'bg-yellow-500/15 text-yellow-400 border-yellow-500/30' },
    high: { label: ['عالي', 'High'], color: 'bg-orange-500/15 text-orange-400 border-orange-500/30' },
    critical: { label: ['حرج', 'Critical'], color: 'bg-red-500/15 text-red-400 border-red-500/30' },
  };
  const hit = map[priority];
  return hit
    ? { label: pickLabel(hit.label, locale), color: hit.color }
    : { label: priority, color: 'bg-slate-500/15 text-slate-400 border-slate-500/30' };
}

function getPriorityDot(priority: string) {
  const map: Record<string, string> = {
    low: 'bg-green-400',
    medium: 'bg-yellow-400',
    high: 'bg-orange-400',
    critical: 'bg-red-500',
  };
  return map[priority] || 'bg-slate-400';
}

function getStatusBadge(status: string, locale: Locale) {
  const map: Record<string, { label: [string, string]; color: string }> = {
    open: { label: ['مفتوح', 'Open'], color: 'bg-blue-500/15 text-blue-400 border-blue-500/30' },
    under_review: { label: ['قيد المراجعة', 'Under review'], color: 'bg-brand-500/15 text-brand-400 border-brand-500/30' },
    under_follow_up: { label: ['قيد المتابعة', 'In follow-up'], color: 'bg-yellow-500/15 text-yellow-400 border-yellow-500/30' },
    resolved: { label: ['تم الحل', 'Resolved'], color: 'bg-brand-500/15 text-brand-400 border-brand-500/30' },
    closed: { label: ['مغلق', 'Closed'], color: 'bg-slate-500/15 text-slate-400 border-slate-500/30' },
    cancelled: { label: ['ملغي', 'Cancelled'], color: 'bg-slate-600/15 text-slate-500 border-slate-600/30' },
  };
  const hit = map[status];
  return hit
    ? { label: pickLabel(hit.label, locale), color: hit.color }
    : { label: status, color: 'bg-slate-500/15 text-slate-400 border-slate-500/30' };
}

function getStatusIcon(status: string) {
  switch (status) {
    case 'open': return Clock;
    case 'under_review': return Eye;
    case 'under_follow_up': return Clock;
    case 'resolved': return CheckCircle2;
    case 'closed': return CheckCircle2;
    case 'cancelled': return Ban;
    default: return Clock;
  }
}

function getStatusColor(status: string) {
  const map: Record<string, string> = {
    open: 'border-blue-500/30',
    under_review: 'border-brand-500/30',
    under_follow_up: 'border-yellow-500/30',
    resolved: 'border-brand-500/30',
    closed: 'border-slate-600/30',
    cancelled: 'border-slate-700/30',
  };
  return map[status] || 'border-slate-700/40';
}

// ══════════════════════════════════════════════════════════════
//  Date helpers — shared implementations from lib/date-utils
//  (addDays + todayDayKey) so the page dialog and the inline
//  Home quick-action form can never drift apart.
// ══════════════════════════════════════════════════════════════

const getTodayStr = todayDayKey;

function getRiskLevel(score: number, locale: Locale): { label: string; color: string } {
  if (score >= 26) return { label: pickLabel(['مرتفع', 'High'], locale), color: 'text-red-400 bg-red-500/15 border-red-500/30' };
  if (score >= 11) return { label: pickLabel(['متوسط', 'Medium'], locale), color: 'text-yellow-400 bg-yellow-500/15 border-yellow-500/30' };
  return { label: pickLabel(['منخفض', 'Low'], locale), color: 'text-green-400 bg-green-500/15 border-green-500/30' };
}

// ══════════════════════════════════════════════════════════════
//  risk-v2 (docs/RISK-METHODOLOGY.md §11) — the canonical assessment
//  carried beside the legacy follow-up-domain score. A non-assessed
//  status names itself; it is never read as a level.
// ══════════════════════════════════════════════════════════════

type RiskV2Employee = { status: string; classification: string | null; index: number | null };
type RiskV2Envelope = {
  available: boolean;
  frame: { from: string; to: string } | null;
  summary: {
    employees: number;
    byClassification: Record<string, number>;
    notAssessed: number;
    pendingVerification: number;
  } | null;
  employees: Record<string, RiskV2Employee>;
} | null;

const V2_CLASS_LABELS: Record<string, [string, string]> = {
  critical: ['حرج', 'Critical'],
  high: ['مرتفع', 'High'],
  medium: ['متوسط', 'Medium'],
  low: ['منخفض', 'Low'],
};
const V2_CLASS_COLORS: Record<string, string> = {
  critical: 'text-red-400 bg-red-500/15 border-red-500/30',
  high: 'text-orange-400 bg-orange-500/15 border-orange-500/30',
  medium: 'text-yellow-400 bg-yellow-500/15 border-yellow-500/30',
  low: 'text-green-400 bg-green-500/15 border-green-500/30',
};
const V2_STATUS_LABELS: Record<string, [string, string]> = {
  PENDING_VERIFICATION: ['بانتظار التحقق', 'Pending verification'],
  NO_IDENTIFIED_RISK: ['لا خطر مُحدد', 'No identified risk'],
  INSUFFICIENT_DATA: ['بيانات غير كافية', 'Insufficient data'],
};

function getV2EmployeeBadge(v2: RiskV2Employee | null | undefined, locale: Locale): { label: string; color: string } | null {
  if (!v2) return null;
  if (v2.status === 'ASSESSED' && v2.classification && V2_CLASS_LABELS[v2.classification]) {
    return { label: V2_CLASS_LABELS[v2.classification][locale === 'ar' ? 0 : 1], color: V2_CLASS_COLORS[v2.classification] };
  }
  const status = V2_STATUS_LABELS[v2.status];
  return status ? { label: status[locale === 'ar' ? 0 : 1], color: 'text-slate-400 bg-slate-500/10 border-slate-500/30' } : null;
}

// ═══════════════════════════════════════════════════
//  Empty Form State
// ═══════════════════════════════════════════════════

const emptyForm = {
  employeeId: '',
  date: '',
  followUpType: 'quality',
  subject: '',
  detailedDescription: '',
  positiveNotes: '',
  negativeNotes: '',
  rootCause: '',
  actionTaken: '',
  department: '',
  position: '',
  priorityLevel: 'medium',
  responsiblePerson: '',
  nextFollowUpDate: '',
  followUpRequired: true,
  status: 'open',
  attachments: [] as string[],
  evidenceItems: [] as EvidenceItem[],
};

// ═══════════════════════════════════════════════════
//  Component
// ═══════════════════════════════════════════════════

export default function FollowUpsPage() {
  const { user } = useAuth();
  const { locale } = useLanguage();
  const { isAdmin, canView, canCreate, canUpdate, canDelete } = usePermissions('followUps');
  // §12 GLOBAL INLINE FORM STANDARD — creating a CAPA from a follow-up
  // opens the shared inline CAPA form HERE (no navigation). Gated by
  // the CAPA page's own create permission, not followUps'.
  const { canCreate: canCreateCapa } = usePermissions('capa');
  // §MASTER-DATA — the follow-up TYPE vocabulary is DB-driven
  // (Settings → Master Data) with the static list as fallback.
  const typeVocabulary = useMasterDataVocabulary('followUpTypes', TYPE_FALLBACK);
  const resolveTypeLabel = useCallback((v: string) => typeVocabulary.label(v), [typeVocabulary]);
  const isManagerOrAdmin = isAdmin || user?.role === 'admin' || user?.role === 'manager';

  // ═══ DATA STATE (cache-backed, §4) — records come from the canonical
  //  client data cache: first visit fetches, return visits restore the
  //  last snapshot instantly and revalidate in the background (§9/§28).
  //  PAGE STATE (filters/view) above stays in usePageState — untouched.
  const queryClient = useQueryClient();
  // Phase 6.3 (§8): filter/view context persists per user (session-scoped).
  // collapsedEmployees (§25 container state) persists as an array so a
  // returning user finds the same groups collapsed.
  // §17 EXACT DEEP-LINKING — summary cards seed these filters at
  // mount (navParams win over persisted state for THIS mount, like
  // the EmployeesPage status seed). Keys: overdue / status / priority
  // / type / dueToday — e.g. "22 متابعة متأخرة" → exactly those 22.
  const navSeed = useAppStore((s) => s.navParams);
  // §PERF-FOLLOWUPS — a deep navigation may carry an EXPLICIT period
  // (navParams.month = "YYYY-MM", e.g. a report linking September).
  // With no explicit period the default is the CURRENT CALENDAR MONTH
  // (local semantics). Either way the seed wins over restored state
  // for this mount, exactly like the status/priority/type seeds.
  const hasMonthSeed = isValidMonthKey(navSeed.month);
  const hasNavSeed = hasMonthSeed
    || Boolean(navSeed.overdue || navSeed.status || navSeed.priority || navSeed.type || navSeed.dueToday);
  const [followUpsView, setFollowUpsView, resetFollowUpsView] = usePageState<{
    search: string;
    statusFilter: string;
    typeFilter: string;
    priorityFilter: string;
    deptFilter: string;
    /** §PERF-FOLLOWUPS — the selected period "YYYY-MM" (server query
     *  identity). Defaults to the current month; an explicit deep-link
     *  period always wins. */
    month: string;
    startDate: string;
    endDate: string;
    overdueOnly?: boolean;
    /** §NOTIFICATIONS-DEEPLINK / Home due-today card — filter by the
     *  canonical isDueToday predicate (nextFollowUpDate = today). */
    dueTodayOnly?: boolean;
    viewMode: 'table' | 'cards';
    collapsedEmployees: string[];
  }>({
    page: 'followUps',
    slot: 'filters',
    version: 1,
    skipRestore: hasNavSeed,
    initial: () => {
      const todayKey = new Date().toISOString().split('T')[0];
      return {
        search: '',
        statusFilter: typeof navSeed.status === 'string' && navSeed.status ? navSeed.status : 'all',
        typeFilter: typeof navSeed.type === 'string' && navSeed.type ? navSeed.type : 'all',
        priorityFilter: typeof navSeed.priority === 'string' && navSeed.priority ? navSeed.priority : 'all',
        deptFilter: 'all',
        // §PERF-FOLLOWUPS — explicit deep-link period, else the current
        // month (resolveFollowUpsMonth: local calendar semantics).
        month: resolveFollowUpsMonth(navSeed.month),
        startDate: '',
        endDate: '',
        // §DEEP-LINK — dueToday filters the DUE dimension
        // (nextFollowUpDate via isDueToday), never the record's own
        // `date` field — the two are different date dimensions.
        dueTodayOnly: navSeed.dueToday === '1',
        overdueOnly: navSeed.overdue === '1',
        viewMode: 'table',
        collapsedEmployees: [],
      };
    },
    validate: (raw) =>
      raw && typeof raw === 'object' && !Array.isArray(raw)
        && typeof (raw as { viewMode?: unknown }).viewMode === 'string'
        ? // §PERF-FOLLOWUPS — state persisted before the period existed
          // has no `month`: fill it with the current month instead of
          // rejecting the whole snapshot (old filter state survives).
          { ...raw, month: isValidMonthKey((raw as { month?: unknown }).month) ? (raw as { month: string }).month : currentMonthKey() }
        : null,
  });
  const search = followUpsView.search;
  const setSearch = (v: string) => setFollowUpsView((s) => ({ ...s, search: v }));
  const statusFilter = followUpsView.statusFilter;
  const setStatusFilter = (v: string) => setFollowUpsView((s) => ({ ...s, statusFilter: v }));
  const typeFilter = followUpsView.typeFilter;
  const setTypeFilter = (v: string) => setFollowUpsView((s) => ({ ...s, typeFilter: v }));
  const priorityFilter = followUpsView.priorityFilter;
  const setPriorityFilter = (v: string) => setFollowUpsView((s) => ({ ...s, priorityFilter: v }));
  const deptFilter = followUpsView.deptFilter;
  const setDeptFilter = (v: string) => setFollowUpsView((s) => ({ ...s, deptFilter: v }));
  // §PERF-FOLLOWUPS — the effective period; every change flows into
  // the request AND the query identity below.
  const month = followUpsView.month || currentMonthKey();
  const setMonth = (v: string) => setFollowUpsView((s) => ({ ...s, month: v }));
  const startDate = followUpsView.startDate;
  const setStartDate = (v: string) => setFollowUpsView((s) => ({ ...s, startDate: v }));
  const endDate = followUpsView.endDate;
  const setEndDate = (v: string) => setFollowUpsView((s) => ({ ...s, endDate: v }));
  const overdueOnly = followUpsView.overdueOnly === true;
  const setOverdueOnly = (v: boolean) => setFollowUpsView((s) => ({ ...s, overdueOnly: v }));
  const dueTodayOnly = followUpsView.dueTodayOnly === true;
  const setDueTodayOnly = (v: boolean) => setFollowUpsView((s) => ({ ...s, dueTodayOnly: v }));

  // ═══ DATA (§PERF-FOLLOWUPS) — the period-bounded request. The period
  //  (selected month, or an explicit date range) is part of the query
  //  identity, so periods never overwrite each other's cached snapshot
  //  and the server returns ONLY the selected period's records.
  // §PAGINATION-ALL — page + page-size state through the SHARED hook
  // (size change always resets to page 1; filter changes reset below
  // via the existing filterKey guard, which calls setPage(1)).
  const { page, pageSize: pageSizeChoice, setPage, setPageSize } = usePaginationState({ defaultPageSize: 50 });

  // §P1-FIX — search is now a SERVER filter, so it must not fire one
  // request per keystroke: the value sent to the server trails the
  // input by 300 ms (the input itself stays instant — it is the
  // persisted page state).
  const [debouncedSearch, setDebouncedSearch] = useState(search);
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  // §P1-FIX — reset to page 1 when ANY server-side filter changes (the
  // "adjust state during render" pattern — no effect, no extra render).
  const filterKey = [
    month ?? '', startDate ?? '', endDate ?? '',
    statusFilter, typeFilter, priorityFilter, deptFilter,
    overdueOnly ? 'o' : '', dueTodayOnly ? 'd' : '', debouncedSearch,
  ].join('|');
  const [prevFilterKey, setPrevFilterKey] = useState(filterKey);
  if (filterKey !== prevFilterKey) {
    setPrevFilterKey(filterKey);
    setPage(1);
  }

  // The MAIN list query. Its identity is (period, page, filters) ONLY —
  // it never carries the deep-link highlight, so clearing a highlight
  // intent can never change its key and bounce the list to page 1.
  const serverFilters = useMemo(() => ({
    status: statusFilter,
    type: typeFilter,
    priority: priorityFilter,
    department: deptFilter,
    q: debouncedSearch,
    overdue: overdueOnly,
    dueToday: dueTodayOnly,
  }), [statusFilter, typeFilter, priorityFilter, deptFilter, debouncedSearch, overdueOnly, dueTodayOnly]);

  const followUpsQuery = useFollowUpsList(
    month,
    (startDate || endDate) ? { start: startDate, end: endDate } : null,
    canView,
    page,
    pageSizeChoice,
    serverFilters,
  );
  const employeesQuery = useEmployees(canView);
  // §P1-FIX — the page needs ONLY id/name/role (responsible-person
  // picker + name lookups). The 'full' variant required controlPanel:view
  // (403 for non-admins on every load) and shipped emails + permissions.
  const systemUsersQuery = useDashboardUsers('basic', canView);
  const followUps = followUpsQuery.data?.followUps ?? [];

  // ═══ §DEEP-LINK under server-side pagination ═══
  // A deep-linked record may live on ANY page. The list query above is
  // highlight-free, so a separate one-shot LOCATE query runs only when a
  // highlight is active, the current page has settled, and the target is
  // NOT on it. The server answers with the page that contains the record
  // (same filters, same order); the page number is then adopted and the
  // normal list query loads that page. A target on page 1 (the common
  // case) costs nothing extra; a missing/out-of-scope target moves nothing.
  const navHighlightId = useAppStore((s) => s.highlightId);
  const highlightMissing = canView
    && !!navHighlightId
    && followUpsQuery.data !== undefined
    && !followUpsQuery.isFetching
    && !followUps.some((item) => item.id === navHighlightId);
  const locateFilters = useMemo(
    () => ({ ...serverFilters, highlight: navHighlightId ?? '' }),
    [serverFilters, navHighlightId],
  );
  const locateQuery = useFollowUpsList(
    month,
    (startDate || endDate) ? { start: startDate, end: endDate } : null,
    highlightMissing,
    1,
    pageSizeChoice,
    locateFilters,
  );
  const located = locateQuery.data;
  if (navHighlightId && located && !locateQuery.isFetching) {
    const found = located.followUps.some((item) => item.id === navHighlightId);
    const locatedPage = located.meta?.page;
    if (found && typeof locatedPage === 'number' && locatedPage !== page) setPage(locatedPage);
  }

  // ═══ §UNIFIED-NOTIFICATIONS-FINAL (Improvement 3) — CROSS-MONTH
  //     deep links. The locate query above searches the SELECTED
  //     period; a record linked from Home / the notification center /
  //     search may live in ANOTHER month, where it can never be found
  //     (lookup is period-bounded — the 50-record contract). When the
  //     locate query settles WITHOUT the record, ONE period-resolve
  //     request asks /api/follow-ups/locate for the record's month and
  //     its filter-relevant fields; the pure planner
  //     (planFollowUpsLocateAdoption) then adopts that month and clears
  //     ONLY what would exclude the record — the active filters that
  //     fail it (the same field comparisons and canonical predicates
  //     the server applies) and a custom date range that does not hold
  //     it (a range overrides the month in the list request). The page
  //     state change re-runs the normal flow — the containing-page
  //     adoption above then lands on the right page and the shared
  //     highlight hook reveals the record.
  //
  //     ONE attempt per highlight intent. The guard is STATE, not a
  //     ref: React may discard an interrupted render, and a ref write
  //     would outlive it while the state update is dropped — the single
  //     attempt would be silently consumed. State is transactional
  //     with the render. The guard resets when the intent clears, so
  //     the same record can be deep-linked again later. No navigation
  //     loops; an unknown / out-of-scope / unusable-date answer gives
  //     up quietly (the highlight hook's bounded timeout clears it).
  const [locateAttemptedFor, setLocateAttemptedFor] = useState<string | null>(null);
  if (locateAttemptedFor !== null && !navHighlightId) setLocateAttemptedFor(null);
  const locateSettledWithoutRecord = Boolean(
    navHighlightId && located && !locateQuery.isFetching
    && !located.followUps.some((item) => item.id === navHighlightId),
  );
  const monthLocateReady = canView
    && locateSettledWithoutRecord
    && locateAttemptedFor !== navHighlightId;
  const monthLocateQuery = useQuery({
    queryKey: ['followUps-locate', navHighlightId],
    queryFn: () => apiFetch<FollowUpsLocateResponse>(
      `/api/follow-ups/locate?id=${encodeURIComponent(navHighlightId!)}`,
    ),
    enabled: monthLocateReady,
    staleTime: 0,
    retry: 1,
  });
  const monthLocate = monthLocateQuery.data;
  if (monthLocateReady && monthLocate) {
    // One adoption per navigation intent (the same render-adjust
    // pattern as the page adoption above; both updates batch).
    setLocateAttemptedFor(navHighlightId);
    const plan = planFollowUpsLocateAdoption(monthLocate, month, {
      status: statusFilter,
      type: typeFilter,
      priority: priorityFilter,
      department: deptFilter,
      q: debouncedSearch,
      overdue: overdueOnly,
      dueToday: dueTodayOnly,
    }, (startDate || endDate) ? { start: startDate, end: endDate } : null);
    if (plan.adoptMonth || plan.clearRange || Object.values(plan.clear).some(Boolean)) {
      setFollowUpsView((s) => ({
        ...s,
        month: plan.adoptMonth ?? s.month,
        // A custom range overrides the month in the list request — it is
        // cleared exactly when it does not hold the record.
        startDate: plan.clearRange ? '' : s.startDate,
        endDate: plan.clearRange ? '' : s.endDate,
        statusFilter: plan.clear.status ? 'all' : s.statusFilter,
        typeFilter: plan.clear.type ? 'all' : s.typeFilter,
        priorityFilter: plan.clear.priority ? 'all' : s.priorityFilter,
        deptFilter: plan.clear.department ? 'all' : s.deptFilter,
        overdueOnly: plan.clear.overdue ? false : s.overdueOnly,
        dueTodayOnly: plan.clear.dueToday ? false : s.dueTodayOnly,
      }));
      if (plan.clear.q) setSearch('');
      // Page resets to 1 through the filterKey adjust above; the
      // located month's containing page is adopted by the locate
      // query once it re-runs with the new period token.
    }
    // Nothing to adopt (unknown / out-of-scope / unusable date) → the
    // shared highlight hook expires the intent after its bounded
    // timeout (the pre-existing quiet give-up).
  }

  // §5.2 — server pagination metadata (always present since the fix).
  const meta = followUpsQuery.data?.meta;
  const employeeRiskScores = followUpsQuery.data?.employeeRiskScores ?? {};
  // risk-v2 (§11) — the canonical assessment beside the legacy scores.
  const riskAssessmentV2 = (followUpsQuery.data?.riskAssessment ?? null) as RiskV2Envelope;
  // §UNIFIED-NOTIFICATIONS-CLEANUP — the cross-month overdue/due-today
  // payload no longer travels with the list response (its only reader,
  // the page-level alert bar, is removed). The centralized surfaces
  // remain: Home's work queue + TODAY strip (/api/home/stats) and the
  // global notification center.
  const employees = employeesQuery.data ?? [];
  const systemUsers = systemUsersQuery.data ?? [];
  // Full-page skeleton ONLY when there is no snapshot to show (§11).
  const loading = canView && (followUpsQuery.isLoading || employeesQuery.isLoading);
  // Background revalidation on an existing snapshot → subtle state only.
  const revalidating = canView && (followUpsQuery.isFetching || employeesQuery.isFetching) && !loading;
  // Blocking error ONLY when there is no snapshot to show (§33) —
  // a failed background revalidation keeps the last valid data.
  const error = canView && followUpsQuery.isError && !followUpsQuery.data
    ? 'تعذّر تحميل المتابعات'
    : null;
  const viewMode = followUpsView.viewMode;
  const setViewMode = (v: 'table' | 'cards') => setFollowUpsView((s) => ({ ...s, viewMode: v }));
  const collapsedEmployees = useMemo(
    () => new Set(followUpsView.collapsedEmployees),
    [followUpsView.collapsedEmployees],
  );
  const setCollapsedEmployees = (valueOrUpdater: Set<string> | ((prev: Set<string>) => Set<string>)) =>
    setFollowUpsView((s) => {
      const prev = new Set(s.collapsedEmployees);
      const next = typeof valueOrUpdater === 'function' ? valueOrUpdater(prev) : valueOrUpdater;
      return { ...s, collapsedEmployees: [...next] };
    });

  // Deep-link highlight (Phase 5.2 §35) from Evidence Preview navigation.
  useRecordHighlight();

  // §24 — the follow-ups REPORT (deterministic analytics) lives in a
  // dialog on this page; it runs through the SAME unified reporting
  // architecture (registry + runner + ReportView) as every report.
  const [reportOpen, setReportOpen] = useState(false);
  // §REPORT-WORKSPACE (Reports UX redesign) — the three follow-ups
  // report modes render inside ONE dedicated workspace component
  // (large dialog, per-mode presentations, print lifecycle ownership).
  // reportMode lives INSIDE the workspace (persisted per user), so
  // reopening after a print lands back on the same mode + filters.

  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<FollowUp | null>(null);
  const [viewingItem, setViewingItem] = useState<FollowUp | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [form, setForm] = useState(emptyForm);
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [showEmployeeDropdown, setShowEmployeeDropdown] = useState(false);
  const employeeDropdownRef = useRef<HTMLDivElement>(null);

  // Collapsed employee cards — Phase 6.3: persisted via followUpsView
  // (the setter below adapts the existing function-updater call sites).
  const toggleCollapse = (employeeId: string) => {
    setCollapsedEmployees((prev) => {
      const next = new Set(prev);
      if (next.has(employeeId)) next.delete(employeeId);
      else next.add(employeeId);
      return next;
    });
  };

  // Phase 5.3 (spec §27): a deep-linked follow-up must be reachable in
  // the CARDS view too — auto-expand the employee group that owns the
  // highlighted record once data is loaded (the shared highlight hook
  // handles locate/scroll/highlight in both views).
  const highlightId = useAppStore((s) => s.highlightId);
  useEffect(() => {
    if (!highlightId || loading) return;
    const target = followUps.find((item) => item.id === highlightId);
    const ownerId = target?.employeeId;
    if (!ownerId) return;
    // Deferred one frame (react-hooks/set-state-in-effect): expand is a
    // one-shot reaction to the deep-link, not a render-phase adjustment.
    const raf = requestAnimationFrame(() => {
      setCollapsedEmployees((prev) => {
        if (!prev.has(ownerId)) return prev;
        const next = new Set(prev);
        next.delete(ownerId);
        return next;
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [highlightId, loading, followUps]);

  const todayStr = getTodayStr();

  // ═══ Departments ═══
  const departmentList = useMemo(() => {
    const depts = new Set<string>();
    for (const e of employees) if (e.department) depts.add(e.department);
    return Array.from(depts).sort((a, b) => a.localeCompare(b, 'ar'));
  }, [employees]);

  // ═══ Period selector options (§PERF-FOLLOWUPS) — next month + the
  //  last 12 months, the shared generateMonthOptions window. Labels are
  //  locale-aware: "أكتوبر 2026" / "October 2026" (the EN form routes
  //  through the UI translation boundary — month names are UI-owned).
  const monthOptions = useMemo(() => followUpMonthOptions(), []);
  const monthOptionLabel = useCallback(
    (m: string) => translateUIText(formatMonthLabelAr(m), locale),
    [locale],
  );

  // ═══ Manual refresh / mutation-triggered revalidation (§26).
  //  invalidateDomain marks the affected cache entries stale and
  //  refetches what is mounted — the current snapshot stays visible
  //  while the fresh data arrives (no blank reload).
  const refreshData = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['followUps'] });
  }, [queryClient]);

  // ═══ Employee lookup Maps — O(1) per record instead of find() scans
  //  inside per-record loops (the old filtered loop did N×M on every
  //  search keystroke over the full dataset). ═══
  const employeeById = useMemo(() => {
    const map = new Map<string, Employee>();
    for (const e of employees) if (e?.id) map.set(e.id, e);
    return map;
  }, [employees]);
  const employeeNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const e of employees) if (e?.id) map.set(e.id, e.name);
    return map;
  }, [employees]);

  // ═══ Filtered Data — §P1-FIX: the SERVER applies every filter
  //  (status/type/priority/department/search/overdue/dueToday) BEFORE
  //  pagination AND owns the deterministic order (date desc, createdAt
  //  desc — so page boundaries match the displayed order). The slice
  //  arrives ready to render. ═══
  const filtered = followUps;

  // ═══ Group by Employee ═══
  const groupedByEmployee = useMemo(() => {
    const map = new Map<string, { employee: Employee | null; followUps: FollowUp[]; riskScore: number; v2: RiskV2Employee | null }>();
    for (const item of filtered) {
      if (!map.has(item.employeeId)) {
        const emp = employeeById.get(item.employeeId) || null;
        map.set(item.employeeId, {
          employee: emp,
          followUps: [],
          riskScore: employeeRiskScores[item.employeeId] || 0,
          v2: riskAssessmentV2?.employees?.[item.employeeId] ?? null,
        });
      }
      map.get(item.employeeId)!.followUps.push(item);
    }
    return Array.from(map.values()).sort((a, b) => {
      const nameA = a.employee?.name || a.followUps[0]?.employeeName || '';
      const nameB = b.employee?.name || b.followUps[0]?.employeeName || '';
      return nameA.localeCompare(nameB, 'ar');
    });
  }, [filtered, employees, employeeRiskScores, riskAssessmentV2]);

  // ═══ Stats — §P1-FIX: the server computes them over the FULL filtered
  //  population (meta.stats), not the 50-record slice. Client fallback
  //  only for a legacy-shaped response. ═══
  const serverStats = meta?.stats as
    | { total: number; open: number; underFollow: number; resolved: number; highPriority: number; monitoredEmployees: number }
    | undefined;
  const totalCount = serverStats?.total ?? filtered.length;
  const openCount = serverStats?.open ?? filtered.filter(f => f.status === 'open').length;
  const underFollowCount = serverStats?.underFollow ?? filtered.filter(f => f.status === 'under_follow_up' || f.status === 'under_review').length;
  const resolvedCount = serverStats?.resolved ?? filtered.filter(f => f.status === 'resolved' || f.status === 'closed').length;
  const highPriorityCount = serverStats?.highPriority ?? filtered.filter(f => f.priorityLevel === 'high' || f.priorityLevel === 'critical').length;
  const monitoredEmployees = serverStats?.monitoredEmployees
    ?? new Set(filtered.filter(f => f.status === 'open' || f.status === 'under_follow_up').map(f => f.employeeId)).size;

  // ═══ Employee Search for Form ═══
  const filteredEmployees = useMemo(() => {
    if (!employeeSearch) return employees;
    return employees.filter((e: any) => e.name.toLowerCase().includes(employeeSearch.toLowerCase()));
  }, [employees, employeeSearch]);


  // Close dropdowns
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (employeeDropdownRef.current && !employeeDropdownRef.current.contains(e.target as Node)) {
        setShowEmployeeDropdown(false);
      }

    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // ═══ Row Actions (§6) — ONE ⋮ menu per row, shared by the table and
  //     card views so both can never drift. View is always available;
  //     Edit/Delete stay permission-gated exactly as the old icons were.
  const rowActionsFor = (item: FollowUp): OverflowMenuItem[] => [
    {
      key: 'view',
      label: translateUIText('عرض التفاصيل', locale),
      icon: <Eye className="size-3.5" />,
      onSelect: () => setViewingItem(item),
    },
    // §SHARING — available to every viewer (a share is a reference).
    {
      key: 'share',
      label: translateUIText('مشاركة', locale),
      icon: <Share2 className="size-3.5" />,
      onSelect: () => openShareDialog({ entity: 'followUps', id: item.id }, item.subject || null),
    },
    ...(canUpdate
      ? [{
          key: 'edit',
          label: translateUIText('تعديل', locale),
          icon: <Pencil className="size-3.5" />,
          separatorBefore: true,
          onSelect: () => openEdit(item),
        }]
      : []),
    ...(canDelete
      ? [{
          key: 'delete',
          label: translateUIText('حذف', locale),
          icon: <Trash2 className="size-3.5" />,
          destructive: true,
          separatorBefore: true,
          onSelect: () => setDeletingId(item.id),
        }]
      : []),
  ];

  // ═══ Form Handlers ═══
  const openCreate = () => {
    setEditingItem(null);
    setForm({ ...emptyForm, date: todayStr });
    setEmployeeSearch('');
    setIsDialogOpen(true);
  };

  const openEdit = (item: FollowUp) => {
    setEditingItem(item);
    const empName = employeeNameById.get(item.employeeId) || '';
    setForm(formFromFollowUp(item));
    setEmployeeSearch(empName);
    setIsDialogOpen(true);
  };

  // The shared edit-form builder (openEdit + the details dialog's
  // edit/ CAPA actions all route through it).
  const formFromFollowUp = (item: FollowUp) => {
    const empName = employeeNameById.get(item.employeeId) || '';
    return {
      employeeId: item.employeeId,
      date: item.date,
      followUpType: item.followUpType,
      subject: item.subject || '',
      detailedDescription: item.detailedDescription || '',
      positiveNotes: item.positiveNotes || '',
      negativeNotes: item.negativeNotes || '',
      rootCause: item.rootCause || '',
      actionTaken: item.actionTaken || '',
      department: item.department || '',
      position: item.position || '',
      priorityLevel: item.priorityLevel,
      responsiblePerson: item.responsiblePerson || '',
      nextFollowUpDate: item.nextFollowUpDate || '',
      followUpRequired: item.followUpRequired !== false,
      status: item.status,
      attachments: item.attachments || [],
      // §EVIDENCE-ITEMS — legacy evidence + attachments normalize into
      // canonical items through the read adapter (verbatim).
      evidenceItems: normalizeEvidenceItems(item, 'followup'),
    };
  };

  // §12 GLOBAL INLINE FORM STANDARD: route a follow-up into the CAPA
  // create flow WITHOUT leaving this page — the shared inline CAPA
  // form opens below the alerts, prefilled from the follow-up
  // (previously this navigated to the CAPA page via navParams).
  const [capaPrefill, setCapaPrefill] = useState<Partial<CapaInlineFormState> | null>(null);
  const openCapaFromFollowUp = (item: FollowUp) => {
    setCapaPrefill({
      source: 'followUp',
      title: item.subject || resolveTypeLabel(item.followUpType) || '',
      department: item.department || '',
      priority: item.priorityLevel === 'critical' ? 'critical' : item.priorityLevel === 'high' ? 'high' : 'medium',
      employeeId: item.employeeId || '',
      problemDescription: item.detailedDescription || item.subject || '',
      relatedFollowUpId: item.id,
    });
    requestAnimationFrame(() => {
      document.getElementById('followups-inline-capa')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const handleDateChange = (date: string) => {
    setForm((p) => ({
      ...p,
      date,
      nextFollowUpDate: addDays(date, 7),
    }));
  };

  const handleSave = async () => {
    if (!form.employeeId || !form.date || !form.followUpType || !form.subject) {
      toast.error(translateUIText('الرجاء ملء الحقول المطلوبة (الموظف، التاريخ، النوع، الموضوع)', locale));
      return;
    }
    // §20 — per-item evidence validation before any network work.
    if (form.evidenceItems.some((it) => !isCompleteEvidenceItem(it))) {
      toast.error(translateUIText('أكمل بيانات الأدلة غير المكتملة أو أزلها قبل الحفظ', locale));
      return;
    }
    setSaving(true);
    try {
      const payload: Record<string, any> = {
        employeeId: form.employeeId,
        date: form.date,
        followUpType: form.followUpType,
        subject: form.subject,
        detailedDescription: form.detailedDescription || '',
        positiveNotes: form.positiveNotes || '',
        negativeNotes: form.negativeNotes || '',
        rootCause: form.rootCause || '',
        actionTaken: form.actionTaken || '',
        department: form.department || '',
        position: form.position || '',
        priorityLevel: form.priorityLevel,
        responsiblePerson: form.responsiblePerson || '',
        nextFollowUpDate: form.nextFollowUpDate || addDays(form.date, 7),
        followUpRequired: form.followUpRequired,
        status: isManagerOrAdmin || editingItem ? form.status : 'open',
        evidenceItems: form.evidenceItems,
      };

      if (editingItem) {
        await apiFetch(`/api/follow-ups/${editingItem.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        const empName = employeeNameById.get(form.employeeId) || editingItem.employeeName || '';
        logUpdate('followUps', 'متابعة يومية', `${empName} - ${form.subject}`);
        toast.success(translateUIText('تم تحديث المتابعة بنجاح', locale));
        // Targeted invalidation: follow-up surfaces + Home metric for
        // THIS employee's 360 — nothing else refetches (§18).
        await invalidateDomain(queryClient, 'followUps', { employeeId: form.employeeId });
        setIsDialogOpen(false);
        setEditingItem(null);
      } else {
        await apiFetch('/api/follow-ups', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        const empName = employees.find((e: any) => e.id === form.employeeId)?.name || '';
        logCreate('followUps', 'متابعة يومية', `${empName} - ${form.subject}`);
        toast.success(translateUIText('تم إضافة المتابعة بنجاح', locale));
        await invalidateDomain(queryClient, 'followUps', { employeeId: form.employeeId });
        setIsDialogOpen(false);
        setEditingItem(null);
      }
    } catch {
      toast.error(translateUIText('حدث خطأ أثناء الحفظ', locale));
    } finally {
      setSaving(false);
    }
  };

  const [deleteLoading, setDeleteLoading] = useState(false);
  const handleDelete = async (id: string) => {
    setDeleteLoading(true);
    try {
      const item = followUps.find(f => f.id === id);
      await apiFetch(`/api/follow-ups/${id}`, { method: 'DELETE' });
      const empName = item?.employeeName || employeeNameById.get(item?.employeeId ?? '') || '';
      logDelete('followUps', 'متابعة يومية', `${empName} - ${item?.subject || ''}`);
      toast.success(translateUIText('تم حذف المتابعة', locale));
      // The list refetches through the cache invalidation below —
      // the previous manual local removal is no longer needed.
      await invalidateDomain(queryClient, 'followUps', { employeeId: item?.employeeId });
      setDeletingId(null);
    } catch {
      toast.error(translateUIText('حدث خطأ أثناء الحذف', locale));
    } finally {
      setDeleteLoading(false);
    }
  };

  const clearFilters = () => {
    setSearch('');
    setStatusFilter('all');
    setTypeFilter('all');
    setPriorityFilter('all');
    setDeptFilter('all');
    setStartDate('');
    setEndDate('');
    setOverdueOnly(false);
    setDueTodayOnly(false);
  };

  const hasActiveFilters = search || statusFilter !== 'all' || typeFilter !== 'all' || priorityFilter !== 'all' || deptFilter !== 'all' || startDate || endDate || overdueOnly || dueTodayOnly;

  // ═══ Permission Guard ═══
  if (!canView) {
    return (
      <div className="flex flex-col items-center justify-center py-20">
        <div className="size-16 rounded-full bg-slate-800 flex items-center justify-center mb-4">
          <ShieldAlert className="size-8 text-slate-500" />
        </div>
        <p className="text-slate-400 text-sm font-medium"><T>غير مصرح بالوصول</T></p>
        <p className="text-slate-600 text-xs mt-1"><T>ليس لديك صلاحية لعرض هذه الصفحة</T></p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* ═══ Header (§25/§26 — sticky) ═══ */}
      <PageHeaderBar
        icon={<ClipboardList className="size-5" />}
        iconClassName="bg-cyan-500/15 border-cyan-500/30 text-cyan-400"
        title={translateUIText('مركز المتابعة والملاحظات', locale)}
        description={<T>إدارة وتتبع جميع ملاحظات الأداء والسلوك</T>}
        primaryAction={canCreate ? { label: translateUIText('إضافة متابعة', locale), onClick: openCreate } : undefined}
        actions={
          <div className="flex rounded-lg border border-slate-700/50 overflow-hidden shrink-0">
            <button
              onClick={() => setViewMode('table')}
              className={`p-2 transition-colors ${viewMode === 'table' ? 'bg-cyan-500/15 text-cyan-400' : 'text-slate-500 hover:text-slate-300'}`}
              aria-label={translateUIText('عرض جدول', locale)}
            >
              <Table2 className="size-4" />
            </button>
            <button
              onClick={() => setViewMode('cards')}
              className={`p-2 transition-colors ${viewMode === 'cards' ? 'bg-cyan-500/15 text-cyan-400' : 'text-slate-500 hover:text-slate-300'}`}
              aria-label={translateUIText('عرض بطاقات', locale)}
            >
              <LayoutList className="size-4" />
            </button>
          </div>
        }
      />

      {/* ═══ §UNIFIED-NOTIFICATIONS-CLEANUP — the page-level "متابعات
          تحتاج انتباه" alert bar was REMOVED here (it duplicated the
          centralized surfaces and forced the list API to serialize the
          full cross-month attention population on every request).
          Overdue/due-today access now flows through the existing
          centralized experience only: Home's work queue + TODAY strip
          (deep-links into this page's overdue/due-today chips), the
          global notification center, and this page's own filter chips.
          Layout spacing is owned by the parent `space-y-5` — no
          placeholder was left behind. ═══ */}

      {/* Subtle background-revalidation state — the snapshot above
          stays visible; this never blocks the UI (§10/§32). */}
      <DataFreshnessIndicator revalidating={revalidating} />

      {/* ━━━ §12 INLINE CAPA FORM — opens here (prefilled from the
          triggering follow-up) instead of navigating to the CAPA page;
          the shared InlineFormPanel keeps the header/close standard. ━━━ */}
      <AnimatePresence>
        {canCreateCapa && capaPrefill && (
          <InlineFormPanel
            id="followups-inline-capa"
            tone="violet"
            icon={<ShieldAlert className="size-3.5 text-brand-400" />}
            title={translateUIText('إنشاء CAPA من متابعة', locale)}
            onClose={() => setCapaPrefill(null)}
          >
            <CAPAInlineForm
              key={JSON.stringify(capaPrefill)}
              onClose={() => setCapaPrefill(null)}
              onCreated={() => {
                setCapaPrefill(null);
                void refreshData();
              }}
              employees={employees}
              systemUsers={systemUsers}
              defaultValues={capaPrefill}
            />
          </InlineFormPanel>
        )}
      </AnimatePresence>

      {/* ═══ Stats Cards ═══ */}
      <motion.div
        initial={{ opacity: 0, y: 5 }}
        animate={{ opacity: 1, y: 0 }}
        className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5"
      >
        <div className="rounded-lg border border-cyan-500/25 bg-cyan-500/8 px-3.5 py-2.5">
          <p className="text-slate-500 text-[11px] mb-0.5"><T>إجمالي المتابعات</T></p>
          <p className="text-cyan-400 font-bold text-lg leading-tight">{formatInteger(totalCount, locale)}</p>
        </div>
        <div className="rounded-lg border border-blue-500/25 bg-blue-500/8 px-3.5 py-2.5">
          <p className="text-slate-500 text-[11px] mb-0.5"><T>حالات مفتوحة</T></p>
          <p className="text-blue-400 font-bold text-lg leading-tight">{formatInteger(openCount, locale)}</p>
        </div>
        <div className="rounded-lg border border-brand-500/25 bg-brand-500/8 px-3.5 py-2.5">
          <p className="text-slate-500 text-[11px] mb-0.5"><T>قيد المتابعة</T></p>
          <p className="text-brand-400 font-bold text-lg leading-tight">{formatInteger(underFollowCount, locale)}</p>
        </div>
        <div className="rounded-lg border border-brand-500/30 bg-emerald-500/8 px-3.5 py-2.5">
          <p className="text-slate-500 text-[11px] mb-0.5"><T>حالات محلولة</T></p>
          <p className="text-brand-400 font-bold text-lg leading-tight">{formatInteger(resolvedCount, locale)}</p>
        </div>
        <div className="rounded-lg border border-orange-500/25 bg-orange-500/8 px-3.5 py-2.5">
          <p className="text-slate-500 text-[11px] mb-0.5"><T>أولوية عالية / حرجة</T></p>
          <p className="text-orange-400 font-bold text-lg leading-tight">{formatInteger(highPriorityCount, locale)}</p>
        </div>
        <div className="rounded-lg border border-rose-500/25 bg-rose-500/8 px-3.5 py-2.5">
          <p className="text-slate-500 text-[11px] mb-0.5"><T>موظفين تحت المراقبة</T></p>
          <p className="text-rose-400 font-bold text-lg leading-tight">{formatInteger(monitoredEmployees, locale)}</p>
        </div>
      </motion.div>

      {/* ═══ risk-v2 (§11) — the canonical frame summary beside the v1 stats:
          counts only, never an average of the matrix index. ═══ */}
      {riskAssessmentV2?.available && riskAssessmentV2.summary && (
        <div className="rounded-lg border border-brand-500/25 bg-brand-500/5 px-3.5 py-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
          <span className="text-brand-400 font-medium">
            <T>التصنيف المنهجي للمخاطر</T>
            {riskAssessmentV2.frame && (
              <span className="text-slate-500 font-normal" dir="ltr"> · {riskAssessmentV2.frame.from} → {riskAssessmentV2.frame.to}</span>
            )}
          </span>
          {(['critical', 'high', 'medium', 'low'] as const).map((c) => (
            <span key={c} className={V2_CLASS_COLORS[c].split(' ')[0]}>
              {pickLabel(V2_CLASS_LABELS[c], locale)}: {formatInteger(riskAssessmentV2.summary!.byClassification[c] ?? 0, locale)}
            </span>
          ))}
          <span className="text-slate-400">
            <T>بانتظار التحقق</T>: {formatInteger(riskAssessmentV2.summary.pendingVerification, locale)}
          </span>
          {riskAssessmentV2.summary.notAssessed > 0 && (
            <span className="text-slate-500">
              <T>بدون تقييم مقيَّم</T>: {formatInteger(riskAssessmentV2.summary.notAssessed, locale)}
            </span>
          )}
        </div>
      )}

      {/* ═══ Filters ═══ */}
      <Card className="border-slate-700/40 bg-slate-800/30">
        <CardContent className="p-3">
          <div className="flex flex-wrap gap-2">
            {/* §PERF-FOLLOWUPS — PERIOD: the selected month IS the server
                query identity. Changing it refetches ONLY that month. */}
            <Select value={month} onValueChange={setMonth}>
              <SelectTrigger
                className="bg-slate-800/70 border-sky-500/40 text-white w-44 h-9 text-sm"
                aria-label={translateUIText('الفترة', locale)}
              >
                <CalendarDays className="size-3.5 ml-1.5 text-sky-400" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {monthOptions.map((m) => (
                  <SelectItem key={m} value={m} className="text-white">
                    {translateUIText('الفترة:', locale)} {monthOptionLabel(m)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Search */}
            <div className="relative flex-1 min-w-[180px] max-w-xs">
              <Search className="absolute right-3 top-1/2 -translate-y-1/2 size-4 text-slate-500" />
              <Input
                placeholder={translateUIText('بحث بالاسم أو الموضوع...', locale)}
                value={search}
                onChange={e => setSearch(e.target.value)}
                className="bg-slate-800/70 border-slate-700/70 text-white pr-9 placeholder:text-slate-500 h-9 text-sm"
              />
              {search && (
                <button onClick={() => setSearch('')} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300">
                  <X className="size-3.5" />
                </button>
              )}
            </div>

            {/* Department */}
            <Select value={deptFilter} onValueChange={setDeptFilter}>
              <SelectTrigger className="bg-slate-800/70 border-slate-700/70 text-white w-32 h-9 text-sm">
                <Users className="size-3.5 ml-1.5 text-slate-500" />
                <SelectValue placeholder={translateUIText('القسم', locale)} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="text-white"><T>كل الأقسام</T></SelectItem>
                {departmentList.map(d => (
                  <SelectItem key={d} value={d} className="text-white">{d}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Type */}
            <Select value={typeFilter} onValueChange={setTypeFilter}>
              <SelectTrigger className="bg-slate-800/70 border-slate-700/70 text-white w-32 h-9 text-sm">
                <Filter className="size-3.5 ml-1.5 text-slate-500" />
                <SelectValue placeholder={translateUIText('النوع', locale)} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="text-white"><T>الكل</T></SelectItem>
                {typeVocabulary.allOptions.map(t => (
                  <SelectItem key={t.key} value={t.key} className="text-white"><T>{t.label}</T></SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Priority */}
            <Select value={priorityFilter} onValueChange={setPriorityFilter}>
              <SelectTrigger className="bg-slate-800/70 border-slate-700/70 text-white w-32 h-9 text-sm">
                <AlertTriangle className="size-3.5 ml-1.5 text-slate-500" />
                <SelectValue placeholder={translateUIText('الأولوية', locale)} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="text-white"><T>الكل</T></SelectItem>
                {PRIORITY_OPTIONS.map(p => (
                  <SelectItem key={p.value} value={p.value} className="text-white"><T>{p.label}</T></SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Status */}
            {/* §17 — overdue chip (deep-link target of the dashboard card) */}
            <button
              type="button"
              onClick={() => setOverdueOnly(!overdueOnly)}
              aria-pressed={overdueOnly}
              className={`inline-flex items-center gap-1.5 px-3 h-9 rounded-lg border text-xs font-medium transition-colors ${
                overdueOnly
                  ? 'bg-red-500/15 text-red-300 border-red-500/30'
                  : 'bg-slate-800/50 text-slate-400 border-slate-700/50 hover:text-slate-200'
              }`}
            >
              <AlertTriangle className="size-3.5" />
              <T>متأخرة عن موعدها</T>
            </button>
            {/* §DEEP-LINK — due-today chip (Home "متابعات اليوم" target);
                same canonical predicate as the card. */}
            <button
              type="button"
              onClick={() => setDueTodayOnly(!dueTodayOnly)}
              aria-pressed={dueTodayOnly}
              className={`inline-flex items-center gap-1.5 px-3 h-9 rounded-lg border text-xs font-medium transition-colors ${
                dueTodayOnly
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                  : 'bg-slate-800/50 text-slate-400 border-slate-700/50 hover:text-slate-200'
              }`}
            >
              <CalendarDays className="size-3.5" />
              <T>مستحقة اليوم</T>
            </button>
            {/* §24 — open the deterministic follow-ups report */}
            <Button
              size="sm"
              variant="outline"
              onClick={() => setReportOpen(true)}
              className="border-brand-500/30 text-brand-300 hover:bg-brand-500/10 h-9"
            >
              <BarChart3 className="size-3.5 ml-1" />
              <T>تقرير المتابعات</T>
            </Button>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="bg-slate-800/70 border-slate-700/70 text-white w-36 h-9 text-sm">
                <Clock className="size-3.5 ml-1.5 text-slate-500" />
                <SelectValue placeholder={translateUIText('الحالة', locale)} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="text-white"><T>الكل</T></SelectItem>
                {STATUS_OPTIONS.map(s => (
                  <SelectItem key={s.value} value={s.value} className="text-white"><T>{s.label}</T></SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Date Range */}
            <Input
              type="date"
              value={startDate}
              onChange={e => setStartDate(e.target.value)}
              className="bg-slate-800/70 border-slate-700/70 text-white w-36 h-9 text-sm"
              dir="ltr"
              placeholder={translateUIText('من تاريخ', locale)}
            />
            <Input
              type="date"
              value={endDate}
              onChange={e => setEndDate(e.target.value)}
              className="bg-slate-800/70 border-slate-700/70 text-white w-36 h-9 text-sm"
              dir="ltr"
              placeholder={translateUIText('إلى تاريخ', locale)}
            />

            {hasActiveFilters && (
              <Button variant="ghost" size="sm" onClick={clearFilters} className="text-slate-400 hover:text-white h-9 px-3">
                <X className="size-3.5 ml-1" />
                <T>مسح</T>
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ═══ Loading / Error / Empty / Content ═══ */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map(i => <Skeleton key={i} className="h-48 rounded-lg bg-slate-800/50" />)}
        </div>
      ) : error ? (
        <Card className="border-rose-500/30 bg-rose-500/5">
          <CardContent className="flex flex-col items-center justify-center py-14">
            <div className="size-12 rounded-full bg-rose-500/10 flex items-center justify-center mb-3">
              <AlertTriangle className="size-6 text-rose-400" />
            </div>
            <p className="text-rose-300 text-sm font-medium">{error && <T>{error}</T>}</p>
            <Button variant="outline" size="sm" className="mt-4" onClick={() => void refreshData()}><T>إعادة المحاولة</T></Button>
          </CardContent>
        </Card>
      ) : filtered.length === 0 ? (
        <Card className="border-slate-700/40 bg-slate-800/30">
          <CardContent className="flex flex-col items-center justify-center py-14">
            <div className="size-12 rounded-full bg-slate-800 flex items-center justify-center mb-3">
              <ClipboardList className="size-6 text-slate-600" />
            </div>
            <p className="text-slate-400 text-sm font-medium"><T>لا توجد بيانات</T></p>
            <p className="text-slate-600 text-xs mt-1">
              <T>{hasActiveFilters ? 'لم يتم العثور على نتائج مع الفلاتر المحددة' : 'لم يتم تسجيل أي متابعات بعد'}</T>
            </p>
          </CardContent>
        </Card>
      ) : viewMode === 'table' ? (
        /* ═══ TABLE VIEW ═══ */
        <motion.div variants={containerVariants} initial="hidden" animate="visible">
          <Card className="border-slate-700/40 bg-slate-800/30 overflow-hidden">
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-700/40 bg-slate-800/50">
                      <th className="text-right text-slate-400 text-[11px] font-medium px-3 py-2.5 whitespace-nowrap"><T>التاريخ</T></th>
                      <th className="text-right text-slate-400 text-[11px] font-medium px-3 py-2.5 whitespace-nowrap"><T>الموظف</T></th>
                      <th className="text-right text-slate-400 text-[11px] font-medium px-3 py-2.5 whitespace-nowrap"><T>القسم</T></th>
                      <th className="text-right text-slate-400 text-[11px] font-medium px-3 py-2.5 whitespace-nowrap"><T>النوع</T></th>
                      <th className="text-right text-slate-400 text-[11px] font-medium px-3 py-2.5 whitespace-nowrap"><T>الأولوية</T></th>
                      <th className="text-right text-slate-400 text-[11px] font-medium px-3 py-2.5 whitespace-nowrap"><T>الموضوع</T></th>
                      <th className="text-right text-slate-400 text-[11px] font-medium px-3 py-2.5 whitespace-nowrap"><T>الحالة</T></th>
                      <th className="text-right text-slate-400 text-[11px] font-medium px-3 py-2.5 whitespace-nowrap"><T>بواسطة</T></th>
                      <th className="text-right text-slate-400 text-[11px] font-medium px-3 py-2.5 whitespace-nowrap"><T>المتابعة القادمة</T></th>
                      <th className="text-right text-slate-400 text-[11px] font-medium px-3 py-2.5 whitespace-nowrap"><T>النقاط</T></th>
                      <th className="text-right text-slate-400 text-[11px] font-medium px-3 py-2.5 whitespace-nowrap text-center"><T>إجراءات</T></th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((item) => {
                      const typeBadge = getTypeBadge(item.followUpType, locale, resolveTypeLabel);
                      const priorityBadge = getPriorityBadge(item.priorityLevel, locale);
                      const statusBadge = getStatusBadge(item.status, locale);
                      const StatusIcon = getStatusIcon(item.status);
                      const empName = item.employeeName || employeeNameById.get(item.employeeId) || '—';
                      // §26 — canonical predicates (same as the dashboard cards)
                      const dueToday = isDueToday(item);
                      const overdueRow = isOverdueFollowUp(item);

                      return (
                        <motion.tr
                          key={item.id}
                          data-record-id={item.id}
                          variants={itemVariants}
                          className={`border-b border-slate-700/20 hover:bg-slate-800/50 transition-colors ${dueToday ? 'bg-amber-500/5' : overdueRow ? 'bg-red-500/3' : ''}`}
                        >
                          <td className="px-3 py-2.5 whitespace-nowrap text-slate-400 text-xs" dir="ltr">{item.date}</td>
                          <td className="px-3 py-2.5 whitespace-nowrap text-white text-xs font-medium">{empName}</td>
                          <td className="px-3 py-2.5 whitespace-nowrap text-slate-500 text-xs">{item.department || '—'}</td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium ${typeBadge.color}`}>
                              {typeBadge.label}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <div className={`w-1.5 h-1.5 rounded-full ${getPriorityDot(item.priorityLevel)}`} />
                              <span className={`text-[10px] font-medium ${item.priorityLevel === 'critical' ? 'text-red-400' : item.priorityLevel === 'high' ? 'text-orange-400' : item.priorityLevel === 'medium' ? 'text-yellow-400' : 'text-green-400'}`}>
                                {priorityBadge.label}
                              </span>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-white text-xs max-w-[200px] truncate">{item.subject || '—'}</td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium ${statusBadge.color}`}>
                              <StatusIcon className="size-2.5" />
                              {statusBadge.label}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap text-slate-500 text-xs">{item.createdByName || '—'}</td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {item.nextFollowUpDate ? (
                              <span className={`text-xs ${overdueRow ? 'text-red-400' : dueToday ? 'text-amber-400' : 'text-slate-500'}`} dir="ltr">
                                {item.nextFollowUpDate}
                              </span>
                            ) : <span className="text-slate-600 text-xs">—</span>}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap text-center">
                            <Badge variant="outline" className={`text-[10px] ${item.priorityLevel === 'critical' ? 'bg-red-500/15 text-red-400 border-red-500/30' : 'bg-slate-700/50 text-slate-400 border-slate-600/50'}`}>
                              {formatInteger(item.score ?? SCORE_MAP[item.priorityLevel] ?? 3, locale)}
                            </Badge>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {/* §6 — one ⋮ menu instead of three always-visible
                                icons; same actions, permission-gated. */}
                            <div className="flex items-center justify-center">
                              <SmartActionMenu
                                actions={rowActionsFor(item)}
                                label={`${translateUIText('إجراءات المتابعة —', locale)} ${empName}`}
                              />
                            </div>
                          </td>
                        </motion.tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
          {/* ═══ §PAGINATION-ALL — the unified pagination bar (Travel's
              design, shared component): range + page-size selector incl.
              the server-capped 'all' sentinel + full navigation window.
              Server-authoritative values; loading/disabled states
              handled inside the bar. ═══ */}
          <DataPaginationBar
            page={meta?.page ?? 1}
            totalPages={meta?.totalPages ?? 1}
            total={meta?.total ?? 0}
            pageSize={meta?.pageSize ?? 50}
            pageSizeChoice={pageSizeChoice}
            pageSizeOptions={FOLLOW_UPS_PAGE_SIZE_OPTIONS}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            loading={revalidating}
          />
        </motion.div>
      ) : (
        /* ═══ CARD VIEW ═══ */
        <motion.div variants={containerVariants} initial="hidden" animate="visible" className="space-y-4">
          {groupedByEmployee.map(({ employee, followUps: empFollowUps, riskScore, v2 }) => {
            const empName = employee?.name || empFollowUps[0]?.employeeName || translateUIText('غير معروف', locale);
            const empDept = employee?.department || '';
            const empId = employee?.id || empFollowUps[0]?.employeeId;
            const initials = empName.charAt(0);
            const empOpen = empFollowUps.filter(f => f.status === 'open' || f.status === 'under_follow_up').length;
            const empResolved = empFollowUps.filter(f => f.status === 'resolved' || f.status === 'closed').length;
            const empHigh = empFollowUps.filter(f => f.priorityLevel === 'high' || f.priorityLevel === 'critical').length;
            const risk = getRiskLevel(riskScore, locale);
            const v2Badge = getV2EmployeeBadge(v2, locale);
            const isCollapsed = collapsedEmployees.has(empId);

            return (
              <motion.div key={empId} variants={itemVariants}>
                <Card className="border-slate-700/40 bg-slate-800/40 overflow-hidden">
                  <CardHeader className="pb-2 pt-3.5 px-4 border-b border-slate-700/25">
                    <div
                      className="flex items-center justify-between cursor-pointer select-none"
                      onClick={() => toggleCollapse(empId)}
                    >
                      <div className="flex items-center gap-3">
                        <div className="flex-shrink-0 size-10 rounded-full bg-gradient-to-br from-cyan-600/30 to-blue-600/30 flex items-center justify-center border border-cyan-500/25">
                          <span className="text-white text-sm font-bold">{initials}</span>
                        </div>
                        <div>
                          <CardTitle className="text-white text-sm font-semibold">
                            <EmployeeLink
                              employeeId={empId}
                              name={empName}
                              department={employeeById.get(empId)?.department}
                            />
                          </CardTitle>
                          {empDept && <p className="text-slate-500 text-[11px] mt-0.5">{empDept}</p>}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <motion.div
                          animate={{ rotate: isCollapsed ? 0 : 180 }}
                          transition={{ duration: 0.2 }}
                        >
                          <ChevronDown className="size-4 text-slate-500" />
                        </motion.div>
                        {empOpen > 0 && (
                          <Badge variant="outline" className="text-[10px] bg-blue-500/10 text-blue-400 border-blue-500/25 px-1.5 py-0">
                            {formatInteger(empOpen, locale)} <T>مفتوح</T>
                          </Badge>
                        )}
                        {empHigh > 0 && (
                          <Badge variant="outline" className="text-[10px] bg-orange-500/10 text-orange-400 border-orange-500/25 px-1.5 py-0">
                            {formatInteger(empHigh, locale)} <T>عالي</T>
                          </Badge>
                        )}
                        <Badge variant="outline" className="text-[10px] bg-brand-500/10 text-brand-400 border-brand-500/30 px-1.5 py-0">
                          {formatInteger(empResolved, locale)} <T>محلول</T>
                        </Badge>
                        {riskScore > 0 && (
                          <Badge variant="outline" className={`text-[10px] px-1.5 py-0 ${risk.color}`}>
                            <T>مخاطر: </T>{risk.label} ({formatInteger(riskScore, locale)})
                          </Badge>
                        )}
                        {v2Badge && (
                          <Badge variant="outline" className={`text-[10px] px-1.5 py-0 ${v2Badge.color}`} title={translateUIText('التصنيف المنهجي للمخاطر (إطار ثلاثي الأشهر)', locale)}>
                            <T>تصنيف منهجي: </T>{v2Badge.label}
                          </Badge>
                        )}
                        <span className="text-slate-600 text-[10px]">{formatInteger(empFollowUps.length, locale)} <T>متابعة</T></span>
                      </div>
                    </div>
                  </CardHeader>

                  <AnimatePresence initial={false}>
                    {!isCollapsed && (
                      <motion.div
                        key="content"
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.25, ease: [0.4, 0, 0.2, 1] }}
                        style={{ overflow: 'hidden' }}
                      >
                        <CardContent className="p-3">
                          <div className="space-y-2">
                            {empFollowUps.map((item) => {
                              const typeBadge = getTypeBadge(item.followUpType, locale, resolveTypeLabel);
                              const priorityBadge = getPriorityBadge(item.priorityLevel, locale);
                              const statusBadge = getStatusBadge(item.status, locale);
                              const StatusIcon = getStatusIcon(item.status);
                              const responsibleName = systemUsers.find((u: any) => u.id === item.responsiblePerson)?.name || item.responsiblePerson || '—';
                              // §26 — canonical predicates (same as the dashboard cards)
                              const dueToday = isDueToday(item);
                              const overdueRow = isOverdueFollowUp(item);

                              return (
                                <motion.div
                                  key={item.id}
                                  data-record-id={item.id}
                                  layout
                                  initial={{ opacity: 0, y: 5 }}
                                  animate={{ opacity: 1, y: 0 }}
                                  className={`rounded-lg border ${dueToday ? 'border-amber-500/40 bg-amber-500/5' : overdueRow ? 'border-red-500/30 bg-red-500/3' : 'border-slate-700/30 bg-slate-800/40'} p-3 space-y-2.5`}
                                >
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-slate-400 text-xs font-medium" dir="ltr">
                                      <CalendarDays className="inline size-3 ml-0.5 -mt-0.5" />
                                      {item.date}
                                    </span>
                                    <div className={`flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium ${typeBadge.color}`}>
                                      {typeBadge.label}
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                      <div className={`w-1.5 h-1.5 rounded-full ${getPriorityDot(item.priorityLevel)}`} />
                                      <span className="text-[10px] font-medium">{priorityBadge.label}</span>
                                    </div>
                                    <div className={`flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium ${statusBadge.color}`}>
                                      <StatusIcon className="size-2.5" />
                                      {statusBadge.label}
                                    </div>
                                    {dueToday && (
                                      <div className="flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium bg-amber-500/15 text-amber-400 border-amber-500/30">
                                        <Bell className="size-2.5" />
                                        <T>متابعة اليوم</T>
                                      </div>
                                    )}
                                    {overdueRow && (
                                      <div className="flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium bg-red-500/15 text-red-400 border-red-500/30">
                                        <AlertTriangle className="size-2.5" />
                                        <T>تأخر</T>
                                      </div>
                                    )}
                                    <div className="flex-1" />
                                    {/* §6 — same shared ⋮ row actions as the table view. */}
                                    <div className="flex items-center flex-shrink-0">
                                      <SmartActionMenu
                                        actions={rowActionsFor(item)}
                                        label={`${translateUIText('إجراءات المتابعة —', locale)} ${empName}`}
                                      />
                                    </div>
                                  </div>

                                  {/* Subject */}
                                  {item.subject && (
                                    <p className="text-white text-sm font-medium">{item.subject}</p>
                                  )}

                                  {/* Description */}
                                  {item.detailedDescription && (
                                    <p className="text-slate-400 text-xs leading-relaxed whitespace-pre-wrap break-words">{item.detailedDescription}</p>
                                  )}

                                  {/* Notes */}
                                  {(item.positiveNotes || item.negativeNotes) && (
                                    <div className={`grid ${item.positiveNotes && item.negativeNotes ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'} gap-2`}>
                                      {item.positiveNotes && (
                                        <div className="rounded-lg bg-emerald-500/5 border border-brand-500/30 px-3 py-2">
                                          <div className="flex items-center gap-1.5 mb-1">
                                            <ArrowUpCircle className="size-3 text-emerald-500" />
                                            <p className="text-brand-400 text-[10px] font-medium"><T>ملاحظات إيجابية</T></p>
                                          </div>
                                          <p className="text-slate-300 text-xs leading-relaxed whitespace-pre-wrap break-words">{item.positiveNotes}</p>
                                        </div>
                                      )}
                                      {item.negativeNotes && (
                                        <div className="rounded-lg bg-red-500/5 border border-red-500/15 px-3 py-2">
                                          <div className="flex items-center gap-1.5 mb-1">
                                            <ArrowDownCircle className="size-3 text-red-500" />
                                            <p className="text-red-400 text-[10px] font-medium"><T>ملاحظات سلبية</T></p>
                                          </div>
                                          <p className="text-slate-300 text-xs leading-relaxed whitespace-pre-wrap break-words">{item.negativeNotes}</p>
                                        </div>
                                      )}
                                    </div>
                                  )}

                                  {/* Root Cause & Action Taken */}
                                  {item.rootCause && (
                                    <div className="rounded-lg bg-amber-500/5 border border-amber-500/15 px-3 py-2">
                                      <p className="text-amber-400 text-[10px] font-medium mb-0.5"><T>السبب الجذري</T></p>
                                      <p className="text-slate-300 text-xs">{item.rootCause}</p>
                                    </div>
                                  )}
                                  {item.actionTaken && (
                                    <div className="rounded-lg bg-blue-500/5 border border-blue-500/15 px-3 py-2">
                                      <p className="text-blue-400 text-[10px] font-medium mb-0.5"><T>الإجراء المتخذ</T></p>
                                      <p className="text-slate-300 text-xs">{item.actionTaken}</p>
                                    </div>
                                  )}

                                  {/* Bottom Row */}
                                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] pt-1 border-t border-slate-700/20">
                                    <span className="text-slate-500 flex items-center gap-1">
                                      <UserCheck className="size-2.5" />
                                      <T>المسؤول: </T><span className="text-slate-300">{responsibleName}</span>
                                    </span>
                                    <span className="text-slate-500 flex items-center gap-1">
                                      <FileText className="size-2.5" />
                                      <T>النقاط: </T><span className="text-slate-300">{formatInteger(item.score ?? SCORE_MAP[item.priorityLevel] ?? 3, locale)}</span>
                                    </span>
                                    {item.nextFollowUpDate && (
                                      <span className={`flex items-center gap-1 ${overdueRow ? 'text-red-400' : 'text-slate-500'}`}>
                                        <CalendarDays className="size-2.5" />
                                        <T>المتابعة القادمة: </T><span dir="ltr">{item.nextFollowUpDate}</span>
                                      </span>
                                    )}
                                    {item.createdByName && (
                                      <span className="text-slate-500">
                                        <T>بواسطة: </T><span className="text-slate-300">{item.createdByName}</span>
                                      </span>
                                    )}
                                  </div>
                                </motion.div>
                              );
                            })}
                          </div>
                        </CardContent>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </Card>
              </motion.div>
            );
          })}
          {/* ═══ §PAGINATION-ALL — the same unified bar serves the card
              view (identical state, one request per interaction). ═══ */}
          <DataPaginationBar
            page={meta?.page ?? 1}
            totalPages={meta?.totalPages ?? 1}
            total={meta?.total ?? 0}
            pageSize={meta?.pageSize ?? 50}
            pageSizeChoice={pageSizeChoice}
            pageSizeOptions={FOLLOW_UPS_PAGE_SIZE_OPTIONS}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            loading={revalidating}
          />
        </motion.div>
      )}

      {/* ═══ View Dialog ═══ */}
      <Dialog open={!!viewingItem} onOpenChange={open => { if (!open) setViewingItem(null); }}>
        <DialogContent className="backdrop-blur-xl bg-slate-900 border-slate-700 max-w-lg max-h-[85vh] overflow-y-auto">
          {viewingItem && (
            <>
              <DialogHeader>
                <DialogTitle className="text-white"><T>تفاصيل المتابعة</T></DialogTitle>
              </DialogHeader>
              <div className="space-y-3">
                {/* Employee Info */}
                <div className="flex items-center gap-3 p-3 rounded-lg bg-slate-800/60 border border-slate-700/30">
                  <div className="size-10 rounded-full bg-gradient-to-br from-cyan-600/30 to-blue-600/30 flex items-center justify-center border border-cyan-500/25">
                    <span className="text-white text-sm font-bold">
                      {(viewingItem.employeeName || '?').charAt(0)}
                    </span>
                  </div>
                  <div>
                    <p className="text-white text-sm font-semibold">{viewingItem.employeeName || translateUIText('غير معروف', locale)}</p>
                    <p className="text-slate-500 text-xs">{viewingItem.department || '—'} · {viewingItem.position || '—'}</p>
                  </div>
                </div>

                {/* Subject */}
                {viewingItem.subject && (
                  <div>
                    <p className="text-slate-500 text-[11px] mb-1"><T>الموضوع</T></p>
                    <p className="text-white text-sm font-medium">{viewingItem.subject}</p>
                  </div>
                )}

                {/* Description */}
                {viewingItem.detailedDescription && (
                  <div>
                    <p className="text-slate-500 text-[11px] mb-1"><T>التفاصيل</T></p>
                    <p className="text-slate-300 text-xs leading-relaxed whitespace-pre-wrap">{viewingItem.detailedDescription}</p>
                  </div>
                )}

                {/* Badges Row */}
                <div className="flex flex-wrap gap-2">
                  <div className={`flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-medium ${getTypeBadge(viewingItem.followUpType, locale, resolveTypeLabel).color}`}>
                    {getTypeBadge(viewingItem.followUpType, locale, resolveTypeLabel).label}
                  </div>
                  <div className={`flex items-center gap-1.5 px-2 py-1 rounded border text-[11px] font-medium ${getPriorityBadge(viewingItem.priorityLevel, locale).color}`}>
                    <div className={`w-2 h-2 rounded-full ${getPriorityDot(viewingItem.priorityLevel)}`} />
                    {getPriorityBadge(viewingItem.priorityLevel, locale).label}
                  </div>
                  <div className={`flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-medium ${getStatusBadge(viewingItem.status, locale).color}`}>
                    {getStatusBadge(viewingItem.status, locale).label}
                  </div>
                  <Badge variant="outline" className="text-[11px] bg-slate-700/50 text-slate-300 border-slate-600/50 px-2 py-0.5">
                    <T>النقاط: </T>{formatInteger(viewingItem.score ?? SCORE_MAP[viewingItem.priorityLevel] ?? 3, locale)}
                  </Badge>
                </div>

                {/* Root Cause */}
                {viewingItem.rootCause && (
                  <div className="rounded-lg bg-amber-500/5 border border-amber-500/15 px-3 py-2">
                    <p className="text-amber-400 text-[11px] font-medium mb-0.5"><T>السبب الجذري</T></p>
                    <p className="text-slate-300 text-xs">{viewingItem.rootCause}</p>
                  </div>
                )}

                {/* Action Taken */}
                {viewingItem.actionTaken && (
                  <div className="rounded-lg bg-blue-500/5 border border-blue-500/15 px-3 py-2">
                    <p className="text-blue-400 text-[11px] font-medium mb-0.5"><T>الإجراء المتخذ</T></p>
                    <p className="text-slate-300 text-xs">{viewingItem.actionTaken}</p>
                  </div>
                )}

                {/* Notes */}
                {(viewingItem.positiveNotes || viewingItem.negativeNotes) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {viewingItem.positiveNotes && (
                      <div className="rounded-lg bg-emerald-500/5 border border-brand-500/30 px-3 py-2">
                        <p className="text-brand-400 text-[10px] font-medium mb-1"><T>إيجابي</T></p>
                        <p className="text-slate-300 text-xs leading-relaxed whitespace-pre-wrap">{viewingItem.positiveNotes}</p>
                      </div>
                    )}
                    {viewingItem.negativeNotes && (
                      <div className="rounded-lg bg-red-500/5 border border-red-500/15 px-3 py-2">
                        <p className="text-red-400 text-[10px] font-medium mb-1"><T>سلبي</T></p>
                        <p className="text-slate-300 text-xs leading-relaxed whitespace-pre-wrap">{viewingItem.negativeNotes}</p>
                      </div>
                    )}
                  </div>
                )}

                {/* Info Grid */}
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="p-2 rounded-lg bg-slate-800/40">
                    <p className="text-slate-500 text-[10px]"><T>التاريخ</T></p>
                    <p className="text-white" dir="ltr">{viewingItem.date}</p>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-800/40">
                    <p className="text-slate-500 text-[10px]"><T>المتابعة القادمة</T></p>
                    <p className="text-white" dir="ltr">{viewingItem.nextFollowUpDate || translateUIText('غير محدد', locale)}</p>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-800/40">
                    <p className="text-slate-500 text-[10px]"><T>المسؤول</T></p>
                    <p className="text-white">{systemUsers.find((u: any) => u.id === viewingItem.responsiblePerson)?.name || viewingItem.responsiblePerson || '—'}</p>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-800/40">
                    <p className="text-slate-500 text-[10px]"><T>بواسطة</T></p>
                    <p className="text-white">{viewingItem.createdByName || translateUIText('النظام', locale)}</p>
                  </div>
                </div>

                {/* §EVIDENCE-ITEMS — unified evidence display: the legacy
                    `evidence` string + `attachments` array normalize into
                    independent items through the read adapter; new records
                    carry normalized items. Each item is independently
                    actionable (open / copy / preview) — no concatenated
                    strings, no unguarded hrefs. */}
                <div>
                  <p className="text-slate-500 text-[11px] mb-1.5"><T>الدليل / الرابط</T></p>
                  <EvidenceItemsView items={normalizeEvidenceItems(viewingItem, 'followup')} showEmpty />
                </div>

                {/* ═══ CAPA Integration (Bidirectional) ═══ */}
                {(viewingItem as any).relatedCapaId && (
                  <CAPALinkBadge capaId={(viewingItem as any).relatedCapaId} />
                )}
                <div className="flex gap-2 pt-1">
                  {!editingItem && !(viewingItem as any).relatedCapaId && (
                    <Button
                      size="sm"
                      className="flex-1 bg-gradient-to-l from-cyan-600 to-blue-600 hover:from-cyan-700 hover:to-blue-700 text-white text-xs shadow-lg shadow-cyan-500/20"
                      onClick={() => {
                        // §12 GLOBAL INLINE FORM STANDARD — open the shared inline CAPA
                        // form on THIS page (prefilled); close the viewer, keep context.
                        setViewingItem(null);
                        setCapaPrefill({
                          title: viewingItem.subject,
                          department: viewingItem.department,
                          priority: viewingItem.priorityLevel === 'critical' ? 'critical' : viewingItem.priorityLevel === 'high' ? 'high' : 'medium',
                          employeeId: viewingItem.employeeId || '',
                          problemDescription: viewingItem.detailedDescription,
                          source: 'manual',
                          relatedFollowUpId: viewingItem.id,
                        });
                        requestAnimationFrame(() => {
                          document.getElementById('followups-inline-capa')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        });
                      }}
                    >
                      <Plus className="size-3.5 ml-1" />
                      <T>إنشاء CAPA من المتابعة</T>
                    </Button>
                  )}
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* ═══ Add/Edit Dialog ═══ */}
      <Dialog open={isDialogOpen} onOpenChange={open => { if (!open) { setIsDialogOpen(false); setEditingItem(null); } }}>
        <DialogContent className="backdrop-blur-xl bg-slate-900 border-slate-700 max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-white"><T>{editingItem ? 'تعديل متابعة' : 'إضافة متابعة جديدة'}</T></DialogTitle>
            <DialogDescription className="text-slate-400">
              <T>{editingItem ? 'عدّل تفاصيل المتابعة' : 'أدخل تفاصيل المتابعة'}</T>
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Employee */}
            {!editingItem && (
              <div className="sm:col-span-2">
                <EmployeeSearchInput
                  employees={filteredEmployees}
                  value={form.employeeId}
                  onChange={(id, name) => {
                    setForm(p => ({ ...p, employeeId: id }));
                  }}
                  label={translateUIText('الموظف', locale)}
                  placeholder={translateUIText('ابحث عن اسم الموظف...', locale)}
                />
              </div>
            )}

            {editingItem && (
              <div className="space-y-2 sm:col-span-2">
                <Label className="text-slate-300 text-sm"><T>الموظف</T></Label>
                <div className="flex items-center gap-2 px-3 py-2 rounded-md bg-slate-800 border border-slate-600">
                  <div className="size-7 rounded-full bg-slate-700 flex items-center justify-center">
                    <span className="text-[10px] font-bold text-white">{(employeeNameById.get(form.employeeId) || editingItem.employeeName || '?').charAt(0)}</span>
                  </div>
                  <span className="text-white text-sm">{employeeNameById.get(form.employeeId) || editingItem.employeeName || 'غير معروف'}</span>
                </div>
              </div>
            )}

            {/* Department (auto-filled) */}
            <div className="space-y-2">
              <Label className="text-slate-300 text-sm"><T>القسم</T></Label>
              <Input value={form.department} readOnly className="bg-slate-800 border-slate-600 text-slate-400" placeholder={translateUIText('يتم ملؤه تلقائياً', locale)} />
            </div>

            {/* Position (auto-filled) */}
            <div className="space-y-2">
              <Label className="text-slate-300 text-sm"><T>المنصب</T></Label>
              <Input value={form.position} readOnly className="bg-slate-800 border-slate-600 text-slate-400" placeholder={translateUIText('يتم ملؤه تلقائياً', locale)} />
            </div>

            {/* Date */}
            <div className="space-y-2">
              <Label className="text-slate-300 text-sm"><T>التاريخ</T> <span className="text-red-400">*</span></Label>
              <Input type="date" value={form.date} onChange={e => handleDateChange(e.target.value)} className="bg-slate-800 border-slate-600 text-white" dir="ltr" />
            </div>

            {/* Type */}
            <div className="space-y-2">
              <Label className="text-slate-300 text-sm"><T>نوع المتابعة</T> <span className="text-red-400">*</span></Label>
              <Select value={form.followUpType} onValueChange={v => setForm(p => ({ ...p, followUpType: v }))}>
                <SelectTrigger className="bg-slate-800 border-slate-600 text-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {typeVocabulary.options.map(t => (
                    <SelectItem key={t.key} value={t.key} className="text-white"><T>{t.label}</T></SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Subject */}
            <div className="space-y-2 sm:col-span-2">
              <Label className="text-slate-300 text-sm"><T>الموضوع</T> <span className="text-red-400">*</span></Label>
              <Input value={form.subject} onChange={e => setForm(p => ({ ...p, subject: e.target.value }))} className="bg-slate-800 border-slate-600 text-white" placeholder={translateUIText('مثال: تأخر متكرر في الرد على العملاء', locale)} />
            </div>

            {/* Detailed Description */}
            <div className="space-y-2 sm:col-span-2">
              <Label className="text-slate-300 text-sm"><T>التفاصيل</T> <span className="text-red-400">*</span></Label>
              <Textarea
                value={form.detailedDescription}
                onChange={e => setForm(p => ({ ...p, detailedDescription: e.target.value }))}
                className="bg-slate-800 border-slate-600 text-white min-h-[80px]"
                placeholder={translateUIText('وصف تفصيلي للملاحظة أو المشكلة...', locale)}
              />
            </div>

            {/* §EVIDENCE-ITEMS — unified multi-item evidence collection
                (link / number / image). Replaces the single URL field. */}
            <div className="sm:col-span-2">
              <EvidenceCollectionInput
                moduleKey="followUps"
                items={form.evidenceItems}
                onChange={items => setForm(p => ({ ...p, evidenceItems: items }))}
              />
            </div>

            {/* Priority */}
            <div className="space-y-2">
              <Label className="text-slate-300 text-sm"><T>الأولوية</T> <span className="text-red-400">*</span></Label>
              <Select value={form.priorityLevel} onValueChange={v => setForm(p => ({ ...p, priorityLevel: v }))}>
                <SelectTrigger className="bg-slate-800 border-slate-600 text-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PRIORITY_OPTIONS.map(p => (
                    <SelectItem key={p.value} value={p.value} className="text-white"><T>{p.label}</T></SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Status */}
            {(isManagerOrAdmin || editingItem) && (
              <div className="space-y-2">
                <Label className="text-slate-300 text-sm"><T>الحالة</T></Label>
                <Select value={form.status} onValueChange={v => setForm(p => ({ ...p, status: v }))}>
                  <SelectTrigger className="bg-slate-800 border-slate-600 text-white">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {STATUS_OPTIONS.map(s => (
                      <SelectItem key={s.value} value={s.value} className="text-white"><T>{s.label}</T></SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {/* Root Cause */}
            <div className="space-y-2">
              <Label className="text-slate-300 text-sm"><T>السبب الجذري</T></Label>
              <Select value={form.rootCause} onValueChange={v => setForm(p => ({ ...p, rootCause: v }))}>
                <SelectTrigger className="bg-slate-800 border-slate-600 text-white">
                  <SelectValue placeholder={translateUIText('اختر السبب الجذري...', locale)} />
                </SelectTrigger>
                <SelectContent>
                  {ROOT_CAUSE_OPTIONS.map(r => (
                    <SelectItem key={r} value={r} className="text-white"><T>{r}</T></SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Action Taken */}
            <div className="space-y-2">
              <Label className="text-slate-300 text-sm"><T>الإجراء المتخذ</T></Label>
              <Select value={form.actionTaken} onValueChange={v => setForm(p => ({ ...p, actionTaken: v }))}>
                <SelectTrigger className="bg-slate-800 border-slate-600 text-white">
                  <SelectValue placeholder={translateUIText('اختر الإجراء...', locale)} />
                </SelectTrigger>
                <SelectContent>
                  {ACTION_OPTIONS.map(a => (
                    <SelectItem key={a} value={a} className="text-white"><T>{a}</T></SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Positive Notes */}
            <div className="space-y-2">
              <Label className="text-slate-300 text-sm"><T>ملاحظات إيجابية</T></Label>
              <Textarea value={form.positiveNotes} onChange={e => setForm(p => ({ ...p, positiveNotes: e.target.value }))} className="bg-slate-800 border-slate-600 text-white min-h-[60px]" placeholder={translateUIText('أي إنجازات أو سلوك إيجابي...', locale)} />
            </div>

            {/* Negative Notes */}
            <div className="space-y-2">
              <Label className="text-slate-300 text-sm"><T>ملاحظات سلبية</T></Label>
              <Textarea value={form.negativeNotes} onChange={e => setForm(p => ({ ...p, negativeNotes: e.target.value }))} className="bg-slate-800 border-slate-600 text-white min-h-[60px]" placeholder={translateUIText('المشاكل أو المخالفات المرصودة...', locale)} />
            </div>

            {/* Follow-Up Required */}
            <div className="space-y-2 sm:col-span-2">
              <Label className="text-slate-300 text-sm"><T>هل يتطلب متابعة؟</T></Label>
              <div className="flex gap-4">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="radio" name="followUpRequired" checked={form.followUpRequired === true} onChange={() => setForm(p => ({ ...p, followUpRequired: true }))} className="accent-cyan-500" />
                  <span className="text-white text-sm"><T>نعم</T></span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="radio" name="followUpRequired" checked={form.followUpRequired === false} onChange={() => setForm(p => ({ ...p, followUpRequired: false }))} className="accent-cyan-500" />
                  <span className="text-white text-sm"><T>لا</T></span>
                </label>
              </div>
            </div>

            {/* Next Follow-Up Date */}
            {form.followUpRequired && (
              <div className="space-y-2">
                <Label className="text-slate-300 text-sm"><T>تاريخ المتابعة القادمة</T></Label>
                <Input
                  type="date"
                  value={form.nextFollowUpDate || (form.date ? addDays(form.date, 7) : '')}
                  onChange={e => setForm(p => ({ ...p, nextFollowUpDate: e.target.value }))}
                  className="bg-slate-800 border-slate-600 text-white"
                  dir="ltr"
                />
              </div>
            )}

            {/* Responsible Person — System User, not Employee */}
            <div className="sm:col-span-2">
              <UserSearchInput
                users={systemUsers}
                value={form.responsiblePerson}
                onChange={(id, name) => setForm(p => ({ ...p, responsiblePerson: id }))}
                label={translateUIText('المسؤول عن المتابعة', locale)}
                placeholder={translateUIText('ابحث عن مستخدم مسؤول...', locale)}
                allowClear
                clearLabel={translateUIText('— بدون —', locale)}
              />
            </div>
          </div>

          <DialogFooter className="mt-4">
            <Button variant="ghost" onClick={() => { setIsDialogOpen(false); setEditingItem(null); }} className="text-slate-400 hover:text-white">
              <T>إلغاء</T>
            </Button>
            <Button onClick={handleSave} disabled={saving || !form.employeeId || !form.date || !form.subject} className="bg-cyan-600 hover:bg-cyan-700 text-white">
              <T>{saving ? 'جاري الحفظ...' : editingItem ? 'تحديث' : 'إضافة'}</T>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ═══ Delete Confirmation — unified ConfirmDialog (§4) ═══ */}
      <ConfirmDialog
        open={!!deletingId}
        onOpenChange={(open) => { if (!open) setDeletingId(null); }}
        description={translateUIText('هل أنت متأكد من حذف هذه المتابعة؟ لا يمكن التراجع عن هذا الإجراء.', locale)}
        itemName={deletingId ? followUps.find((f) => f.id === deletingId)?.subject : undefined}
        loading={deleteLoading}
        onConfirm={async () => { if (deletingId) await handleDelete(deletingId); }}
      />
      {/* ── §24 FOLLOW-UPS REPORT — the dedicated reporting workspace
          (Reports UX redesign): large dialog, record-level detailed
          mode, employee-level aggregated mode with expandable details,
          monitoring-process mode, and a print lifecycle that closes
          this dialog before the print preview opens. ── */}
      {reportOpen && (
        <FollowUpsReportWorkspace onClose={() => setReportOpen(false)} />
      )}

    </div>
  );
}
// ══════════════════════════════════════════════════════════════
//  FollowUpAlertItem — REMOVED (§X refactor); the page-level
//  "متابعات تحتاج انتباه" AttentionPanel bar was REMOVED too
//  (§UNIFIED-NOTIFICATIONS-CLEANUP): the centralized surfaces
//  (Home work queue · TODAY strip · notification center) own
//  overdue/due-today access now.
// ══════════════════════════════════════════════════════════════
