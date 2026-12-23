// ══════════════════════════════════════════════════════════════
//  §URL-EVIDENCE — Global Search evidence-link tests
//
//  Focused coverage for searching records through the URLs stored in
//  their evidence fields (spec: full URL / partial / domain / path /
//  identifier / encoding / query+fragment tolerance / multiple links /
//  no evidence / different storage shapes), the SECURITY doctrine
//  (scope + permission + token privacy + malformed data) and the
//  existing-search regression contract.
//
//  Convention (repo-wide): m01 in-memory harness first import, so the
//  REAL route handler runs end-to-end without Firebase.
// ══════════════════════════════════════════════════════════════

import '../../__tests__/m01-test-support';
import { describe, it, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  bearerHeaders,
  dbStubs,
  mintToken,
  registerFixtures,
  registerUser,
  resetTestData,
  setTable,
} from '../../__tests__/m01-test-support';

import {
  DICTIONARY,
} from '@/lib/i18n/dictionary';
import {
  EVIDENCE_FIELD_LABEL,
  canonicalEvidenceUrlCore,
  evidenceUrlTerms,
  isGenericUrlTerm,
  isUrlShaped,
} from '@/lib/search/search-url';
import { normalizeForSearch } from '@/lib/search/search-normalize';
import { matchRecord } from '@/lib/search/record-matcher';
import { SEARCH_ADAPTERS, type AdapterContext } from '@/lib/search/adapters';
import { parseSearchRequestBody } from '@/lib/search/search-request';
import { runGlobalSearch } from '@/lib/search/search-service';

interface SearchRoute {
  POST?: (req: Request) => Promise<Response>;
}

const srcOf = (rel: string): string =>
  fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

// ── seed vocabulary ──────────────────────────────────────────────

const EMP_1 = 'emp-url-1';
const EMP_2 = 'emp-url-2';

const EVIDENCE_URL = 'https://docs.example.com/quality/evidence/12345';
/** Same record, as a user might paste it — WITH a signed-looking token + fragment. */
const TOKEN_URL = `${EVIDENCE_URL}?review=ok&token=SECRET-TOKEN-99#sig`;
const ENCODED_URL = 'https://files.example.com/%D9%85%D9%84%D9%81/4321';
const MULTI_A = 'https://multi.example.com/link/alpha-11';
const MULTI_B = 'https://multi.example.com/link/beta-22';
const LONG_ID = 'x'.repeat(120);
const LONG_URL = `https://long.example.com/e/${LONG_ID}`;

const CONTRACT_KEYS = new Set([
  'recordId', 'domain', 'recordType', 'title', 'subtitle', 'metadata',
  'matchedFields', 'date', 'status', 'statusValue', 'month',
]);

interface Grouped {
  groups: Array<{
    domain: string;
    label: string;
    total: number;
    truncated: boolean;
    results: Array<Record<string, unknown>>;
  }>;
}

function groupOf(body: Grouped, domain: string) {
  return body.groups.find((g) => g.domain === domain);
}

function linkItem(id: string, url: string) {
  return { id, type: 'link' as const, url };
}

// ── scoped users (re-registered after EVERY reset) ───────────────

function registerScopedUsers(): void {
  registerUser({
    id: 'u-url-own', email: 'urlown@test.local', name: 'نطاق ذاتي روابط', role: 'user',
    linkedEmployeeId: EMP_2,
    permissions: {
      employees: { level: 'read', scope: 'own' },
      observations: { level: 'read' },
    },
  });
  registerUser({
    id: 'u-url-none', email: 'urlnone@test.local', name: 'بدون ملاحظات روابط', role: 'user',
    linkedEmployeeId: EMP_2,
    permissions: { observations: { level: 'none' } },
  });
}

