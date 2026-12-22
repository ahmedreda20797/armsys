// src/lib/sharing/types.ts
// ══════════════════════════════════════════════════════════════
//  QNALYS Sharing — DOMAIN TYPES
//
//  Universal sharing & internal forwarding (copy link + forward to a
//  QNALYS Connect conversation) for ANY registered record.
//
//  THE CONTRACT OF THE WHOLE MODULE (§SHARE-IS-NOT-AUTHORIZATION):
//    Sharing NEVER grants, extends, bypasses or modifies a recipient's
//    permissions. A shared reference is a POINTER (entity type + record
//    id) and nothing else:
//      • it is never stored with a title, a description or a preview;
//      • every preview is computed SERVER-SIDE for the CURRENT viewer
//        at read time (never from the sender's permissions, never
//        cached across users);
//      • a viewer without the source page permission + record scope
//        receives a NEUTRAL state — no title, no names, no metadata.
//
//  Pure type contracts — this module imports NOTHING (no server-only,
//  no db, no React), so it is safe on both sides of the boundary
//  (same doctrine as lib/connect/types).
// ══════════════════════════════════════════════════════════════

/**
 * Shareable entity types — the CLOSED vocabulary of the entity
 * registry (lib/sharing/share-entities). A type exists here ONLY if
 * its canonical table, source page and permission key exist in the
 * codebase (never an invented record type or route).
 *
 *  • the first eleven delegate to the Global Search domain registry
 *    (lib/search/search-domains) — the canonical table / permission
 *    key / page / scope doctrine binding;
 *  • the last three are the Corporate Assessment family, authorized
 *    through the assessment module's own subject-scope guard.
 */
export type ShareEntityType =
  | 'qualityDeductions'
  | 'hrDeductions'
  | 'qualityObservations'
  | 'followUps'
  | 'complaints'
  | 'capaCases'
  | 'employees'
  | 'requests'
  | 'attendance'
  | 'travelDeals'
  | 'monthSnapshots'
  | 'corporateAssessment'
  | 'assessmentFinding'
  | 'assessmentImprovementAction';

export const ASSESSMENT_SHARE_ENTITIES = [
  'corporateAssessment',
  'assessmentFinding',
  'assessmentImprovementAction',
] as const satisfies readonly ShareEntityType[];

export type AssessmentShareEntity = (typeof ASSESSMENT_SHARE_ENTITIES)[number];

/** Entity types whose canonical binding is a Global Search domain. */
export type SearchBackedShareEntity = Exclude<ShareEntityType, AssessmentShareEntity>;

/**
 * Hard cap on references per resolve request (bounded work — §PERFORMANCE).
 * Lives in the pure contracts so the CLIENT hook and the SERVER route
 * enforce the same bound without the client importing server-only code.
 */
export const MAX_SHARE_REFS_PER_REQUEST = 25;

/**
 * The NEUTRAL body of a share message that carries no personal note.
 * A Connect message must have a body (it drives the conversation-list
 * preview, in-conversation search, pins and notifications) — for a
 * shared record that body names ONLY the record TYPE (a category, not
 * record data), so no title, name or description ever reaches those
 * member-wide surfaces. The bubble hides it (the card is the content).
 */
export const SHARE_NEUTRAL_BODY_PREFIX = 'مشاركة ';

export function neutralShareBody(recordType: string): string {
  return `${SHARE_NEUTRAL_BODY_PREFIX}${recordType}`;
}

/**
 * THE shared reference — a pointer to the ORIGINAL record. This is the
 * only sharing payload that is ever persisted inside a Connect message
 * or encoded in a link. Deliberately carries NO display data.
 */
export interface SharedRecordRef {
  entity: ShareEntityType;
  id: string;
}

/**
 * Authorization outcome of resolving a reference for ONE viewer.
 *
 *  granted     — the viewer holds the source page permission AND the
 *                record is inside their scope: a display projection is
 *                returned.
 *  restricted  — the viewer lacks the SOURCE PAGE permission (Scenario
 *                1). The record is never read for them.
 *  unavailable — the record is missing/archived, or exists but lies
 *                outside the viewer's scope (Scenario 2). Both cases
 *                are deliberately INDISTINGUISHABLE (anti-enumeration —
 *                the same doctrine as every detail route).
 */
export type ShareAccess = 'granted' | 'restricted' | 'unavailable';

/**
 * Per-VIEWER card payload (API DTO). Computed server-side for the
 * current viewer on EVERY read — never stored, never forwarded from
 * the sender. Display fields are present ONLY when access is
 * 'granted'; they are a lightweight projection of the record (title,
 * subtitle, a few metadata facts, status, date) — never the raw record
 * and never a sensitive field.
 */
export interface SharedRecordCardView {
  entity: ShareEntityType;
  id: string;
  access: ShareAccess;
  /** Arabic singular record type (card header) — granted only. */
  recordType?: string;
  /** Primary display text. */
  title?: string;
  /** Secondary display text (e.g. the employee name). */
  subtitle?: string;
  /** Small display-only facts. */
  metadata?: string[];
  /** Display date. */
  date?: string;
  /** Arabic-labelled status. */
  status?: string;
  /** Raw status value — navigation-layer input ONLY (never rendered). */
  statusValue?: string;
  /** Record month 'YYYY-MM' — navigation-layer input for month-filtered pages. */
  month?: string;
}

/** Stable map key for one reference (batch de-duplication). */
export function sharedRecordKey(entity: string, id: string): string {
  return `${entity}/${id}`;
}

/** Shape guard for an unknown value → SharedRecordRef (fail closed). */
export function isSharedRecordRef(value: unknown): value is SharedRecordRef {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const ref = value as Record<string, unknown>;
  return typeof ref.entity === 'string' && typeof ref.id === 'string';
}
