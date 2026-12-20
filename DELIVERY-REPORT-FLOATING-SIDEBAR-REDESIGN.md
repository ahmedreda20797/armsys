# DELIVERY REPORT — QNALYS Floating Sidebar & Navigation Redesign

Date: 2026-12-19
Scope: Navigation / UI-UX redesign only. No routes, permissions, business logic, database, Firebase rules, or auth behavior changed. Nothing committed, pushed, or deployed. The dev server was not stopped or interfered with.

---

## 1. Files Changed

**Modified (6):**

| File | Change |
|---|---|
| `src/components/layout/Sidebar.tsx` | Full rewrite (1477 → 575 lines). Now the §NAV-FLOAT orchestrator: rail + secondary panel + drawer, edit mode, reset dialog, badges, favorites/pins, click-outside/Escape, navigation-aware panel lifecycle. Same props contract (`currentPage / onNavigate / isOpen / onToggle`) — a drop-in replacement. |
| `src/components/layout/Header.tsx` | Menu button is now mobile-only (`useIsMobile`); the rail is part of the layout from `md` up, so the redundant desktop hamburger is gone. Added `type="button"`, focus ring, and `aria-controls` wiring to the drawer id. |
| `src/components/layout/AppLayout.tsx` | Comment-only update of the layout architecture doc block. The `<Sidebar …/>` call is byte-identical. |
| `src/components/shared/SidebarActivityBadge.tsx` | Violet pill restyled to theme-remapped utilities (`bg-brand-500/20 text-brand-300`) — the old `text-brand-100` + border was near-invisible in light theme. Only consumers are sidebar rows. |
| `src/app/globals.css` | +16 lines: `.nav-rail-scroll` (invisible scrollbar for the 60px rail list). All surfaces use existing remapped Tailwind utilities, so dark + light themes both work with no extra CSS. |
| `src/lib/i18n/dictionary.ts` | +1 key: `sidebar.workspace` (ar: «المثبتة والمفضلة» / en: "Pinned & Favorites"). |

**New (6):**

| File | Purpose |
|---|---|
| `src/lib/personalization/rail-groups.ts` | Pure presentation resolver: rail sections from the user's layout (user mode) with a canonical-registry fallback (`SIDEBAR_GROUPS` × `APP_PAGES.groupId`) for the default single-group layout; curated section icons; nested panel grouping heuristic. No persistence, no authorization logic. |
| `src/components/layout/SidebarNavParts.tsx` | Shared atoms: portal tooltip (dir-aware), surface/btn/row class contracts, section glyph via `SIDEBAR_ICON_MAP`, page row, ↑/↓ linear focus helper. |
| `src/components/layout/SidebarRail.tsx` | Layer A — the compact icon rail (brand→home, one icon per section, active/open states, activity dots, workspace button, settings footer, keyboard roving + arrow-into-panel). |
| `src/components/layout/SidebarPanel.tsx` | Layer B — the expandable secondary panel (section header + close, destinations, nested groups, pinned/favorites workspace lists with remove actions, arrow-key roving, content fade on section switch). |
| `src/components/layout/SidebarDrawer.tsx` | Mobile (< md) drawer: brand + close header, section accordions (active section auto-open), touch-size rows, workspace lists, settings footer. |
| `src/lib/personalization/__tests__/rail-groups.test.ts` | 18 unit tests pinning the resolver contract (see §6). |

**Old modules removed from the nav graph:** none deleted — `SidebarGroupFrame` / `SidebarEditNav` are still used (edit mode); the old pin/expand/hover-preview machinery was retired. The old `Sidebar.tsx` is recoverable from git history (`git show HEAD:src/components/layout/Sidebar.tsx`).

## 2. New Navigation Architecture

- **Layer A — Main rail (≥ md):** sticky in-flow column, 72px total (60px rail + 6px gutters), floating glass card (`rounded-2xl`, translucent + blur, theme-aware). Brand Q → home; one icon per section; active section = accent bar + accent icon + `aria-current`; open section = filled surface + `aria-expanded` + `aria-controls`; amber/brand activity dot when any child page has unseen/pending items; ⭐ workspace button (only when pins/favorites exist); ⋮ settings footer (edit sidebar, reset layout, ⭐/📌 current page). LTR-only bottom clearance for the fixed Connect launcher.
- **Layer B — Secondary panel (click-driven):** opens adjacent to the rail as an overlay anchored to its inner face (`start-full` + 6px gap); 276px on tablet (`md`), 300px on `lg`. Never reflows content. Shows section title + destinations; long mixed user groups nest by registry section. Clicking another rail icon switches it; clicking the open icon, the ✕, outside click (Radix/portal/toast layers excluded), or Escape folds it. Desktop keeps it open while navigating inside the section; tablet folds on every navigation. The ⭐ workspace view lists pins then favorites with remove actions.
- **Edit mode:** ⋮ → Edit sidebar replaces the panel with `SidebarEditNav` (in a static, non-transformed layer so its `position:fixed` drag ghost stays viewport-anchored); Done/Cancel are the only exits; draft persistence logic unchanged.
- **Mobile (< md):** drawer from the Header menu button; shared `useOverlayModal` modality (scroll lock, focus trap, Escape, focus restore); close button in the header; the store closes it on every successful navigation.
- **Section source:** `resolveRailSections` — the user's personalized layout when it holds real groups; otherwise canonical registry sections (so the default experience is a multi-section rail). The stored layout is never mutated by presentation.

