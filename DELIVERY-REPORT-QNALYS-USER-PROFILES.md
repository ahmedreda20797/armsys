# DELIVERY REPORT — QNALYS Internal User Profiles & Permission-Based Directory

**Date:** 2026-11-19
**Scope:** Unified internal user-profile experience — permission-based viewing of other users' profiles, manager editing, and Connect integration. Extension of the existing profile / user-management architecture (no new independent profile system).
**Git state at start:** `main` @ `ad7ae9c` ("Add Connect & Conversations"), working tree clean. Nothing committed or pushed (per constraints). Working tree now contains only the intentional change set listed in §10.

---

## 1. Existing profile architecture discovered (mandatory discovery)

| Area | Finding (file:line verified during discovery) |
|---|---|
| User account model | `AuthUser` — `src/types/index.ts:5-20`; RTDB record at `arm_erp/users/{uid}` via `src/lib/db.ts` (Admin-SDK-only; `database.rules.json` denies all client access) |
| User record fields | `email`, `name`, `role`, `rank`, `permissions` (JSON string), `photoURL` (inline 256×256 WebP `data:` URL), `jobTitle`, `mobile`, `responsibilities`, `linkedEmployeeId`, `positionId`, `orgBoundaryNodeIds`, `isSuspended`, `createdAt/updatedAt` |
| Employee record | `Employee` — `src/types/index.ts:22-57` (`arm_erp/employees/{id}`): `code, name, department, position, shiftStart/End, hireDate, mobile, residence, orgNodeId, status`. **No salary field exists** (documented at `src/config/permissions.ts:776`) |
| User ↔ Employee bridge | One-directional pointer `users.linkedEmployeeId` (never auto-created; one employee ↔ ≤1 user, enforced in `dashboard/users` routes) |
| Existing profile page | `src/components/pages/ProfilePage.tsx` (page key `profile`, overlayOnly, Header avatar menu) — self-scoped `/api/profile` (GET assembles user + position template + linked employee + managed teams; PUT = display name only) |
| Self photo upload | `POST/DELETE /api/profile/photo` — sharp → 256×256 WebP → inline `data:` URL on the user record; `PhotoCropDialog` (pick → zoom → drag → canvas square) |
| Admin photo upload | `POST/DELETE /api/dashboard/users/[id]/photo` — same pipeline, gate `controlPanel:edit` |
| Admin user editing | `PUT /api/dashboard/users/[id]` (`controlPanel:edit`) — the ONLY writer of role / email / password / suspension / positionId / linkedEmployeeId |
| Auth | Custom JWT Bearer (jose HS256), `src/lib/auth.ts`; per-route `requireAuth` / `verifyPermission` / `authorizeRequest` (`src/lib/verify-permission.ts`); middleware enforces Bearer presence on `/api/*` |
| Permission system | Page-key based: `APP_PAGES` + `PermissionLevel (none/read/edit)` + `ActionKey` + `PagePermission.sections` in `src/config/permissions.ts`; single resolver `resolveEffectivePermissions` (role preset ← position template ← stored per-user override); canonical decision `authorize()`; section resolver `resolveSectionAccess`; sensitive-field rule `resolveFieldAccess` + `SENSITIVE_FIELDS = { employees: { mobile: true } }` |
| Roles | `admin` (مدير النظام — the ONE role-based bypass rule), `hr`, `manager`, `quality`, `user` (fail-closed defaults) |
| Existing server-side section-gate precedent | `src/lib/permissions/employee360-access.ts` (`resolveEmployee360SectionGate`) — the pattern this feature mirrors |
| Directory / search APIs | `GET /api/dashboard/users` (admin, allowlisted projection; `?basic=1` minimal), `GET /api/connect/users?query=|ids=` (Connect account search — minimal `{id, name, photoUrl}`, excludes caller + suspended) |
| Audit | `writeConfigAudit` → `arm_erp/configAuditLog` (`src/lib/audit/config-audit.ts`, reusing `writeAudit`); `userAccess` (role/suspension/link), `userPhoto` (both existing photo routes) precedents |
| Connect | Floating overlay (`ConnectFloatingRoot` → `ConnectPanel` + `ConversationWindow`), zustand `connect-floating-store` (drafts survive everything), React Query polling (no client RTDB), Radix Dialog precedent (`ConversationDetails`, `NewConversationDialog`), Arabic-first strings |