async function seedWorld(): Promise<void> {
  resetTestData();
  await registerFixtures();
  registerScopedUsers();
  setTable('employees', [
    { id: EMP_1, code: 'URL-001', name: 'أحمد محمود', department: 'العمليات', position: 'موظف', status: 'active' },
    { id: EMP_2, code: 'URL-002', name: 'سارة أحمد', department: 'المبيعات', position: 'مندوبة', status: 'active' },
  ]);
  setTable('qualityObservations', [
    {
      id: 'obs-url-1', employeeId: EMP_1, employeeName: 'أحمد محمود',
      categoryName: 'التوثيق', notes: 'انتهاك إجراء التوثيق', status: 'open',
      observationDate: '28/08/2026', month: '2026-08',
      evidenceItems: [linkItem('e1', TOKEN_URL)],
    },
    {
      id: 'obs-legacy', employeeId: EMP_1, employeeName: 'أحمد محمود',
      categoryName: 'المتابعة', notes: 'ملاحظة بدليل قديم', status: 'open',
      observationDate: '27/08/2026', month: '2026-08',
      evidence: 'https://legacy.example.org/obs/77',
    },
    {
      id: 'obs-emp2', employeeId: EMP_2, employeeName: 'سارة أحمد',
      categoryName: 'الدقة', notes: 'ملاحظة داخل النطاق', status: 'open',
      observationDate: '26/08/2026', month: '2026-08',
      evidenceItems: [linkItem('e2', 'https://inscope.example.com/obs/999')],
    },
    {
      id: 'obs-noev', employeeId: EMP_1, employeeName: 'أحمد محمود',
      categoryName: 'الانضباط', notes: 'ملاحظة بلا دليل', status: 'open',
      observationDate: '25/08/2026', month: '2026-08',
    },
    {
      id: 'obs-encoded', employeeId: EMP_1, employeeName: 'أحمد محمود',
      categoryName: 'الملفات', notes: 'ملاحظة برابط مشفر', status: 'open',
      observationDate: '24/08/2026', month: '2026-08',
      evidenceItems: [linkItem('e3', ENCODED_URL)],
    },
    {
      id: 'obs-long', employeeId: EMP_1, employeeName: 'أحمد محمود',
      categoryName: 'الروابط الطويلة', notes: 'رابط طويل جدا', status: 'open',
      observationDate: '23/08/2026', month: '2026-08',
      evidenceItems: [linkItem('e4', LONG_URL)],
    },
  ]);
  setTable('qualityDeductions', [
    {
      id: 'qd-multi', employeeId: EMP_1, employeeName: 'أحمد محمود',
      date: '15/08/2026', type: 'تأخير صباحي', description: 'خصم متعدد الأدلة',
      month: '2026-08',
      evidenceItems: [
        linkItem('m1', MULTI_A),
        linkItem('m2', MULTI_B),
        { id: 'm3', type: 'number', number: '00455' },
        { id: 'm4', type: 'image', image: { storagePath: 'evidence/qualityDeductions/qd-multi/m4.webp', fileName: 'x.webp', mimeType: 'image/webp', size: 100 } },
      ],
    },
  ]);
  setTable('hrDeductions', [
    {
      id: 'hrd-url', employeeId: EMP_1, employeeName: 'أحمد محمود', type: 'تأخير',
      amount: 100, unit: 'EGP', reason: 'خصم بدليل رابط', status: 'pending',
      month: '2026-08', deductionDate: '15/08/2026',
      evidenceItems: [linkItem('h1', 'https://hr.example.com/ded/555')],
    },
  ]);
  setTable('followUps', [
    {
      id: 'fu-legacy', employeeId: EMP_1, employeeName: 'أحمد محمود',
      subject: 'متابعة بدليل مرفقات', detailedDescription: 'تفاصيل المتابعة',
      followUpType: 'quality', status: 'open', date: '27/08/2026',
      evidence: 'https://fu.example.net/main/31',
      attachments: ['https://fu.example.net/att/32', 'نص ليس رابطا'],
    },
  ]);
  setTable('capaCases', [
    {
      id: 'capa-url', capaId: 'CAPA-URL-001', title: 'حالة بدليل مرفق',
      problemDescription: 'وصف المشكلة', status: 'open', priority: 'high',
      department: 'العمليات', employeeId: null, relatedEmployeeIds: [],
      correctiveEvidence: 'وصف نصي للإجراء',
      attachments: [{ id: 'a1', name: 'doc', url: 'https://capa.example.com/capa/55', type: 'link', uploadedAt: '2026-08-01T00:00:00.000Z' }],
    },
  ]);
  setTable('complaints', [
    {
      id: 'cmp-url', customerName: 'عميل الأدلة', description: 'شكوى بدليل رابط',
      complaintType: 'delay', status: 'open', employeeId: EMP_2,
      evidenceItems: [linkItem('c1', 'https://complaint.example.io/c/7')],
    },
  ]);

  dbStubs.getEmployeeMap = async () =>
    new Map([
      [EMP_1, { name: 'أحمد محمود' }],
      [EMP_2, { name: 'سارة أحمد' }],
    ]);
}

