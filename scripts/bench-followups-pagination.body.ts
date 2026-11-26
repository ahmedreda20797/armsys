// scripts/bench-followups-pagination.body.ts
// Body of bench-followups-pagination.mjs — see that file for the
// measurement contract and what this does / does not measure.
//
// Run ONLY through the .mjs launcher (it supplies tsx + tsconfig.test.json).

import '../src/lib/__tests__/m01-test-support';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  calls as dbCalls,
  dbStubs,
  registerFixtures,
  resetTestData,
  setTable,
  bearerHeaders,
  type TestTokens,
} from '../src/lib/__tests__/m01-test-support';

const require = createRequire(import.meta.url);
const ROOT = join(import.meta.dirname, '..');

// ── CLI ───────────────────────────────────────────────────────
const arg = (name: string, def: number): number => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? Number(hit.split('=')[1]) : def;
};
const IN_MONTH = arg('month', 5000);
const HISTORY = arg('history', 15000);
const EMPLOYEES = arg('employees', 500);
const OVERDUE = arg('overdue', 300);
const DUE_TODAY = arg('due', 60);
const RUNS = arg('runs', 7);
const MONTH = '2026-09';

// ── Deterministic PRNG so every run sees the SAME dataset ─────
function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20260925);
const pick = <T,>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];

const pad = (n: number) => String(n).padStart(2, '0');
const todayKey = (() => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; })();
const daysAgoKey = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const daysAheadKey = (n: number) => daysAgoKey(-n);

// ── Representative vocabulary ─────────────────────────────────
const TYPES = ['quality', 'behavior', 'attendance', 'productivity', 'training', 'coaching', 'complaint', 'positive', 'improvement', 'other', 'delayed_response_to_customers'];
const STATUSES: Array<[string, number]> = [['open', 0.34], ['under_follow_up', 0.18], ['under_review', 0.08], ['resolved', 0.22], ['closed', 0.15], ['cancelled', 0.03]];
const PRIOS: Array<[string, number]> = [['low', 0.38], ['medium', 0.34], ['high', 0.2], ['critical', 0.08]];
const DEPTS = ['المبيعات', 'الحجوزات', 'التشغيل', 'خدمة العملاء', 'المالية', 'الموارد البشرية', 'تقنية المعلومات'];
const SUBJECTS = [
  'متابعة تأخر الرد على استفسار العميل حول توفر الرحلة',
  'رصد جودة التعامل مع العميل أثناء التعديل على الحجز',
  'مراجعة الالتزام بمعايير تأكيد الحجوزات الإلكترونية',
  'ملاحظة على دقة إدخال بيانات المسافرين في النظام',
  'متابعة أداء الرد على التذاكر في فترة الذروة الصباحية',
  'تقييم الالتزام بتسليم تقارير الإغلاق اليومي في الوقت',
];
const DESC = 'تم رصد الملاحظة أثناء المراجعة اليومية لسجلات التعامل مع العملاء، وتمت مناقشة الخطوات التصحيحية مع الموظف في نهاية الوردية، مع الاتفاق على متابعة الموضوع خلال الأسبوع القادم والتحقق من تحسن المؤشر قبل إغلاق المتابعة.';

function weighted<T>(pairs: Array<[T, number]>): T {
  const r = rnd();
  let acc = 0;
  for (const [v, w] of pairs) { acc += w; if (r <= acc) return v; }
  return pairs[pairs.length - 1][0];
}

interface Employee { id: string; name: string; department: string; position: string; orgNodeId: null }

function makeEmployees(): Employee[] {
  return Array.from({ length: EMPLOYEES }, (_, i) => ({
    id: `emp-${String(i + 1).padStart(4, '0')}`,
    name: `موظف ${i + 1} قسم ${pick(DEPTS)}`,
    department: pick(DEPTS),
    position: 'موظف',
    orgNodeId: null,
  }));
}