## 2. Canonical source of profile information

Everything is read from the EXISTING authoritative chains — zero data duplication:

- **User account fields** → `arm_erp/users/{id}` (name, email, role, rank, photoURL, jobTitle, mobile, responsibilities, linkedEmployeeId, isSuspended)
- **Professional org labels** → linked employee's org node via the canonical resolver `buildEmployeeOrgIndex` + `resolveEmployeeOrgLabels` (`src/lib/organization/labels.ts`, re-exported `src/lib/reports/employee-org.ts`) — the org tree is authoritative for department/team; `orgNodeName` from `orgNodes`
- **Position template title** → `users.positionId` → `positions.title`
- **Employment data (code / hireDate / status / residence / employee mobile)** → the linked `employees/{id}` record

User IDs and employee IDs are never treated as interchangeable — the profile endpoint resolves the target by **user id** and reads the employee record only through the verified `linkedEmployeeId` bridge.

## 3. Existing profile-picture mechanism (reused, unchanged)

- Storage: inline `data:image/webp;base64` (256×256, sharp re-encode) on `users.photoURL` — RTDB record storage, CSP `img-src data:` already allowed, no storage provider, no Base64 duplication beyond the existing single source, nothing publicly accessible (RTDB client rules are deny-all).
- New manager upload (`/api/profiles/[userId]/photo`) reuses the EXACT same pipeline; the shared `PhotoCropDialog` (extracted from ProfilePage, byte-equal UX) posts to it.
- Serving: the `photoURL` travels only inside authorized JSON responses (`/api/profiles/[userId]`, existing `/api/connect/users` ids-mode, `/api/profile`, `/api/auth/me`).
- Cache invalidation: React Query keys `['user-profiles', …]` invalidated after every edit/photo change, plus the `['connect']` identity caches (conversation list titles, member details, avatars) — the same pattern the self photo flow uses (`invalidateQueries(['profile'])` + `refreshUser()`).

## 4. New or reused permissions

**Adapted to the project's existing page/section/action conventions (no second authorization engine):**

| Task vocabulary | QNALYS implementation | Where enforced |
|---|---|---|
| `profiles.view` | `userProfiles` page level ≠ `none` | `authorize(caller, { page: 'userProfiles', action: 'view' })` in `GET /api/profiles/[userId]` |
| `profiles.view.employment` | section `professional` | `resolveUserProfileSectionGate` |
| `profiles.view.contact` | section `contact` | `resolveUserProfileSectionGate` |
| `profiles.view.additional` | section `additional` | `resolveUserProfileSectionGate` |
| `profiles.view.sensitive` | section `restricted` | `resolveUserProfileSectionGate` |
| `profiles.edit.any` | `userProfiles` level `edit` + `actions.update === true` | `authorize(…, { page: 'userProfiles', action: 'update' })` in `PUT /api/profiles/[userId]` + photo route; `canEditOtherProfile()` |
| `profiles.edit.own` | EXISTING self-service (`/api/profile` PUT name, `/api/profile/photo`) — requireAuth only, unchanged | preserved as-is |
| `profiles.permissions.manage` | EXISTING Control Panel gate (`controlPanel:edit` on `/api/dashboard/users/[id]/permissions`) | unchanged; per-user/section overrides are administered there |

**Registration (all additive):**
- `APP_PAGES` += `userProfiles` (`src/config/permissions.ts`) — `overlayOnly`, `availableActions: ['update']`, groupId `settings`. Appears automatically in the Permission Manager; `ADMIN_PERMISSIONS` computes it automatically (admin gets everything incl. `update`).
- `PAGE_SECTIONS.userProfiles` = `identity | professional | contact | additional | restricted`.
- Role presets (explicit, safe-default doctrine — the generic `user` preset gets `none`):
  - **hr** → read, all five sections
  - **manager** → read (`restricted: 'none'`)
  - **quality** → read (`contact/additional/restricted: 'none'`)
  - **user (generic)** → `none` (viewing others is permission-based; delegated via the Permission Manager)