function searchRequest(body: unknown, token?: string): Request {
  return new Request('http://localhost/api/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? bearerHeaders(token) : {}) },
    body: JSON.stringify(body),
  });
}

const ctx: AdapterContext = { employeeNameOf: () => null };

// ════════════════════════════════════════════════════════════════

describe('§URL-EVIDENCE — canonical URL core (pure)', () => {
  it('strips scheme, www, query, fragment and trailing slash', () => {
    assert.equal(canonicalEvidenceUrlCore(EVIDENCE_URL), 'docs.example.com/quality/evidence/12345');
    assert.equal(canonicalEvidenceUrlCore(TOKEN_URL), 'docs.example.com/quality/evidence/12345');
    assert.equal(canonicalEvidenceUrlCore('https://WWW.Example.COM/Quality/12345/'), 'example.com/Quality/12345');
    assert.equal(canonicalEvidenceUrlCore('http://example.com'), 'example.com');
    assert.equal(canonicalEvidenceUrlCore('https://example.com//a//b///'), 'example.com//a//b');
  });

  it('decodes percent-encoded path segments; malformed sequences survive', () => {
    assert.equal(canonicalEvidenceUrlCore(ENCODED_URL), 'files.example.com/ملف/4321');
    // %2F inside one segment decodes within that segment — never throws.
    assert.equal(canonicalEvidenceUrlCore('https://example.com/a%2Fb/c'), 'example.com/a/b/c');
    // Malformed % sequences stay verbatim (decodeURIComponent throws → caught).
    assert.equal(canonicalEvidenceUrlCore('https://example.com/a%E0%80/b'), 'example.com/a%E0%80/b');
  });

  it('returns null for non-URL text and for empty URL bodies', () => {
    assert.equal(canonicalEvidenceUrlCore('12345'), null);
    assert.equal(canonicalEvidenceUrlCore('quality/12345'), null);
    assert.equal(canonicalEvidenceUrlCore('احمد محمود'), null);
    assert.equal(canonicalEvidenceUrlCore(''), null);
    assert.equal(canonicalEvidenceUrlCore('https://'), null);
    // javascript:/data: schemes are NOT openable URLs and never treated as evidence cores.
    assert.equal(canonicalEvidenceUrlCore('javascript:alert(1)'), null);
    assert.equal(canonicalEvidenceUrlCore('data:text/plain,hello'), null);
  });

  it('URL-shaped detection covers schemes and www hosts', () => {
    assert.equal(isUrlShaped(EVIDENCE_URL), true);
    assert.equal(isUrlShaped('www.example.com/e/1'), true);
    assert.equal(isUrlShaped('quality/12345'), false);
    assert.equal(isUrlShaped('احمد'), false);
  });

  it('maps URL-shaped query terms onto their core; plain terms pass unchanged', () => {
    assert.deepEqual(
      evidenceUrlTerms([TOKEN_URL, 'quality/12345', 'احمد']),
      ['docs.example.com/quality/evidence/12345', 'quality/12345', 'احمد'],
    );
    // The mapped core re-passes normalizeForSearch: decoded Arabic meets
    // the value side through the SAME normalization pipeline.
    assert.deepEqual(
      evidenceUrlTerms([ENCODED_URL]),
      [normalizeForSearch('files.example.com/ملف/4321')],
    );
  });

  it('overly-broad guard: scheme/TLD/extension tokens and short terms never match evidence alone', () => {
    for (const blocked of ['http', 'https', 'www', 'com', 'html', 'om', 'ab', '1']) {
      assert.equal(isGenericUrlTerm(blocked), true, blocked);
    }
    for (const allowed of ['12345', 'quality/12345', 'docs.example.com', 'CAPA-2026']) {
      assert.equal(isGenericUrlTerm(allowed), false, allowed);
    }
  });

  it('matchRecord: evidence fields match full URL, domain, path and identifier — not generic tokens', () => {
    const fields = [
      { key: 'evidenceUrl', label: EVIDENCE_FIELD_LABEL, value: 'docs.example.com/quality/evidence/12345', evidenceUrl: true as const },
    ];
    for (const term of [
      'docs.example.com/quality/evidence/12345',   // full URL core (exact)
      'docs.example.com',                          // domain (prefix)
      'quality/evidence',                          // path slice (contains)
      '12345',                                     // distinctive identifier (contains)
    ]) {
      const match = matchRecord(fields, [term]);
      assert.ok(match, `term must match: ${term}`);
      assert.deepEqual(match.matchedFields, [EVIDENCE_FIELD_LABEL]);
    }
    for (const blocked of ['http', 'com', 'om']) {
      assert.equal(matchRecord(fields, [blocked]), null, `generic term must NOT match: ${blocked}`);
    }
    // AND semantics preserved across evidence fields.
    assert.equal(matchRecord(fields, ['12345', 'لا يوجد']), null);
  });

  it('matchRecord: the guard is evidence-scoped — regular fields still match generic tokens', () => {
    const regular = [{ key: 'notes', label: 'الملاحظات', value: 'رابط http داخل النص' }];
    assert.ok(matchRecord(regular, ['http']));
  });
});

