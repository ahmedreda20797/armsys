// ══════════════════════════════════════════════════════════════
//  §FOLLOW-UP-RESOLUTION — closure timestamp write-path + metrics
//  (Global Fix task · Part 3 foundation)
//
//  Resolution time = closedAt − createdAt, and the timestamp is ONLY
//  real if the server stamps it at the status-transition moment:
//    • PUT → resolved/closed stamps; reopen clears; resolved↔closed
//      keeps the FIRST closure; an update WITHOUT a status change
//      never touches it; cancelled never stamps.
//    • POST created directly as resolved/closed stamps at creation.
//  The pure metrics gates (status + parseable + closedAt ≥ createdAt)
//  are pinned here too — null means "Not resolved", never zero.
// ══════════════════════════════════════════════════════════════

import '../../../../lib/__tests__/m01-test-support';
import { describe, it, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  registerFixtures,
  registerUser,
  resetTestData,
  setTable,
  bearerHeaders,
  mintToken,
  type TestTokens,
} from '../../../../lib/__tests__/m01-test-support';
import {
  followUpResolutionMs,
  followUpResolutionDays,
  isResolutionStatus,
} from '@/lib/metrics/followUpMetrics';

describe('§FOLLOW-UP-RESOLUTION — pure metrics gates', () => {
  it('isResolutionStatus: resolved/closed yes; open/under_*/cancelled/null no', () => {
    assert.equal(isResolutionStatus('resolved'), true);
    assert.equal(isResolutionStatus('closed'), true);
    assert.equal(isResolutionStatus('open'), false);
    assert.equal(isResolutionStatus('under_review'), false);
    assert.equal(isResolutionStatus('under_follow_up'), false);
    assert.equal(isResolutionStatus('cancelled'), false, 'cancelled is an abort, not a resolution');
    assert.equal(isResolutionStatus(null), false);
    assert.equal(isResolutionStatus(undefined), false);
    assert.equal(isResolutionStatus('RESOLVED'), false, 'exact stored keys only');
  });

  it('a valid resolved record measures closedAt − createdAt', () => {
    const ms = followUpResolutionMs({
      status: 'resolved',
      createdAt: '2026-03-01T08:00:00.000Z',
      closedAt: '2026-03-04T20:00:00.000Z',
    });
    assert.equal(ms, (4 - 1) * 24 * 3600 * 1000 + 12 * 3600 * 1000);
    assert.equal(followUpResolutionDays({ status: 'resolved', createdAt: '2026-03-01T08:00:00.000Z', closedAt: '2026-03-04T20:00:00.000Z' }), 3);
  });

  it('null for EVERY unmeasurable shape (never zero, never fabricated)', () => {
    const base = { createdAt: '2026-03-01T08:00:00.000Z', closedAt: '2026-03-02T08:00:00.000Z' };
    // Open/active/cancelled records: no duration, ever.
    for (const status of ['open', 'under_review', 'under_follow_up', 'cancelled', null, undefined]) {
      assert.equal(followUpResolutionMs({ status: status as string, ...base }), null, String(status));
    }
    // Missing / empty / unparseable timestamps.
    assert.equal(followUpResolutionMs({ status: 'resolved', createdAt: base.createdAt, closedAt: null }), null);
    assert.equal(followUpResolutionMs({ status: 'resolved', createdAt: base.createdAt, closedAt: '' }), null);
    assert.equal(followUpResolutionMs({ status: 'resolved', createdAt: base.createdAt, closedAt: 'not-a-date' }), null);
    assert.equal(followUpResolutionMs({ status: 'resolved', createdAt: '', closedAt: base.closedAt }), null);
    assert.equal(followUpResolutionMs({ status: 'resolved', createdAt: 'garbage', closedAt: base.closedAt }), null);
    assert.equal(followUpResolutionMs({ status: 'resolved', closedAt: base.closedAt }), null, 'missing createdAt');
    // Corrupt ordering: closed before created.
    assert.equal(
      followUpResolutionMs({ status: 'closed', createdAt: '2026-03-05T08:00:00.000Z', closedAt: '2026-03-01T08:00:00.000Z' }),
      null,
    );
  });

  it('a closed instant EQUAL to createdAt resolves to 0 — a real, measurable instant', () => {
    assert.equal(
      followUpResolutionMs({ status: 'closed', createdAt: '2026-03-02T08:00:00.000Z', closedAt: '2026-03-02T08:00:00.000Z' }),
      0,
      'same-instant closure is valid (0 ms), not missing data',
    );
  });
});

