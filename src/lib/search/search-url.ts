// ══════════════════════════════════════════════════════════════
//  Global Search — evidence URL matching helpers (§URL-EVIDENCE)
//
//  Extends the existing lexical matcher with URL-aware matching for
//  evidence link fields (§EVIDENCE-ITEMS 'link' items). PURE and
//  client-safe — no server imports, and the STORED URL is never
//  rewritten: every normalization here is an in-memory match-time
//  projection (same doctrine as search-normalize.ts).
//
//  What it enables (spec §4):
//    • a pasted FULL URL, its domain, a path slice or the distinctive
//      identifier inside the path all find the parent record;
//    • safe variation tolerance: scheme, «www.», query string,
//      fragment, trailing slash, percent-encoding and domain case are
//      canonicalized on BOTH sides before matching.
//
//  Deliberate security posture (spec §6):
//    • query strings and fragments are EXCLUDED from matching — signed
//      access tokens and private parameters in evidence URLs must
//      never become search keys. A full-URL query still matches its
//      record because both sides drop the same variation.
//    • overly-broad guard: scheme/TLD/file-extension stop tokens and
//      sub-3-character terms never match an evidence field alone
//      (they would otherwise match nearly every record with a URL).
//
//  Case policy: matching is case-INSENSITIVE across the whole URL —
//  domains must match case-insensitively and evidence URLs are
//  user-entered free text where path case is unreliable. The stored
//  value stays untouched; only the match-time copy is lowered (by
//  normalizeForSearch, exactly like every other searchable field).
// ══════════════════════════════════════════════════════════════

import { parseSafeHttpUrl } from '@/lib/quality-observations/evidence';
import { normalizeForSearch } from './search-normalize';

/** Arabic source label surfaced in matchedFields for evidence links.
 *  Already present in EN_MAP («رابط الدليل» → 'Evidence link'). */
export const EVIDENCE_FIELD_LABEL = 'رابط الدليل';

/** Scheme + authority marker («https://…», «ftp://…» …). */
const SCHEMED_URL = /^[a-z][a-z0-9+.-]*:\/\//i;

/** A string that is deliberately treated as URL-shaped input. */
export function isUrlShaped(value: string): boolean {
  const trimmed = value.trim();
  return SCHEMED_URL.test(trimmed) || /^www\./i.test(trimmed);
}

/** Percent-decode ONE path segment; malformed sequences survive verbatim. */
function decodeSegment(segment: string): string {
  if (!segment.includes('%')) return segment;
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * The CANONICAL MATCHING CORE of a URL: host (minus «www.») + decoded
 * path, with scheme/query/fragment/trailing slash removed.
 *
 * Returns null for input that is not URL-shaped — callers keep the
 * original text (plain identifiers and ordinary terms are never
 * mangled by URL surgery).
 */
export function canonicalEvidenceUrlCore(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed === '' || !isUrlShaped(trimmed)) return null;

  let hostAndPath: string | null = null;
  // Prefer the WHATWG parser (validates + lowercases the host and
  // canonicalizes encoding) for anything that parses as safe http(s).
  const safe = parseSafeHttpUrl(trimmed);
  if (safe) {
    try {
      const parsed = new URL(safe);
      hostAndPath = `${parsed.host.replace(/^www\./i, '')}${parsed.pathname
        .split('/')
        .map(decodeSegment)
        .join('/')}`;
    } catch {
      hostAndPath = null;
    }
  } else {
    // URL-shaped junk (malformed structure) — string surgery, never throws.
    const body = trimmed
      .replace(SCHEMED_URL, '')
      .replace(/^www\./i, '')
      .split(/[?#]/)[0];
    hostAndPath = body.split('/').map(decodeSegment).join('/');
  }

  if (hostAndPath === null) return null;
  const core = hostAndPath.replace(/\/+$/, '');
  return core === '' ? null : core;
}

/**
 * Map query terms onto their evidence-URL cores: a URL-shaped term
 * (pasted full URL, «www.…» host…) becomes its canonical core so it
 * matches the equally-canonicalized stored value; every other term is
 * returned UNCHANGED (existing search behavior is untouched).
 *
 * The mapped core re-passes normalizeForSearch so percent-decoded
 * Arabic segments meet the value side through the SAME normalization
 * (hamza/alef unification, lowercase…).
 */
export function evidenceUrlTerms(terms: string[]): string[] {
  return terms.map((term) => {
    const core = canonicalEvidenceUrlCore(term);
    return core === null ? term : normalizeForSearch(core);
  });
}

// ── overly-broad fragment guard (spec §4) ───────────────────────

/** Terms shorter than this never match an evidence field alone. */
export const MIN_EVIDENCE_TERM_LENGTH = 3;

/**
 * Generic URL vocabulary that must never open an evidence match BY
 * ITSELF: scheme names, «www», the most common TLDs and file
 * extensions. Searching them still works on every regular field —
 * the guard is evidence-field-scoped.
 */
const URL_STOP_TOKENS: ReadonlySet<string> = new Set([
  'http', 'https', 'www', 'com', 'net', 'org', 'edu', 'gov', 'io',
  'html', 'htm', 'php', 'aspx', 'jsp', 'index',
]);

/** True when ONE normalized term is too generic to match evidence URLs. */
export function isGenericUrlTerm(term: string): boolean {
  return term.length < MIN_EVIDENCE_TERM_LENGTH || URL_STOP_TOKENS.has(term);
}
