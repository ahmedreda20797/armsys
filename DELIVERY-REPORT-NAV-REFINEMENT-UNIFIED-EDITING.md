# DELIVERY REPORT — Floating Navigation Refinement & Unified Sidebar Editing

Date: 2026-12-20
Scope: focused refinement of the §NAV-FLOAT implementation delivered earlier (see `DELIVERY-REPORT-FLOATING-SIDEBAR-REDESIGN.md`). Nothing committed, pushed, deployed, or published. The dev server was not stopped or interfered with. No server-side authorization, routes, page IDs, or permission keys changed.

---

## 1. Exact Files Modified (this phase)

**Modified (5):**

| File | Change |
|---|---|
| `src/lib/personalization/rail-groups.ts` | +3 pure functions (the unified model — see §2): `railSectionLabel` (one label authority), `materializeRailSections` (sections → editable draft), `toSectionForm` (editor draft invariant) and `stripEmptyGroups`. User-mode labels now resolve through `railSectionLabel`. |
| `src/components/layout/SidebarEditNav.tsx` | Editor now opens on the resolved navigation sections; one draft mutation path with the §NAV-UNIFIED invariant; `onDraftChange` live-preview callback; own header (h-14 · glyph chip · title · divider — same anatomy as rail/flyout); section headers carry the SAME glyph the rail shows; every item row gained 📌/⭐ controls; empty sections state that they are not shown in navigation and are removed on save; sticky Save/Cancel footer; drag ghost and drag & drop mechanics unchanged. |
| `src/components/layout/SidebarPanel.tsx` | Full rewrite of layer B as an icon-anchored FLYOUT (see §4): motion-value geometry measured synchronously, content-sized height, caret pointing at its icon, section switches glide/crossfade in place, staggered rows. |
| `src/components/layout/SidebarRail.tsx` | Gliding selection pill (shared `layoutId`, the same spring as the flyout), gliding active marker, variant-propagated icon scale feedback, brand divider softened, `data-rail-nav` scroll hook for the flyout anchor. |
| `src/components/layout/Sidebar.tsx` | Orchestrator: live draft preview while editing, flyout lane wiring (anchor key + rail signature), editor opening on `editorDraft`, empty groups stripped on save. |
| `src/lib/i18n/dictionary.ts` | `sidebar.emptyGroupHint` added; `sidebar.editHint` and `sidebar.resetLayoutDescription` reworded to describe sections + live preview (no more "one Main group" wording). |
| `src/app/globals.css` | `.nav-caret` (dark + light) added next to the existing §NAV-FLOAT rules. |

**Unchanged from the previous delivery:** `SidebarDrawer.tsx`, `SidebarNavParts.tsx` (motion tokens extended in place), `Header.tsx`, `AppLayout.tsx`, `SidebarActivityBadge.tsx`.

## 2. The Unified Navigation Model (one canonical grouping)

Previously two grouping systems existed: the rail resolved *effective sections* (canonical fallback + empty-group filtering) while the editor rendered *raw stored groups*. That gap is closed by making the resolved sections the single model and deriving everything else from it:

1. **`resolveRailSections(layout, visiblePages, locale)`** — the ONE resolver. Rail, flyout, drawer, workspace and editor all render its output (or a draft derived from it). Inputs are the permission-filtered page set only; it can never show an unauthorized page.
2. **Editor opens on the model**: `editorDraft = materializeRailSections(layout, sections)`.
   - The default no-personalization layout (single MAIN) materializes into REAL canonical sections (`daily_ops`, `employee_mgmt`, …, empty names) — so the editor shows exactly the sections the rail shows, with dynamic bilingual labels preserved forever.
   - A personalized layout's sections come through with raw names and §22 collapsed flags intact; **empty groups are inherently absent** (the rail never showed them — the reported "Outputs" class of mismatch is now structurally impossible).
3. **Draft invariant (`toSectionForm`, applied at the single `applyDraft` choke point)**: after every drag/keyboard move/rename/delete/Reset the draft is re-normalized to section form. Deleting the last custom section or pressing the editor's Reset lands on the canonical sections in BOTH views; empty shells created mid-session stay as trailing drop targets (with a hint that they are removed on save if left empty).
4. **Save parity**: `stripEmptyGroups` on Done — the stored layout matches what was displayed; `normalizeSidebarLayout` re-adds the MAIN fallback on read (existing engine, untouched).
5. **No user data discarded**: renames win over registry labels (both locales checked); migrated §21 frozen names keep localizing dynamically; items always survive; only empty group shells can be dropped, and only via an explicit Done.
6. **Live preview**: `onDraftChange` → the orchestrator re-resolves the draft through the same function → the rail beside the editor presents the draft while editing. What you see is what Save writes.

Editor capabilities preserved: reorder sections (drag handles + Alt+↑/↓), reorder/move items between sections, rename/create/delete groups, Reset (draft-level until Done), pin/unpin and favorite/unfavorite now directly on rows (writing their own preference fields immediately), plus the existing ⋮-menu actions in the sidebar footer.

## 3. Motion System (coordinated, not isolated transitions)

One vocabulary in `SidebarNavParts.tsx`: `PANEL_SPRING` (460/38/0.9, ζ≈0.93 — no bounce) shared by the flyout shell and the rail's selection pill so they move in lockstep; `PANEL_EXIT_SPRING` (slightly quicker retraction); `PANEL_EASE` for content fades; `MICRO_SPRING` + `ICON_VARIANTS` for icon feedback (applied to the glyph only — never to a button hosting a `layoutId` element, which would distort shared-layout measurement).

