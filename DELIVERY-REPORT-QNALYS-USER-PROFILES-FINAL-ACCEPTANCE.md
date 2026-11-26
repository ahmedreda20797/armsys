# DELIVERY REPORT — QNALYS User Profiles: Final Permissions & Acceptance

**Date:** 2026-11-20
**Scope:** Focused follow-up to the delivered User Profiles implementation (`DELIVERY-REPORT-QNALYS-USER-PROFILES.md`). Applies the approved default visibility policy, completes Permission Manager integration verification, fixes audit image payloads, re-points phone-number control to the approved profile visibility permission, and adds the final acceptance tests. The profile system was NOT rebuilt; all changes are targeted edits on the existing implementation.
**Git state:** `main`; nothing committed, pushed, or deployed. The running QNALYS server (port 3000) was left untouched.

---

## 1. Approved default permission matrix (as enforced server-side)

Configured for the **regular user** role through the EXISTING permission architecture — the `DEFAULT_PERMISSIONS.userProfiles` entry in `src/config/permissions.ts` (the same resolver, `resolveEffectivePermissions`, and the same section rule, `resolveSectionAccess`, every other page uses):

| Profile information | Approved default | Enforcing section | Effective for a regular user |
|---|---|---|---|
| Profile picture | **View** | `identity` | ✓ serialized |
| Full name | **View** | `identity` | ✓ serialized |
| Job title | **View** | `professional` | ✓ serialized |
| Department | **View** | `professional` | ✓ serialized (org-tree canonical resolver) |
| Team | **View** | `professional` | ✓ serialized |
| Work email | **View** | `contact` | ✓ serialized |
| Phone number | **Restricted — explicit permission required** | `phone` (NEW dedicated section) | ✗ absent from the payload |
| Responsibilities | **Restricted — explicit permission required** | `additional` | ✗ absent from the payload |
| Employment date | **Denied by default** | `restricted` | ✗ absent from the payload |
| Residential address | **Denied by default** | `restricted` | ✗ absent from the payload |
| Employment status / sensitive administrative information (suspension flag, employee linkage, employee code) | **Denied by default** | `restricted` / `additional` | ✗ absent from the payload |

Exact configured entry:

```ts
userProfiles: {
  level: 'read',
  sections: { identity: 'read', professional: 'read', contact: 'read', phone: 'none', additional: 'none', restricted: 'none' },
},
```