function makeRecord(idx: number, employees: Employee[], date: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  const emp = employees[idx % employees.length];
  const prio = weighted(PRIOS);
  return {
    id: `fu-${String(idx).padStart(6, '0')}`,
    employeeId: emp.id,
    employeeName: emp.name,
    date,
    followUpType: pick(TYPES),
    subject: pick(SUBJECTS),
    detailedDescription: DESC,
    positiveNotes: '',
    negativeNotes: 'تكرار الملاحظة خلال الفترة السابقة',
    rootCause: 'ضغط العمل في فترة الذروة',
    actionTaken: 'توجيه مباشر وتحديد موعد متابعة',
    department: emp.department,
    position: emp.position,
    priorityLevel: prio,
    responsiblePerson: `usr-${1 + (idx % 80)}`,
    responsiblePersonName: `مستخدم ${1 + (idx % 80)}`,
    nextFollowUpDate: rnd() < 0.5 ? daysAheadKey(1 + Math.floor(rnd() * 20)) : null,
    followUpRequired: true,
    status: weighted(STATUSES),
    score: prio === 'critical' ? 10 : prio === 'high' ? 5 : prio === 'medium' ? 3 : 1,
    attachments: [],
    evidence: null,
    createdById: `usr-${1 + (idx % 80)}`,
    createdByName: `مستخدم ${1 + (idx % 80)}`,
    relatedDeductionId: null,
    relatedCapaId: null,
    createdAt: `${date}T${pad(8 + Math.floor(rnd() * 10))}:${pad(Math.floor(rnd() * 60))}:${pad(Math.floor(rnd() * 60))}.000Z`,
    updatedAt: `${date}T${pad(8 + Math.floor(rnd() * 10))}:${pad(Math.floor(rnd() * 60))}:${pad(Math.floor(rnd() * 60))}.000Z`,
    ...over,
  };
}