- **Open**: the shell springs out of its icon — transform origin sits on the icon, `scaleX 0.9 → 1` + a short slide from the rail side; rows then stagger in (0.016s cadence, from the rail side). First geometry lands via synchronous `jump()` — it APPEARS on its icon, never slides in from a stale position.
- **Switch**: the shell is never recreated. Its `top`/`height` (motion values) glide to the new icon/content on `PANEL_SPRING` — the same spring as the rail pill gliding beside it; title and glyph crossfade in place; the list crossfades via framer `AnimatePresence mode="popLayout"` (outgoing list lifted out of flow — no flash, no repositioning).
- **Close**: retraction toward the icon with the exit spring; the active marker stays on the section holding the current page; the page never reflows (the flyout is an overlay).
- **Geometry as motion values**: anchor icon center, available height, and content height (ResizeObserver) are plain `useMotionValue`s; the clamp math runs synchronously in `relayout()` (derived `useTransform`s only recompute on the next pre-render frame, which would misplace the first paint). Clamped/scrollable state is a direct class toggle — zero React renders during motion.
- **Reduced motion**: `MotionConfig reducedMotion="user"` plus `useReducedMotion` — transforms/layout movement are stripped; opacity fades remain.

## 4. Visual Refinement

- **Flyout instead of second column**: content-sized height (min 148px, clamped to the viewport, thin scrollbar only when the list outgrows the shell), 264px wide on tablet / 288px from lg, a 9px diamond caret on its rail-facing edge always centered on the open icon (even when the shell is clamped), borderless and painted after the shell so it merges seamlessly (dark: solid slate-900; light: the same color-mix the theme uses).
- **Rail**: brand row separated by a short centered divider; selection pill + accent marker glide; icons answer immediately (scale 1.06 hover / 0.94 press on the glyph, instant color); open section = brand-tinted pill reading as the flyout's extension; activity dots unchanged (amber = action needed, brand = unseen) — still never group counters.
- **Rows**: h-10, consistent 18px icon boxes, active row = accent bar + tinted surface + weight + `aria-current="page"`; editor rows now show the same glyphs.
- **Editor**: identical header anatomy (h-14 · glyph chip · title · divider), section glyphs, sticky footer — it reads as part of the navigation family, not a settings page. The editor itself is the preview (it shows exactly the resulting navigation), complemented by the live rail preview beside it.

## 5. Responsive / RTL / a11y

- All geometry uses logical properties + motion values (icon center measured from the lane; caret/top/origin flip with `dir`, and a live `rtlValue` update handles a language switch while the flyout is open). Arrow-key semantics are direction-aware (rail ⇄ flyout).
- Keyboard unchanged in contract: Tab order, ↑/↓ roving in rail and flyout, arrow into/out of the flyout, Escape folds it (focus returns to the origin rail button), outside click folds it (portal layers excluded), editor reachable only via Done/Cancel.
- Tablet (md–lg) gets the narrower flyout and folds-on-navigate; mobile keeps the drawer (drawer sections come from the same resolver).
- Light theme: every new class is a remapped utility or has an explicit `html.light` rule (caret included).

## 6. Tests Actually Executed — Exact Results

1. Resolver + model suites (`rail-groups.test.ts` 32, `sidebar-layout.test.ts`, `sidebar-state.test.ts`): **76/76 pass** — including the 10 new §NAV-UNIFIED tests (label authority incl. §21-frozen names and user renames; fallback materialization; both round-trips; empty-group parity; `toSectionForm` invariant incl. post-Reset canonical shape, empty-shell retention, idempotence; `stripEmptyGroups` purity).
2. `tsc --noEmit` full project (final state): **exit 0**. (Caught and fixed during the work: an uninitialized-order memo, a TS2774 always-true condition, `useTransform` value typing.)
3. ESLint on all touched files incl. `src/components/layout` (final state): **exit 0**. (The React-compiler hooks rules flagged a use-before-declaration during the work — restructured.)
4. Full suite `node scripts/run-tests.mjs` (final state): **3955 tests, 3946 pass, 9 fail** — the identical 9 pre-existing failures proven earlier at pristine HEAD `2aa7213` (2× `download-opt-route-contracts`/`find-user-by-email` .mts; 2× evidence-items, 4× quality-observations evidence UI regressions, 1× global-search). None import anything touched here.
5. Unauthenticated browser smoke test (dev server, ZCode in-app browser): RTL login page renders; no Next.js error dialog/toast after the full refactor; compiled stylesheet (485,856 chars) contains `.nav-caret`, `html.light .nav-caret`, `nav-rail-scroll`.
6. Not performed (no credentials; deliberately not bypassed): authenticated click-through of reorder/move/pin flows, the live preview interaction, and repeated open/close/switch against the real backend. The §7 checklist items that require a signed-in session remain to be exercised by a human pass.

## 7. Remaining Limitations

- The 9 pre-existing test failures (unrelated modules) remain open in the repo.
- Flyout `top`/`height` springs follow rail scrolling with slight spring lag (rare interaction; instant for reduced-motion users).
- Drawer does not live-preview the editor draft (mobile edit sessions render the editor inside the drawer; the desktop rail is the preview surface).
- Editor Reset produces the canonical-section draft immediately (by design); until Done it is draft-only and Cancel restores the stored layout unchanged.
- Authenticated visual/interaction testing remains outstanding (see 6.6).
