// src/lib/sharing/share-records.ts
// ══════════════════════════════════════════════════════════════
//  QNALYS Sharing — PER-VIEWER AUTHORIZATION + CARD PROJECTION
//
//  THE server core of the sharing architecture (§SHARING-IS-NOT-
//  AUTHORIZATION). Every card a viewer ever sees is computed HERE,
//  fresh, for THAT viewer, from the LIVE permission system:
//
//    authenticate (route) → page permission (the SAME authorize()
//    decision the source page's own routes use) → employee scope
//    (the CANONICAL scope engine, resolved ONCE per request) →
//    record read (canonical table) → record-level scope (the SAME
//    doctrine each source detail route applies) → display
//    projection (lightweight, no raw record, no sensitive field).
//
//  Denial states (§ANTI-ENUMERATION):
//    restricted   — the viewer lacks the SOURCE PAGE permission.
//                   The record is never even read for them.
//    unavailable  — record missing, OR present but outside the
//                   viewer's scope. Deliberately indistinguishable
//                   (missing ≡ out-of-scope), the same doctrine as
//                   every detail route.
//  No permission state EVER depends on the sender: a viewer who
//  lost access sees a restricted card immediately (Scenario 4),
//  and scope changes recalculate on the next read (Scenario 8).
//  Nothing is cached across users or requests (request-scoped
//  resolution only — the underlying db TTL/single-flight caches
//  are the EXISTING shared primitives, content-identical for all
//  callers of the same table, so no cross-user surface exists).
//
//  §NO-LEAK: the projection for a granted viewer exposes the same
//  display facts the source page's own list/search projection
//  exposes (SEARCH_ADAPTERS). The one SENSITIVE_FIELDS entry in the
//  system (employees.mobile) is never part of any projection.
//
//  §SERVER-ONLY — reaches the db layer, the permission resolver and
//  the assessment scope guard.
// ══════════════════════════════════════════════════════════════

import 'server-only';

import { authorize, type AuthenticatedCaller } from '@/lib/verify-permission';
import {
  authScopeViewer,
  linkedRecordInScope,
  resolveEmployeeScopeFromDb,
} from '@/lib/scope/server';
import type { EmployeeScopeContext } from '@/lib/scope';
import { getById, getEmployeeMap } from '@/lib/db';
import { SEARCH_DOMAINS } from '@/lib/search/search-domains';
import { SEARCH_ADAPTERS, type AdapterContext } from '@/lib/search/adapters';
import { assessmentSubjectInScope, TABLES } from '@/lib/assessment/service';
import { shareEntityDescriptor } from './share-entities';
import type {
  AssessmentShareEntity,
  ShareEntityType,
  SharedRecordCardView,
  SharedRecordRef,
} from './types';

type Rec = Record<string, unknown>;

// ── Assessment display labels (card-only, display-only; the same
//    precedent as the search adapters owning their label maps) ──

const RUN_STATUS_LABEL: Record<string, string> = {
  draft: 'قيد الإعداد',
  in_review: 'قيد المراجعة والاعتماد',
  approved: 'معتمد',
};

const FINDING_SEVERITY_LABEL: Record<string, string> = {
  low: 'منخفضة',
  medium: 'متوسطة',
  high: 'عالية',
  critical: 'حرجة',
};

const FINDING_KIND_LABEL: Record<string, string> = {
  strength: 'نقطة قوة',
  weakness: 'ضعف',
  risk: 'خطر',
  improvement_opportunity: 'فرصة تحسين',
  compliance_gap: 'فجوة امتثال',
};

const ACTION_PRIORITY_LABEL: Record<string, string> = {
  critical: 'حرجة',
  high: 'عالية',
  medium: 'متوسطة',
  low: 'منخفضة',
};

const ACTION_STATUS_LABEL: Record<string, string> = {
  CREATED: 'مقترح جديد',
  ASSIGNED: 'مُسند',
  STARTED: 'بدأ التنفيذ',
  COMPLETED: 'مكتمل',
  EVIDENCE_SUBMITTED: 'أدلة مرفوعة',
  EVIDENCE_VERIFIED: 'أدلة موثقة',
  EFFECTIVENESS_EVALUATED: 'تم تقييم الفعالية',
  IMPROVEMENT_CONFIRMED: 'تحسين مؤكد',
  CLOSED: 'مغلق',
};

// ── Lazy per-request resources (at most ONE each — §PERFORMANCE) ──

interface RequestResources {
  caller: AuthenticatedCaller;
  scopeCtx: Promise<EmployeeScopeContext> | null;
  adapterCtx: Promise<AdapterContext> | null;
  approveAllowed: boolean | null;
}

function resourcesFor(caller: AuthenticatedCaller): RequestResources {
  return {
    caller,
    scopeCtx: null,
    adapterCtx: null,
    approveAllowed: null,
  };
}

