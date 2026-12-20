# DELIVERY REPORT — Contextual Expanded Icons in the Collapsed Sidebar (§NAV-CONTEXT)

Date: 2026-12-20
Scope: presentation-only enhancement of the floating rail. No routes, permission logic, navigation data structures, stored preferences, editor behavior, flyout interactions, auth, or business logic changed. Nothing committed, pushed, or published; the dev server was not stopped or interfered with. No database changes.

---

## 1. Changed Files

| File | Change |
|---|---|
| `src/components/layout/SidebarRail.tsx` | The feature. Each section now renders a wrapper holding (a) its icon button and (b) a contextual child-icon group that shows while the section is ACTIVE and its own flyout is closed (see §2). Two new props: `currentPage` and `onNavigatePage`. |
| `src/components/layout/Sidebar.tsx` | Orchestrator passes `currentPage` and `onNavigatePage={onNavigate}` (the existing permission-gated `safeNavigate` boundary) into the rail. |

No other file was touched. No CSS additions were needed — the group is built from already theme-remapped utilities (`bg-slate-950/60`, `border-slate-800/60`).

## 2. Behavior

- **Automatic, route-driven**: the active section is the resolved section holding `currentPage` (`activeSectionId`, already computed by the orchestrator from `railSections`). No user action, pinning, or manual expansion is required.
- **Connected dropdown group**: directly beneath the parent icon, a `w-10` container (exactly the parent button's width, so it reads as attached) with a darker inset surface (`bg-slate-950/60` + `border-slate-800/60`, rounded-xl). Child buttons are 32px (vs 40px main icons) with 16px glyphs (vs 20px) and tighter 2px spacing — visibly a sub-level of the rail, not a floating card.
- **Active child**: brand-tinted background + a short accent bar on the viewport edge (a lighter echo of the section marker) + `aria-current="page"` — shape and color, never color alone.
- **Panel interplay**: the group hides while THAT section's flyout is open (no duplicated list beside it) and restores — animated — on close. The flyout for any OTHER section leaves the active group visible; the two never overlap.
- **Section switching**: the previous group collapses while the new one expands (framer `AnimatePresence` height animation, 0.22s, shared `PANEL_EASE`); icons between them shift smoothly; nothing outside the rail reflows. `initial` deliberately left enabled so a newly-activated group plays its entrance instead of popping in mid-collapse of the previous one.
- **Reduced motion**: `useReducedMotion` short-circuits the transition to duration 0 (instant show/hide); `MotionConfig reducedMotion="user"` (orchestrator) already strips transform movement elsewhere.
- **Tooltips/a11y**: each child keeps the shared `RailTooltip` (portal, dir-aware, hover AND keyboard-focus), its own `aria-label`, and joins the rail's ↑/↓ roving order (`data-rail-item`). The group carries `role="group"` + the section name.
- **Keyboard**: children are focusable buttons in Tab order; clicking navigates directly; ↑/↓ rove through parents and children alike.

## 3. Navigation Architecture & Permissions (preservation)

- Children come from the SAME resolved model as everything else: `railSections` → `section.pages` — the unified grouping used by the flyout, the editor, and the drawer (no second child-navigation definition).
- `railSections` is derived from `usePermissions().visiblePages` (permission-filtered, `overlayOnly` excluded) through the user's saved layout / canonical fallback — so customization (order, groups), role visibility, and authorization are all inherited automatically, and the live editor preview reflects in the child group too (children are `inert` during editing, matching the rail).
- Child navigation flows through `onNavigatePage` = AppLayout's `safeNavigate` (permission-gated) — same boundary as every other surface. Unauthorized pages cannot appear (resolver fails closed) nor navigate (gate).

## 4. Tests Actually Executed — Exact Results

1. ESLint on `src/components/layout` (final state): **exit 0**.
2. `tsc --noEmit` full project (final state): **exit 0**.
3. Navigation model suites (`rail-groups.test.ts` + `sidebar-layout.test.ts` + `sidebar-state.test.ts`): **76/76 pass**.
4. Full suite `node scripts/run-tests.mjs` (final state): **3955 tests, 3946 pass, 9 fail** — the identical 9 pre-existing failures proven earlier at pristine HEAD `2aa7213` (2× `.mts` auth/download contracts, 2× evidence-items, 4× quality-observations evidence UI regressions, 1× global-search; none import anything touched here). No new failures.
5. Browser smoke (dev server): in-app browser render check — RTL login page mounts, no Next.js error dialog/toast; curl check — HTTP 200 with the 486KB compiled stylesheet containing the nav rules (page compiles with the new rail in the module graph).
6. **Not performed**: authenticated click-through of the acceptance list (items 1–10 require a signed-in session; no credentials available and login was deliberately not bypassed). The behavior is covered structurally by the resolver unit tests (76/76) and the code paths above, but the visual/motion acceptance pass needs a signed-in session.

## 5. Remaining Limitations

- The 9 pre-existing failures in unrelated modules remain open.
- When a section has many children, the rail's scrollable area grows; the scrollbar is intentionally invisible (`nav-rail-scroll`) and wheel/keyboard scrolling still work.
- Mobile/tablet keep their existing presentations (drawer accordions; the tablet rail does show the contextual group as part of the same compact rail).
- Authenticated acceptance testing (§4.6) is outstanding.
