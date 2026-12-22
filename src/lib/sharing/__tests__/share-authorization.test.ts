// src/lib/sharing/__tests__/share-authorization.test.ts
// ══════════════════════════════════════════════════════════════
//  QNALYS Sharing — PER-VIEWER AUTHORIZATION (the security core)
//
//  Runs the REAL resolution chain (authorize → scope engine → record
//  read → record-scope doctrine → projection) against the in-memory
//  layers. Scenarios (spec §5):
//    1. No module permission        → restricted, no fields.
//    2. Module permission, record
//       outside the viewer's scope  → unavailable, no fields.
//    3. Granted                      → the lightweight projection ONLY
//                                      (sensitive fields never included).
//    4. Permission revoked           → restricted immediately.
//    8. Scope change                 → recalculated from the live tree.
//    + Anti-enumeration: unavailable ≡ missing, indistinguishable.
// ══════════════════════════════════════════════════════════════

import '../../__tests__/m01-test-support';
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { registerUser, setTable, resetTestData, calls } from '../../__tests__/m01-test-support';
import { resolveSharedRecordCards } from '@/lib/sharing/share-records';
import type { AuthenticatedCaller } from '@/lib/verify-permission';
import type { PermissionsMap } from '@/config/permissions';

// ── Fixtures ─────────────────────────────────────────────────────
//
// Org graph:            ga (الإدارة العامة) — the viewer's boundary
//                        └── emp_ga  (inside the boundary)
//                       other (جهة أخرى — sibling root, OUTSIDE)
//                        └── emp_out

const GA_NODE = { id: 'ga', name: 'الإدارة العامة', type: 'company', status: 'active', parentId: null };
const OUT_NODE = { id: 'other', name: 'جهة أخرى', type: 'company', status: 'active', parentId: null };

function seedOrg(): void {
  setTable('orgNodes', [GA_NODE, OUT_NODE]);
  setTable('employees', [
    { id: 'emp_ga', name: 'أحمد (داخل النطاق)', orgNodeId: 'ga', department: 'الجودة' },
    { id: 'emp_out', name: 'سارة (خارج النطاق)', orgNodeId: 'other', department: 'المبيعات' },
  ]);
}

function seedRecords(): void {
  setTable('qualityDeductions', [
    { id: 'ded_in', employeeId: 'emp_ga', employeeName: 'أحمد (داخل النطاق)', type: 'quality_issue', description: 'خصم داخل النطاق', date: '22/12/2026', days: 1, amount: 50 },
    { id: 'ded_out', employeeId: 'emp_out', employeeName: 'سارة (خارج النطاق)', type: 'quality_issue', description: 'خصم خارج النطاق', date: '22/12/2026', days: 2, amount: 100 },
  ]);
  setTable('complaints', [
    { id: 'cmp_org', customerName: 'عميل', complaintType: 'delay', status: 'open', description: 'شكوى تنظيمية بلا موظف', createdAt: '2026-12-01T10:00:00.000Z' },
    { id: 'cmp_out', customerName: 'عميل آخر', complaintType: 'delay', status: 'open', description: 'شكوى مرتبطة بموظف خارج النطاق', employeeId: 'emp_out', createdAt: '2026-12-02T10:00:00.000Z' },
  ]);
  setTable('employees', [
    { id: 'emp_ga', name: 'أحمد (داخل النطاق)', orgNodeId: 'ga', department: 'الجودة', code: 'E-1', position: 'فني', mobile: '0500000000' },
    { id: 'emp_out', name: 'سارة (خارج النطاق)', orgNodeId: 'other', department: 'المبيعات', code: 'E-2', position: 'مندوب', mobile: '0511111111' },
  ]);
}

function callerOf(
  id: string,
  role: string,
  permissions: PermissionsMap | null,
  extra: Partial<AuthenticatedCaller> = {},
): AuthenticatedCaller {
  return {
    userId: id,
    role,
    permissions: permissions as PermissionsMap,
    linkedEmployeeId: null,
    orgBoundaryNodeIds: extra.orgBoundaryNodeIds ?? null,
    storedPermissions: (permissions ?? null) as Record<string, unknown> | null,
    positionTemplate: null,
  };
}