/** The month key `offset` months before MONTH (as YYYY-MM-DD-01). */
function monthDay(offset: number): string {
  const [y, m] = MONTH.split('-').map(Number);
  const d = new Date(y, m - 1 - offset, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

function buildDataset(): { rows: Record<string, unknown>[]; employees: Employee[] } {
  const employees = makeEmployees();
  const rows: Record<string, unknown>[] = [];
  let idx = 0;
  // The displayed month.
  for (let i = 0; i < IN_MONTH; i++) {
    rows.push(makeRecord(idx++, employees, `${MONTH}-${pad(1 + Math.floor(rnd() * 28))}`));
  }
  // History: the same table carries the previous 11 months.
  for (let mo = 1; mo <= 11; mo++) {
    const n = Math.round(HISTORY / 11);
    for (let i = 0; i < n; i++) {
      rows.push(makeRecord(idx++, employees, `${monthDay(mo)}-${pad(1 + Math.floor(rnd() * 28))}`));
    }
  }
  // Attention population in OLDER months: overdue (past due) + due today.
  for (let i = 0; i < OVERDUE; i++) {
    rows.push(makeRecord(idx++, employees, `${monthDay(1 + Math.floor(rnd() * 5))}-${pad(1 + Math.floor(rnd() * 28))}`, {
      status: 'open', nextFollowUpDate: daysAgoKey(1 + Math.floor(rnd() * 45)),
    }));
  }
  for (let i = 0; i < DUE_TODAY; i++) {
    rows.push(makeRecord(idx++, employees, `${monthDay(Math.floor(rnd() * 2))}-${pad(1 + Math.floor(rnd() * 28))}`, {
      status: 'under_follow_up', nextFollowUpDate: todayKey,
    }));
  }
  return { rows, employees };
}

// ── Reconstruct the PRE-FIX handler (reverse-apply this task's edits) ──
// Each splice is anchored on text that this task did NOT touch; every
// anchor must occur exactly once or the reconstruction is refused. The
// restored text is the pre-fix source as it was read before editing.

// Pre-fix: server sort + per-employee risk map (computeRisk per employee).
const PREFIX_SORT_RISK = [
  "    records = sortByDateField(records, 'date', 'desc');",
  "",
  "    // Calculate risk scores for employee summary — canonical computeRisk()",
  "    // (derived from the PERIOD-BOUNDED dataset — the grouped view these",
  "    // scores feed shows exactly that period). Only primitive fields are",
  "    // needed here, so no employee enrichment is required.",
  "    const empFollowUpMap = new Map<string, any[]>();",
  "    for (const r of records) {",
  "      const eid = (r as any).employeeId;",
  "      if (!eid) continue;",
  "      if (!empFollowUpMap.has(eid)) empFollowUpMap.set(eid, []);",
  "      empFollowUpMap.get(eid)!.push(r);",
  "    }",
  "    const empRiskMap = new Map<string, number>();",
  "    for (const [eid, fuList] of empFollowUpMap) {",
  "      const open = fuList.filter((f: any) => ACTIVE_FOLLOWUP_STATUSES.includes(f.status));",
  "      const high = fuList.filter((f: any) => f.priorityLevel === 'high' && ACTIVE_FOLLOWUP_STATUSES.includes(f.status));",
  "      const critical = fuList.filter((f: any) => f.priorityLevel === 'critical' && ACTIVE_FOLLOWUP_STATUSES.includes(f.status));",
  "      const risk = computeRisk({",
  "        delayCount: 0, absenceCount: 0, qualityCount: 0, hrCount: 0,",
  "        openFollowUpCount: open.length,",
  "        highPriorityFollowUpCount: high.length,",
  "        criticalFollowUpCount: critical.length,",
  "        openComplaintCount: 0,",
  "        repeatedIssueCount: 0,",
  "        openCapaCount: 0, overdueCapaCount: 0, criticalCapaCount: 0, reopenedCapaCount: 0,",
  "      });",
  "      empRiskMap.set(eid, risk.score);",
  "    }",
  "",
  "",
].join('\n');

// Pre-fix: OPT-IN pagination (no `page` → the whole filtered set).
const PREFIX_PAGINATION = [
  "    // ── §5.2 Phase 3 — SERVER-SIDE PAGINATION (opt-in) ──",
  "    // Without `page` the response stays the proven full-period shape",
  "    // (legacy consumers, card view, risk map — all unchanged). With",
  "    // `page`, the browser receives one bounded slice of the SORTED",
  "    // result (page ≥ 1, pageSize 10–50, default 50): historical",
  "    // datasets stay navigable without loading the whole period.",
  "    // The risk map and attention set are computed over the FULL",
  "    // authorized filtered set above — pagination never shrinks them.",
  "    const pageParam = Number(searchParams.get('page') ?? NaN);",
  "    const sizeParam = Number(searchParams.get('pageSize') ?? 50);",
  "    const paginated = Number.isFinite(pageParam) && pageParam >= 1;",
  "    // §P1-C — hard cap at 50 records per page (intended maximum). A",
  "    // larger pageSize never loads more than 50 into the browser.",
  "    const pageSize = paginated ? Math.min(50, Math.max(10, Math.trunc(sizeParam) || 50)) : 0;",
  "    const total = records.length;",
  "    const totalPages = paginated && pageSize > 0 ? Math.max(1, Math.ceil(total / pageSize)) : 1;",
  "    const pageNumber = paginated ? Math.min(Math.trunc(pageParam), totalPages) : 1;",
  "    const pageRecords = paginated",
  "      ? records.slice((pageNumber - 1) * pageSize, pageNumber * pageSize)",
  "      : records;",
  "",
  "    // §P1-C perf — enrich ONLY the page slice with employee name/department,",
  "    // never the full filtered set (records outside the page are never sent).",
  "    const recordsWithEmployee = await withEmployee(",
  "      pageRecords.filter((r: any) => r.employeeId) as any[]",
  "    );",
  "    const enrichedMap = new Map(recordsWithEmployee.map((r: any) => [r.id, r]));",
  "    const data = pageRecords.map((r: any) => enrichedMap.get(r.id) || r);",
  "",
  "    return NextResponse.json({",
  "      data,",
  "      employeeRiskScores: Object.fromEntries(empRiskMap),",
  "      attention: { overdue: attentionOverdue, dueToday: attentionDueToday },",
  "      meta: {",
  "        month: hasExplicitRange ? null : month,",
  "        count: total,",
  "        ...(paginated ? { page: pageNumber, pageSize, total, totalPages } : {}),",
  "      },",
  "    });",
  "",
].join('\n');

function reconstructBeforeRoute(): string {
  let s = readFileSync(join(ROOT, 'src/app/api/follow-ups/route.ts'), 'utf8').replace(/\r\n/g, '\n');
  // keepStart=true: the start anchor is pre-existing code and stays.
  // keepStart=false: the start anchor is itself post-fix and is removed.
  const cutBetween = (
    startAnchor: string, endAnchor: string, replacement: string, label: string, keepStart: boolean,
  ) => {
    const a = s.indexOf(startAnchor);
    const b = a === -1 ? -1 : s.indexOf(endAnchor, a + 1);
    if (a === -1 || b === -1 || s.indexOf(startAnchor, a + 1) !== -1) {
      throw new Error(`reconstruction anchor failure (${label}): a=${a} b=${b}`);
    }
    s = s.slice(0, keepStart ? a + startAnchor.length : a) + replacement + s.slice(b);
  };

  // (1) param parsing: drop q/overdue/dueToday/highlight.
  cutBetween(
    "    const followedBy = searchParams.get('followedBy');\n",
    '    // §PERF-FOLLOWUPS — the PERIOD dimension',
    '',
    'params',
    true,
  );
  // (2) drop the push-down filter block.
  cutBetween(
    "    if (followedBy) records = records.filter((r: any) => r.createdById === followedBy);\n",
    '    // §5.2 Phase 3 — TEAM filter:',
    '\n',
    'filters',
    true,
  );
  // (3) restore the pre-fix sort + per-employee risk map.
  cutBetween(
    '    // §P1-FIX — ONE deterministic order owned by the server: date desc,\n',
    '    // §PERF-FOLLOWUPS diagnostics — prove the bound',
    PREFIX_SORT_RISK,
    'sort+risk',
    false,
  );
  // (3b) restore the pre-fix TWO-pass attention block (the current code
  // uses the single-pass partition + its import line).
  cutBetween(
    "    // ── ATTENTION SET (§PERF-FOLLOWUPS) ──\n",
    '\n\n    if (employeeId) records = records.filter',
    [
      '    const attentionOverdue = sortByDateField(',
      '      scopedRecords.filter((r: any) => isOverdueFollowUp(r)),',
      "      'nextFollowUpDate',",
      "      'asc',",
      '    );',
      '    const attentionDueToday = scopedRecords.filter((r: any) => isDueToday(r));',
    ].join('\n'),
    'attention',
    true,
  );
  // (3c) restore the pre-fix import line (the single-pass partition needs
  // its own import today; the pre-fix route imported the two predicates).
  const importAnchor = "import { computeRisk, isOverdueFollowUp, isDueToday, partitionFollowUpAttention } from '@/lib/metrics';\nimport type { FollowUpLike } from '@/lib/metrics';\n";
  if (s.split(importAnchor).length !== 2) {
    throw new Error('reconstruction anchor failure (import-line): not found exactly once');
  }
  s = s.replace(importAnchor, "import { computeRisk, isOverdueFollowUp, isDueToday } from '@/lib/metrics';\n");
  // (4) restore the pre-fix opt-in pagination block through the response.
  cutBetween(
    '    // ── §P1-FIX — SERVER-SIDE PAGINATION IS THE DEFAULT AND THE CAP IS\n',
    "  } catch (error) {\n    console.error('Fetch follow-ups error:'",
    PREFIX_PAGINATION,
    'pagination',
    false,
  );
  if (s.includes('§P1-FIX') || s.includes('highlightIdParam') || s.includes('fuCounts')
    || s.includes('partitionFollowUpAttention') || s.includes('attentionNow') || s.includes('FollowUpLike')) {
    throw new Error('reconstruction left post-fix code behind');
  }
  return s;
}

// ── Instrumentation (harness-level; production code untouched) ──
let enrichCount = 0;
let enrichNs = 0;
let riskCalls = 0;

function installInstrumentation(): void {
  const realWithEmployee = dbStubs.withEmployee;
  dbStubs.withEmployee = async (records: Array<Record<string, any>>) => {
    enrichCount += records.length;
    const t = process.hrtime.bigint();
    try {
      const employees = (await dbStubs.getAll('employees')) as Array<Record<string, any>>;
      const map = new Map(employees.map((e) => [e.id, e]));
      return records.map((r) => ({ ...r, employeeName: map.get(r.employeeId)?.name || 'غير معروف', employeeDepartment: null }));
    } finally {
      enrichNs += Number(process.hrtime.bigint() - t);
    }
  };
  dbStubs.getEmployeeMap = async () => {
    const employees = (await dbStubs.getAll('employees')) as Array<Record<string, any>>;
    return new Map(employees.map((e) => [e.id, e]));
  };
  void realWithEmployee;

  // Count canonical computeRisk invocations by swapping the module's
  // exports object in the require cache BEFORE any route is loaded.
  const metricsPath = require.resolve('@/lib/metrics');
  const real = require(metricsPath);
  require.cache[metricsPath].exports = { ...real, computeRisk: (...a: unknown[]) => { riskCalls += 1; return real.computeRisk(...a); } };
}

// ── The old client-side list processing, ported verbatim (FollowUpsPage
//    `filtered` memo + stats + grouping) to price what the browser ran
//    on every render BEFORE the fix. Node/V8 compute — NOT a browser
//    rendering measurement. ──
function oldClientListProcessing(followUps: any[], employees: any[], search: string) {
  const filtered = followUps.filter((item) => {
    const empName = item.employeeName || employees.find((e: any) => e.id === item.employeeId)?.name || '';
    const matchesSearch = search === '' ||
      empName.toLowerCase().includes(search.toLowerCase()) ||
      item.subject?.toLowerCase().includes(search.toLowerCase()) ||
      item.detailedDescription?.toLowerCase().includes(search.toLowerCase());
    return matchesSearch;
  }).sort((a, b) => {
    const dateCompare = (b.date || '').localeCompare(a.date || '');
    if (dateCompare !== 0) return dateCompare;
    return (b.createdAt || '').localeCompare(a.createdAt || '');
  });
  // Every stat below existed in the original memo; they are accumulated
  // into the return value so the optimizer cannot elide any of them.
  const openCount = filtered.filter((f) => f.status === 'open').length;
  const underFollowCount = filtered.filter((f) => f.status === 'under_follow_up' || f.status === 'under_review').length;
  const resolvedCount = filtered.filter((f) => f.status === 'resolved' || f.status === 'closed').length;
  const highPriorityCount = filtered.filter((f) => f.priorityLevel === 'high' || f.priorityLevel === 'critical').length;
  const monitoredEmployees = new Set(filtered.filter((f) => f.status === 'open' || f.status === 'under_follow_up').map((f) => f.employeeId)).size;
  const map = new Map<string, any>();
  for (const item of filtered) {
    if (!map.has(item.employeeId)) {
      map.set(item.employeeId, { employee: employees.find((e: any) => e.id === item.employeeId) || null, followUps: [], riskScore: 0 });
    }
    map.get(item.employeeId).followUps.push(item);
  }
  const groups = Array.from(map.values()).sort((a, b) => (a.employee?.name || '').localeCompare(b.employee?.name || '', 'ar')).length;
  return openCount + underFollowCount + resolvedCount + highPriorityCount + monitoredEmployees + groups;
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

interface Result {
  scenario: string;
  url: string;
  handlerMsMedian: number;
  handlerMsMin: number;
  payloadBytes: number;
  dataRecords: number;
  attentionOverdue: number;
  attentionDueToday: number;
  totalRecordsInResponse: number;
  meta: unknown;
  enrichRecords: number;
  enrichMsMedian: number;
  computeRiskCalls: number;
  dbCalls: Record<string, number>;
}

async function measure(scenario: string, url: string, handler: any, token: string): Promise<Result> {
  const req = () => new Request(`http://localhost/api/follow-ups${url}` as unknown as Request, { headers: bearerHeaders(token) });
  // Warm-up (JIT + module init) — not recorded.
  for (let i = 0; i < 2; i++) { const r = await handler.GET(req()); await r.text(); }
  const times: number[] = [];
  const enrichTimes: number[] = [];
  let payload = '';
  let body: any;
  let enrichRecords = 0;
  let risk = 0;
  const dbCount = new Map<string, number>();
  for (let i = 0; i < RUNS; i++) {
    dbCalls.length = 0;
    enrichCount = 0; enrichNs = 0; riskCalls = 0;
    const t = performance.now();
    const res = await handler.GET(req());
    payload = await res.text();
    times.push(performance.now() - t);
    enrichTimes.push(enrichNs / 1e6);
    enrichRecords = enrichCount;
    risk = riskCalls;
    for (const c of dbCalls) {
      const key = `${c.fn}(${String(c.args[0] ?? '')})`;
      dbCount.set(key, (dbCount.get(key) ?? 0) + 1);
    }
    if (i === RUNS - 1) body = JSON.parse(payload);
  }
  const dbCallsPerRun: Record<string, number> = {};
  for (const [k, v] of [...dbCount.entries()].sort()) dbCallsPerRun[k] = Math.round((v / RUNS) * 100) / 100;
  return {
    scenario,
    url,
    handlerMsMedian: Math.round(median(times) * 100) / 100,
    handlerMsMin: Math.round(Math.min(...times) * 100) / 100,
    payloadBytes: Buffer.byteLength(payload),
    dataRecords: body.data.length,
    attentionOverdue: body.attention.overdue.length,
    attentionDueToday: body.attention.dueToday.length,
    totalRecordsInResponse: body.data.length + body.attention.overdue.length + body.attention.dueToday.length,
    meta: body.meta,
    enrichRecords,
    enrichMsMedian: Math.round(median(enrichTimes) * 1000) / 1000,
    computeRiskCalls: risk,
    dbCalls: dbCallsPerRun,
  };
}

async function main() {
  console.log('─'.repeat(78));
  console.log('Daily Follow-up pagination bench — REAL route handlers, in-memory db harness');
  console.log(`dataset: ${IN_MONTH.toLocaleString()} records in ${MONTH} + ~${HISTORY.toLocaleString()} history`
    + ` + ${OVERDUE} overdue + ${DUE_TODAY} due-today · ${EMPLOYEES} employees · ${RUNS} timed runs (median)`);
  console.log('NOTE: measures route compute + payload + db CALL COUNT. No network / RTDB latency.');
  console.log('─'.repeat(78));

  const beforeSrc = reconstructBeforeRoute();
  const benchDir = join(ROOT, 'src/app/api/follow-ups/__bench__');
  mkdirSync(benchDir, { recursive: true });
  writeFileSync(join(benchDir, 'route.before.ts'), beforeSrc);

  installInstrumentation();
  const t: TestTokens = await registerFixtures();
  const { rows, employees } = buildDataset();
  setTable('followUps', rows);
  setTable('employees', employees);
  setTable('users', Array.from({ length: 80 }, (_, i) => ({ id: `usr-${i + 1}`, name: `مستخدم ${i + 1}`, role: 'quality' })));

  const before = (await import('../src/app/api/follow-ups/__bench__/route.before')) as any;
  const after = (await import('@/app/api/follow-ups/route')) as any;

  const needle = encodeURIComponent(SUBJECTS[0].slice(0, 24));
  const results: Result[] = [];
  results.push(await measure('BEFORE · URL the page really sent on load', `?month=${MONTH}&pageSize=50`, before, t.adminToken));
  results.push(await measure('BEFORE · URL the old tests sent', `?month=${MONTH}&page=1&pageSize=50`, before, t.adminToken));
  results.push(await measure('AFTER · initial load (same URL as row 1)', `?month=${MONTH}&pageSize=50`, after, t.adminToken));
  results.push(await measure('AFTER · page 2', `?month=${MONTH}&page=2&pageSize=50`, after, t.adminToken));
  results.push(await measure('AFTER · page 100 (last)', `?month=${MONTH}&page=100&pageSize=50`, after, t.adminToken));
  results.push(await measure('AFTER · search q', `?month=${MONTH}&q=${needle}&page=1&pageSize=50`, after, t.adminToken));
  results.push(await measure('AFTER · combined filters', `?month=${MONTH}&status=open&priorityLevel=high&department=${encodeURIComponent(DEPTS[0])}&page=1&pageSize=50`, after, t.adminToken));
  results.push(await measure('AFTER · overdue push-down', `?month=${MONTH}&overdue=1&page=1&pageSize=50`, after, t.adminToken));

  rmSync(benchDir, { recursive: true, force: true });

  for (const r of results) {
    console.log('\n' + '■'.repeat(78));
    console.log(`${r.scenario}`);
    console.log(`  GET ${r.url}`);
    console.log(`  handler time (median/min): ${r.handlerMsMedian} ms / ${r.handlerMsMin} ms`);
    console.log(`  payload: ${(r.payloadBytes / 1024).toFixed(1)} KiB`);
    console.log(`  data records: ${r.dataRecords}  · attention overdue ${r.attentionOverdue} + due-today ${r.attentionDueToday}`
      + `  · TOTAL records in response: ${r.totalRecordsInResponse}`);
    console.log(`  meta: ${JSON.stringify(r.meta)}`);
    console.log(`  employee enrichment: ${r.enrichRecords} records · ${r.enrichMsMedian} ms (in-memory join)`);
    console.log(`  computeRisk calls: ${r.computeRiskCalls}`);
    console.log(`  db-layer calls per request: ${JSON.stringify(r.dbCalls)}`);
  }

  // Old client-side list processing, priced on the two payloads.
  const full = await (await before.GET(new Request(`http://localhost/api/follow-ups?month=${MONTH}&pageSize=50` as any, { headers: bearerHeaders(t.adminToken) }))).json();
  const page = await (await after.GET(new Request(`http://localhost/api/follow-ups?month=${MONTH}&pageSize=50` as any, { headers: bearerHeaders(t.adminToken) }))).json();
  const timeIt = (fn: () => number): number => { fn(); const xs: number[] = []; for (let i = 0; i < RUNS; i++) { const t0 = performance.now(); fn(); xs.push(performance.now() - t0); } return Math.round(median(xs) * 100) / 100; };
  const client = {
    'BEFORE · old memo, no search, 5,000-record payload': timeIt(() => oldClientListProcessing(full.data, employees, '')),
    'BEFORE · old memo, one search keystroke, 5,000-record payload': timeIt(() => oldClientListProcessing(full.data, employees, 'موظف 12')),
    'AFTER · same old memo on a 50-record page (reference only)': timeIt(() => oldClientListProcessing(page.data, employees, '')),
  };

  console.log('\n' + '─'.repeat(78));
  console.log('CLIENT list-processing compute (old FollowUpsPage memo ported; Node/V8, not a browser):');
  for (const [k, v] of Object.entries(client)) console.log(`  ${v} ms  ${k}`);

  console.log('\n' + '─'.repeat(78));
  console.log('HARNESS OVERHEAD (what the in-memory stubs cost per call — NOT route work):');
  const timeAsync = async (fn: () => Promise<unknown>): Promise<number> => {
    await fn();
    const xs: number[] = [];
    for (let i = 0; i < RUNS; i++) { const t0 = performance.now(); await fn(); xs.push(performance.now() - t0); }
    return Math.round(median(xs) * 100) / 100;
  };
  const stubFollowUps = await timeAsync(() => dbStubs.getAll('followUps'));
  const stubEmployees = await timeAsync(() => dbStubs.getAll('employees'));
  console.log(`  getAll(followUps) stub copy of ${rows.length.toLocaleString()} rows: ${stubFollowUps} ms`);
  console.log(`  getAll(employees) stub copy of ${employees.length.toLocaleString()} rows: ${stubEmployees} ms`);

  // ── Robust timing helpers ────────────────────────────────────
  // Wall-clock on a shared desktop is noisy, so every comparison below
  // (a) INTERLEAVES its variants inside one loop (drift hits all of
  //   them equally instead of favouring whichever ran first), and
  // (b) reports MIN (least-interfered run — the right estimator for
  //   CPU-bound work) next to the median, and
  // (c) runs with the dev-mode request log silenced.
  const REPS = Math.max(RUNS, 15);
  const stats = (xs: number[]) => ({
    min: Math.round(Math.min(...xs) * 100) / 100,
    median: Math.round(median(xs) * 100) / 100,
    max: Math.round(Math.max(...xs) * 100) / 100,
  });
  /** Interleave several named zero-arg functions; each is called once per rep in turn. */
  const interleaved = (variants: Record<string, () => unknown>): Record<string, ReturnType<typeof stats>> => {
    const names = Object.keys(variants);
    const times: Record<string, number[]> = {};
    for (const n of names) times[n] = [];
    for (const n of names) variants[n](); // warm-up
    for (let i = 0; i < REPS; i++) {
      for (const n of names) {
        const t0 = performance.now();
        variants[n]();
        times[n].push(performance.now() - t0);
      }
    }
    const out: Record<string, ReturnType<typeof stats>> = {};
    for (const n of names) out[n] = stats(times[n]);
    return out;
  };

  console.log('\n' + '─'.repeat(78));
  console.log(`INTERLEAVED handler timing — BEFORE(page-1 URL) vs AFTER(initial-load URL), ${REPS} reps each, log silenced:`);
  const mkReq = (url: string) => () => new Request(`http://localhost/api/follow-ups${url}` as unknown as Request, { headers: bearerHeaders(t.adminToken) });
  const hit = (handler: any, url: string) => async () => { const r = await handler.GET(mkReq(url)()); await r.text(); };
  const realInfo = console.info;
  console.info = () => {};
  const handlerCmp: Record<string, { min: number; median: number; max: number }> = {};
  {
    const A = hit(before, `?month=${MONTH}&pageSize=50`);
    const B = hit(after, `?month=${MONTH}&pageSize=50`);
    await A(); await B();
    const ta: number[] = []; const tb: number[] = [];
    for (let i = 0; i < REPS; i++) {
      let t0 = performance.now(); await A(); ta.push(performance.now() - t0);
      t0 = performance.now(); await B(); tb.push(performance.now() - t0);
    }
    handlerCmp['BEFORE full set (5,031 records)'] = stats(ta);
    handlerCmp['AFTER page 1 (50 records)'] = stats(tb);
  }
  {
    const A = hit(before, `?month=${MONTH}&page=1&pageSize=50`);
    const B = hit(after, `?month=${MONTH}&pageSize=50`);
    await A(); await B();
    const ta: number[] = []; const tb: number[] = [];
    for (let i = 0; i < REPS; i++) {
      let t0 = performance.now(); await A(); ta.push(performance.now() - t0);
      t0 = performance.now(); await B(); tb.push(performance.now() - t0);
    }
    handlerCmp['BEFORE with page=1 (what the old tests sent)'] = stats(ta);
    handlerCmp['AFTER page 1 (50 records) — same comparison'] = stats(tb);
  }
  for (const [k, v] of Object.entries(handlerCmp)) console.log(`  ${String(v.min).padStart(8)} ms min · ${String(v.median).padStart(8)} ms median · ${String(v.max).padStart(8)} ms max   ${k}`);

  // ── Where does the remaining per-request server time go? ─────
  // The SAME library functions the route calls, on the SAME rows.
  console.log('\n' + '─'.repeat(78));
  console.log(`PHASE BREAKDOWN of the shared per-request work (real lib functions, interleaved, ${REPS} reps):`);
  let phaseBreakdown: Record<string, ReturnType<typeof stats>> = {};
  let comparatorCmp: Record<string, ReturnType<typeof stats>> = {};
  let scopeSize = 0; let overdueSize = 0; let dueSize = 0;
  try {
    const scopeServer = await import('../src/lib/scope/server');
    const fum = await import('../src/lib/metrics/followUpMetrics');
    const vp = await import('../src/lib/verify-permission');
    const auth = await vp.requireAuth(mkReq(`?month=${MONTH}`)());
    const scopeCtx = await scopeServer.resolveEmployeeScopeFromDb(scopeServer.authScopeViewer(auth as any), undefined, (auth as any).permissions);
    let scopedRows: any[] = [];
    // Correct exclusive month end: first day of the NEXT month.
    const [bmY, bmM] = MONTH.split('-').map(Number);
    const nextMonth = `${bmM === 12 ? bmY + 1 : bmY}-${String(bmM === 12 ? 1 : bmM + 1).padStart(2, '0')}`;
    const start = `${MONTH}-01`; const endExcl = `${nextMonth}-01`;
    const phases = {
      'scope filter over the whole table': () => { scopedRows = scopeServer.filterRowsByEmployeeScope(rows, scopeCtx); },
      'attention pass 1 — isOverdueFollowUp over scoped rows': () => scopedRows.filter((r: any) => fum.isOverdueFollowUp(r)),
      'attention pass 2 — isDueToday over scoped rows': () => scopedRows.filter((r: any) => fum.isDueToday(r)),
      'attention ONE pass — partitionFollowUpAttention over scoped rows': () => fum.partitionFollowUpAttention(scopedRows),
      'period filter (month bounds)': () => scopedRows.filter((r: any) => r.date >= start && r.date < endExcl),
    };
    phases['scope filter over the whole table']();
    overdueSize = (scopedRows.filter((r: any) => fum.isOverdueFollowUp(r)) as any[]).length;
    dueSize = (scopedRows.filter((r: any) => fum.isDueToday(r)) as any[]).length;
    scopeSize = scopedRows.length;
    phaseBreakdown = interleaved(phases);

    // Sort variants on the month's records (all produce the same order).
    const monthRows = scopedRows.filter((r: any) => r.date >= start && r.date < endExcl) as any[];
    const byDate = (a: any, b: any) => {
      const dateA = a.date ? new Date(a.date).getTime() : 0;
      const dateB = b.date ? new Date(b.date).getTime() : 0;
      return dateB - dateA;
    };
    const byLocale = (a: any, b: any) => {
      const c = String(b.date ?? '').localeCompare(String(a.date ?? ''));
      return c !== 0 ? c : String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''));
    };
    const byRelational = (a: any, b: any) => {
      const ad = String(a.date ?? ''); const bd = String(b.date ?? '');
      if (ad < bd) return 1;
      if (ad > bd) return -1;
      const ac = String(a.createdAt ?? ''); const bc = String(b.createdAt ?? '');
      return ac < bc ? 1 : ac > bc ? -1 : 0;
    };
    const byPrecomputed = (src: any[]) => {
      const keyed = src.map((r) => ({ d: String(r.date ?? ''), c: String(r.createdAt ?? ''), r }));
      keyed.sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : a.c < b.c ? 1 : a.c > b.c ? -1 : 0));
      return keyed.map((k) => k.r);
    };
    comparatorCmp = interleaved({
      'date-only (original sortByDateField comparator)': () => [...monthRows].sort(byDate),
      'date+createdAt localeCompare (current route)': () => [...monthRows].sort(byLocale),
      'date+createdAt relational, converting in comparator': () => [...monthRows].sort(byRelational),
      'date+createdAt relational on PRECOMPUTED keys': () => byPrecomputed(monthRows),
    });
    const ids = (fn: () => any[]) => fn().map((r: any) => r.id).join(',');
    const ref = ids(() => [...monthRows].sort(byLocale));
    (comparatorCmp as any).__sameOrder = {
      relational: ids(() => [...monthRows].sort(byRelational)) === ref,
      precomputed: ids(() => byPrecomputed(monthRows)) === ref,
    };
    console.log(`  scoped rows: ${scopeSize.toLocaleString()} · in-month rows sorted: ${monthRows.length.toLocaleString()}`
      + ` · overdue: ${overdueSize} · due today: ${dueSize}`);
  } catch (e) {
    console.log(`  (phase breakdown unavailable: ${(e as Error).message})`);
  }
  for (const [k, v] of Object.entries(phaseBreakdown)) console.log(`  ${String(v.min).padStart(8)} ms min · ${String(v.median).padStart(8)} ms median   ${k}`);
  console.log(`  SORT variants on the month's rows (${REPS} reps):`);
  for (const [k, v] of Object.entries(comparatorCmp)) {
    if (k === '__sameOrder') continue;
    console.log(`  ${String(v.min).padStart(8)} ms min · ${String(v.median).padStart(8)} ms median   ${k}`);
  }
  console.log(`  same order as current route — relational: ${(comparatorCmp as any).__sameOrder?.relational} · precomputed: ${(comparatorCmp as any).__sameOrder?.precomputed}`);
  console.info = realInfo;

  console.log('\n' + '─'.repeat(78));
  console.log('JSON (for the report):');
  console.log(JSON.stringify({
    dataset: { inMonth: IN_MONTH, history: HISTORY, employees: EMPLOYEES, overdue: OVERDUE, dueToday: DUE_TODAY, runs: RUNS, reps: REPS, month: MONTH, totalRows: rows.length },
    harness: { stubFollowUpsMs: stubFollowUps, stubEmployeesMs: stubEmployees },
    results, client, handlerCmp, phaseBreakdown, comparatorCmp,
  }, null, 1));
}

main().catch((e) => {
  rmSync(join(ROOT, 'src/app/api/follow-ups/__bench__'), { recursive: true, force: true });
  console.error(e);
  process.exit(1);
});