// ════════════════════════════════════════════════════════════════

describe('§URL-EVIDENCE — adapters expose evidence link fields from every storage shape (pure)', () => {
  it('qualityObservations: canonical items AND the legacy single-string evidence both yield fields', () => {
    const canonical = SEARCH_ADAPTERS.qualityObservations.searchableFields(
      { id: 'r', employeeName: 'م', evidenceItems: [linkItem('e', EVIDENCE_URL)] }, ctx,
    );
    const legacy = SEARCH_ADAPTERS.qualityObservations.searchableFields(
      { id: 'r', employeeName: 'م', evidence: 'https://legacy.example.org/obs/77' }, ctx,
    );
    assert.equal(canonical.filter((f) => f.evidenceUrl).length, 1);
    assert.equal(canonical.find((f) => f.evidenceUrl)?.value, 'docs.example.com/quality/evidence/12345');
    assert.equal(legacy.filter((f) => f.evidenceUrl).length, 1);
    assert.equal(legacy.find((f) => f.evidenceUrl)?.value, 'legacy.example.org/obs/77');
  });

  it('qualityDeductions (nullable legacy), hrDeductions and complaints (items-only)', () => {
    const qd = SEARCH_ADAPTERS.qualityDeductions.searchableFields(
      { id: 'r', evidence: null, evidenceItems: [linkItem('e', MULTI_A)] }, ctx,
    );
    const hrd = SEARCH_ADAPTERS.hrDeductions.searchableFields(
      { id: 'r', evidenceItems: [linkItem('e', 'https://hr.example.com/ded/555')] }, ctx,
    );
    const cmp = SEARCH_ADAPTERS.complaints.searchableFields(
      { id: 'r', evidenceItems: [linkItem('e', 'https://complaint.example.io/c/7')] }, ctx,
    );
    assert.equal(qd.filter((f) => f.evidenceUrl).length, 1);
    assert.equal(hrd.filter((f) => f.evidenceUrl).length, 1);
    assert.equal(cmp.filter((f) => f.evidenceUrl).length, 1);
  });

  it('followUps: legacy evidence + attachments[]; non-URL attachment stays text (skipped)', () => {
    const fields = SEARCH_ADAPTERS.followUps.searchableFields(
      { id: 'r', evidence: 'https://fu.example.net/main/31', attachments: ['https://fu.example.net/att/32', 'نص ليس رابطا'] }, ctx,
    );
    const urls = fields.filter((f) => f.evidenceUrl).map((f) => f.value);
    assert.deepEqual(urls, ['fu.example.net/main/31', 'fu.example.net/att/32']);
  });

  it('capaCases: structured attachments[] yield fields; correctiveEvidence narrative stays text', () => {
    const fields = SEARCH_ADAPTERS.capaCases.searchableFields(
      { id: 'r', correctiveEvidence: 'وصف نصي للإجراء', attachments: [{ name: 'doc', url: 'https://capa.example.com/capa/55' }] }, ctx,
    );
    const urls = fields.filter((f) => f.evidenceUrl).map((f) => f.value);
    assert.deepEqual(urls, ['capa.example.com/capa/55']);
  });

  it('multiple evidence links on ONE record → one field each (number/image items skipped)', () => {
    const fields = SEARCH_ADAPTERS.qualityDeductions.searchableFields(
      {
        id: 'r',
        evidenceItems: [
          linkItem('m1', MULTI_A),
          linkItem('m2', MULTI_B),
          { id: 'm3', type: 'number', number: '00455' },
          { id: 'm4', type: 'image', image: { storagePath: 'evidence/x/y/m4.webp', fileName: 'm4.webp', mimeType: 'image/webp', size: 100 } },
        ],
      }, ctx,
    );
    const urls = fields.filter((f) => f.evidenceUrl).map((f) => f.value);
    assert.deepEqual(urls, ['multi.example.com/link/alpha-11', 'multi.example.com/link/beta-22']);
  });

  it('records with NO evidence → no evidence fields; malformed values never throw', () => {
    for (const adapter of Object.values(SEARCH_ADAPTERS)) {
      const fields = adapter.searchableFields({ id: 'r' }, ctx);
      assert.equal(fields.filter((f) => f.evidenceUrl).length, 0);
    }
    const junk = SEARCH_ADAPTERS.qualityObservations.searchableFields(
      { id: 'r', evidenceItems: [null, 42, { id: 'x', type: 'link' }, linkItem('ok', 'https://good.example.com/g/1')] }, ctx,
    );
    const urls = junk.filter((f) => f.evidenceUrl).map((f) => f.value);
    assert.deepEqual(urls, ['good.example.com/g/1']);
  });

  it('pathological data is bounded: at most 10 link fields per record', () => {
    const many = Array.from({ length: 14 }, (_, i) => linkItem(`l${i}`, `https://many.example.com/${i}`));
    const fields = SEARCH_ADAPTERS.qualityDeductions.searchableFields({ id: 'r', evidenceItems: many }, ctx);
    assert.equal(fields.filter((f) => f.evidenceUrl).length, 10);
  });

  it('the projection NEVER exposes the evidence URL (privacy contract)', () => {
    const record = {
      id: 'r', employeeName: 'موظف', description: 'وصف',
      evidenceItems: [linkItem('e', 'https://secret.example.com/private/path?token=SECRET-TOKEN-99')],
    };
    for (const domain of ['qualityObservations', 'qualityDeductions', 'hrDeductions', 'complaints', 'followUps', 'capaCases'] as const) {
      const projected = SEARCH_ADAPTERS[domain].project(record as never, ctx);
      assert.equal(JSON.stringify(projected).includes('secret.example.com'), false, domain);
      assert.equal(JSON.stringify(projected).includes('SECRET-TOKEN-99'), false, domain);
    }
  });
});