/** Effective-permission helper (the canonical single resolver). */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { resolveEffectivePermissions } = require('@/config/permissions') as {
  resolveEffectivePermissions: (r: string, s: Record<string, unknown> | null) => PermissionsMap;
};

/** A quality-role caller whose boundary covers 'ga' only (the standard in-scope fixture). */
function qualityCaller(userId = 'usr_quality', stored: Record<string, unknown> | null = null): AuthenticatedCaller {
  registerUser({ id: userId, name: 'جودة', email: `${userId}@t.local`, role: 'quality', isSuspended: false, permissions: stored, orgBoundaryNodeIds: ['ga'] });
  // The caller's effective map is normally resolved from the DB user
  // record; here we hand it in directly (the pure resolver consumes it).
  return callerOf(userId, 'quality', resolveEffectivePermissions('quality', stored), { orgBoundaryNodeIds: ['ga'] });
}

function plainUserCaller(userId = 'usr_user'): AuthenticatedCaller {
  registerUser({ id: userId, name: 'مستخدم', email: `${userId}@t.local`, role: 'user', isSuspended: false, permissions: null });
  return callerOf(userId, 'user', resolveEffectivePermissions('user', null));
}

beforeEach(() => {
  resetTestData();
  seedOrg();
  seedRecords();
});

// ── Scenario 1 — no module permission ────────────────────────────

describe('Scenario 1 — no module permission', () => {
  it('a viewer without the quality page gets a RESTRICTED card with zero record fields', async () => {
    const caller = plainUserCaller(); // user preset: quality 'none'
    const cards = await resolveSharedRecordCards(caller, [{ entity: 'qualityDeductions', id: 'ded_in' }]);
    const card = cards[0];
    assert.equal(card.access, 'restricted');
    assert.equal(card.title, undefined);
    assert.equal(card.subtitle, undefined);
    assert.equal(card.recordType, undefined);
    assert.equal(card.metadata, undefined);
    assert.equal(card.date, undefined);
  });

  it('the record is never even READ for an unauthorized viewer', async () => {
    const caller = plainUserCaller();
    await resolveSharedRecordCards(caller, [{ entity: 'qualityDeductions', id: 'ded_in' }]);
    const reads = calls.filter((c) => c.fn === 'getById' && c.args[0] === 'qualityDeductions');
    assert.equal(reads.length, 0, 'no record read may happen for a restricted viewer');
  });
});

// ── Scenario 2 — module permission but no record permission ──────

describe('Scenario 2 — record outside the viewer scope', () => {
  it('an in-boundary viewer with quality access cannot see the OUT-of-boundary record', async () => {
    const caller = qualityCaller();
    const cards = await resolveSharedRecordCards(caller, [{ entity: 'qualityDeductions', id: 'ded_out' }]);
    const card = cards[0];
    assert.equal(card.access, 'unavailable');
    assert.equal(card.title, undefined);
  });

  it('an employee-MANDATORY record without a resolvable link fails closed', async () => {
    setTable('qualityDeductions', [{ id: 'ded_nolink', type: 'quality_issue', description: 'بلا ارتباط' }]);
    const caller = qualityCaller();
    const cards = await resolveSharedRecordCards(caller, [{ entity: 'qualityDeductions', id: 'ded_nolink' }]);
    assert.equal(cards[0].access, 'unavailable');
  });

  it('complaints (optionally linked) without an employee link pass on permission alone', async () => {
    const caller = qualityCaller();
    const cards = await resolveSharedRecordCards(caller, [{ entity: 'complaints', id: 'cmp_org' }]);
    assert.equal(cards[0].access, 'granted');
    assert.ok(cards[0].title);
  });

  it('a complaint linked to an out-of-scope employee is unavailable', async () => {
    const caller = qualityCaller();
    const cards = await resolveSharedRecordCards(caller, [{ entity: 'complaints', id: 'cmp_out' }]);
    assert.equal(cards[0].access, 'unavailable');
  });
});

// ── Scenario 3 — granted: the authorized projection only ─────────

