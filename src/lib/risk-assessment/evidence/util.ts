// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — evidence utilities
//
//  Date/month attribution keeps the SAME shape tolerance the v1
//  factor counting has always applied (risk-intelligence/factors):
//  YYYY-MM* prefixes, DD/MM/YYYY display dates, MM/YYYY labels.
//  Unattributable shapes stay null — never guessed.
// ══════════════════════════════════════════════════════════════

import { RISK_MONTH_FIELDS } from '@/lib/risk-intelligence/factors';
import type { RiskSource } from '../types';

/** Per-table attribution fields — shared with v1 so both engines agree. */
export const SOURCE_MONTH_FIELDS: Record<Exclude<RiskSource, 'attendance'>, readonly string[]> = {
  followUp: RISK_MONTH_FIELDS.followUps,
  qualityDeduction: RISK_MONTH_FIELDS.qualityDeductions,
  hrDeduction: RISK_MONTH_FIELDS.hrDeductions,
  complaint: RISK_MONTH_FIELDS.complaints,
  capa: RISK_MONTH_FIELDS.capaCases,
  // Observations carry a stored `month` key plus a DD/MM/YYYY display date.
  observation: ['month', 'observationDate'],
};

const ISO_PREFIX = /^(\d{4})-(\d{2})/;

/**
 * ISO day (YYYY-MM-DD) from the stored date shapes: ISO timestamps,
 * YYYY-MM-DD, DD/MM/YYYY display dates. null when not derivable.
 */
export function isoDayOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (/^\d{4}-\d{2}-\d{2}T/.test(v)) return v.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v.slice(0, 10);
  const display = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v);
  if (display) return `${display[3]}-${display[2]}-${display[1]}`;
  return null;
}

/** YYYY-MM of a record via its source's own stored date fields. */
export function monthKeyOfRecord(
  record: Record<string, unknown>,
  fields: readonly string[],
): string | null {
  for (const field of fields) {
    const v = record[field];
    if (typeof v !== 'string') continue;
    const iso = ISO_PREFIX.exec(v);
    if (iso) return `${iso[1]}-${iso[2]}`;
    const display = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v);
    if (display) return `${display[3]}-${display[2]}`;
    const label = /^(\d{2})\/(\d{4})$/.exec(v);
    if (label) return `${label[2]}-${label[1]}`;
  }
  return null;
}

/** Stable evidence key: `${source}:${recordId}`. */
export function evidenceKey(source: RiskSource, recordId: string | null | undefined): string {
  return `${source}:${String(recordId ?? '')}`;
}