function employeeScope(res: RequestResources): Promise<EmployeeScopeContext> {
  // The canonical scope engine, resolved at most once per request.
  res.scopeCtx ??= resolveEmployeeScopeFromDb(
    authScopeViewer(res.caller),
    undefined,
    res.caller.permissions,
  );
  return res.scopeCtx;
}

function adapterContext(res: RequestResources): Promise<AdapterContext> {
  res.adapterCtx ??= getEmployeeMap().then((map) => ({
    employeeNameOf: (employeeId: string | null | undefined) =>
      employeeId ? map.get(employeeId)?.name ?? null : null,
  }) satisfies AdapterContext);
  return res.adapterCtx;
}

/** The approve authority on corporateAssessment (pure — no reads). */
function assessmentApproveAllowed(res: RequestResources): boolean {
  res.approveAllowed ??= authorize(res.caller, { page: 'corporateAssessment', action: 'approve' }).allowed;
  return res.approveAllowed;
}

// ── Per-entity resolution ──────────────────────────────────────

/** The record + its authorized projection, or a denial kind. */
type EntityOutcome =
  | { kind: 'denied'; access: 'restricted' | 'unavailable' }
  | { kind: 'granted'; projection: Omit<SharedRecordCardView, 'entity' | 'id' | 'access'> };

async function resolveSearchBacked(
  res: RequestResources,
  entity: ShareEntityType,
  id: string,
): Promise<EntityOutcome> {
  const domain = SEARCH_DOMAINS[entity];

  // ── Record read (canonical table, by the STORED id only) ──
  const record = await getById<Rec>(domain.table, id);
  if (!record) return { kind: 'denied', access: 'unavailable' };

  // ── Record-level scope — the SAME doctrine each source route uses ──
  switch (domain.scopeKind) {
    case 'none':
      break; // org-wide / config records — page permission alone
    case 'employees': {
      // The records ARE employees — the row's own id is the link.
      const ctx = await employeeScope(res);
      const rowId = typeof record.id === 'string' ? record.id : '';
      if (rowId === '' || !ctx.includes(rowId)) return { kind: 'denied', access: 'unavailable' };
      break;
    }
    case 'rows':
    case 'linked': {
      const ctx = await employeeScope(res);
      if (!linkedRecordInScope(record as { employeeId?: string | null }, ctx, domain.scopeOptions)) {
        return { kind: 'denied', access: 'unavailable' };
      }
      break;
    }
  }

  // ── Display projection (the source page's own search projection) ──
  let projection: Record<string, unknown>;
  try {
    projection = SEARCH_ADAPTERS[entity].project(record, await adapterContext(res)) as Record<string, unknown>;
  } catch {
    // A malformed record must never crash a granted card — degrade to
    // a title-only projection (same doctrine as the evidence preview).
    projection = { title: shareEntityDescriptor(entity).recordType };
  }

  return {
    kind: 'granted',
    projection: {
      recordType: shareEntityDescriptor(entity).recordType,
      ...(typeof projection.title === 'string' ? { title: projection.title } : {}),
      ...(typeof projection.subtitle === 'string' ? { subtitle: projection.subtitle } : {}),
      ...(Array.isArray(projection.metadata) ? { metadata: projection.metadata as string[] } : {}),
      ...(typeof projection.date === 'string' ? { date: projection.date } : {}),
      ...(typeof projection.status === 'string' ? { status: projection.status } : {}),
      ...(typeof projection.statusValue === 'string' ? { statusValue: projection.statusValue } : {}),
      ...(typeof projection.month === 'string' ? { month: projection.month } : {}),
    },
  };
}

function label(map: Record<string, string>, raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw === '') return undefined;
  return map[raw] ?? raw;
}

