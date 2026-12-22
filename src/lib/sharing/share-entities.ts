// src/lib/sharing/share-entities.ts
// ══════════════════════════════════════════════════════════════
//  QNALYS Sharing — ENTITY REGISTRY
//
//  THE single typed, extensible registry of shareable record types
//  (§ARCHITECTURE: a platform-level capability — no module implements
//  its own sharing logic).
//
//  Each descriptor binds an entity type to:
//    • its Arabic labels (card header + source module),
//    • the permissionKey guarding the SOURCE records (the same key
//      that guards them on their own page — APP_PAGES doctrine),
//    • the page id that owns the record (the link destination).
//
//  NO SHADOW BINDINGS (the registry doctrine of lib/search + lib/
//  evidence): the search-backed entities DELEGATE to the Global Search
//  domain registry — the canonical table, scope doctrine and display
//  projection are read from there at use time, never copied. A table
//  rename stays a one-line change in ONE place.
//
//  Adding an entity = adding ONE descriptor here (+ a server adapter
//  in share-records.ts when the entity is not a search domain). The
//  `Record<ShareEntityType, …>` annotation makes a MISSING entry a
//  compile error, never a runtime lookup on an undefined descriptor.
//
//  Client-safe: pure data, no server imports.
// ══════════════════════════════════════════════════════════════

import { SEARCH_DOMAINS, type SearchDomainDescriptor } from '@/lib/search/search-domains';
import { neutralShareBody, type AssessmentShareEntity, type SearchBackedShareEntity, type ShareEntityType } from './types';

export interface ShareEntityDescriptor {
  entity: ShareEntityType;
  /** Arabic singular record type — card header + neutral share text. */
  recordType: string;
  /** Arabic label of the source module (dialog identification). */
  moduleLabel: string;
  /** The permissionKey guarding the SOURCE records. */
  permissionKey: string;
  /** Sidebar page id that owns the record (link destination). */
  page: string;
  /** Where the canonical record binding + projection come from. */
  source: 'search' | 'assessment';
}

// Indexing the search registry with a search-backed entity is itself
// the compile-time proof that every such entity IS a registered domain.
function fromSearchDomain(entity: SearchBackedShareEntity): ShareEntityDescriptor {
  const domain: SearchDomainDescriptor = SEARCH_DOMAINS[entity];
  return {
    entity,
    recordType: domain.recordType,
    moduleLabel: domain.label,
    permissionKey: domain.permissionKey,
    page: domain.page,
    source: 'search',
  };
}

/**
 * Corporate Assessment family. There is deliberately NO exact-record
 * deep link today: the Corporate Assessment page consumes no
 * navParams / highlightId, so a share link opens the page generically
 * (the honest "open page" label — never an invented route). Records
 * are authorized through the assessment module's own subject-scope
 * guard (lib/assessment/service assessmentSubjectInScope).
 */
const ASSESSMENT_DESCRIPTOR_BASE = {
  moduleLabel: 'التقييم المؤسسي والتحسين',
  permissionKey: 'corporateAssessment',
  page: 'corporateAssessment',
  source: 'assessment',
} as const;

export const SHARE_ENTITIES: Record<ShareEntityType, ShareEntityDescriptor> = {
  qualityDeductions: fromSearchDomain('qualityDeductions'),
  hrDeductions: fromSearchDomain('hrDeductions'),
  qualityObservations: fromSearchDomain('qualityObservations'),
  followUps: fromSearchDomain('followUps'),
  complaints: fromSearchDomain('complaints'),
  capaCases: fromSearchDomain('capaCases'),
  employees: fromSearchDomain('employees'),
  requests: fromSearchDomain('requests'),
  attendance: fromSearchDomain('attendance'),
  travelDeals: fromSearchDomain('travelDeals'),
  monthSnapshots: fromSearchDomain('monthSnapshots'),
  corporateAssessment: { entity: 'corporateAssessment', recordType: 'تقييم مؤسسي', ...ASSESSMENT_DESCRIPTOR_BASE },
  assessmentFinding: { entity: 'assessmentFinding', recordType: 'نتيجة تقييم', ...ASSESSMENT_DESCRIPTOR_BASE },
  assessmentImprovementAction: { entity: 'assessmentImprovementAction', recordType: 'إجراء تحسين', ...ASSESSMENT_DESCRIPTOR_BASE },
};

/** Registry iteration order (stable). */
export const SHARE_ENTITY_ORDER: ShareEntityType[] = Object.keys(SHARE_ENTITIES) as ShareEntityType[];

export function isShareEntityType(value: unknown): value is ShareEntityType {
  return (
    typeof value === 'string'
    && Object.prototype.hasOwnProperty.call(SHARE_ENTITIES, value)
  );
}

export function isAssessmentShareEntity(entity: ShareEntityType): entity is AssessmentShareEntity {
  return SHARE_ENTITIES[entity].source === 'assessment';
}

export function shareEntityDescriptor(entity: ShareEntityType): ShareEntityDescriptor {
  return SHARE_ENTITIES[entity];
}

/** True when a share message's body is the type-only neutral text (no personal note). */
export function isNeutralShareBody(body: string | null | undefined, entity: ShareEntityType): boolean {
  return typeof body === 'string' && body === neutralShareBody(shareEntityDescriptor(entity).recordType);
}

/**
 * Parse an unknown reference against the registry allowlist. The id
 * grammar is injected (lib/sharing/share-links owns it) so every route
 * composes the SAME two checks and none can accept an unchecked
 * reference.
 */
export function parseSharedRecordRef(
  value: unknown,
  isValidId: (id: unknown) => id is string,
): { ok: true; ref: { entity: ShareEntityType; id: string } } | { ok: false; error: string } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, error: 'مرجع السجل غير صالح' };
  }
  const { entity, id } = value as Record<string, unknown>;
  if (typeof entity !== 'string' || !isShareEntityType(entity)) {
    return { ok: false, error: 'نوع السجل غير مدعوم' };
  }
  if (!isValidId(id)) {
    return { ok: false, error: 'معرّف السجل غير صالح' };
  }
  return { ok: true, ref: { entity, id } };
}
