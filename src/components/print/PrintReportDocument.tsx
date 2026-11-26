'use client';

// ══════════════════════════════════════════════════════════════
//  PrintReportHost — the dedicated print/PDF surface (§PRINT)
//
//  Renders the clean A4 report document as a full-screen overlay
//  (acts as a live preview on screen). While it is open:
//    • the app root is hidden in print via body.print-report-open
//      (globals.css) — the sidebar/navigation NEVER reach the paper;
//    • the toolbar (طباعة/إغلاق) is .no-print;
//    • the document itself uses @page A4 rules, repeated table
//      headers, page-break-safe blocks and full RTL Arabic support.
//
//  §I18N-BOUNDARY — the print model is already split at the adapters:
//    UI-OWNED (title, headings, column headers, stat labels, fixed
//    field labels, footer) → claimed with <T> and translated.
//    BUSINESS DATA (identity fields, stat values, table cells,
//    subject, paragraphs) → rendered EXACTLY as provided — never
//    translated, never rewritten.
//
//  This is a REAL report layout — not a screenshot of the dashboard:
//  no sidebar, no navigation, no tabs, no interactive chrome.
// ══════════════════════════════════════════════════════════════

import { useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePrintReportStore, type PrintReportModel, type PrintSection } from './print-report-store';
import { formatDateTime } from '@/lib/i18n/format';
import { T } from '@/lib/i18n/T';
import { translateUIText } from '@/lib/i18n/ui-text';
import { useLanguage } from '@/lib/i18n/language-context';

const dash = (v: unknown): string =>
  v === null || v === undefined || v === '' ? '—' : String(v);

const fmtGenerated = (iso?: string): string => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return formatDateTime(d, undefined, { dateStyle: 'long', timeStyle: 'short' });
};

function StatChips({ stats }: { stats?: PrintReportModel['stats'] }) {
  if (!stats || stats.length === 0) return null;
  return (
    <div className="print-stats-grid">
      {stats.map((s, i) => (
        <div key={i} className="print-stat">
          <span className="print-stat-label"><T>{s.label}</T></span>
          {/* value + hint: hint is adapter-generated system vocabulary;
              the VALUE itself is business data and renders raw. */}
          <span className="print-stat-value">{dash(s.value)}</span>
          {s.hint ? <span className="print-stat-hint"><T>{s.hint}</T></span> : null}
        </div>
      ))}
    </div>
  );
}

