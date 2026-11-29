// scripts/bench-followups-pagination.body.ts
// Body of bench-followups-pagination.mjs — see that file for the
// measurement contract and what this does / does not measure.
//
// §UNIFIED-NOTIFICATIONS-CLEANUP — the reconstruction now targets TWO
// eras, both rebuilt from the CURRENT route by anchored splices (each
// anchor must occur exactly once or the reconstruction is refused):
//   • layer 1 "attention-era" — this task's BEFORE: the handler as it
//     was when the cleanup started (the cross-month attention payload
//     shipped in every response). Rebuilt by re-inserting the removed
//     attention block + response field + imports.
//   • layer 2 "pre-pagination-fix" — the historic BEFORE of the
//     pagination task (full-period responses), rebuilt from layer 1 by
//     the original anchored chain. Reference row only.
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

// ── Layer 1 — reconstruct the ATTENTION-ERA handler (this task's BEFORE)
// from the CURRENT (post-cleanup) route. Refuses if the route still
// carries any attention marker (i.e. the cleanup edits are absent). ──
const ATTENTION_BLOCK = [
  "    // ── ATTENTION SET (§PERF-FOLLOWUPS) ──",
  "    // The AttentionPanel must keep showing the REAL overdue / due-today",
  "    // population across ALL months (Home's cards count this same set),",
  "    // so it is computed over the SAME authorized (scope-filtered)",
  "    // dataset with the CANONICAL rules — one request, one data source,",
  "    // no second fetch, no month window.",
  "    // §P1-FIX — ONE pass instead of two. This scan touches every row of",
  "    // the table on every page request and was the single largest",
  "    // remaining per-request cost (~24 of ~45 ms at 20k rows): each due",
  "    // date was parsed twice and \"start of today\" recomputed per row.",
  "    // partitionFollowUpAttention is the canonical module's own",
  "    // single-pass composition of the SAME two predicates (equivalence",
  "    // pinned by equivalence-followup-attention.test.ts).",
  "    const attentionNow = new Date();",
  "    const attention = partitionFollowUpAttention(scopedRecords as FollowUpLike[], attentionNow);",
  "    const attentionOverdue = sortByDateField(attention.overdue, 'nextFollowUpDate', 'asc');",
  "    const attentionDueToday = attention.dueToday;",
  "",
  "",
].join('\n');