describe('Scenario 3 — granted projection', () => {
  it('an in-scope quality viewer gets display fields from the canonical projection', async () => {
    const caller = qualityCaller();
    const cards = await resolveSharedRecordCards(caller, [{ entity: 'qualityDeductions', id: 'ded_in' }]);
    const card = cards[0];
    assert.equal(card.access, 'granted');
    assert.ok(card.recordType);
    assert.ok(card.title);
    assert.equal(card.subtitle, 'أحمد (داخل النطاق)');
    assert.ok(card.date);
  });

  it('SENSITIVE fields (employees.mobile) are NEVER part of any projection', async () => {
    const caller = qualityCaller();
    const cards = await resolveSharedRecordCards(caller, [{ entity: 'employees', id: 'emp_ga' }]);
    const card = cards[0];
    assert.equal(card.access, 'granted');
    const json = JSON.stringify(card);
    assert.ok(!json.includes('0500000000'), 'mobile must never serialize');
    assert.equal((card as unknown as Record<string, unknown>).mobile, undefined);
    assert.ok(card.title);
  });
});

// ── Scenario 4 — permission revoked after sharing ────────────────

describe('Scenario 4 — revocation takes effect immediately', () => {
  it('a viewer whose stored permission turns to none loses the card at once', async () => {
    // First: granted.
    const storedAllowed = { quality: 'edit' } as Record<string, unknown>;
    const caller = qualityCaller('usr_revoked', storedAllowed);
    const before = await resolveSharedRecordCards(caller, [{ entity: 'qualityDeductions', id: 'ded_in' }]);
    assert.equal(before[0].access, 'granted');

    // Revocation: the SAME viewer re-resolves with a stored 'none' override
    // (the live users table is re-read on every request in production).
    registerUser({ id: 'usr_revoked', name: 'جودة', email: 'r@t.local', role: 'quality', isSuspended: false, permissions: { quality: 'none' } });
    const revokedCaller = callerOf('usr_revoked', 'quality', resolveEffectivePermissions('quality', { quality: 'none' }), { orgBoundaryNodeIds: ['ga'] });
    const after = await resolveSharedRecordCards(revokedCaller, [{ entity: 'qualityDeductions', id: 'ded_in' }]);
    assert.equal(after[0].access, 'restricted');
    assert.equal(after[0].title, undefined);
  });
});

// ── Scenario 8 — scope recalculated from the live tree ───────────

describe('Scenario 8 — scope changes recalculate', () => {
  it('an employee moving OUT of the boundary makes their records unavailable', async () => {
    const caller = qualityCaller();
    const before = await resolveSharedRecordCards(caller, [{ entity: 'qualityDeductions', id: 'ded_in' }]);
    assert.equal(before[0].access, 'granted');

    // The employee transfers out of the boundary (live org graph change).
    setTable('employees', [
      { id: 'emp_ga', name: 'أحمد', orgNodeId: 'other', department: 'الجودة' },
      { id: 'emp_out', name: 'سارة', orgNodeId: 'other', department: 'المبيعات' },
    ]);
    const after = await resolveSharedRecordCards(caller, [{ entity: 'qualityDeductions', id: 'ded_in' }]);
    assert.equal(after[0].access, 'unavailable');
  });
});

// ── Anti-enumeration + robustness ────────────────────────────────

