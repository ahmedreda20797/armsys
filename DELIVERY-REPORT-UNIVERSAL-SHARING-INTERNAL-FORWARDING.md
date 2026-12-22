# DELIVERY REPORT — Universal Sharing & Internal Forwarding System

**Date:** 2026-12-22
**Scope:** Platform-level sharing (copy internal link + forward into QNALYS Connect) with the strict invariant: **a shared link is a reference, never a permission.**

---

## 1. Architecture Inspected

| Subsystem | Finding (and how it shaped the design) |
|---|---|
| **Navigation** | Single-route SPA — the Zustand store IS the router; the browser URL never changes (`qnalys-history.ts` pushes `history.state` only, URL always `''`). Explicit doctrine: *no second router, no URL-query router*. → Share links are **URL fragments** (`#share=entity/id`), consumed by one boot receiver and converted into `navigateTo`. |
| **Auth** | JWT Bearer; middleware rejects token-less API calls; `authenticateFromRequest` (request-memoized) → `AuthenticatedCaller` (role, effective permissions, linkedEmployeeId, orgBoundaryNodeIds). Login is an overlay on the same URL → the receiver waits for identity, then resolves. |
| **Authorization** | One engine: pure `authorize(caller, {page, action})` + the canonical scope engine (`resolveEmployeeScopeFromDb`, `linkedRecordInScope`, `filterEmployeesInScope` in `lib/scope/server.ts`); the assessment module adds `assessmentSubjectInScope` (approve authority = unconditional pass; otherwise subject-in-scope). Reused — **no parallel permission system was created.** |
| **Registries** | `SEARCH_DOMAINS` (table + permissionKey + page + nav strategy + scope doctrine for 14 domains), `SEARCH_ADAPTERS` (display-safe projection), `buildSearchNavigation` (canonical deep-link contract, "never an invented one"), `EVIDENCE_COLLECTIONS`, Connect `REFERENCE_TARGETS`. The share registry **delegates** to these — no shadow bindings. |
| **QNALYS Connect** | RTDB under `arm_erp/connect/…`; messages carry `references[]` (inline chips with a client-supplied title — *unsuitable* for cards: it broadcasts one snapshot to all members). `sendMessage` is idempotent (clientKey transaction) with an atomic multi-path view update; `toMessageView` is the single per-read projection point; tombstone deletion scrubs content fields. |
| **Audit** | Generic `writeAudit({collection, …})` (metadata only, fire-and-forget); Connect uses its own `connectAuditLog` via a bridge. Followed the same pattern with `shareAuditLog`. |
| **Notifications** | `notifyNewMessage` bridge (direct conversations), muted-recipient filtering, 30-min dedup. Reused for forwards. |
| **Per-viewer record preview precedent** | `POST /api/evidence/preview` — page permission → scope resolved once → record → `linkedRecordInScope` → projection; `unavailable ≡ out-of-scope` (anti-enumeration). The share resolver follows the identical chain. |
| **i18n / UI** | `translateUIText` / `<T>` claim boundary; sonner toasts; shadcn Dialog/Input/Textarea/Badge; RTL-first dark-slate components. |
| **Tests** | `node:test` via `scripts/run-tests.mjs` (tsx, tsconfig.test.json, `server-only` stub, in-memory db stub + FakeRtdb, real route handlers called directly). |

## 2. Files Created and Modified

**Created (isolated, no shared-file risk):**