**Role templates preserved/updated (no unintentional grants):**
- `admin` — unchanged: computed preset + the single bypass (reads everything, holds `update`).
- `hr` — unchanged scope, now including the explicit `phone: 'read'` grant (HR administers the workforce; employment data is HR's domain).
- `manager` — unchanged scope; `phone: 'none'` added explicitly (previously phone was hidden via the directory rule — the effective outcome is identical).
- `quality` — unchanged scope; `phone: 'none'` added explicitly.
- `user` (generic) — CHANGED from page `none` to the approved matrix above. This is the one intentional grant change: regular users can now VIEW the approved field set of other profiles. **No edit authority is granted** (`update` action absent; verified by test).
- Stored per-user overrides and position templates continue to override presets exactly as before (deny beats grant — tested).

## 2. Actual permission configuration changes

| File | Change |
|---|---|
| `src/config/permissions.ts` | ① `PAGE_SECTIONS.userProfiles` += a dedicated **`phone`** section (`رقم الجوال`) — splitting the phone knob from the work-email knob so the approved "restricted" default can differ from the default-view email inside the same contact block. ② `DEFAULT_PERMISSIONS.userProfiles`: `none` → the approved section matrix above. ③ `HR_/MANAGER_/QUALITY_PERMISSIONS.userProfiles`: explicit `phone` entries (`read` / `none` / `none`). |
| `src/lib/profiles/profile-fields.ts` | `USER_PROFILE_SECTION_IDS` += `phone`; `assembleUserProfileView` serializes `mobile` ONLY under the `phone` section grant — **the previous derivation from the `employees.mobile` sensitive rule was removed** (see §4). Self and admin paths unchanged. |
| `src/components/profile/UserProfileDialog.tsx` | The contact card renders when `contact` OR `phone` is permitted (they are independently grantable); each row still appears only when the server serialized the value. No permission math client-side. |

**Permission Manager integration (§2 of the task) — verified, no new interface:** the Permission Manager console (`src/components/permissions/PermissionManagerConsole.tsx` + `PageAccessRow.tsx`) renders per-section grant/revoke controls from `PAGE_SECTIONS` (`onSetSection` handler, level choices تلقائي/ممنوع/قراءة/تحرير), and the effective-permission review (`GET /api/dashboard/users/[id]/permissions`) serves `sections: PAGE_SECTIONS[pageKey]` per page (`route.ts:124`). The new `phone` section therefore appears automatically for viewing, granting, revoking and reviewing — one vocabulary, one engine, zero new UI or authorization code. Route-level proof added (§5 tests): unauthorized users are rejected (`403`), and admin grant/revoke is immediately reflected in effective permissions and the profile API.

## 3. Server-side enforcement verification

- The profile API (`GET /api/profiles/[userId]`) serializes ONLY permitted sections; a denied field is absent from the JSON payload entirely (never "sent and hidden").
- All decisions run through the canonical chain: `requireAuth` → `authorize(caller, { page: 'userProfiles', … })` → `resolveSectionAccess` over the EFFECTIVE map (role preset ← position template ← stored override).
- Route-level acceptance tests assert the exact payload shape for a regular user: `photoURL/name/jobTitle/department/team/email` present; `mobile/responsibilities/hireDate/residence/employmentStatus/isSuspended/employeeCode/linkedEmployeeId` **undefined** (not serialized) — see §5.
- Frontend visibility was not touched as an authorization mechanism (the dialog renders strictly from the server response).

## 4. Audit log image-payload fix

**Before:** all photo audit events stored the full `data:image/webp;base64,…` URL in `before.photoURL` / `after.photoURL` (the pre-existing pattern in the self-service and admin photo routes, carried into the manager route).

**After — §AUDIT-NO-IMAGE-PAYLOAD:** every profile-picture audit event now records ONLY the required metadata:

| Field | Recorded as |
|---|---|
| Actor user ID | `actorId` (+ `actorName`) |
| Target user ID | `entityId` |
| Operation type | `action` ('update') + `entityType: 'userPhoto'` |
| Timestamp | `timestamp` (audit primitive) |
| Image existed before | `before: { photoExisted: boolean }` |
| Image exists after | `after: { photoExisted: boolean }` |

**Files changed (3 routes, 4 events):**
- `src/app/api/profile/photo/route.ts` — POST + DELETE (self service; payload fix only, functionality preserved).
- `src/app/api/dashboard/users/[id]/photo/route.ts` — POST payload fix; **DELETE previously had NO audit entry — one was added** (same entity type + flags) so deletion is audited consistently across all three routes.
- `src/app/api/profiles/[userId]/photo/route.ts` — POST + DELETE payload fix.

No image bytes, data URLs, or storage credentials enter `arm_erp/configAuditLog`. The field-edit audit (`entityType: 'userProfile'`) already recorded field names + before/after values with the phone as a change indicator — unchanged. Tests assert the records contain no `data:image` / `base64` substrings and carry exactly the `photoExisted` flags.

## 5. Phone-number visibility

- **Control moved intentionally:** profile phone visibility is now governed EXCLUSIVELY by the `phone` section of the `userProfiles` permission (approved default: denied). The `employees.mobile` SENSITIVE-FIELD rule is untouched and keeps governing the employee DIRECTORY (`resolveFieldAccess(…, 'employees', 'mobile')` regression-tested: hr `editable`, manager/user `hidden`) — employee-management permissions and workflows are unchanged.
- **Without permission → not retrievable:** a regular user's profile response contains no `mobile` key (route-tested; pure-matrix tested).
- **With explicit permission → retrievable:** granting `sections.phone: 'read'` (via the Permission Manager API, end-to-end) makes the number appear; revoking to `'none'` removes it again (deny beats grant) — both route-tested through the real PUT → effective-resolver → GET chain.
- **No hidden-field leakage:** the value exists only as a serialized field of the response; there are no hidden inputs or secondary payloads carrying it. The edit form exposes `mobile` only to viewers holding the server-computed `canEdit` authority (admin/delegated editors), which is a write-authorization flag — also server-computed.

## 6. Test results

**Focused acceptance suites — 67 tests, all passing** (`tsx --test`):

| Suite | Tests | Covers |
|---|---|---|
| `src/lib/permissions/__tests__/profile-permissions.test.ts` | **26 ✓** | Registry (6 sections incl. `phone`), approved defaults matrix, staff preset matrices, employees.mobile directory-rule regression, page-none fail-closed, explicit phone GRANT + REVOKE overrides, narrower scoping, edit authority (defaults never grant edit), serializer matrix for self/admin/hr/manager/quality/**regular-user approved defaults**/phone-grant, update allowlist (mass-assignment, protected fields, name-clear, caps) |
| `src/app/api/profiles/__tests__/profile-access.test.ts` | **19 ✓** | Regular-user approved-default payload (view vs restricted vs denied fields), stored-deny 403, self views, hr/manager/quality/admin matrices, phone grant + contact revoke end-to-end, suspended-target enumeration safety, unknown-id 404, 401, no-Connect-side-effects, `/api/profile` self-service regression (GET+PUT), self-PUT rejection |
| `src/app/api/profiles/__tests__/profile-edit.test.ts` | **14 ✓** | Edit authority matrix (403s, self 400, admin 200 + persisted + audited), mass-assignment rejection, unchanged no-op, name-clear rejection, suspended 404, photo upload/remove with **metadata-only audit** (no `data:image`/`base64`, exact `photoExisted` flags, actor+timestamp), non-image 400, no-Connect-writes |
| `src/lib/__tests__/permission-manage.test.ts` (new) | **4 ✓** | Unauthorized (regular + hr) permission changes → 403 and nothing persisted; admin GRANTS phone via the EXISTING Permission Manager API → persisted override → effective permissions → profile API shows the number (no leak beyond the grant); admin REVOKES → hidden again, email unaffected |
| `src/lib/__tests__/profile-connect-store.test.ts` (new) | **4 ✓** | Opening a profile leaves panel + active conversation + window + draft untouched; closeProfile restores the exact prior state; target switching leaves no residue; reset clears |

**Regression suite:** `npm test` → **3322 tests, 3315 pass, 7 fail**. The 7 failures are the SAME pre-existing failures verified against pristine `HEAD` during the previous delivery (`evidence-items` ×2, `download-opt-route-contracts`, `find-user-by-email`, navigation/highlight contract tests) — **zero new failures**.

**Acceptance checklist coverage (task §5):** default visibility (9/9 items), permission overrides (4/4), audit logs (3/3), regression (5/5 — self-edit, cannot-edit-others, admin-edit, Connect profile opening, conversation-state preservation). All automated.

## 7. TypeScript and ESLint results

- `npx tsc --noEmit` → **exit 0** (one type annotation in the new test fixed during verification).
- `npx eslint` on all 12 touched files → **0 problems**.
- Project-wide lint remains the documented pre-existing noise floor (unchanged).

## 8. Build status and standalone-copy limitation

- Production compilation: `BUILD_DIST_DIR=.next-prodbuild npx next build` → **exit 0**, `✓ Compiled successfully in 21.4s`, 104 pages generated, `/api/profiles/[userId]` + `/api/profiles/[userId]/photo` registered.
- **Standalone step:** with the isolated `distDir`, Next's standalone output was produced inside `.next-prodbuild/standalone/` (server.js verified) — i.e., compilation AND the standalone build step succeeded in isolation. What remains unverified is only the npm script's final **copy step** (`cp -r .next/static .next/standalone/…` into the default `.next` tree), which is blocked by the running server holding `.next/standalone` — per instruction the process was NOT killed. Build artifacts in `.next-prodbuild` and `next-env.d.ts` were restored to their committed state after verification.
- The running QNALYS server was left untouched; nothing was deployed, committed, or pushed.

## 9. Remaining manual acceptance tests

Automated coverage is complete for the policy matrix; the following need a human eye in a running environment (all low-risk, UI-level):

1. **Permission Manager console walkthrough (visual):** open Control Panel → a user → صلاحيات → «ملفات المستخدمين» — confirm the six section chips render (الهوية الأساسية / المعلومات المهنية / بيانات التواصل / **رقم الجوال** / معلومات إضافية / معلومات مقيدة), change رقـم الجوال to قراءة, save, and observe the profile overlay in Connect immediately reflects it.
2. **Arabic RTL / English LTR render** of the profile overlay with the new contact/phone split (EN strings for the new flow were added to `en-map.ts` in the previous delivery; the section titles come from the registry).
3. **Dark theme + mobile viewport** pass over the Connect profile overlay after this change (no structural UI change was made beyond the contact-card condition).
4. **Photo change propagation on real devices:** change a user's picture via the manager dialog and confirm the conversation header/member-list avatars refresh within the existing poll cadence (React Query invalidation is in place; this is the only cache-behavior aspect not assertable in unit tests).

No manual configuration is required: the approved defaults are in code, HR/manager/quality presets carry their explicit phone entries, and admins manage everything else through the existing Permission Manager.