describe('§URL-EVIDENCE — request parsing accepts real URL queries', () => {
  it('a URL-shaped query may be as long as the evidence model allows', () => {
    const ok = parseSearchRequestBody({ query: LONG_URL });
    assert.ok(ok.ok);
    const tooLong = parseSearchRequestBody({ query: `https://example.com/${'y'.repeat(2000)}` });
    assert.equal(ok.ok && tooLong.ok, false);
    // Regular queries keep the original 100-char cap.
    const regular = parseSearchRequestBody({ query: 'ا'.repeat(101) });
    assert.equal(regular.ok, false);
  });
});

describe('§URL-EVIDENCE — end-to-end through POST /api/search (admin)', () => {
  let route: SearchRoute;
  let adminToken: string;

  before(async () => {
    route = (await import('@/app/api/search/route')) as SearchRoute;
    adminToken = (await registerFixtures()).adminToken;
  });

  beforeEach(async () => {
    await seedWorld();
  });

  async function search(query: string, extra: Record<string, unknown> = {}): Promise<Grouped> {
    const res = await route.POST!(searchRequest({ query, ...extra }, adminToken));
    assert.equal(res.status, 200, `search failed for: ${query}`);
    return (await res.json()) as Grouped;
  }

  it('the COMPLETE pasted URL (with token + fragment) finds its record; match labeled as evidence', async () => {
    const body = await search(TOKEN_URL);
    const group = groupOf(body, 'qualityObservations');
    assert.ok(group);
    assert.equal(group.results[0].recordId, 'obs-url-1');
    assert.ok((group.results[0].matchedFields as string[]).includes(EVIDENCE_FIELD_LABEL));
  });

  it('URL variations: case, extra query, fragment, trailing slash, www — same record', async () => {
    const variant = `HTTPS://WWW.Docs.Example.COM/quality/evidence/12345/?utm_source=mail#top`;
    const body = await search(variant);
    const group = groupOf(body, 'qualityObservations');
    assert.ok(group);
    assert.equal(group.results[0].recordId, 'obs-url-1');
  });

  it('domain-only, path-only and distinctive-identifier queries all find the record', async () => {
    for (const query of ['docs.example.com', 'quality/evidence', '12345']) {
      const body = await search(query);
      const group = groupOf(body, 'qualityObservations');
      assert.ok(group, `query must find the record: ${query}`);
      assert.equal(group.results[0].recordId, 'obs-url-1', query);
    }
  });

  it('percent-encoded evidence is found by its decoded (Arabic) path and identifier', async () => {
    for (const query of ['ملف/4321', '4321']) {
      const body = await search(query);
      const group = groupOf(body, 'qualityObservations');
      assert.ok(group, `encoded-URL query must find the record: ${query}`);
      assert.equal(group.results[0].recordId, 'obs-encoded', query);
    }
  });

  it('every legacy storage shape is reachable through its URL', async () => {
    // qualityDeductions — canonical multi-item record, second link.
    const qd = await search('beta-22');
    const qdGroup = groupOf(qd, 'qualityDeductions');
    assert.ok(qdGroup);
    assert.equal(qdGroup.results[0].recordId, 'qd-multi');

    // hrDeductions — items-only.
    const hrd = await search('hr.example.com/ded/555');
    const hrdGroup = groupOf(hrd, 'hrDeductions');
    assert.ok(hrdGroup);
    assert.equal(hrdGroup.results[0].recordId, 'hrd-url');

    // followUps — legacy evidence + attachments[].
    const fu = await search('fu.example.net/att/32');
    const fuGroup = groupOf(fu, 'followUps');
    assert.ok(fuGroup);
    assert.equal(fuGroup.results[0].recordId, 'fu-legacy');

    // capaCases — structured attachments[].
    const capa = await search('capa.example.com/capa/55');
    const capaGroup = groupOf(capa, 'capaCases');
    assert.ok(capaGroup);
    assert.equal(capaGroup.results[0].recordId, 'capa-url');

    // complaints — items-only.
    const cmp = await search('complaint.example.io');
    const cmpGroup = groupOf(cmp, 'complaints');
    assert.ok(cmpGroup);
    assert.equal(cmpGroup.results[0].recordId, 'cmp-url');

    // qualityObservations — legacy single-string evidence.
    const obs = await search('legacy.example.org/obs/77');
    const obsGroup = groupOf(obs, 'qualityObservations');
    assert.ok(obsGroup);
    assert.equal(obsGroup.results[0].recordId, 'obs-legacy');
  });

  it('a record without evidence never matches URL queries; unknown URLs return no groups', async () => {
    const noev = await search('ملاحظة بلا دليل');
    assert.ok(groupOf(noev, 'qualityObservations'), 'the record itself stays text-searchable');

    for (const query of ['https://nothing.example.com/none/000', 'nothing.example.com']) {
      const body = await search(query);
      assert.deepEqual(body.groups, [], query);
    }
  });

  it('signed tokens and private query parameters are NOT search keys', async () => {
    for (const query of ['SECRET-TOKEN-99', 'review=ok', 'token=SECRET']) {
      const body = await search(query);
      assert.deepEqual(body.groups, [], `query must not leak through the token: ${query}`);
    }
  });

  it('a URL longer than the legacy 100-char cap now searches (real-world evidence URLs)', async () => {
    const body = await search(LONG_URL);
    const group = groupOf(body, 'qualityObservations');
    assert.ok(group);
    assert.equal(group.results[0].recordId, 'obs-long');
  });

  it('results NEVER contain the evidence URL, its host or its token (privacy contract)', async () => {
    const body = await search(TOKEN_URL);
    const raw = JSON.stringify(body.groups);
    assert.equal(raw.includes('https://'), false);
    assert.equal(raw.includes('docs.example.com'), false);
    assert.equal(raw.includes('SECRET-TOKEN-99'), false);
    assert.equal(raw.includes('review=ok'), false);
    // The lightweight contract shape is unchanged.
    for (const result of body.groups.flatMap((g) => g.results)) {
      for (const key of Object.keys(result)) {
        assert.ok(CONTRACT_KEYS.has(key), `non-contract key leaked: ${key}`);
      }
    }
  });

  it('REGRESSION — existing name/id search and pagination behavior unchanged', async () => {
    // Name search.
    const byName = await search('أحمد محمود');
    const emp = groupOf(byName, 'employees');
    assert.ok(emp);
    assert.equal(emp.results[0].recordId, EMP_1);

    // Canonical RTDB id search.
    const byId = await search('obs-url-1');
    const obs = groupOf(byId, 'qualityObservations');
    assert.ok(obs);
    assert.equal((obs.results[0].matchedFields as string[])[0], 'المعرف');

    // Per-group slice + truncation, now driven through a shared evidence URL.
    const rows = Array.from({ length: 8 }, (_, i) => ({
      id: `obs-l${i}`, employeeId: EMP_1, employeeName: 'أحمد محمود',
      categoryName: 'الانضباط', notes: `ملاحظة ترقيم ${i + 1}`, status: 'open',
      observationDate: `0${i + 1}/08/2026`, month: '2026-08',
      evidenceItems: [linkItem(`l${i}`, `https://limit.example.com/e/${i + 1}`)],
    }));
    setTable('qualityObservations', rows);
    const limited = await search('limit.example.com');
    const limitedGroup = groupOf(limited, 'qualityObservations');
    assert.ok(limitedGroup);
    assert.equal(limitedGroup.total, 8);
    assert.equal(limitedGroup.results.length, 5);
    assert.equal(limitedGroup.truncated, true);
    const all = await search('limit.example.com', { domain: 'qualityObservations', limit: 50 });
    const allGroup = groupOf(all, 'qualityObservations');
    assert.ok(allGroup);
    assert.equal(allGroup.results.length, 8);
    assert.equal(allGroup.truncated, false);
  });

  it('malformed evidence values never break the search', async () => {
    setTable('qualityObservations', [
      {
        id: 'obs-junk', employeeId: EMP_1, employeeName: 'أحمد محمود',
        categoryName: 'الفوضى', notes: 'ملاحظة بأدلة تالفة', status: 'open',
        observationDate: '20/08/2026', month: '2026-08',
        evidenceItems: [null, 42, { id: 'x', type: 'link' }, { id: 'y', type: 'link', url: 'javascript:alert(1)' }],
        evidence: 12345 as unknown as string,
      },
    ]);
    const byName = await search('ملاحظة بأدلة تالفة');
    assert.ok(groupOf(byName, 'qualityObservations'));
    // Nothing about the junk becomes searchable.
    const junk = await search('alert(1)');
    assert.deepEqual(junk.groups, []);
  });
});