- `PageId` union += `'userProfiles'` (`src/types/index.ts`).

Stored per-user overrides continue to work unchanged: an override entry may grant (`level: 'read'` + explicit section levels — unset sections inherit the page level, so a narrower grant must close withheld sections with `'none'`) or restrict (`section: 'none'` beats the preset).

## 5. Field-level visibility matrix (server-enforced)

| Group (section id) | Fields | admin | hr | manager | quality | generic user |
|---|---|---|---|---|---|---|
| Basic identity (`identity`) | photoURL, name, rank | ✓ | ✓ | ✓ | ✓ | — (403 on others; own profile always visible) |
| Professional (`professional`) | jobTitle, positionTitle, department, team, orgNodeName | ✓ | ✓ | ✓ | ✓ | — |
| Contact (`contact`) | email, **mobile** | ✓ email+mobile | ✓ email+mobile | ✓ email, **mobile withheld** | — | — |
| Additional (`additional`) | responsibilities, employeeCode, linkedEmployeeId | ✓ | ✓ | ✓ | — | — |
| Restricted (`restricted`) | hireDate, employmentStatus, residence | ✓ | ✓ | — | — | — |
| Account state (`isSuspended`) | flag only | ✓ | — | — | — | — (self sees own) |
| Edit others | name, jobTitle, mobile, responsibilities | ✓ | — | — | — | — (delegable via stored override) |

**Mobile rule (no weakening):** the phone number rides the EXISTING `employees.mobile` sensitive-field rule — `resolveFieldAccess(viewer, 'employees', 'mobile') !== 'hidden'`. Today that means: employees-`edit` holders (hr/admin) see it; `read`-level viewers (manager/quality/generic) do not — exactly the directory's behavior.

**Enforcement:** `src/lib/profiles/profile-fields.ts` (`resolveUserProfileSectionGate` + `assembleUserProfileView`) is pure and shared by the route (serialization allowlist) and the UI (rendering) — an omitted section is never serialized; field presence IS authorization. The endpoint never returns the raw user/employee records.

## 6. Own-profile editing rules (preserved, unchanged behavior)

- Display name: `PUT /api/profile` (1–80 chars) — the only self-editable text field (existing field ownership preserved).
- Photo: `POST/DELETE /api/profile/photo` + the shared `PhotoCropDialog` (now `src/components/shared/PhotoCropDialog.tsx`, default endpoint unchanged).
- Every authenticated user may view/edit own profile — the `userProfiles` page gate applies to OTHERS' profiles only (`isSelf` bypasses it, verified by tests).
- Protected / manager-controlled / system-managed fields (email, role, permissions, rank, positionId, linkedEmployeeId, suspension, password) are NOT writable via self-service — unchanged.

## 7. Manager (System Manager) editing rules

- "System Manager" = role `admin` (مدير النظام) — derived server-side from the user record via the single `authorize()` bypass; no client-supplied role/flag is trusted.
- Admin (or a user with a stored `userProfiles: { level: 'edit', actions: { update: true } }` override) can: open any profile, edit the allowlisted fields (`name`, `jobTitle`, `mobile`, `responsibilities`), upload/remove the profile picture — all with validation and audit.
- **Mass-assignment structurally impossible:** every submitted field is validated against the explicit allowlist; protected fields (`role`, `email`, `password`, `isSuspended`, `permissions`, `positionId`, `linkedEmployeeId`, `photoURL`, `rank`, `orgBoundaryNodeIds`, …) and unknown fields → `400` naming the offending keys, nothing written. Administrative fields stay with the existing Control Panel workflow.
- `name` can be changed but never cleared (identity protection); `mobile` audit records carry a change indicator, never the sensitive value.
- Suspended targets → `404` for non-admin editors (account lifecycle stays with the Control Panel).
- Self edits via this route → `400` (the self-service surface owns them — no duplicated write path).
- **Audit** (`arm_erp/configAuditLog` via `writeConfigAudit`): `entityType: 'userProfile'` — actor (id+name), target (`entityId`), changed field names, before/after values (phone = indicator only), timestamp + operation (auto by the audit primitive); `entityType: 'userPhoto'` for picture up/remove (same as the two existing photo routes). No values of restricted employee data are copied.