describe('§FOLLOW-UP-RESOLUTION — write path (real routes, m01 harness)', () => {
  let putRoute: { PUT: (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response> };
  let postRoute: { POST: (req: Request) => Promise<Response> };
  let t: TestTokens;

  before(async () => {
    putRoute = (await import('@/app/api/follow-ups/[id]/route')) as never;
    postRoute = (await import('@/app/api/follow-ups/route')) as never;
  });

  beforeEach(async () => {
    resetTestData();
    t = await registerFixtures();
    setTable('employees', [
      { id: 'empA1', name: 'أحمد', department: 'العمليات', orgNodeId: null },
    ]);
    setTable('followUps', [
      {
        id: 'fu-open', employeeId: 'empA1', employeeName: 'أحمد', date: '2026-11-05',
        followUpType: 'quality', subject: 'موضوع', status: 'open', priorityLevel: 'medium',
        createdAt: '2026-11-01T08:00:00.000Z', updatedAt: '2026-11-01T08:00:00.000Z',
      },
      {
        id: 'fu-resolved', employeeId: 'empA1', employeeName: 'أحمد', date: '2026-11-05',
        followUpType: 'quality', subject: 'موضوع', status: 'resolved', priorityLevel: 'medium',
        createdAt: '2026-11-01T08:00:00.000Z', updatedAt: '2026-11-02T08:00:00.000Z',
        closedAt: '2026-11-02T08:00:00.000Z',
      },
    ]);
  });

  const put = (id: string, body: Record<string, unknown>) =>
    putRoute.PUT(new Request(`http://localhost/api/follow-ups/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...bearerHeaders(t.adminToken) },
      body: JSON.stringify(body),
    } as unknown as Request), {
      params: Promise.resolve({ id }),
    }).then((r) => r.json() as Promise<Record<string, unknown>>);

  const post = (body: Record<string, unknown>) =>
    postRoute.POST(new Request('http://localhost/api/follow-ups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...bearerHeaders(t.adminToken) },
      body: JSON.stringify(body),
    } as unknown as Request));

  it('PUT → resolved stamps closedAt at the transition moment', async () => {
    const before = Date.now();
    const rec = await put('fu-open', { status: 'resolved' });
    assert.equal(rec.status, 'resolved');
    const closedAt = rec.closedAt as string;
    assert.equal(typeof closedAt, 'string');
    const tMs = new Date(closedAt).getTime();
    assert.ok(Number.isFinite(tMs), 'a real instant');
    assert.ok(Math.abs(tMs - before) < 60_000, 'stamped NOW — not derived from createdAt/updatedAt');
    // updateRecord returns the stored record (db.getById) — the response
    // IS the persisted shape, so the write is proven by the response.
  });

  it('PUT → closed stamps as well', async () => {
    const rec = await put('fu-open', { status: 'closed' });
    assert.equal(rec.status, 'closed');
    assert.equal(typeof rec.closedAt, 'string');
  });

  it('PUT → cancelled does NOT stamp (an abort is not a resolution)', async () => {
    const rec = await put('fu-open', { status: 'cancelled' });
    assert.equal(rec.status, 'cancelled');
    assert.equal(rec.closedAt ?? null, null);
  });

  it('PUT → reopen (resolved → open) CLEARS closedAt', async () => {
    const rec = await put('fu-resolved', { status: 'open' });
    assert.equal(rec.status, 'open');
    assert.equal(rec.closedAt ?? null, null);
  });

  it('PUT → resolved → closed keeps the FIRST closure (the resolution moment)', async () => {
    const rec = await put('fu-resolved', { status: 'closed' });
    assert.equal(rec.status, 'closed');
    assert.equal(rec.closedAt, '2026-11-02T08:00:00.000Z', 'the original instant survives');
  });

  it('PUT WITHOUT a status change never touches closedAt', async () => {
    const rec = await put('fu-resolved', { subject: 'موضوع محدث' });
    assert.equal(rec.status, 'resolved');
    assert.equal(rec.closedAt, '2026-11-02T08:00:00.000Z');
  });

  it('POST created directly as resolved stamps closedAt at creation', async () => {
    const res = await post({
      employeeId: 'empA1', date: '2026-11-05', followUpType: 'quality', subject: 'مقفلة فوراً', status: 'resolved',
    });
    assert.equal(res.status, 201);
    const rec = (await res.json()) as Record<string, unknown>;
    assert.equal(rec.status, 'resolved');
    assert.equal(typeof rec.closedAt, 'string', 'closed the moment it was written');
    const createdMs = new Date(rec.createdAt as string).getTime();
    const closedMs = new Date(rec.closedAt as string).getTime();
    assert.ok(Math.abs(closedMs - createdMs) < 5_000, 'closure ≈ creation for an at-once-resolved record');
    assert.equal(followUpResolutionDays(rec as never), 0, 'measurable immediately');
  });

  it('POST created as open carries NO closedAt', async () => {
    const res = await post({
      employeeId: 'empA1', date: '2026-11-05', followUpType: 'quality', subject: 'عادية',
    });
    const rec = (await res.json()) as Record<string, unknown>;
    assert.equal(rec.status, 'open');
    assert.equal(rec.closedAt ?? null, null);
  });

  it('REGRESSION — scope still guards the update path (out-of-scope → 404)', async () => {
    setTable('followUps', [
      { id: 'fu-b', employeeId: 'empB1', employeeName: 'سارة', date: '2026-11-05', followUpType: 'quality', subject: 'x', status: 'open', createdAt: '2026-11-01T08:00:00.000Z' },
    ]);
    setTable('employees', [{ id: 'empB1', name: 'سارة', department: 'تدريب', orgNodeId: null }]);
    registerUser({
      id: 'u-own', email: 'own@test.local', name: 'نطاق محدود', role: 'user',
      linkedEmployeeId: 'empA1', orgBoundaryNodeIds: ['ga'],
      permissions: { followUps: { level: 'edit', actions: { update: true } }, employees: { level: 'read', scope: 'own' } },
    });
    const ownToken = await (await import('../../../../lib/__tests__/m01-test-support')).mintToken({ userId: 'u-own', email: 'own@test.local', role: 'user' });
    const res = putRoute.PUT(new Request('http://localhost/api/follow-ups/fu-b', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...bearerHeaders(ownToken) },
      body: JSON.stringify({ status: 'resolved' }),
    } as unknown as Request), {
      params: Promise.resolve({ id: 'fu-b' }),
    });
    assert.equal((await res).status, 404);
  });
});