describe('anti-enumeration & robustness', () => {
  it('missing ≡ out-of-scope: identical neutral denial, no existence leak', async () => {
    const caller = qualityCaller();
    const [missing, outOfScope] = await resolveSharedRecordCards(caller, [
      { entity: 'qualityDeductions', id: 'does_not_exist' },
      { entity: 'qualityDeductions', id: 'ded_out' },
    ]);
    assert.equal(missing.access, 'unavailable');
    assert.equal(outOfScope.access, 'unavailable');
    assert.deepEqual(
      { ...missing, entity: null, id: null },
      { ...outOfScope, entity: null, id: null },
      'both denials carry the exact same (empty) shape',
    );
  });

  it('assessment entities resolve through the subject guard (owner-approval authority vs scope)', async () => {
    setTable('corporateAssessments', [
      { id: 'asmt_1', title: 'تقييم الموظف أحمد', level: 'employee', ownerId: 'usr_someone', scope: { refId: 'emp_ga' }, status: 'in_review', periodLabel: '2026-12', createdAt: '2026-12-01T00:00:00.000Z' },
      { id: 'asmt_2', title: 'تقييم خارج النطاق', level: 'employee', ownerId: 'usr_someone', scope: { refId: 'emp_out' }, status: 'in_review', periodLabel: '2026-12', createdAt: '2026-12-01T00:00:00.000Z' },
    ]);
    // The quality preset holds corporateAssessment.approve — the
    // assessment module's own guard treats approve authority as an
    // unconditional pass (its central doctrine), so BOTH resolve granted.
    const quality = qualityCaller();
    const granted = await resolveSharedRecordCards(quality, [{ entity: 'corporateAssessment', id: 'asmt_1' }]);
    assert.equal(granted[0].access, 'granted');
    assert.ok(granted[0].title);

    // A viewer WITHOUT approve authority and without the subject inside
    // their scope is denied by the subject guard — even with page 'read'.
    const plain = plainUserCaller(); // corporateAssessment 'read', no approve, empty employee scope
    const denied = await resolveSharedRecordCards(plain, [{ entity: 'corporateAssessment', id: 'asmt_1' }]);
    assert.equal(denied[0].access, 'unavailable');
    assert.equal(denied[0].title, undefined);
  });

  it('a child finding authorizes through its PARENT assessment', async () => {
    setTable('corporateAssessments', [
      { id: 'asmt_1', title: 'تقييم', level: 'employee', ownerId: 'usr_x', scope: { refId: 'emp_ga' }, status: 'in_review', periodLabel: '2026-12', createdAt: '2026-12-01T00:00:00.000Z' },
    ]);
    setTable('assessmentFindings', [
      { id: 'fnd_1', assessmentId: 'asmt_1', title: 'انحراف متكرر', severity: 'high', kind: 'weakness', createdAt: '2026-12-05T00:00:00.000Z' },
      { id: 'fnd_orphan', assessmentId: 'asmt_missing', title: 'يتيمة', severity: 'low', kind: 'risk', createdAt: '2026-12-05T00:00:00.000Z' },
    ]);
    const caller = qualityCaller();
    const cards = await resolveSharedRecordCards(caller, [
      { entity: 'assessmentFinding', id: 'fnd_1' },
      { entity: 'assessmentFinding', id: 'fnd_orphan' },
    ]);
    assert.equal(cards[0].access, 'granted');
    assert.equal(cards[0].title, 'انحراف متكرر');
    assert.ok(cards[0].metadata?.includes('عالية'));
    assert.equal(cards[1].access, 'unavailable');
  });

  it('duplicate references resolve once and preserve input order', async () => {
    const caller = qualityCaller();
    const cards = await resolveSharedRecordCards(caller, [
      { entity: 'qualityDeductions', id: 'ded_in' },
      { entity: 'qualityDeductions', id: 'ded_in' },
      { entity: 'complaints', id: 'cmp_org' },
    ]);
    assert.equal(cards.length, 3);
    assert.deepEqual([cards[0].id, cards[1].id, cards[2].id], ['ded_in', 'ded_in', 'cmp_org']);
    assert.equal(cards[0].access, 'granted');
    assert.equal(cards[2].access, 'granted');
  });

  it('a record with missing optional fields still renders (adapters degrade gracefully)', async () => {
    // Employee-mandatory doctrine: the link MUST resolve; a record with
    // ONLY junk display fields (but a valid in-scope link) passes scope
    // and the adapter projects a fallback title — never a crash.
    setTable('qualityDeductions', [{ id: 'ded_junk', employeeId: 'emp_ga' }]);
    const caller = qualityCaller();
    const cards = await resolveSharedRecordCards(caller, [{ entity: 'qualityDeductions', id: 'ded_junk' }]);
    assert.equal(cards[0].access, 'granted');
    assert.ok(cards[0].recordType);
  });
});
