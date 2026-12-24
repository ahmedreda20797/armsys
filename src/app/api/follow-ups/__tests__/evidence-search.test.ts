// ══════════════════════════════════════════════════════════════
//  §URL-EVIDENCE-MODULES — GET /api/follow-ups evidence URL search
//
//  The follow-ups page searches SERVER-side (?q=). Contract under
//  test:
//    1. A full evidence URL (including token+fragment variations)
//       finds its record.
//    2. Domain / path / distinctive-identifier queries find it too.
//    3. Legacy evidence + attachments[] URLs are searchable.
//    4. Signed tokens / private query parameters are NOT search keys.
//    5. Normal text search behavior is untouched (regression).
//    6. The PERIOD bound still applies to URL matches (no month →
//       current month only).
//    7. SCOPE — an out-of-scope record is invisible THROUGH its exact
//       evidence URL; unauthorized callers get 403.
//
//  Integration style: REAL route handler over the m01 in-memory db
//  with REAL JWTs (same harness as period-filtering.test.ts).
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
  dbStubs,
  type TestTokens,
} from '../../../../lib/__tests__/m01-test-support';
import { monthBounds } from '@/lib/followups-period';

// ── Local-calendar month keys (same semantics as the route) ──
function monthKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
const now = new Date();
const CUR = monthKey(now);
const PREV = monthKey(new Date(now.getFullYear(), now.getMonth() - 1, 1));

// withEmployee's internal closure reaches the REAL Firebase loader —
// swap it for an in-memory equivalent (same override as the period suite).
dbStubs.withEmployee = async (records: Array<Record<string, any>>) => {
  const empRows = (await dbStubs.getAll('employees')) as Array<Record<string, any>>;
  const empMap = new Map(empRows.map((e) => [e.id, e]));
  return records.map((r) => ({
    ...r,
    employeeName: empMap.get(r.employeeId)?.name || 'غير معروف',
    employeeDepartment: empMap.get(r.employeeId)?.department || null,
  }));
};

const URL_FULL = 'https://docs.example.com/quality/evidence/12345';
const TOKEN_URL = `${URL_FULL}?review=ok&token=SECRET-TOKEN-99#sig`;
const OUT_URL = 'https://outofscope.example.com/secret/1';

function fu(id: string, over: Record<string, unknown>): Record<string, unknown> {
  return {
    id,
    employeeId: 'empA1',
    employeeName: 'أحمد',
    date: `${CUR}-05`,
    followUpType: 'quality',
    subject: 'موضوع',
    status: 'open',
    priorityLevel: 'medium',
    score: 3,
    department: '',
    createdAt: '2026-01-01T00:00:00.000Z',
    nextFollowUpDate: null,
    ...over,
  };
}

