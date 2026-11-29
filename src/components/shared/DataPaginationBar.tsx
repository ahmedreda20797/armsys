'use client';

// ══════════════════════════════════════════════════════════════
//  DataPaginationBar — THE shared pagination control
//  (Global Fix task · Part 2 — unified data pagination)
//
//  The Travel page's PaginationBar is the design and behavior
//  reference: first / prev / windowed page numbers / next / last on
//  one side, the displayed range ("1–50 من 2,450", locale digits) and
//  the page-size Select on the other. This component generalizes it
//  for every high-volume data page — same visual language, same
//  interaction contract, plus the states Travel never needed:
//
//    • loading   — a quiet spinner beside the range (data refreshing)
//    • disabled  — every control inert (e.g. a dialog/host overlay)
//    • empty     — renders NOTHING when total is 0 (the page owns its
//                  own empty state; an empty pager is noise)
//    • 'all'     — an optional page-size sentinel. The component only
//                  DISPLAYS it; the safety policy (a hard server-side
//                  cap + truncated paging) belongs to the API route —
//                  never an unlimited browser load.
//
//  UI only: it holds NO data fetching and NO fetch-specific state.
//  Pagination state lives in usePaginationState(); data fetching in
//  each page's existing hooks.
//
//  RTL: identical geometry to Travel — ChevronRight is "previous"
//  under RTL, active page brand-filled, numbered buttons locale-
//  formatted. Responsive: the size selector and range wrap under the
//  window on narrow screens.
// ══════════════════════════════════════════════════════════════

import { memo } from 'react';
import { ChevronsLeft, ChevronsRight, ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { useLanguage } from '@/lib/i18n/language-context';
import { T } from '@/lib/i18n/T';
import { formatInteger } from '@/lib/i18n/format';
import { cn } from '@/lib/utils';

/** A page-size option: a concrete size, or the 'all' sentinel. */
export type PageSizeOption = number | 'all';

export const DEFAULT_PAGE_SIZE_OPTIONS: PageSizeOption[] = [25, 50, 100];

export interface DataPaginationBarProps {
  /** 1-based current page (server-authoritative when available). */
  page: number;
  totalPages: number;
  /** Total records behind the pagination (drives the range display). */
  total: number;
  /** The EFFECTIVE page size — for 'all', the server's resolved cap. */
  pageSize: number;
  /**
   * The USER'S chosen option, when it is a sentinel ('all'): drives
   * the selector's displayed value while `pageSize` (the server's
   * effective cap) drives the range math. Absent = derive from
   * `pageSize` (numeric-only surfaces).
   */
  pageSizeChoice?: PageSizeOption;
  onPageChange: (page: number) => void;
  /** Omit to hide the size selector entirely (fixed-size surfaces). */
  onPageSizeChange?: (size: PageSizeOption) => void;
  /** Sizes offered in the selector; include 'all' to expose it. */
  pageSizeOptions?: PageSizeOption[];
  /** Data refreshing — quiet spinner, controls stay usable. */
  loading?: boolean;
  /** Every control inert (the surface is busy or locked). */
  disabled?: boolean;
  /**
   * Travel parity: render nothing on a single page. Default FALSE —
   * with a size selector the bar must stay visible so the user can
   * change the page size even when one page suffices.
   */
  hideWhenSinglePage?: boolean;
  className?: string;
}

/** The pager window: all pages up to 7; otherwise 1 · … · around · … · last. */
export function paginationWindow(page: number, totalPages: number): Array<number | 'ellipsis'> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages: Array<number | 'ellipsis'> = [1];
  if (page > 3) pages.push('ellipsis');
  const start = Math.max(2, page - 1);
  const end = Math.min(totalPages - 1, page + 1);
  for (let i = start; i <= end; i++) pages.push(i);
  if (page < totalPages - 2) pages.push('ellipsis');
  pages.push(totalPages);
  return pages;
}