function reconstructAttentionEra(src: string): string {
  const s0 = src.replace(/\r\n/g, '\n');
  if (s0.includes('partitionFollowUpAttention') || s0.includes('attentionNow')
    || s0.includes('FollowUpLike') || s0.includes('scopedRecords')
    || s0.includes('attention: {') || s0.includes('sortByDateField')) {
    throw new Error('reconstruction anchor failure (attention-era): the route does not look post-cleanup');
  }
  let s = s0;
  const spliceBefore = (anchor: string, insertion: string, label: string) => {
    const a = s.indexOf(anchor);
    if (a === -1 || s.indexOf(anchor, a + 1) !== -1) {
      throw new Error(`reconstruction anchor failure (attention-era/${label}): a=${a}`);
    }
    s = s.slice(0, a) + insertion + s.slice(a);
  };
  // Insert AFTER an anchor (insertion must NOT repeat the anchor text).
  const spliceAfter = (anchor: string, insertion: string, label: string) => {
    const a = s.indexOf(anchor);
    if (a === -1 || s.indexOf(anchor, a + 1) !== -1) {
      throw new Error(`reconstruction anchor failure (attention-era/${label}): a=${a}`);
    }
    s = s.slice(0, a + anchor.length) + insertion + s.slice(a + anchor.length);
  };
  const replaceOnce = (from: string, to: string, label: string) => {
    if (s.split(from).length !== 2) {
      throw new Error(`reconstruction anchor failure (attention-era/${label}): not found exactly once`);
    }
    s = s.replace(from, to);
  };
  // (1) imports the attention machinery needs.
  replaceOnce(
    "import { getAll, withEmployee, createRecordWithId, getById } from '@/lib/db';",
    "import { getAll, withEmployee, sortByDateField, createRecordWithId, getById } from '@/lib/db';",
    'db-import',
  );
  replaceOnce(
    "import { computeRisk, isOverdueFollowUp, isDueToday } from '@/lib/metrics';",
    "import { computeRisk, isOverdueFollowUp, isDueToday, partitionFollowUpAttention } from '@/lib/metrics';\nimport type { FollowUpLike } from '@/lib/metrics';",
    'metrics-import',
  );
  // (2) the authorized-population alias the attention scan reads.
  spliceAfter(
    "    records = filterRowsByEmployeeScope(records as Array<{ employeeId?: string | null }>, scopeCtx);\n",
    "\n    // The authorized population — the attention set below is derived\n"
    + "    // from it (no month window), the period-bounded list from\n"
    + "    // `records` after the restriction.\n"
    + "    const scopedRecords = records;\n",
    'scoped-alias',
  );
  // (3) the attention computation itself (before the first list filter).
  spliceBefore(
    "    if (employeeId) records = records.filter((r: any) => r.employeeId === employeeId);\n",
    ATTENTION_BLOCK + "    if (employeeId) records = records.filter((r: any) => r.employeeId === employeeId);\n",
    'attention-block',
  );
  // (4) the response field.
  replaceOnce(
    "      employeeRiskScores: Object.fromEntries(empRiskMap),\n      meta: {",
    "      employeeRiskScores: Object.fromEntries(empRiskMap),\n      attention: { overdue: attentionOverdue, dueToday: attentionDueToday },\n      meta: {",
    'response-field',
  );
  return s;
}

// ── Layer 2 — the PRE-PAGINATION-FIX handler (historic reference),
// rebuilt from the ATTENTION-ERA source by the original anchored chain.
// Each splice is anchored on text that the pagination task did NOT
// touch; every anchor must occur exactly once or the reconstruction is
// refused. The restored text is the pre-pagination-fix source as it was
// read before that task's edits.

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

function reconstructPrePagination(src: string): string {
  let s = src.replace(/\r\n/g, '\n');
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
  const attOver = body.attention?.overdue?.length ?? 0;
  const attDue = body.attention?.dueToday?.length ?? 0;
  return {
    scenario,
    url,
    handlerMsMedian: Math.round(median(times) * 100) / 100,
    handlerMsMin: Math.round(Math.min(...times) * 100) / 100,
    payloadBytes: Buffer.byteLength(payload),
    dataRecords: body.data.length,
    attentionOverdue: attOver,
    attentionDueToday: attDue,
    totalRecordsInResponse: body.data.length + attOver + attDue,
    meta: body.meta,
    enrichRecords,
    enrichMsMedian: Math.round(median(enrichTimes) * 1000) / 1000,
    computeRiskCalls: risk,
    dbCalls: dbCallsPerRun,
  };
}

