'use client';

// ══════════════════════════════════════════════════════════════
//  Print report store — the dedicated print/PDF architecture
//
//  §PRINT (Requirement 7): browser-printing the app shell produces a
//  broken report (sidebar, clipped tabs, floating UI). Instead, any
//  report section can call `openPrintReport(model)` with a clean
//  DATA-ONLY report model; <PrintReportHost/> (mounted once in the
//  app shell) renders it as a dedicated A4 document overlay. While
//  the overlay is open, `window.print()` prints THE DOCUMENT — the
//  app shell is hidden via a body class (see globals.css).
//
//  The model is intentionally generic (stats + sections + tables) so
//  every report maps into it WITHOUT new print layouts per module.
// ══════════════════════════════════════════════════════════════

import { create } from 'zustand';

/** One KPI stat chip in the printed header area. */
export interface PrintStat {
  label: string;
  value: string | number;
  hint?: string;
}

/** One printed table. `rows` cells are pre-formatted strings/numbers. */
export interface PrintTable {
  columns: string[];
  rows: Array<Array<string | number>>;
  /** Optional per-column alignment override (LTR numbers etc.). */
  ltrColumns?: number[];
}

export interface PrintSection {
  heading?: string;
  stats?: PrintStat[];
  table?: PrintTable;
  /** Free paragraphs (explanations, notes) — rendered above the table. */
  paragraphs?: string[];
}

/** Structured subject identity for the printed header (§PRINT-HEADER).
 *  Employee reports: real name/code/team/department from authoritative
 *  sources. Department/organization reports: name/department only. */
export interface PrintReportIdentity {
  name?: string | null;
  code?: string | null;
  team?: string | null;
  department?: string | null;
  position?: string | null;
  /** §REPORT-IDENTITY — the direct manager (context fact, optional). */
  manager?: string | null;
  /**
   * §REPORT-IDENTITY — localized employment-status label, carried ONLY
   * when it applies (the live header surfaces it solely for non-active
   * employees). Null/undefined = active, nothing to flag.
   */
  employmentStatusLabel?: string | null;
}

/** The complete, clean report document model. */
export interface PrintReportModel {
  /** Report title (e.g. ملخص الجودة). */
  title: string;
  /** Subject line — employee name, scope, etc. */
  subject?: string;
  /** Structured identity rendered in the header (employee reports). */
  identity?: PrintReportIdentity;
  /** Report period label (e.g. سبتمبر 2026). */
  period?: string;
  /** When the underlying data was generated (ISO). */
  generatedAt?: string;
  /** Headline stats under the title. */
  stats?: PrintStat[];
  sections: PrintSection[];
  /** Footer note (e.g. audit/explainability line). */
  footerNote?: string;
}

/**
 * §REPORT-IDENTITY (Part 7.3) — the ONE composition of the browser
 * print/PDF title: report name — subject — period. Chrome's "Save as
 * PDF" uses document.title as the suggested filename, so this is what
 * makes the downloaded PDF carry a descriptive name. Consumed by the
 * BrowserTitleController (so the title observer never fights the
 * print overlay) — never set ad-hoc by individual hosts.
 */
export function printDocumentTitleOf(model: PrintReportModel): string {
  const parts = [
    model.title,
    model.identity?.name ?? model.subject,
    model.period,
  ]
    .map((s) => (typeof s === 'string' ? s.trim() : ''))
    .filter((s) => s.length > 0);
  return `${parts.join(' - ')} | QNALYS`;
}

interface PrintReportState {
  report: PrintReportModel | null;
  openPrintReport: (report: PrintReportModel) => void;
  closePrintReport: () => void;
}

export const usePrintReportStore = create<PrintReportState>((set) => ({
  report: null,
  openPrintReport: (report) => set({ report }),
  closePrintReport: () => set({ report: null }),
}));

/**
 * Standalone convenience wrapper for event handlers: push a report
 * model into the shared host WITHOUT subscribing to the store
 * (`usePrintReportStore.getState()`), so print buttons never re-render
 * their components.
 */
export function openPrintReport(report: PrintReportModel): void {
  usePrintReportStore.getState().openPrintReport(report);
}

/** Close the print overlay from outside React (Escape wiring etc.). */
export function closePrintReport(): void {
  usePrintReportStore.getState().closePrintReport();
}
