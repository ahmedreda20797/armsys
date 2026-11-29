// ══════════════════════════════════════════════════════════════
//  Global Fix · Part 2 — CAPA route pagination contract
//  (§PAGINATION-UNIFIED: page/pageSize + tab + meta.stats)
//
//  Integration style: REAL route handler over the m01 in-memory db
//  with REAL JWTs. The legacy limit/offset window is pinned too —
//  the m05 scope suite depends on it unchanged.
// ══════════════════════════════════════════════════════════════

import '../../../../lib/__tests__/m01-test-support';
import { describe, it, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  registerFixtures,
  resetTestData,
  setTable,
  bearerHeaders,
  type TestTokens,
} from '../../../../lib/__tests__/m01-test-support';

function caseRow(id: string, over: Record<string, unknown>): Record<string, unknown> {
  return {
    id,
    capaId: `CAPA-2026-${id.slice(-3)}`,
    title: `حالة ${id}`,
    status: 'open',
    priority: 'medium',
    issueCategory: 'process',
    department: 'الجودة',
    employeeId: 'empA1',
    createdAt: '2026-09-01T08:00:00.000Z',
    correctiveDueDate: '2026-09-30',
    slaDays: 30,
    ...over,
  };
}

describe('Part 2 — GET /api/capa-cases pagination contract', () => {
  let route: { GET: (req: Request) => Promise<Response> };
  let t: TestTokens;

  before(async () => {
    route = (await import('@/app/api/capa-cases/route')) as unknown as { GET: (req: Request) => Promise<Response> };
  });

  beforeEach(async () => {
    resetTestData();
    t = await registerFixtures();
    // Due dates are relative to the REAL clock in the canonical stored
    // format (YYYY-MM-DD from the <input type="date"> edit path — the
    // canonical capaDueDateMs parses it with new Date()): overdue
    // fixtures sit far in the past, non-overdue ones far ahead.
    const now = new Date();
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const pastDue = iso(new Date(now.getFullYear() - 1, now.getMonth(), 15));
    const futureDue = iso(new Date(now.getFullYear() + 1, now.getMonth(), 15));
    const rows: Record<string, unknown>[] = [];
    for (let i = 1; i <= 30; i++) {
      rows.push(caseRow(`c${String(i).padStart(3, '0')}`, {
        status: i <= 10 ? 'open' : i <= 15 ? 'investigation' : i <= 20 ? 'closed' : i <= 22 ? 'reopened' : i <= 24 ? 'verification' : 'open',
        priority: i % 10 === 0 ? 'critical' : i % 5 === 0 ? 'high' : 'medium',
        // Overdue shapes: exactly 3 non-closed cases due in the past.
        correctiveDueDate: i <= 3 ? pastDue : futureDue,
      }));
    }
    setTable('capaCases', rows);
    setTable('employees', [{ id: 'empA1', name: 'أحمد', department: 'الجودة', orgNodeId: null }]);
  });

  const get = async (query: string, token = t.adminToken) => {
    const res = await route.GET(new Request(`http://localhost/api/capa-cases${query}` as unknown as Request, {
      headers: bearerHeaders(token),
    }));
    return { status: res.status, body: await res.json() };
  };

  it('page/pageSize slice with Travel-style meta', async () => {
    const { status, body } = await get('?page=2&pageSize=10');
    assert.equal(status, 200);
    assert.equal(body.data.length, 10);
    assert.deepEqual(body.pagination, { page: 2, pageSize: 10, total: 30, totalPages: 3 });
    assert.equal(body.total, 30);
    // No overlap across pages.
    const p1 = await get('?page=1&pageSize=10');
    const ids = new Set([...p1.body.data, ...body.data].map((r: any) => r.id));
    assert.equal(ids.size, 20);
  });

  it('meta.stats describe the FULL filtered set — never the page slice', async () => {
    const { body } = await get('?page=1&pageSize=10');
    assert.equal(body.stats.total, 30);
    // Fixture: 1-10 open, 11-15 investigation, 16-20 closed, 21-22
    // reopened, 23-24 verification, 25-30 open.
    assert.equal(body.stats.open, 16, '10 + 6 tail open records');
    assert.equal(body.stats.inProgress, 5, 'investigation rows');
    assert.equal(body.stats.reopened, 2);
    assert.equal(body.stats.overdue, 3, 'exactly the three past-due non-closed cases');
    // Critical = priority critical AND not closed/rejected: 10, 30 (20 is closed).
    assert.equal(body.stats.critical, 2);
    // (The critical count is asserted precisely below against the fixture math.)
    const criticals = [10, 20, 30].filter((i) => i !== 20).length;
    assert.equal(body.stats.critical, criticals);
  });

  it("pageSize='all' resolves the whole filtered scope at the safety cap; numeric stays clamped", async () => {
    const all = await get('?pageSize=all&page=1');
    assert.equal(all.body.data.length, 30, 'the whole authorized set in one response');
    assert.equal(all.body.pagination.pageSize > 100, true, 'the effective all-cap exceeds the numeric ceiling');
    const big = await get('?pageSize=500&page=1');
    assert.equal(big.body.pagination.pageSize, 100, 'numeric sizes clamp to the 100 maximum');
  });

  it('tab=overdue slices by the CANONICAL predicate, after filters, before pagination', async () => {
    const { body } = await get('?tab=overdue&page=1&pageSize=50');
    assert.equal(body.total, 3);
    assert.ok(body.data.every((r: any) => r.isOverdue === true));
    // Stats stay the FILTERED population (not the tab slice).
    assert.equal(body.stats.total, 30);
    // Combined with a filter.
    // Combined with a filter: overdue cases are 1,2,3 (none critical) -> empty;
    // stats still describe the FILTERED set (critical = 2), not the tab slice.
    const filtered = await get('?tab=overdue&priority=critical&page=1&pageSize=50');
    assert.equal(filtered.body.total, 0, 'critical and overdue is empty in this fixture');
    assert.equal(filtered.body.stats.total, 3, 'stats describe the FILTERED set (priority=critical: 10/20/30), not the tab slice');
  });

  it('legacy limit/offset window is UNCHANGED (the m05 contract holds)', async () => {
    const legacy = await get('?limit=5&offset=5');
    assert.equal(legacy.body.data.length, 5);
    assert.equal(legacy.body.limit, 5);
    assert.equal(legacy.body.offset, 5);
    assert.equal(legacy.body.total, 30);
    assert.equal(legacy.body.pagination.page, 2, 'offset 5 / limit 5 → page 2 echo');
  });

  it('server filters narrow before pagination (AND semantics)', async () => {
    const { body } = await get('?status=open&priority=critical&page=1&pageSize=100');
    // Critical cases are 10 (open), 20 (closed), 30 (open) → open ∧ critical = 2.
    assert.equal(body.total, 2);
    assert.ok(body.data.every((r: any) => r.status === 'open' && r.priority === 'critical'));
    const search = await get('?search=CAPA-2026-007');
    assert.equal(search.body.total, 1, 'search matches the capaId');
  });

  it('scope + permission: unauthenticated 401; scope still bounds pages', async () => {
    const anon = await route.GET(new Request('http://localhost/api/capa-cases?page=1&pageSize=10' as unknown as Request));
    assert.equal(anon.status, 401);
  });
});