async function main() {
  console.log('─'.repeat(78));
  console.log('Daily Follow-up — §UNIFIED-NOTIFICATIONS-CLEANUP bench (REAL route handlers, in-memory db)');
  console.log(`dataset: ${IN_MONTH.toLocaleString()} records in ${MONTH} + ~${HISTORY.toLocaleString()} history`
    + ` + ${OVERDUE} overdue + ${DUE_TODAY} due-today · ${EMPLOYEES} employees · ${RUNS} timed runs (median)`);
  console.log('NOTE: measures route compute + payload + db CALL COUNT. No network / RTDB latency.');
  console.log('─'.repeat(78));

  const currentSrc = readFileSync(join(ROOT, 'src/app/api/follow-ups/route.ts'), 'utf8');
  const attentionEraSrc = reconstructAttentionEra(currentSrc);
  const prePaginationSrc = reconstructPrePagination(attentionEraSrc);
  const benchDir = join(ROOT, 'src/app/api/follow-ups/__bench__');
  mkdirSync(benchDir, { recursive: true });
  writeFileSync(join(benchDir, 'route.attention-era.ts'), attentionEraSrc);
  writeFileSync(join(benchDir, 'route.before.ts'), prePaginationSrc);

  installInstrumentation();
  const t: TestTokens = await registerFixtures();
  const { rows, employees } = buildDataset();
  setTable('followUps', rows);
  setTable('employees', employees);
  setTable('users', Array.from({ length: 80 }, (_, i) => ({ id: `usr-${i + 1}`, name: `مستخدم ${i + 1}`, role: 'quality' })));

  const beforePagination = (await import('../src/app/api/follow-ups/__bench__/route.before')) as any;
  const beforeAttention = (await import('../src/app/api/follow-ups/__bench__/route.attention-era')) as any;
  const after = (await import('@/app/api/follow-ups/route')) as any;

  const needle = encodeURIComponent(SUBJECTS[0].slice(0, 24));
  const results: Result[] = [];
  results.push(await measure('BEFORE (attention-era) · initial load — the URL the page sends', `?month=${MONTH}&pageSize=50`, beforeAttention, t.adminToken));
  results.push(await measure('AFTER (cleanup) · initial load — SAME URL', `?month=${MONTH}&pageSize=50`, after, t.adminToken));
  results.push(await measure('BEFORE (attention-era) · overdue push-down (zero list records)', `?month=${MONTH}&overdue=1&page=1&pageSize=50`, beforeAttention, t.adminToken));
  results.push(await measure('AFTER (cleanup) · overdue push-down (zero list records)', `?month=${MONTH}&overdue=1&page=1&pageSize=50`, after, t.adminToken));
  results.push(await measure('AFTER (cleanup) · page 2', `?month=${MONTH}&page=2&pageSize=50`, after, t.adminToken));
  results.push(await measure('AFTER (cleanup) · page 100 (last)', `?month=${MONTH}&page=100&pageSize=50`, after, t.adminToken));
  results.push(await measure('AFTER (cleanup) · search q', `?month=${MONTH}&q=${needle}&page=1&pageSize=50`, after, t.adminToken));
  results.push(await measure('AFTER (cleanup) · combined filters', `?month=${MONTH}&status=open&priorityLevel=high&department=${encodeURIComponent(DEPTS[0])}&page=1&pageSize=50`, after, t.adminToken));
  results.push(await measure('HISTORIC (pre-pagination-fix) · initial-load URL (reference only)', `?month=${MONTH}&pageSize=50`, beforePagination, t.adminToken));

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

  // ── Robust timing helpers ────────────────────────────────────
  // Wall-clock on a shared desktop is noisy, so the comparison below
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

  console.log('\n' + '─'.repeat(78));
  console.log(`INTERLEAVED handler timing — BEFORE(attention-era) vs AFTER(cleanup), initial-load URL, ${REPS} reps each, log silenced:`);
  const mkReq = (url: string) => () => new Request(`http://localhost/api/follow-ups${url}` as unknown as Request, { headers: bearerHeaders(t.adminToken) });
  const hit = (handler: any, url: string) => async () => { const r = await handler.GET(mkReq(url)()); await r.text(); };
  const realInfo = console.info;
  console.info = () => {};
  const handlerCmp: Record<string, { min: number; median: number; max: number }> = {};
  {
    const A = hit(beforeAttention, `?month=${MONTH}&pageSize=50`);
    const B = hit(after, `?month=${MONTH}&pageSize=50`);
    await A(); await B();
    const ta: number[] = []; const tb: number[] = [];
    for (let i = 0; i < REPS; i++) {
      let t0 = performance.now(); await A(); ta.push(performance.now() - t0);
      t0 = performance.now(); await B(); tb.push(performance.now() - t0);
    }
    handlerCmp['BEFORE attention-era (410 records incl. 360 attention)'] = stats(ta);
    handlerCmp['AFTER cleanup (50 records, no attention)'] = stats(tb);
  }
  {
    const A = hit(beforeAttention, `?month=${MONTH}&overdue=1&page=1&pageSize=50`);
    const B = hit(after, `?month=${MONTH}&overdue=1&page=1&pageSize=50`);
    await A(); await B();
    const ta: number[] = []; const tb: number[] = [];
    for (let i = 0; i < REPS; i++) {
      let t0 = performance.now(); await A(); ta.push(performance.now() - t0);
      t0 = performance.now(); await B(); tb.push(performance.now() - t0);
    }
    handlerCmp['BEFORE attention-era · overdue push-down (0 list + 360 attention)'] = stats(ta);
    handlerCmp['AFTER cleanup · overdue push-down (0 list, no attention)'] = stats(tb);
  }
  for (const [k, v] of Object.entries(handlerCmp)) console.log(`  ${String(v.min).padStart(8)} ms min · ${String(v.median).padStart(8)} ms median · ${String(v.max).padStart(8)} ms max   ${k}`);

  // ── Where does the removed per-request work go? ──────────────
  // The SAME library functions the attention-era handler called, on the
  // SAME rows — pricing exactly what the cleanup stopped doing.
  console.log('\n' + '─'.repeat(78));
  console.log(`PHASE BREAKDOWN of the removed attention work (real lib functions, interleaved, ${REPS} reps):`);
  let phaseBreakdown: Record<string, ReturnType<typeof stats>> = {};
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
      'REMOVED: attention pass 1 — isOverdueFollowUp over scoped rows': () => scopedRows.filter((r: any) => fum.isOverdueFollowUp(r)),
      'REMOVED: attention pass 2 — isDueToday over scoped rows': () => scopedRows.filter((r: any) => fum.isDueToday(r)),
      'REMOVED: attention ONE pass — partitionFollowUpAttention over scoped rows': () => fum.partitionFollowUpAttention(scopedRows),
      'kept: period filter (month bounds)': () => scopedRows.filter((r: any) => r.date >= start && r.date < endExcl),
    };
    phases['scope filter over the whole table']();
    overdueSize = (scopedRows.filter((r: any) => fum.isOverdueFollowUp(r)) as any[]).length;
    dueSize = (scopedRows.filter((r: any) => fum.isDueToday(r)) as any[]).length;
    scopeSize = scopedRows.length;
    phaseBreakdown = interleaved(phases);
    console.log(`  scoped rows: ${scopeSize.toLocaleString()} · in-month rows: ${rows.filter((r: any) => r.date >= start && r.date < endExcl).length.toLocaleString()}`
      + ` · overdue: ${overdueSize} · due today: ${dueSize}`);
  } catch (e) {
    console.log(`  (phase breakdown unavailable: ${(e as Error).message})`);
  }
  for (const [k, v] of Object.entries(phaseBreakdown)) console.log(`  ${String(v.min).padStart(8)} ms min · ${String(v.median).padStart(8)} ms median   ${k}`);
  console.info = realInfo;

  // `interleaved` is defined after first use above? No — hoisted function
  // declaration below keeps the phase section working.
  function interleaved(variants: Record<string, () => unknown>): Record<string, ReturnType<typeof stats>> {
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
  }

  console.log('\n' + '─'.repeat(78));
  console.log('JSON (for the report):');
  console.log(JSON.stringify({
    dataset: { inMonth: IN_MONTH, history: HISTORY, employees: EMPLOYEES, overdue: OVERDUE, dueToday: DUE_TODAY, runs: RUNS, reps: REPS, month: MONTH, totalRows: rows.length },
    results, handlerCmp, phaseBreakdown,
  }, null, 1));
}

main().catch((e) => {
  rmSync(join(ROOT, 'src/app/api/follow-ups/__bench__'), { recursive: true, force: true });
  console.error(e);
  process.exit(1);
});