function SectionBlock({ section }: { section: PrintSection }) {
  return (
    <section className="print-section">
      {section.heading ? <h2 className="print-section-heading"><T>{section.heading}</T></h2> : null}
      {/* paragraphs: system methodology / data-quality notes — rendered
          verbatim, never rewritten by the language switch. */}
      {section.paragraphs?.map((p, i) => (
        <p key={i} className="print-paragraph">{p}</p>
      ))}
      {section.stats && section.stats.length > 0 ? <StatChips stats={section.stats} /> : null}
      {section.table && section.table.rows.length > 0 ? (
        <table className="print-table">
          <thead>
            <tr>
              {/* column headers are application-owned report terminology */}
              {section.table.columns.map((c, i) => (
                <th key={i}><T>{c}</T></th>
              ))}
            </tr>
          </thead>
          <tbody>
            {section.table.rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, c) => (
                  <td key={c} className={section.table!.ltrColumns?.includes(c) ? 'print-td-ltr' : undefined}>
                    {dash(cell)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {section.table && section.table.rows.length === 0 ? (
        <p className="print-paragraph print-muted"><T>لا توجد بيانات لهذا القسم في الفترة المحددة.</T></p>
      ) : null}
    </section>
  );
}

export function PrintReportDocument({ model }: { model: PrintReportModel }) {
  const { locale } = useLanguage();
  const generated = fmtGenerated(model.generatedAt) || fmtGenerated(new Date().toISOString());
  // §PRINT-HEADER — RTL professional report header:
  //   START (first flex child in RTL): report title + the subject's
  //   real identity in TWO compact rows (§5) — the NAME row (name +
  //   code) and ONE context line (position · department · team ·
  //   manager, empties omitted). Identity fields render only when the
  //   model actually carries them.
  //   END: the Qnalys print logo ALONE — /qnlys-print.svg already
  //   contains the full wordmark; no second "Qnalys" text under it.
  //
  //   §I18N-BOUNDARY — identity VALUES (name, code, department, team,
  //   position) are business data: rendered exactly as stored. Only
  //   the fixed field labels around them are claimed UI.
  const identity = model.identity;
  // §5 COMPACT IDENTITY — the employee CODE leads ONE dot-separated
  // context line (code · position · department · team · manager);
  // §REPORT-IDENTITY — the employee is the subject, these are context,
  // never the headline.
  const contextSegments = [
    identity?.position ?? null,
    identity?.department ?? null,
    identity?.team ?? null,
    identity?.manager ?? null,
  ]
    .filter((v): v is string => typeof v === 'string' && v.trim() !== '')
    // §PRINT-IDENTITY — these are four SEPARATE fields; an employee whose
    // department equals their team (common in sales-team orgs) printed the
    // same value twice (duplicate React keys AND a duplicated segment on
    // paper). The context line shows each distinct value once, keeping the
    // first occurrence's stored text.
    .filter((v, i, all) => all.findIndex((other) => other.trim() === v.trim()) === i);
  return (
    <div className="print-doc" lang={locale}>
      {/* Header — report identity + period */}
      <header className="print-doc-header">
        <div className="print-doc-header-row">
          {/* START: title + compact stacked identity + meta */}
          <div className="print-doc-identity">
            <h1 className="print-doc-title"><T>{model.title}</T></h1>
            {identity?.name ? (
              <div className="print-doc-subject">
                {/* §REPORT-IDENTITY — the EMPLOYEE is the primary subject;
                    the code + org context are ONE secondary line beneath. */}
                <p className="print-doc-subject-name">{identity.name}</p>
                {identity.code || contextSegments.length > 0 ? (
                  <p className="print-doc-subject-line">
                    {identity.code && (
                      <span className="print-doc-subject-code" dir="ltr">{identity.code}</span>
                    )}
                    {contextSegments.map((segment, i) => (
                      <span key={`${i}-${segment}`}>
                        {(i > 0 || identity.code) && <span className="print-doc-sep"> · </span>}
                        {segment}
                      </span>
                    ))}
                  </p>
                ) : null}
                {identity.employmentStatusLabel ? (
                  <p className="print-doc-subject-line"><T>حالة التوظيف: </T>{identity.employmentStatusLabel}</p>
                ) : null}
              </div>
            ) : model.subject ? (
              <p className="print-doc-subject-meta"><strong><T>النطاق: </T></strong> {model.subject}</p>
            ) : null}
            <div className="print-doc-meta-inline">
              {model.period ? <span><strong><T>الفترة: </T></strong>{model.period}</span> : null}
              <span><strong><T>تاريخ الإنشاء: </T></strong>{generated}</span>
            </div>
          </div>
          {/* END: the Qnalys print logo (dark wordmark for white paper) —
              the asset IS the complete brand mark; nothing under it. */}
          <div className="print-doc-logo" dir="ltr">
            <img src="/qnlys-print.svg" alt="Qnalys" style={{ height: 44, width: 'auto', objectFit: 'contain' }} />
          </div>
        </div>
        <hr className="print-doc-rule" />
      </header>

      {model.stats && model.stats.length > 0 ? <StatChips stats={model.stats} /> : null}

      {model.sections.map((section, i) => (
        <SectionBlock key={i} section={section} />
      ))}

      <footer className="print-doc-footer">
        <hr className="print-doc-rule print-doc-footer-rule" />
        <div className="print-doc-footer-row">
          {/* §I18N-BOUNDARY — footerNote is rendered RAW: static adapter
              footers localize themselves via ui(); dynamic footers embed
              business data (e.g. a user-named KPI scheme) and must never
              re-enter the translation engine. */}
          <span>{model.footerNote ?? <T>تقرير رسمي — يعكس البيانات المعروضة على الشاشة للفترة المحددة.</T>}</span>
          <span className="print-doc-footer-brand" dir="ltr">Qnalys</span>
        </div>
      </footer>
    </div>
  );
}

export function PrintReportHost() {
  const report = usePrintReportStore((s) => s.report);
  const close = usePrintReportStore((s) => s.closePrintReport);
  const { locale } = useLanguage();
  const scrollRef = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);

  // While the print view is open the app shell hides itself in print
  // (body class) and page scrolling is locked behind the overlay.
  useEffect(() => {
    if (!report) return;
    document.body.classList.add('print-report-open');
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // §FOCUS — move focus into the overlay so keyboard users are not
    // left interacting with the hidden background; restore on close.
    previousFocus.current = document.activeElement as HTMLElement | null;
    const focusTarget = scrollRef.current ?? document.body;
    focusTarget.focus({ preventScroll: true });
    return () => {
      document.body.classList.remove('print-report-open');
      document.body.style.overflow = prevOverflow;
      // Restore focus to the element that had it before the preview opened.
      if (previousFocus.current && document.body.contains(previousFocus.current)) {
        previousFocus.current.focus({ preventScroll: true });
      }
    };
  }, [report]);

  // ESC closes the preview (mirrors the modal convention).
  useEffect(() => {
    if (!report) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [report, close]);

  // §SCROLL-TRAP — wheel/touch on the preview must never scroll the
  // hidden background. When the document scroll container reaches an
  // edge, the event is consumed instead of bubbling to the body.
  const trapScroll = useCallback(
    (e: WheelEvent | TouchEvent) => {
      const el = scrollRef.current;
      if (!el) return;
      const { scrollTop, scrollHeight, clientHeight } = el;
      const atTop = scrollTop <= 0;
      const atBottom = scrollTop + clientHeight >= scrollHeight;
      const delta = 'deltaY' in e ? (e as WheelEvent).deltaY : 0;
      const goingUp = delta < 0;
      const goingDown = delta > 0;
      if ((atTop && goingUp) || (atBottom && goingDown)) {
        e.preventDefault();
      }
    },
    [],
  );

  useEffect(() => {
    if (!report) return;
    const el = scrollRef.current;
    el?.addEventListener('wheel', trapScroll, { passive: false });
    el?.addEventListener('touchmove', trapScroll, { passive: false });
    return () => {
      el?.removeEventListener('wheel', trapScroll);
      el?.removeEventListener('touchmove', trapScroll);
    };
  }, [report, trapScroll]);

  if (!report) return null;

  return createPortal(
    <div className="print-overlay" role="dialog" aria-modal="true" aria-label={translateUIText(`معاينة الطباعة — ${report.title}`, locale)} onPointerDown={(e) => {
      // §BACKDROP — clicking the backdrop (outside the document and
      // toolbar) closes the preview instead of reaching the background.
      if (e.target === e.currentTarget) close();
    }}>
      <div className="print-overlay-toolbar no-print">
        <p className="print-overlay-title"><T>معاينة الطباعة — </T>{report.title}</p>
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={() => window.print()} className="gap-1.5">
            <Printer className="size-4" />
            <T>طباعة / حفظ PDF</T>
          </Button>
          <Button size="sm" variant="outline" onClick={close} className="gap-1.5">
            <X className="size-4" />
            <T>إغلاق</T>
          </Button>
        </div>
      </div>
      <div className="print-overlay-scroll" ref={scrollRef}>
        <PrintReportDocument model={report} />
      </div>
    </div>,
    document.body,
  );
}