describe('GET /api/follow-ups — evidence URL search (§URL-EVIDENCE-MODULES)', () => {
  let route: { GET: (req: Request) => Promise<Response> };
  let t: TestTokens;
  let ownToken = '';
  let noPermToken = '';

  before(async () => {
    route = (await import('@/app/api/follow-ups/route')) as unknown as { GET: (req: Request) => Promise<Response> };
  });

  beforeEach(async () => {
    resetTestData();
    t = await registerFixtures();
    setTable('followUps', [
      fu('fu-url-1', { subject: 'متابعة التوثيق', evidenceItems: [{ id: 'e1', type: 'link', url: TOKEN_URL }] }),
      fu('fu-legacy', { subject: 'متابعة بدليل قديم', date: `${CUR}-06`, evidence: 'https://legacy.example.net/obs/77', attachments: ['https://legacy.example.net/att/32', 'نص ليس رابطا'] }),
      fu('fu-text', { subject: 'موضوع البحث النصي', date: `${CUR}-07` }),
      fu('fu-prev-url', { subject: 'متابعة الشهر الماضي', date: `${PREV}-05`, evidenceItems: [{ id: 'e2', type: 'link', url: 'https://docs.example.com/quality/evidence/99999' }] }),
      fu('fu-out', { employeeId: 'empB1', subject: 'متابعة خارج النطاق', date: `${CUR}-08`, evidenceItems: [{ id: 'e3', type: 'link', url: OUT_URL }] }),
    ]);
    setTable('employees', [
      { id: 'empA1', name: 'أحمد', department: 'مبيعات', orgNodeId: null },
      { id: 'empB1', name: 'سارة', department: 'تدريب', orgNodeId: null },
    ]);
    // Own-scoped viewer: sees ONLY empA1's records (linked employee).
    registerUser({
      id: 'u-own',
      email: 'own@test.local',
      name: 'نطاق محدود',
      role: 'user',
      linkedEmployeeId: 'empA1',
      orgBoundaryNodeIds: ['ga'],
      permissions: {
        followUps: 'read',
        employees: { level: 'read', scope: 'own' },
      },
    });
    ownToken = await mintToken({ userId: 'u-own', email: 'own@test.local', role: 'user' });
    // Caller without the follow-ups page permission.
    registerUser({
      id: 'u-nofu',
      email: 'nofu@test.local',
      name: 'بدون صلاحية',
      role: 'user',
      permissions: { followUps: 'none' },
    });
    noPermToken = await mintToken({ userId: 'u-nofu', email: 'nofu@test.local', role: 'user' });
  });

  async function get(query: string, token: string): Promise<{ status: number; body: any }> {
    const res = await route.GET(new Request(`http://localhost/api/follow-ups${query}` as unknown as Request, {
      headers: bearerHeaders(token),
    }));
    return { status: res.status, body: await res.json() };
  }

  it('the COMPLETE pasted URL (token + fragment) finds its record', async () => {
    const { status, body } = await get(`?q=${encodeURIComponent(TOKEN_URL)}`, t.adminToken);
    assert.equal(status, 200);
    assert.ok(body.data.some((r: any) => r.id === 'fu-url-1'), 'full URL must find the record');
  });

  it('domain, path slice and distinctive-identifier queries find it too', async () => {
    for (const q of ['docs.example.com', 'quality/evidence', '12345']) {
      const { body } = await get(`?q=${encodeURIComponent(q)}`, t.adminToken);
      assert.ok(
        body.data.some((r: any) => r.id === 'fu-url-1'),
        `query must find the record: ${q}`,
      );
    }
  });

  it('legacy evidence AND attachments[] URLs are searchable; non-URL attachments stay text', async () => {
    const byEvidence = await get(`?q=${encodeURIComponent('legacy.example.net/obs/77')}`, t.adminToken);
    assert.ok(byEvidence.body.data.some((r: any) => r.id === 'fu-legacy'));
    const byAttachment = await get(`?q=${encodeURIComponent('legacy.example.net/att/32')}`, t.adminToken);
    assert.ok(byAttachment.body.data.some((r: any) => r.id === 'fu-legacy'));
    const byText = await get(`?q=${encodeURIComponent('نص ليس رابطا')}`, t.adminToken);
    assert.equal(byText.body.data.some((r: any) => r.id === 'fu-legacy'), false, 'attachment names/text are not URLs');
  });

  it('signed tokens and private query parameters are NOT search keys', async () => {
    for (const q of ['SECRET-TOKEN-99', 'review=ok']) {
      const { body } = await get(`?q=${encodeURIComponent(q)}`, t.adminToken);
      assert.deepEqual(body.data, [], `token must not unlock the record: ${q}`);
    }
  });

  it('REGRESSION — normal text search over the same endpoint is untouched', async () => {
    const { body } = await get(`?q=${encodeURIComponent('موضوع البحث النصي')}`, t.adminToken);
    assert.ok(body.data.some((r: any) => r.id === 'fu-text'));
    const partial = await get(`?q=${encodeURIComponent('متابعة')}`, t.adminToken);
    const ids = partial.body.data.map((r: any) => r.id);
    // fu-url-1, fu-legacy, fu-out carry «متابعة» in the current period;
    // fu-prev-url does too but stays period-excluded, fu-text does not.
    assert.ok(ids.includes('fu-url-1') && ids.includes('fu-legacy') && ids.includes('fu-out'), 'the usual text matches still apply');
    assert.equal(ids.length, 3);
  });

  it('the PERIOD bound still applies to URL matches (no month → current month only)', async () => {
    const { body } = await get(`?q=${encodeURIComponent('docs.example.com')}`, t.adminToken);
    const ids = body.data.map((r: any) => r.id);
    assert.ok(ids.includes('fu-url-1'));
    assert.equal(ids.includes('fu-prev-url'), false, 'another month never leaks into the default period');
    const prev = await get(`?month=${PREV}&q=${encodeURIComponent('docs.example.com')}`, t.adminToken);
    assert.deepEqual(prev.body.data.map((r: any) => r.id), ['fu-prev-url']);
  });

  it('SCOPE — an out-of-scope record stays invisible THROUGH its exact evidence URL', async () => {
    const own = await get(`?q=${encodeURIComponent(OUT_URL)}`, ownToken);
    assert.equal(own.status, 200);
    assert.deepEqual(own.body.data, [], 'the whole authorized period set is empty for this URL');
    // The admin (unrestricted) DOES see it through the same URL.
    const admin = await get(`?q=${encodeURIComponent(OUT_URL)}`, t.adminToken);
    assert.ok(admin.body.data.some((r: any) => r.id === 'fu-out'));
  });

  it('unauthorized caller (no followUps permission) → 403, no data', async () => {
    const res = await route.GET(
      new Request(`http://localhost/api/follow-ups?q=${encodeURIComponent(URL_FULL)}` as unknown as Request, {
        headers: bearerHeaders(noPermToken),
      }),
    );
    assert.equal(res.status, 403);
  });
});