/** The displayed range for the footer line: "1–50" (never inverted, clamped). */
export function displayedRange(page: number, pageSize: number, total: number): { start: number; end: number } {
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);
  return { start, end };
}

export const DataPaginationBar = memo(function DataPaginationBar({
  page, totalPages, total, pageSize, pageSizeChoice,
  onPageChange, onPageSizeChange,
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
  loading = false, disabled = false,
  hideWhenSinglePage = false,
  className,
}: DataPaginationBarProps) {
  const { locale } = useLanguage();

  if (total === 0) return null;
  if (hideWhenSinglePage && totalPages <= 1) return null;

  const { start, end } = displayedRange(page, pageSize, total);
  const atStart = page <= 1;
  const atEnd = page >= totalPages;
  const inert = disabled || loading;
  const selectValue = pageSizeChoice !== undefined ? String(pageSizeChoice) : String(pageSize);

  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-3 px-1 print:hidden',
        className,
      )}
      role="navigation"
      aria-label="pagination"
    >
      {/* ── Range + page size (leading side under RTL) ── */}
      <div className="flex items-center gap-2 text-xs text-slate-400">
        {loading && <Loader2 className="size-3.5 animate-spin text-slate-500" aria-hidden="true" />}
        <span className="tabular-nums">
          {formatInteger(start, locale)}-{formatInteger(end, locale)} <T>من</T> {formatInteger(total, locale)}
        </span>
        {onPageSizeChange && pageSizeOptions.length > 0 && (
          <Select
            value={selectValue}
            onValueChange={(v) => {
              if (v === 'all') onPageSizeChange('all');
              else onPageSizeChange(Number(v));
            }}
            disabled={disabled}
          >
            <SelectTrigger
              aria-label="rows-per-page"
              className="bg-slate-800/50 border-slate-700/50 text-white h-7 w-24 text-[11px]"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {pageSizeOptions.map((opt) => (
                <SelectItem key={String(opt)} value={String(opt)} className="text-white text-xs">
                  {opt === 'all'
                    ? <T>الكل</T>
                    : <>{formatInteger(opt, locale)} <T>/ صفحة</T></>}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      {/* ── Navigation window ── */}
      <div className="flex items-center gap-1">
        <Button
          variant="ghost" size="icon"
          onClick={() => onPageChange(1)} disabled={inert || atStart}
          className="size-7 text-slate-500 hover:text-white"
          aria-label="first-page"
        >
          <ChevronsLeft className="size-3.5" />
        </Button>
        <Button
          variant="ghost" size="icon"
          onClick={() => onPageChange(page - 1)} disabled={inert || atStart}
          className="size-7 text-slate-500 hover:text-white"
          aria-label="previous-page"
        >
          <ChevronRight className="size-3.5" />
        </Button>
        {paginationWindow(page, totalPages).map((p, i) =>
          p === 'ellipsis' ? (
            <span key={`e${i}`} className="text-slate-500 px-1 select-none" aria-hidden="true">...</span>
          ) : (
            <Button
              key={p}
              variant={page === p ? 'default' : 'ghost'}
              size="icon"
              onClick={() => onPageChange(p)}
              disabled={inert}
              className={cn(
                'size-7 text-xs',
                page === p ? 'bg-brand-600 text-white hover:bg-brand-700' : 'text-slate-500 hover:text-white',
              )}
              aria-current={page === p ? 'page' : undefined}
            >
              {formatInteger(p, locale)}
            </Button>
          ),
        )}
        <Button
          variant="ghost" size="icon"
          onClick={() => onPageChange(page + 1)} disabled={inert || atEnd}
          className="size-7 text-slate-500 hover:text-white"
          aria-label="next-page"
        >
          <ChevronLeft className="size-3.5" />
        </Button>
        <Button
          variant="ghost" size="icon"
          onClick={() => onPageChange(totalPages)} disabled={inert || atEnd}
          className="size-7 text-slate-500 hover:text-white"
          aria-label="last-page"
        >
          <ChevronsRight className="size-3.5" />
        </Button>
      </div>
    </div>
  );
});