function str(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function isoToDateDisplay(iso: unknown): string | undefined {
  const s = str(iso);
  if (!s) return undefined;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return undefined;
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

async function resolveAssessmentEntity(
  res: RequestResources,
  entity: AssessmentShareEntity,
  id: string,
): Promise<EntityOutcome> {
  if (entity === 'corporateAssessment') {
    const record = await getById<Rec>(TABLES.assessments, id);
    if (!record) return { kind: 'denied', access: 'unavailable' };
    const inScope = await assessmentSubjectInScope({
      auth: res.caller,
      assessment: {
        level: record.level as never,
        ownerId: record.ownerId as string,
        scope: record.scope as never,
      },
      approveAllowed: assessmentApproveAllowed(res),
    });
    if (!inScope) return { kind: 'denied', access: 'unavailable' };

    return {
      kind: 'granted',
      projection: {
        recordType: shareEntityDescriptor(entity).recordType,
        title: str(record.title) ?? 'تقييم مؤسسي',
        metadata: [
          label(RUN_STATUS_LABEL, record.status),
          str(record.periodLabel),
        ].filter((v): v is string => Boolean(v)),
        date: isoToDateDisplay(record.createdAt),
        status: label(RUN_STATUS_LABEL, record.status),
        statusValue: str(record.status) ?? undefined,
      },
    };
  }

  // Findings and improvement actions are CHILD records of an
  // assessment — authorized through their PARENT (the subject guard),
  // then projected minimally (no descriptions: the parent page is the
  // full-content surface).
  const childTable = entity === 'assessmentFinding' ? TABLES.findings : TABLES.actions;
  const record = await getById<Rec>(childTable, id);
  if (!record) return { kind: 'denied', access: 'unavailable' };
  const parent = await getById<Rec>(TABLES.assessments, str(record.assessmentId) ?? '');
  if (!parent) return { kind: 'denied', access: 'unavailable' };
  const inScope = await assessmentSubjectInScope({
    auth: res.caller,
    assessment: {
      level: parent.level as never,
      ownerId: parent.ownerId as string,
      scope: parent.scope as never,
    },
    approveAllowed: assessmentApproveAllowed(res),
  });
  if (!inScope) return { kind: 'denied', access: 'unavailable' };

  const projection: Omit<SharedRecordCardView, 'entity' | 'id' | 'access'> =
    entity === 'assessmentFinding'
      ? {
          recordType: shareEntityDescriptor(entity).recordType,
          title: str(record.title) ?? 'نتيجة تقييم',
          metadata: [
            label(FINDING_SEVERITY_LABEL, record.severity),
            label(FINDING_KIND_LABEL, record.kind),
          ].filter((v): v is string => Boolean(v)),
          date: isoToDateDisplay(record.createdAt),
        }
      : {
          recordType: shareEntityDescriptor(entity).recordType,
          title: str(record.title) ?? 'إجراء تحسين',
          metadata: [
            label(ACTION_PRIORITY_LABEL, record.priority),
            str(record.planBucket),
          ].filter((v): v is string => Boolean(v)),
          date: isoToDateDisplay(record.dueDate),
          status: label(ACTION_STATUS_LABEL, record.status),
          statusValue: str(record.status) ?? undefined,
        };
  return { kind: 'granted', projection };
}

// ── Public entry points ────────────────────────────────────────

/**
 * May THIS caller forward/open this record right now? The full chain
 * of resolveSharedRecordCards for a single ref, reduced to a boolean —
 * used by the forward route before persisting a share message.
 */
export async function isShareRefAccessible(
  caller: AuthenticatedCaller,
  ref: SharedRecordRef,
): Promise<boolean> {
  const cards = await resolveSharedRecordCards(caller, [ref]);
  return cards[0]?.access === 'granted';
}

/**
 * Resolve share references into per-viewer cards. Input order is
 * preserved; duplicate references are resolved once. NEVER throws for
 * a per-ref problem — a failing ref degrades to 'unavailable' (the
 * response stays structurally valid, §ANTI-ENUMERATION).
 */
export async function resolveSharedRecordCards(
  caller: AuthenticatedCaller,
  refs: SharedRecordRef[],
): Promise<SharedRecordCardView[]> {
  const res = resourcesFor(caller);
  const cache = new Map<string, Promise<SharedRecordCardView>>();

  const resolveOne = (ref: SharedRecordRef): Promise<SharedRecordCardView> => {
    const key = `${ref.entity}/${ref.id}`;
    const existing = cache.get(key);
    if (existing) return existing;
    const pending = (async (): Promise<SharedRecordCardView> => {
      const descriptor = shareEntityDescriptor(ref.entity);
      try {
        // ── 1. SOURCE PAGE permission (the SAME decision the source
        //    page's own API routes run — no second permission system).
        //    Pure over the already-loaded effective map: no reads.
        const decision = authorize(res.caller, { page: descriptor.permissionKey, action: 'view' });
        if (!decision.allowed) return { entity: ref.entity, id: ref.id, access: 'restricted' };

        // ── 2. Record-level authorization + projection.
        const outcome = descriptor.source === 'search'
          ? await resolveSearchBacked(res, ref.entity, ref.id)
          : await resolveAssessmentEntity(res, ref.entity as AssessmentShareEntity, ref.id);
        if (outcome.kind === 'denied') {
          return { entity: ref.entity, id: ref.id, access: outcome.access };
        }
        return { entity: ref.entity, id: ref.id, access: 'granted', ...outcome.projection };
      } catch {
        // Any unexpected failure denies fail-closed — never a partial
        // card, never a leak, never a crash of the whole batch.
        return { entity: ref.entity, id: ref.id, access: 'unavailable' };
      }
    })();
    cache.set(key, pending);
    return pending;
  };

  return Promise.all(refs.map(resolveOne));
}