## 3. Main UI Improvements

- Max workspace: 288px persistent sidebar → 72px rail; the 300px panel appears only on demand as an overlay.
- Floating glass surfaces consistent with the existing glass header; brand accent (`--qnalys-*` family via Tailwind brand utilities); restrained motion (180ms panel, 140ms exit, 120ms tooltip delay, `MotionConfig reducedMotion="user"`).
- Active state = shape + accent, never color alone; `aria-current="page"` on the row and `aria-current` on the section.
- Full RTL/LTR via logical properties (`start-*`, `ps/pe`, dir-aware tooltip, dir-aware transform origin and arrow keys); Arabic + English verified structurally.
- Keyboard: Tab-order through rail/panel/drawer, ↑/↓ roving, arrow between rail ⇄ panel, Escape everywhere, focus returned to the origin rail button on close; keyboard-opened panels focus the active row.

## 4. Permission Preservation Verification

- The ONLY navigation source remains `usePermissions().visiblePages` (server-mirrored permission map, `overlayOnly` excluded) reached through the unchanged `useSidebarLayout` → `normalizeSidebarLayout`/`reconcileSidebarLayout` fail-closed reconciliation. The new resolver only regroups pages handed to it; tests prove a forged layout referencing `controlPanel` renders nothing unauthorized, and overlay-only identities (`profile`, `connect`, `notifications`) never appear.
- Route destinations, page IDs, permission keys, role presets, server authorization, Firebase rules, favorites/pins/§22 layout storage, and AppLayout's `safeNavigate` gate: untouched (verified by diff — `permissions.ts`, `store.ts` logic, and all API routes have zero changes).
- The persisted `sidebar.pinOpen` preference is no longer read by the UI (the pin/unpin mode no longer exists); its type, sanitizer, store resolver and regression test remain intact for backward compatibility.
- Badges still come from the one shared `/api/unseen` query; the active page is never badged; pending (amber) outranks unseen (brand), identical precedence to the old sidebar.

## 5. Responsive Behavior Verification (structural)

- Desktop ≥1024: rail + 300px on-demand panel; content column always respects the 72px rail (flex sibling — no overlap, no horizontal overflow).
- Tablet 768–1023 (the old dead-zone): same rail with a 276px panel that folds after navigation — no overlay conflicts.
- Mobile <768: drawer (rounded sheet, inline-start anchored, spring slide), modal contract, closes after navigation.
- Stacking contract preserved: header z-30 < raised rail z-40 < drawer z-50; Radix portals and toasts excluded from outside-click and above everything. Rail sits at z-20 while closed, so page overlays cover it exactly as before.

## 6. Tests Actually Executed — Exact Results

1. `tsc --noEmit` (full project, final state): **exit 0, no errors**.
2. ESLint on all new/modified files and `src/components/layout` (final state): **exit 0, no findings**. (One real defect it caught mid-work — an unclosed `</header>` — was fixed.)
3. New suite `rail-groups.test.ts` via `tsx --test`: **18/18 pass** (sections derivation, registry-order labels ar/en, every visible page exactly once, fail-closed against forged/unauthorized refs, overlay-only exclusion, user-order preservation, curated icons, user-mode takeover, nesting rules).
4. Full suite `node scripts/run-tests.mjs`: **117/119 pass, 2 failures — both proven pre-existing** by re-running the same two files in a pristine `HEAD` worktree (`2aa7213`, before my changes), where they fail identically: `download-opt-route-contracts.test.mts` ("one successful rule log today (admin only)" 0 !== 1) and `find-user-by-email.test.mts` ('test failed'). They import nothing I touched (only `node:test` + module mocks). The temp worktree and junction were removed afterward; the working tree was untouched by this check.
5. Browser smoke test (dev server, ZCode in-app browser, **unauthenticated**): `http://localhost:3000/` renders the RTL login page; no Next.js error dialog or error toast (the always-present dev-tools portal was checked specifically); compiled stylesheet (484,943 chars) contains the new `nav-rail-scroll` rule, the `pointer-coarse` and `ltr:pb-16` variant rules (Tailwind 4.3.0).
6. Not performed (no credentials; deliberately not bypassed): authenticated visual/click testing of the rail, panel, drawer, edit mode, and badges, and real-device touch testing.

## 7. Remaining Limitations

- Authenticated UI walkthrough was not possible without credentials; behavior beyond the resolver's unit tests and the unauthenticated compile/mount smoke test should get a signed-in pass (panel open/switch/toggle, drawer on a real device, badges with real unseen counts, edit-mode drag & drop, LTR layout with the Connect launcher clearance).
- Retired (by design, replaced by the two-layer model): the pin/unpin axis, expand/collapse width axis, 1.5s hover-expand, §27 "show all" caps (panels/drawer now show all items of a section), and persisted group-open flags in the drawer (drawer accordions are session-local, initialized from the stored flags once per session).
- For users on the default single-group layout, the rail shows canonical registry sections; their stored layout is untouched and becomes authoritative again the moment they personalize (or after a reset, which still creates the single Main group).
- The two pre-existing test failures above are unrelated to this work but remain open in the repo.