describe('§URL-EVIDENCE — authorization: evidence URL is never a bypass', () => {
  let route: SearchRoute;
  let adminToken: string;
  let ownScopeToken: string;
  let noPermToken: string;

  before(async () => {
    route = (await import('@/app/api/search/route')) as SearchRoute;
    registerScopedUsers();
    ownScopeToken = await mintToken({ userId: 'u-url-own', email: 'urlown@test.local', role: 'user' });
    noPermToken = await mintToken({ userId: 'u-url-none', email: 'urlnone@test.local', role: 'user' });
    adminToken = (await registerFixtures()).adminToken;
  });

  beforeEach(async () => {
    await seedWorld();
  });

  async function searchAs(token: string, query: string): Promise<Grouped> {
    const res = await route.POST!(searchRequest({ query }, token));
    assert.equal(res.status, 200);
    return (await res.json()) as Grouped;
  }

  it('own-scope user: an out-of-scope record stays invisible THROUGH its exact evidence URL', async () => {
    // obs-url-1 belongs to EMP_1 — outside the caller's linked-employee scope.
    const body = await searchAs(ownScopeToken, TOKEN_URL);
    const raw = JSON.stringify(body.groups);
    assert.equal(groupOf(body, 'qualityObservations'), undefined);
    assert.equal(raw.includes('obs-url-1'), false);
    assert.equal(raw.includes('انتهاك إجراء التوثيق'), false);

    // The in-scope record IS reachable through its own evidence URL.
    const inScope = await searchAs(ownScopeToken, 'https://inscope.example.com/obs/999');
    const inScopeGroup = groupOf(inScope, 'qualityObservations');
    assert.ok(inScopeGroup);
    assert.equal(inScopeGroup.results[0].recordId, 'obs-emp2');
  });

  it('unauthorized module: the domain is not queried at all — no existence hint', async () => {
    const body = await searchAs(noPermToken, TOKEN_URL);
    assert.equal(groupOf(body, 'qualityObservations'), undefined);
    // The query echo is the caller's OWN input (existing doctrine) — the
    // assertion targets the RESULT groups only.
    const raw = JSON.stringify(body.groups);
    assert.equal(raw.includes('obs-url-1'), false);
    assert.equal(raw.includes('docs.example.com'), false);
  });

  it('service-level: evidence matching performs NO extra database reads', async () => {
    const readTables: string[] = [];
    const caller = {
      userId: 'u-x', role: 'admin',
      permissions: {} as Record<string, unknown>,
    };
    await runGlobalSearch(
      caller as Parameters<typeof runGlobalSearch>[0],
      { query: TOKEN_URL },
      {
        getAll: async (table) => {
          readTables.push(table);
          return table === 'qualityObservations'
            ? [{
                id: 'obs-url-1', employeeId: EMP_1, employeeName: 'أحمد محمود', notes: 'م',
                evidenceItems: [linkItem('e1', TOKEN_URL)],
              }]
            : [];
        },
        getEmployeeMap: async () => new Map(),
        resolveScope: async () => ({
          scope: 'all' as const, pageKey: 'employees', source: 'test', isUnrestricted: true,
          employeeIds: [], includes: () => true,
        }) as never,
      } as never,
    );
    // Exactly ONE read for the one permitted domain (admin → all domains,
    // each read once; no evidence-driven second pass).
    const obsReads = readTables.filter((t) => t === 'qualityObservations').length;
    assert.equal(obsReads, 1);
  });
});