## 8. Server-side authorization implementation

For every read (`GET /api/profiles/[userId]`):
1. `requireAuth` (JWT verify + fresh user load + suspension check + effective-permission resolution) → `401`
2. target resolved by user id → `404` when missing (enumeration-safe shape)
3. `isSelf` → full own data; otherwise `authorize(caller, { page: 'userProfiles', action: 'view' })` → `403` with the canonical Arabic denial reason
4. suspended target + non-admin viewer → `404` (same shape as unknown — no account-state leak)
5. context loaded from the canonical chains (users / employees / positions / orgNodes batched reads)
6. `assembleUserProfileView` serializes ONLY the permitted sections/fields
7. `canEdit` + `sections` flags computed server-side — the client performs no permission math

For every write (`PUT /api/profiles/[userId]`, `POST|DELETE /api/profiles/[userId]/photo`):
1. `requireAuth` → `401`
2. self → `400`; `authorize(…, 'update')` → `403` (page `edit` + explicit action flag; read-level can never write)
3. target resolution + suspended-target rule → `404`
4. `validateUserProfileUpdate` — explicit allowlist, trims, length caps (`name 80 / jobTitle 120 / mobile 40 / responsibilities 2000`), unknown/protected → `400`
5. changed-only patch persisted via `updateRecord('users', …)`; audit before/after
6. photo: sharp re-encode to 256×256 WebP `data:` URL (input ≤ 4 MB, `image/*` only, original never retained)

Never trusted: client user ids as identity (JWT-resolved), client role values, client permission flags, hidden/disabled form controls (all enforcement is server-side). Employee-management endpoints (`/api/employees…`, org moves, Employee 360) are untouched — their org-boundary/scope protections apply exactly as before, and the profile endpoint deliberately exposes no employee-management fields (no shift times, no employment-administration data; `hireDate/status/residence` are the read-only restricted block).

## 9. Connect integration details

- **ONE shared endpoint** — Connect uses the same `/api/profiles/[userId]` authorization as the rest of QNALYS (no weaker chat surface). Verified by test: profile GET/PUT/photo write **no** `connect/conversations`, `directIndex`, or `userConversations` nodes.
- **Presentation:** a single reusable `UserProfileDialog` (Radix Dialog, portaled above the Connect overlays) mounted ONCE in `ConnectFloatingRoot`, opened via `connect-floating-store` (`profileUserId`). Opening it unmounts nothing — the current conversation, composer draft (zustand store), thread scroll and polling all survive; closing returns to the same conversation. Profile viewing never creates a conversation.
- **Entry points:**
  - **Direct conversation header** (`ConversationWindow.tsx`): the avatar + display name are now a button (plus a visible profile affordance icon) → opens the other participant's profile (`details.directOtherUserId` / list-projection fallback).
  - **Group member lists** (`ConversationDetails.tsx`): each member's identity block (avatar + name) opens their profile; role badges and the owner/admin `⋯` menu stay outside the button (no nested interactive elements); self row opens own profile (read-only + link to My Profile).
  - **Account-search results** (`ConnectPanel.tsx`): each row keeps its EXISTING select-to-open-or-create-conversation contract (unchanged, regression-safe) and gains a separate profile button — profile viewing without starting a conversation.
