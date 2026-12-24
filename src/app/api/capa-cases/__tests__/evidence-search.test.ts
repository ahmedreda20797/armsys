// ══════════════════════════════════════════════════════════════
//  §URL-EVIDENCE-MODULES — GET /api/capa-cases evidence URL search
//
//  The CAPA page searches SERVER-side (?search=). Contract under
//  test:
//    1. A full evidence URL from a structured attachment finds its case.
//    2. Domain / path / identifier queries find it too.
//    3. The correctiveEvidence NARRATIVE and attachment NAMES are never
//       treated as URLs.
//    4. Signed query parameters are NOT search keys.
//    5. Normal text search behavior is untouched (regression).
//    6. SCOPE (optional-link rule) — an out-of-scope case stays
//       invisible THROUGH its exact evidence URL.
//
//  Integration style: REAL route handler over the m01 in-memory db
//  with REAL JWTs (same harness as pagination.test.ts).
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

const URL_FULL = 'https://capa.example.com/capa/55';
const SIGNED_URL = `${URL_FULL}?sig=CAPA-SIG-77`;
const OUT_URL = 'https://capa-out.example.com/y/2';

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
    relatedEmployeeIds: [],
    createdAt: '2026-09-01T08:00:00.000Z',
    correctiveDueDate: '2026-09-30',
    slaDays: 30,
    correctiveEvidence: '',
    attachments: [],
    ...over,
  };
}

describe('GET /api/capa-cases — evidence URL search (§URL-EVIDENCE-MODULES)', () => {
  let route: { GET: (req: Request) => Promise<Response> };
  let t: TestTokens;
  let ownToken = '';

  before(async () => {
    route = (await import('@/app/api/capa-cases/route')) as unknown as { GET: (req: Request) => Promise<Response> };
  });

  beforeEach(async () => {
    resetTestData();
    t = await registerFixtures();
    setTable('capaCases', [
      caseRow('c-url-1', {
        title: 'حالة بدليل مرفق',
        attachments: [{ id: 'a1', name: 'doc', url: SIGNED_URL, type: 'link', uploadedAt: '2026-09-02T00:00:00.000Z' }],
        correctiveEvidence: 'وصف نصي سردي للإجراء',
      }),
      caseRow('c-legacy', {
        title: 'حالة بمرفق قديم',
        attachments: [{ id: 'a2', name: 'x', url: 'https://capa-legacy.example.org/att/7', type: 'link', uploadedAt: '2026-09-03T00:00:00.000Z' }],
      }),
      caseRow('c-narrative', { title: 'حالة علاج الجذور', correctiveEvidence: 'نص سردي طويل بلا روابط' }),
      caseRow('c-text', { title: 'حالة نصية للبحث' }),
      caseRow('c-out', {
        employeeId: 'empB1',
        title: 'حالة خارج النطاق',
        evidenceItems: [{ id: 'e3', type: 'link', url: OUT_URL }],
      }),
    ]);
    setTable('employees', [
      { id: 'empA1', name: 'أحمد', department: 'الجودة', orgNodeId: null },
      { id: 'empB1', name: 'سارة', department: 'التدريب', orgNodeId: null },
    ]);
    // Own-scoped viewer: CAPA's optional-link rule — empA1 rows visible,
    // empB1 rows (and anything linked to them) hidden.
    registerUser({
      id: 'u-capa-own',
      email: 'capaown@test.local',
      name: 'نطاق كابا محدود',
      role: 'user',
      linkedEmployeeId: 'empA1',
      orgBoundaryNodeIds: ['ga'],
      permissions: {
        capa: 'read',
        employees: { level: 'read', scope: 'own' },
      },
    });
    ownToken = await mintToken({ userId: 'u-capa-own', email: 'capaown@test.local', role: 'user' });
  });

  async function get(query: string, token: string): Promise<{ status: number; body: any }> {
    const res = await route.GET(new Request(`http://localhost/api/capa-cases${query}` as unknown as Request, {
      headers: bearerHeaders(token),
    }));
    return { status: res.status, body: await res.json() };
  }

  it('the COMPLETE pasted attachment URL (with its signature param) finds the case', async () => {
    const { status, body } = await get(`?search=${encodeURIComponent(SIGNED_URL)}`, t.adminToken);
    assert.equal(status, 200);
    assert.ok(body.data.some((r: any) => r.id === 'c-url-1'), 'full URL must find the case');
  });

  it('domain and path queries find it too', async () => {
    for (const search of ['capa.example.com', 'capa/55']) {
      const { body } = await get(`?search=${encodeURIComponent(search)}`, t.adminToken);
      assert.ok(body.data.some((r: any) => r.id === 'c-url-1'), `query must find the case: ${search}`);
    }
  });

  it('legacy CAPA attachment objects are searchable', async () => {
    const { body } = await get(`?search=${encodeURIComponent('capa-legacy.example.org/att/7')}`, t.adminToken);
    assert.ok(body.data.some((r: any) => r.id === 'c-legacy'));
  });

  it('the correctiveEvidence narrative and attachment NAMES never act as URLs', async () => {
    const narrative = await get(`?search=${encodeURIComponent('نص سردي طويل')}`, t.adminToken);
    assert.equal(narrative.body.data.some((r: any) => r.id === 'c-narrative'), false, 'narrative text is not URL-searchable');
    const name = await get(`?search=${encodeURIComponent('doc')}`, t.adminToken);
    assert.equal(name.body.data.some((r: any) => r.id === 'c-url-1'), false, 'attachment names are not search keys');
  });

  it('signed query parameters are NOT search keys', async () => {
    const { body } = await get(`?search=${encodeURIComponent('CAPA-SIG-77')}`, t.adminToken);
    assert.deepEqual(body.data, []);
  });

  it('REGRESSION — normal text search over the same endpoint is untouched', async () => {
    const { body } = await get(`?search=${encodeURIComponent('حالة نصية')}`, t.adminToken);
    assert.ok(body.data.some((r: any) => r.id === 'c-text'));
    const byCapaId = await get(`?search=CAPA-2026`, t.adminToken);
    assert.ok(byCapaId.body.data.length >= 4, 'capaId matches still apply');
  });

  it('SCOPE — an out-of-scope case stays invisible THROUGH its exact evidence URL', async () => {
    const own = await get(`?search=${encodeURIComponent(OUT_URL)}`, ownToken);
    assert.equal(own.status, 200);
    assert.deepEqual(own.body.data, [], 'an out-of-scope case must never surface via its URL');
    // The admin (unrestricted) DOES see it through the same URL.
    const admin = await get(`?search=${encodeURIComponent(OUT_URL)}`, t.adminToken);
    assert.ok(admin.body.data.some((r: any) => r.id === 'c-out'));
  });
});