| File | Purpose |
|---|---|
| `src/lib/sharing/types.ts` | Pure contracts: `ShareEntityType` (14 entities), `SharedRecordRef` (pointer only), `SharedRecordCardView` (`granted/restricted/unavailable`), `MAX_SHARE_REFS_PER_REQUEST`, neutral-body contract. |
| `src/lib/sharing/share-entities.ts` | THE entity registry — 11 search-backed entities delegate to `SEARCH_DOMAINS` (compile-time-checked), 3 assessment entities (subject-guard authorized). `parseSharedRecordRef` allowlist. |
| `src/lib/sharing/share-links.ts` | Fragment link build/parse/strip; id grammar reused from `connect/ids` (one grammar). |
| `src/lib/sharing/share-navigation.ts` | Deep-link contract → delegates to `buildSearchNavigation` (month/status seeding inherited). |
| `src/lib/sharing/share-records.ts` | **Server core**: per-viewer authorization chain + card projection (search adapters + assessment adapters). |
| `src/lib/sharing/audit.ts` | `writeShareAudit` → `shareAuditLog` (metadata only). |
| `src/app/api/share/resolve/route.ts` | `POST` per-viewer cards (auth required; via:'link' audits link-open). |
| `src/app/api/share/forward/route.ts` | `POST` forward (Connect gate + membership + sender's own current access + pointer-only message + audit). |
| `src/app/api/share/audit/route.ts` | `POST` copy-link audit sink. |
| `src/components/sharing/share-dialog-store.ts` | Domain-isolated zustand store + standalone opener. |
| `src/components/sharing/ShareDialog.tsx` | Universal dialog: copy link (+ clipboard fallback) + conversation search/selection + optional note + progress/feedback. |
| `src/components/sharing/ShareDialogHost.tsx` | Single global dialog instance. |
| `src/components/sharing/ShareRecordButton.tsx` | Reusable share entry for module surfaces. |
| `src/components/sharing/ShareLinkReceiver.tsx` | Boot fragment receiver (waits for auth, resolves per viewer, navigates or neutral notice). |
| `src/components/connect/SharedRecordCard.tsx` | Per-viewer card renderer (granted / restricted / unavailable / skeleton). |
| `src/hooks/use-shared-record-cards.ts` | ONE batched resolve per visible ref set (no N+1); failure denies closed. |
| `src/lib/sharing/__tests__/share-links.test.ts` | 8 pure contract tests. |
| `src/lib/sharing/__tests__/share-authorization.test.ts` | 15 security-scenario tests. |
| `src/lib/sharing/__tests__/share-forward.test.ts` | 16 route-contract tests (forward/resolve/audit + messaging regression). |

**Modified (additive, minimal):**

| File | Change |
|---|---|
| `src/lib/connect/types.ts` | `share: SharedRecordRef \| null` on `MessageRecord`/`MessageView`; type re-export. |
| `src/lib/connect/message-service.ts` | `share` on the send input (optional), stored, projected per read, **scrubbed on tombstone**; shape guard. |
| `src/components/connect/MessageThread.tsx` | Collects visible share refs → one `useSharedRecordCards` → cards passed to bubbles. |
| `src/components/connect/MessageBubble.tsx` | Renders `SharedRecordCard` (note above, neutral body hidden). |
| `src/hooks/use-connect.ts` | Optimistic bubble literal gains `share: null`. |
| `src/app/page.tsx` | Mounts `ShareDialogHost` + `ShareLinkReceiver` next to the history controller. |
| 10 module pages + `CAPADetailPage` | One «مشاركة» action in each record's existing action menu (see §4). |
| `src/lib/__tests__/connect-sync.test.ts` | Fixture literals gain `share: null` (type contract). |

**Deliberately untouched:** all `src/lib/assessment/**` and `src/app/api/assessment/**` (parallel phase), sidebar/navigation, `middleware.ts`, Firebase rules/config.

## 3. Sharing Service Design

- **Pointer-only persistence:** messages store `{entity, id}` — never a title, description or preview (proven by test: the stored message JSON must not contain record content or employee names).
- **Per-viewer resolution chain** (`resolveSharedRecordCards`): page `authorize` (pure) → record read → canonical scope (`employees` / `rows` fail-closed / `linked` optional+related / `none`) or `assessmentSubjectInScope` → projection. `restricted` = no page permission (record never read — asserted by test). `unavailable` = missing ≡ out-of-scope (identical neutral shape — anti-enumeration asserted by test).
- **Performance:** scope resolved at most once per request; employee map lazily once; `getById` single-flight dedup; card batches capped at 25 refs/request; ONE resolve request per visible thread ref set; no caching across users.
- **Links:** `{origin}{pathname}#share={entity}/{id}` — fragment never reaches the server, carries no token/title/identity; stripped from the address bar on consumption; resolution re-authorizes the *current* viewer server-side; login → return-to-record works because the receiver survives the login transition and resolves after identity.

## 4. Entity Types Integrated

`qualityDeductions, hrDeductions, qualityObservations, followUps, complaints, capaCases, employees, requests, attendance, travelDeals, monthSnapshots` (search-backed) + `corporateAssessment, assessmentFinding, assessmentImprovementAction` (subject-guard).

**Share UI wired in:** Quality deductions (row menu, now viewer-level), Quality observations, HR deductions (pending list + table), Daily Follow-ups (shared `rowActionsFor`), Complaints, CAPA (list menu + detail header), Employees (row menu), Attendance, Requests (card + table), Travel (card + table). Corporate Assessment: **registered server-side but no page button** — see §11.

## 5. QNALYS Connect Integration

- New structured message field `share` (pointer only) — orthogonal to the existing `references[]` chips, which are unchanged.
- Cards render **distinctly** (emerald header strip, «سجل Qnalys» tag, entity icon, projection fields, «فتح السجل» / honest «الانتقال إلى الصفحة») with RTL + responsive + keyboard-accessible action.
- Per-viewer preview: `MessageThread` batches visible refs → `/api/share/resolve` → each member's card reflects **their own current permissions** (Scenario 6 proven by test: same group, different cards; unauthorized card carries zero fields).
- History survival: cards are recomputed on every render — a viewer who lost permission later sees the neutral restricted card (Scenarios 4/7).
- Deleted/archived records → `unavailable` card. Tombstoned share messages clear the pointer (tested).
- Ordinary messages, reply/edit/delete/pin/unread/sync behavior: **58 Connect regression tests pass unchanged.**
- Notifications for forwards carry the note/neutral text as excerpt — never record content.

## 6. Authorization Implementation

Reuses the existing stack exclusively — `authorizeRequest`, `authorize`, `resolveEmployeeScopeFromDb`, `linkedRecordInScope`, `assessmentSubjectInScope`, Connect `requireActiveMembership`. No new permission vocabulary, no new storage, no client-trusted decisions. `SENSITIVE_FIELDS` (employees.mobile) never serializes into any card (tested). All forward-route identifiers (conversation id, entity, record id) pass a strict grammar before touching an RTDB path.

## 7. Security Scenarios — Results

| Scenario | Requirement | Result |
|---|---|---|
| 1 | No module permission → denied | ✅ restricted, zero fields; record never read (asserted via db-call log) |
| 2 | Module permission, no record access → denied | ✅ unavailable (fail-closed on unresolvable employee links, boundary scope) |
| 3 | Restricted fields | ✅ mobile never in any projection (JSON-level assertion) |
| 4 | Permission revoked after sharing | ✅ immediate restricted card on next resolve |
| 5 | Direct API access | ✅ all three routes authenticate; per-entity server authorization |
| 6 | Group members get different previews | ✅ same message, different cards per viewer |
| 7 | Sender loses permission | ✅ forward denied (neutral); link resolves restricted |
| 8 | Scope changes | ✅ recalculated from the live org graph on every resolve |
| — | Anti-enumeration | ✅ missing ≡ out-of-scope identical denial shape (tested); forward denial text identical |
| — | Input safety | ✅ allowlist entity types; id grammar; conversation-id grammar (no path characters); client title/preview never trusted (none exists) |

## 8. Audit Logging

`shareAuditLog` via the existing `writeAudit` primitive — actions `copy_link`, `link_open`, `share_forward`; fields: actor id/name, entity type, entity id, action, timestamp, result (`success/denied`), destination conversation id (forward only). **No record content, no titles, no previews** — asserted by test. Fire-and-forget; failures never break the primary operation. The audit log itself grants nothing.

## 9. Test Results (executed)

- **New suites (39 tests):** share-links (8) ✔, share-authorization (15) ✔, share-forward (16) ✔ — `pass 39 / fail 0`.
- **Connect regression (58 tests):** messages, authorization, sync, idempotency, merge/avatars — `pass 58 / fail 0`.
- **Full project suite (my tree):** 3,886 tests → **3,865 pass, 9 fail**.
- **Full project suite on a clean `HEAD` baseline (temporary git worktree):** **the same 9 tests fail identically** (evidence UI regressions ×4, evidence storage/projection ×4, notification-stats POLL tier ×2 within those, search `useRecordHighlight` source-regex vs `EmployeesPage`, `find-user-by-email.mts` file-level). → **all 9 are documented pre-existing failures; zero regressions introduced.** (The baseline additionally failed env-placeholder checks that my tree passes — environment-dependent, unrelated.)
- Skipped: 14 (pre-existing `todo`/skip markers, unchanged).

## 10. TypeScript and ESLint Results

- `tsc --noEmit`: **clean** (0 errors).
- `eslint` on every created/modified file (sharing lib + routes + components + hooks + 11 pages + connect edits): **0 errors, 0 warnings**.
- Whole-project `eslint .`: 2,711 pre-existing errors/warnings in untouched files (React-compiler-era rules vs older components) — **none in files touched by this work**.

## 11. Known Limitations

1. **Corporate Assessment share UI** is intentionally absent: the page is under active parallel development and consumes no deep-link contract today. The three assessment entities are fully registered + authorized server-side, so integration = one menu entry when the phase stabilizes.
2. **Assessment/monthSnapshot links open the page generically** (`exact:false` — the honest label), because no exact-record deep link exists there. The doctrine forbids inventing one.
3. **Booking items** are embedded inside `travelDeals` (not independently addressable records) — shares target the deal.
4. **KPI/performance "records"** are computed views (no canonical record id) — not registered; month snapshots cover the month-close surface.
5. `useRecordHighlight`-based pages (Observations, HR, Follow-ups, Complaints, Travel, Requests, Attendance) scroll+highlight the record on the target page; the **Employees** page lacks that hook (pre-existing — the baseline search test documents it), so an employee link lands on the filtered list rather than a scrolled row.
6. Copy-link audit result is client-reported (the clipboard write is inherently local).

## 12. Remaining Integration Work

- Corporate Assessment page buttons (after the parallel phase lands) + an exact-record deep link if that phase adds one.
- Month-close page / KPI reports share entries (entities already registered).
- Knowledge Base / org nodes / user profiles — intentionally excluded (not in the spec's list; one descriptor each to add if desired).
- Arabic ↔ English dictionary keys for the new dialog strings (labels currently render via `translateUIText`; Arabic-first, EN mapping additive).

## Testing Classification

| Category | Status |
|---|---|
| Implemented | Everything in §2–§8 |
| Tested automatically | Registry/link contracts, authorization chain + all 8 security scenarios, forward/resolve/audit routes, pointer-only persistence, tombstone scrubbing, per-viewer card divergence, Connect regression (58), full-suite comparison vs clean baseline |
| Not tested | Production Firebase behavior (RTDB rules, multi-instance caches), email/mobile delivery, browser clipboard edge cases beyond the implemented fallback |
| Requires authenticated manual browser testing | End-to-end link click → login → navigate; card rendering in real conversations; dialog UX in RTL at various breakpoints; «فتح السجل» navigation per module; group with mixed-permission members in a live session |

**Safeguards honored:** no commits, no pushes, no deployments, no Firebase Console/production changes, no destructive migrations, no data deletion, dev server untouched, assessment phase untouched, no duplicated authorization/messaging systems.