- **View vs edit:** ordinary viewers see read-only presentation (no inputs, no upload controls, no edit buttons — the server's `canEdit: false` guarantees it); managers see the edit form + photo controls; self views show a link to the existing My Profile page.
- **Directory:** the Connect account search remains the searchable directory of authorized accounts (`{ id, name, photoUrl }` minimal projection); selecting a user opens their profile through the new affordance, conversation creation remains a distinct action. The admin Control Panel directory is unchanged.

## 10. Exact files changed

**New (9):**
| File | Purpose |
|---|---|
| `src/lib/profiles/profile-fields.ts` | Pure field-visibility engine: section gate, allowlist assembly, update validator (client-safe, unit-tested) |
| `src/app/api/profiles/[userId]/route.ts` | `GET` (permission-filtered view) + `PUT` (allowlisted manager edit, audit) |
| `src/app/api/profiles/[userId]/photo/route.ts` | `POST`/`DELETE` manager picture management (same sharp pipeline, audit) |
| `src/hooks/use-user-profiles.ts` | React Query layer (view + edit + photo mutations, invalidation contract) |
| `src/components/shared/PhotoCropDialog.tsx` | The crop dialog extracted from ProfilePage (shared, `uploadUrl` parameterized) |
| `src/components/profile/UserProfileDialog.tsx` | The reusable profile overlay (view/edit, RTL/LTR, dark theme, loading/empty/error states, responsive) |
| `src/lib/permissions/__tests__/profile-permissions.test.ts` | 24 pure matrix tests |
| `src/app/api/profiles/__tests__/profile-access.test.ts` | 17 route-level access + regression tests |
| `src/app/api/profiles/__tests__/profile-edit.test.ts` | 14 route-level edit/photo/audit tests |

**Modified (9):**
| File | Change |
|---|---|
| `src/config/permissions.ts` | +`userProfiles` page entry, +5 section registrations, +preset grants (hr/manager/quality/user) (+55 lines) |
| `src/types/index.ts` | `PageId` += `'userProfiles'` |
| `src/lib/i18n/en-map.ts` | +15 EN translations for the new dialog strings |
| `src/components/pages/ProfilePage.tsx` | Local `PhotoCropDialog` replaced by the shared import (−184 lines, behavior identical) |
| `src/components/connect/floating/connect-floating-store.ts` | +`profileUserId` / `openProfile` / `closeProfile` (+ reset) |
| `src/components/connect/floating/ConnectFloatingRoot.tsx` | Mounts the single `UserProfileDialog`; passes `onOpenProfile` to panel + window |
| `src/components/connect/floating/ConversationWindow.tsx` | Direct-conversation header identity → profile button; prop plumbing |
| `src/components/connect/ConversationDetails.tsx` | Member identity blocks → profile buttons; prop plumbing |
| `src/components/connect/floating/ConnectPanel.tsx` | Search rows: separate profile affordance (conversation contract unchanged) |

**Not touched:** authentication (`src/lib/auth.ts`, `middleware.ts`, login/refresh/me), `database.rules.json`, `storage.rules`, employee-management routes/pages, `/api/dashboard/users*` (Control Panel), `/api/profile*` (self service), RTDB indexes.

## 11. Automated test results

**New suites — 55 tests, all passing** (`npm test` / `tsx --test`):
- `src/lib/permissions/__tests__/profile-permissions.test.ts` — **24 pass / 0 fail** (registry, preset matrices, override grant/restrict, edit authority, mobile rule, assembly allowlist, update validator incl. mass-assignment & privilege-escalation attempts)
- `src/app/api/profiles/__tests__/profile-access.test.ts` — **17 pass / 0 fail** (self view per role; 401/403/404; hr/manager/quality/admin section matrices; stored override grant + restrict; suspended-target enumeration safety; admin + suspended flag; **no Connect side effects**; self-service `/api/profile` GET+PUT regression; self-PUT rejection)
- `src/app/api/profiles/__tests__/profile-edit.test.ts` — **14 pass / 0 fail** (401; generic/hr/manager 403; self 400; admin edit persisted + audited incl. phone indicator; unchanged no-op; mass-assignment rejected wholesale; name-clear rejection; suspended-target 404 for a non-admin grant holder; photo 403/400/200+audit/remove; no Connect writes)

**Regression suite:** `npm test` → **3310 tests, 3303 pass, 7 fail**.
The 7 failures are **pre-existing on HEAD** — verified by running the identical suites on a pristine `git worktree` of `ad7ae9c` (same test names fail there: `evidence-items` (2), `download-opt-route-contracts` (1), `find-user-by-email` (file-level), `Phase 6.1 navigation contract`, `highlight integration 24`, evidence UI regressions). This feature introduces **zero new test failures** and its 55 tests all pass inside the full suite.

## 12. TypeScript and ESLint results

- `npx tsc --noEmit` → **exit 0** (clean). Note: `next.config.ts` sets `typescript.ignoreBuildErrors: true` (pre-existing), so the standalone `tsc` gate is the authoritative check.
- `npx eslint <all 18 touched files>` → **0 problems**. (A `react-hooks/set-state-in-effect` violation introduced mid-implementation was fixed: dialog state reset is event-driven via Radix `onOpenChange`, not an effect.)
- Project-wide `npm run lint` reports 56,702 pre-existing problems (2,306 errors / 54,396 warnings) — unchanged legacy noise across the codebase, none in the touched files.

## 13. Build results

- Production build: `BUILD_DIST_DIR=.next-prodbuild npx next build` → **exit 0**, `✓ Compiled successfully in 18.5s`, 104 pages generated, standalone output produced; the new routes are registered: `ƒ /api/profiles/[userId]` and `ƒ /api/profiles/[userId]/photo`.
- **Why the redirect:** `npm run build`'s `next build` step was blocked by `EBUSY` on `.next/standalone` — the running QNALYS server (PID 8744, port 3000, left untouched per your instruction) holds the directory. `BUILD_DIST_DIR` is the repo's own documented build-isolation mechanism (`next.config.ts:6-9`), so the full production compile ran into `.next-prodbuild` (fresh, after clearing the stale Sep-26 cache). The npm-script's final `cp` packaging steps were not executed. Build artifacts in `.next-prodbuild` were restored to their committed state afterward; `next-env.d.ts` (build-regenerated) likewise restored.

## 14. Security limitations

1. **Photos are inline `data:` URLs** (existing mechanism): every authorized JSON response carries the image bytes inline, and React Query/polling is the invalidation path — there is no HTTP cache layer to bust. Unchanged from the existing design; nothing new is exposed to unauthorized viewers (the view endpoint applies the same section rules to `photoURL` as to identity).
2. **Profile viewing is permission-gated but not org-scoped.** The `userProfiles` surface is account identity (name/jobTitle/department/email…), deliberately outside the `employees` DATA-SCOPE axis; the existing scope engine continues to govern all employee-management data. Sensitive employment fields are withheld behind the `restricted` section, and the phone number inherits the `employees.mobile` sensitive rule — if the organization wants profiles scoped to org boundaries for non-admin roles, that is a future, explicitly-reviewed scope-engine extension (deliberately not improvised here).
3. **Audit values:** ordinary display-field changes log before/after values; the phone number logs an indicator only (per the "do not copy sensitive values" rule). Photo routes log the `data:` URL before/after — matching the two existing photo routes' established precedent.
4. **Enumeration:** unknown ids and (for permissioned non-admin viewers) suspended accounts are indistinguishable `404`s; generic users cannot probe at all (`403`). Email/name remain searchable through the existing Connect search for Connect-enabled users — that surface's privacy contract is unchanged.
5. **`photos` via PUT rejected:** `photoURL` cannot be injected through the edit endpoint (only the re-encoding upload route writes pictures) — tested.
6. **Client mirror:** the dialog renders strictly from server-serialized data (`sections` + `canEdit`); there is no client-side permission reimplementation that could drift from the server.

## 15. Required manual configuration

**Nothing is mandatory** — the additive defaults take effect on deploy:
- Admins get the full matrix automatically (computed preset + bypass).
- HR / manager / quality get their preset section grants automatically.
- **Generic (`user`-role) accounts see NO other profiles by default** (permission-based): grant per user via Control Panel → Permission Manager → «ملفات المستخدمين» (`userProfiles`) — set the level (`read`) and per-section levels (`none` closes a section; unset sections inherit the page level, so an explicit `'none'` is required to withhold a section while granting the page). Grant `update` (level `edit` + action) to delegate editing.
- No RTDB index additions (all profile reads are `getById`-shaped), no `database.rules.json` / `storage.rules` changes, no migrations, no production config published, no deploy performed.
