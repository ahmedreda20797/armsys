'use client';

// ══════════════════════════════════════════════════════════════
//  usePaginationState — THE shared pagination state + behavior
//  (Global Fix task · Part 2)
//
//  Pagination STATE separated from the pagination UI
//  (DataPaginationBar) and from data fetching (each page's existing
//  query hooks). Owns exactly the two decisions every page got wrong
//  on its own:
//    • page clamping (≥ 1, integer),
//    • a page-size change ALWAYS resets to page 1 (Travel's rule —
//      otherwise the user lands past the end of the new, shorter
//      page set).
//
//  Filter-driven page resets stay page-side (each page owns its
//  filter-change rule) — pass setPage(1) from the page's existing
//  reset guard, exactly as Travel and Follow-ups already do.
// ══════════════════════════════════════════════════════════════

import { useCallback, useState } from 'react';
import type { PageSizeOption } from '@/components/shared/DataPaginationBar';

export interface UsePaginationStateOptions {
  defaultPageSize?: number;
}

export interface PaginationStateApi {
  page: number;
  /** The USER'S chosen size — a number, or the 'all' sentinel verbatim. */
  pageSize: PageSizeOption;
  /** Clamp to ≥ 1 and to an integer; out-of-range pages are corrected by the server response. */
  setPage: (page: number) => void;
  /** A size change — number or the 'all' sentinel — always resets to page 1. */
  setPageSize: (size: PageSizeOption) => void;
  resetPage: () => void;
}

export function usePaginationState({ defaultPageSize = 50 }: UsePaginationStateOptions = {}): PaginationStateApi {
  const [page, setPageRaw] = useState(1);
  const [pageSize, setPageSizeRaw] = useState<PageSizeOption>(defaultPageSize);

  const setPage = useCallback((next: number) => {
    setPageRaw(Math.max(1, Math.trunc(next) || 1));
  }, []);

  const setPageSize = useCallback((size: PageSizeOption) => {
    // 'all' travels verbatim — the query layer sends the sentinel and
    // the SERVER resolves its safe cap; the response's meta.pageSize
    // (the effective size) is what the bar displays.
    setPageSizeRaw(size);
    setPageRaw(1);
  }, []);

  const resetPage = useCallback(() => setPageRaw(1), []);

  return { page, pageSize, setPage, setPageSize, resetPage };
}