describe('§URL-EVIDENCE — result UI contract', () => {
  it('the row-model factory never references the outer `selectable` before initialization', () => {
    // Regression pin (dc28256): the useMemo push closure must read the
    // LOCAL `sel` — the destructured `selectable` is still in its TDZ
    // while the factory runs, which crashed the panel on first render.
    const ui = srcOf('src/components/search/GlobalSearch.tsx');
    assert.match(ui, /const entry: FlatRow = \{ row, index: sel\.length \};/);
    assert.doesNotMatch(ui, /index: selectable\.length/);
  });

  it('the results panel indicates evidence matches without exposing the URL', () => {
    const ui = srcOf('src/components/search/GlobalSearch.tsx');
    assert.match(ui, /EVIDENCE_FIELD_LABEL/);
    assert.match(ui, /search\.evidenceMatch/);
  });

  it('recent searches redact URL-shaped queries (tokens never persisted)', () => {
    const ui = srcOf('src/components/search/GlobalSearch.tsx');
    assert.match(ui, /canonicalEvidenceUrlCore\(query\) \?\? query/);
  });

  it('the indicator label carries BOTH locales (dictionary contract)', () => {
    assert.ok(DICTIONARY['search.evidenceMatch'].ar.trim().length > 0);
    assert.ok(DICTIONARY['search.evidenceMatch'].en.trim().length > 0);
  });
});
