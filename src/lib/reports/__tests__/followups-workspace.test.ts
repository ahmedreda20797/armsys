// ══════════════════════════════════════════════════════════════
//  Reports UX redesign — the three reported problems, regression-pinned
//
//  A. DETAILED vs AGGREGATED data contract (runner-level, real rows):
//       • detailed = ONE row per follow-up RECORD (no grouping)
//       • aggregated = ONE row per EMPLOYEE; counts reconcile with the
//         detailed rows; per-employee attribution is exact
//       • filters produce consistent totals across both modes
//  B. PRINT models per mode are genuinely different documents (and the
//       four removed operational fields never appear in any of them).
//  C. Workspace static contracts: workspace-sized dialog, dedicated
//       scroll region (no horizontal scrolling in the record cards),
//       print closes the dialog BEFORE opening the preview, per-mode
//       Excel through the run route, persisted mode.
// ══════════════════════════════════════════════════════════════

import '../../__tests__/m01-test-support';
import { setTable } from '../../__tests__/m01-test-support';
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveReportRequest } from '@/lib/reports/scope';
import { FOLLOW_UPS_REPORT, FOLLOW_UPS_EMPLOYEE_REPORT } from '@/lib/reports/registry';
import {
  runFollowUpsReport,
  runFollowUpsEmployeeReport,
  type FollowUpReportRow,
} from '@/lib/reports/runners/follow-ups';
import { buildPrintModelForMode } from '@/components/shared/reports/FollowUpsReportWorkspace';
import type { FollowUp } from '@/types';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..');
const src = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

// ── Dataset: 3 employees × multiple records, 2 departments, several
//    categories, resolved + unresolved mix (closedAt server-stamped). ──
function fu(id: string, over: Partial<FollowUp>): FollowUp {
  return {
    id, employeeId: 'e1', date: '2026-09-05', followUpType: 'quality',
    subject: 'موضوع', detailedDescription: 'وصف المشكلة الكامل للسجل',
    positiveNotes: '', negativeNotes: 'ملاحظة سلبية مسجلة',
    status: 'open', priorityLevel: 'medium', department: 'الجودة',
    nextFollowUpDate: null, followUpRequired: true,
    createdAt: '2026-09-01T08:00:00.000Z', updatedAt: '2026-09-02T08:00:00.000Z',
    ...over,
  } as FollowUp;
}

const RECORDS: FollowUp[] = [
  // e1 — 3 records (2 resolved with real stamps, 1 open)
  fu('r1', { employeeId: 'e1', status: 'resolved', closedAt: '2026-09-03T08:00:00.000Z', followUpType: 'quality' }),
  fu('r2', { employeeId: 'e1', status: 'resolved', closedAt: '2026-09-06T08:00:00.000Z', followUpType: 'behavior' }),
  fu('r3', { employeeId: 'e1', status: 'open', followUpType: 'quality' }),
  // e2 — 2 records (1 unresolved-legacy, 1 resolved)
  fu('r4', { employeeId: 'e2', department: 'المبيعات', status: 'open', followUpType: 'attendance' }),
  fu('r5', { employeeId: 'e2', department: 'المبيعات', status: 'closed', closedAt: '2026-09-09T08:00:00.000Z', followUpType: 'attendance' }),
  // e3 — 1 record
  fu('r6', { employeeId: 'e3', status: 'resolved', closedAt: '2026-09-04T08:00:00.000Z', followUpType: 'productivity' }),
];

let flat: { rows: FollowUpReportRow[]; analytics: Record<string, unknown> };
let aggregated: { rows: Array<Record<string, unknown>> };

function resolvedFor(overrides: Record<string, unknown> = {}) {
  const request = { reportId: 'follow-ups', monthKey: '2026-09', ...overrides };
  const resolution = resolveReportRequest(FOLLOW_UPS_REPORT.definition, request as never, new Date('2026-09-14T12:00:00Z'));
  assert.ok(resolution.ok, 'request must resolve');
  return resolution.value;
}

before(async () => {
  // The orchestrators read the (stubbed) store — seed the dataset + the
  // org tree the scope/label layer expects (orgNodeId null = org-free,
  // visible to the admin's 'all' fast path).
  setTable('followUps', RECORDS as unknown as Record<string, unknown>[]);
  setTable('employees', [
    { id: 'e1', code: '101', name: 'أحمد', department: 'الجودة', orgNodeId: null },
    { id: 'e2', code: '102', name: 'سعيد', department: 'المبيعات', orgNodeId: null },
    { id: 'e3', code: '103', name: 'ليلى', department: 'الجودة', orgNodeId: null },
  ]);
  setTable('orgNodes', []);
  const flatResult = await runFollowUpsReport(resolvedFor({}));
  flat = { rows: flatResult.rows, analytics: flatResult.analytics! };
  const employeeResult = await runFollowUpsEmployeeReport(resolvedFor({}));
  aggregated = { rows: employeeResult.rows as unknown as Array<Record<string, unknown>> };
});

// ══════════════════════════════════════════════════════════════
//  A. DETAILED vs AGGREGATED — the data contract
// ══════════════════════════════════════════════════════════════

describe('A — detailed mode is genuinely RECORD-level', () => {
  it('ONE row per follow-up record — every record keeps its identity', () => {
    assert.equal(flat.rows.length, RECORDS.length, 'no grouping collapses records');
    assert.deepEqual(flat.rows.map((r) => r.id).sort(), ['r1', 'r2', 'r3', 'r4', 'r5', 'r6']);
    // Each row carries the actual incident detail (not employee aggregates).
    for (const row of flat.rows) {
      assert.equal(typeof row.subject, 'string');
      assert.equal(row.description, 'وصف المشكلة الكامل للسجل', 'the recorded problem description travels');
      assert.ok('observations' in row, 'recorded observations travel');
      assert.ok('resolutionLabel' in row && 'resolutionDays' in row, 'resolution info travels');
      assert.ok(typeof row.riskScore === 'number', 'risk context travels');
    }
  });

  it('resolved records measure closedAt − createdAt; unresolved show the non-applicable value', () => {
    const r1 = flat.rows.find((r) => r.id === 'r1');
    const r3 = flat.rows.find((r) => r.id === 'r3');
    assert.equal(r1?.resolutionDays, 2, 'r1: 09-01 → 09-03 = 2 days');
    assert.equal(r1?.resolutionLabel, 'يومان');
    assert.equal(r3?.resolutionDays, null, 'open record is NOT measurable');
    assert.equal(r3?.resolutionLabel, 'لم تُحل');
  });
});

describe('A — aggregated mode is genuinely EMPLOYEE-level', () => {
  it('ONE row per employee; counts reconcile exactly with the detailed rows', () => {
    assert.equal(aggregated.rows.length, 3, '3 employees, not 6 records');
    const countSum = aggregated.rows.reduce((s, r) => s + (r.followUpCount as number), 0);
    assert.equal(countSum, RECORDS.length, 'employee counts sum to the record total');
    const e1 = aggregated.rows.find((r) => r.employeeId === 'e1');
    assert.equal(e1?.followUpCount, 3);
    assert.equal(e1?.measurableResolutions, 2);
    assert.equal(e1?.avgResolutionDays, 3.5, 'e1: (2d + 5d) / 2');
    assert.ok((e1?.mainCategories as string).includes('جودة'), 'main categories surface');
  });

  it('each employee row reflects ONLY that employee’s records (exact attribution)', () => {
    const e2 = aggregated.rows.find((r) => r.employeeId === 'e2');
    assert.equal(e2?.followUpCount, 2);
    assert.equal(e2?.measurableResolutions, 1, 'only r5 carries a stamp');
    const e3 = aggregated.rows.find((r) => r.employeeId === 'e3');
    assert.equal(e3?.followUpCount, 1);
  });

  it('filters produce CONSISTENT totals across both modes', async () => {
    const deptResolved = resolvedFor({ department: 'المبيعات' });
    const flatDept = await runFollowUpsReport(deptResolved);
    const aggDept = await runFollowUpsEmployeeReport(deptResolved);
    assert.equal(flatDept.rows.length, 2, 'detailed: the 2 مبيعات records');
    const aggSum = (aggDept.rows as unknown as Array<{ followUpCount: number }>).reduce((s, r) => s + r.followUpCount, 0);
    assert.equal(aggSum, 2, 'aggregated: employee counts sum to the same 2');
    assert.equal(aggDept.rows.length, 1, 'only e2 belongs to المبيعات');

    const typeResolved = resolvedFor({ filters: { type: 'quality' } });
    const flatType = await runFollowUpsReport(typeResolved);
    const aggType = await runFollowUpsEmployeeReport(typeResolved);
    assert.equal(flatType.rows.length, 2);
    const typeSum = (aggType.rows as unknown as Array<{ followUpCount: number }>).reduce((s, r) => s + r.followUpCount, 0);
    assert.equal(typeSum, 2, 'type filter reconciles across modes too');
  });
});

// ══════════════════════════════════════════════════════════════
//  B. PRINT models — three DIFFERENT documents; removed fields gone
// ══════════════════════════════════════════════════════════════

describe('B — per-mode print documents are genuinely different', () => {
  const definition = FOLLOW_UPS_REPORT.definition;
  const employeeDefinition = FOLLOW_UPS_EMPLOYEE_REPORT.definition;
  type Row = Record<string, unknown>;
  type Model = { stats?: Array<{ label: string }>; sections: Array<{ heading?: string; table?: { columns: string[]; rows: unknown[][] }; paragraphs?: string[] }> };

  // Built INSIDE each test — the dataset is seeded in `before`.
  const responses = () => ({
    flatResponse: {
      meta: { period: '2026-09', generatedAt: '2026-09-14T12:00:00.000Z' },
      rows: flat.rows as unknown as Row[],
      analytics: flat.analytics,
    },
    employeeResponse: {
      meta: { period: '2026-09', generatedAt: '2026-09-14T12:00:00.000Z' },
      rows: aggregated.rows,
      analytics: flat.analytics,
    },
    monitoringResponse: {
      meta: { period: '2026-09', generatedAt: '2026-09-14T12:00:00.000Z' },
      rows: [{ actorName: 'أحمد', role: 'creator', recordsCreated: 6, distinctEmployees: 3, activeRecords: 2, closedRecords: 3, closureRate: 50, avgClosureDays: 2.5, overdueRecords: 0 }] as Row[],
      analytics: {
        metricsBasis: 'مؤشرات نشاط الرصد — حجم السجلات ليس مؤشر جودة.',
        totals: { records: 6, active: 2, closed: 3, overdue: 0, dueToday: 0, completionRate: 50 },
        byDay: [], byMonth: [{ key: '2026-09', count: 6 }], byCategory: [], byStatus: [], byPriority: [],
        recurring: [], coverage: { monitoredEmployees: 3, totalEmployees: 3, coveragePercent: 100 },
        byCreator: [], byResponsible: [],
      } as Record<string, unknown>,
    },
  });

  const buildModels = () => {
    const { flatResponse, employeeResponse, monitoringResponse } = responses();
    const detailedModel = buildPrintModelForMode('flat', {
      definition: definition as never, response: flatResponse, analytics: flat.analytics, locale: 'ar',
    }) as Model;
    const employeeModel = buildPrintModelForMode('employee', {
      definition: employeeDefinition as never,
      response: employeeResponse,
      analytics: flat.analytics,
      locale: 'ar',
    }) as Model;
    const monitoringModel = buildPrintModelForMode('monitoring', {
      definition: definition as never,
      response: monitoringResponse,
      analytics: monitoringResponse.analytics,
      locale: 'ar',
    }) as Model;
    return { detailedModel, employeeModel, monitoringModel };
  };

  type PrintModel = { stats?: Array<{ label: string }>; sections: Array<{ heading?: string; table?: { columns: string[]; rows: unknown[][] }; paragraphs?: string[] }> };
  function headings(model: PrintModel): string[] {
    return model.sections.map((s) => s.heading ?? '');
  }
  function serialized(model: PrintModel): string {
    return JSON.stringify(model);
  }

  it('detailed print = individual records (records table + per-record description blocks)', () => {
    const { detailedModel, employeeModel, monitoringModel } = buildModels();
    assert.ok(headings(detailedModel).includes('السجلات المسجلة (سجل لكل متابعة)'));
    const recordsSection = detailedModel.sections.find((s) => s.heading === 'السجلات المسجلة (سجل لكل متابعة)');
    assert.equal(recordsSection?.table?.rows.length, 6, 'one printed row per record');
    assert.ok(headings(detailedModel).includes('الوصف والملاحظات لكل سجل'), 'full descriptions print as blocks');
    // NO employee-aggregate table in the detailed document.
    assert.ok(!headings(detailedModel).includes('ملخصات الموظفين (موظف لكل سطر)'));
  });

  it('aggregated print = employee summaries + analytics (NO per-record blocks)', () => {
    const { detailedModel, employeeModel, monitoringModel } = buildModels();
    assert.ok(headings(employeeModel).includes('ملخصات الموظفين (موظف لكل سطر)'));
    const summarySection = employeeModel.sections.find((s) => s.heading === 'ملخصات الموظفين (موظف لكل سطر)');
    assert.equal(summarySection?.table?.rows.length, 3, 'one printed row per employee');
    assert.ok(headings(employeeModel).includes('باريتو فئات المشكلات'));
    assert.ok(headings(employeeModel).includes('رؤى إدارية'));
    assert.ok(!headings(employeeModel).includes('السجلات المسجلة (سجل لكل متابعة)'), 'no record-level table');
    assert.ok(!headings(employeeModel).includes('الوصف والملاحظات لكل سجل'));
  });

  it('monitoring print = monitoring-process analysis (workload + basis + coverage)', () => {
    const { detailedModel, employeeModel, monitoringModel } = buildModels();
    assert.ok(headings(monitoringModel).includes('أساس التعريفات'));
    assert.ok(headings(monitoringModel).includes('نشاط فريق الرصد'));
    const workload = monitoringModel.sections.find((s) => s.heading === 'نشاط فريق الرصد');
    assert.equal(workload?.table?.rows.length, 1);
    // NO employee problem-performance sections in the monitoring document.
    assert.ok(!headings(monitoringModel).includes('باريتو فئات المشكلات'));
    assert.ok(!headings(monitoringModel).includes('رؤى إدارية'));
    // The basis travels verbatim.
    const basis = monitoringModel.sections.find((s) => s.heading === 'أساس التعريفات');
    assert.match(basis?.paragraphs?.[0] ?? '', /حجم السجلات ليس مؤشر جودة/);
  });

  it('the three documents are pairwise different (not one dataset with new headings)', () => {
    const { detailedModel, employeeModel, monitoringModel } = buildModels();
    assert.notEqual(serialized(detailedModel), serialized(employeeModel));
    assert.notEqual(serialized(detailedModel), serialized(monitoringModel));
    assert.notEqual(serialized(employeeModel), serialized(monitoringModel));
    // Section COUNTS differ structurally too.
    assert.notEqual(detailedModel.sections.length, employeeModel.sections.length);
  });

  it('the four REMOVED operational fields never appear in ANY print model', () => {
    const { detailedModel, employeeModel, monitoringModel } = buildModels();
    for (const model of [detailedModel, employeeModel, monitoringModel]) {
      const text = serialized(model);
      for (const banned of ['الموعد التالي', 'أيام التأخير', 'المسؤول']) {
        assert.ok(!text.includes(banned), `${banned} must not print`);
      }
      // No status COLUMN (the Arabic status labels) in any table header.
      for (const section of model.sections) {
        if (section.table) {
          assert.ok(!section.table.columns.includes('الحالة'), 'status column removed');
          assert.ok(!section.table.columns.includes('أيام التأخير'));
          assert.ok(!section.table.columns.includes('المسؤول'));
          assert.ok(!section.table.columns.includes('الموعد التالي'));
        }
      }
    }
    // 'مدة الحل' REMAINS permitted in the detailed document.
    const recordsSection = detailedModel.sections.find((s) => s.heading === 'السجلات المسجلة (سجل لكل متابعة)');
    assert.ok(recordsSection?.table?.columns.includes('مدة الحل'));
  });
});

// ══════════════════════════════════════════════════════════════
//  C. WORKSPACE static contracts
// ══════════════════════════════════════════════════════════════

describe('C — workspace layout, print lifecycle, excel (static contracts)', () => {
  const workspace = src('src/components/shared/reports/FollowUpsReportWorkspace.tsx');
  const page = src('src/components/pages/FollowUpsPage.tsx');

  it('the dialog is a WORKSPACE: 96vw × 94vh via INLINE STYLES (immune to class-merge/purge drops)', () => {
    assert.match(workspace, /width: '96vw',/);
    assert.match(workspace, /maxWidth: '1920px',/);
    assert.match(workspace, /height: '94vh',/);
    assert.match(workspace, /maxHeight: 'min\(94vh, 1200px\)',/);
    assert.match(workspace, /flex flex-col gap-0 p-0 overflow-hidden/, 'flex column, never self-scrolls');
    // Small screens: fully fluid via the scoped media query.
    assert.match(workspace, /@media \(max-width: 640px\)/);
    assert.match(workspace, /width: 100vw !important;/);
    assert.match(workspace, /height: 100dvh !important;/);
  });

  it('ONE dedicated scroll region below the fixed header (min-h-0 so content cannot stretch it)', () => {
    assert.match(workspace, /className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4" data-report-scroll=""/);
    const headerIdx = workspace.indexOf('DialogHeader');
    const scrollIdx = workspace.indexOf('data-report-scroll');
    assert.ok(headerIdx > 0 && scrollIdx > headerIdx, 'header precedes the scroll region');
    // The scroll region is the ONLY overflow-y surface in the workspace.
    assert.equal((workspace.match(/overflow-y-auto/g) ?? []).length, 1);
  });

  it('no horizontal scrolling in the detailed record cards', () => {
    const section = workspace.slice(
      workspace.indexOf('function FollowUpRecordCard'),
      workspace.indexOf('function EmployeeRecordsExpansion'),
    );
    assert.doesNotMatch(section, /overflow-x-auto/, 'record cards never scroll sideways');
    assert.match(section, /whitespace-pre-line/, 'long descriptions wrap');
    const detailedSection = workspace.slice(
      workspace.indexOf('function DetailedRecordsSection'),
      workspace.indexOf('function EmployeeRecordsExpansion'),
    );
    assert.doesNotMatch(detailedSection, /overflow-x-auto/, 'the list itself never scrolls sideways either');
  });

  it('PRINT LIFECYCLE — the dialog closes BEFORE the print preview opens', () => {
    const handler = workspace.slice(workspace.indexOf('const handlePrint'), workspace.indexOf('const loadingDef'));
    const closeIdx = handler.indexOf('onClose()');
    const openIdx = handler.indexOf('openPrintReport(');
    assert.ok(closeIdx > 0 && openIdx > closeIdx, 'onClose() precedes openPrintReport');
    assert.match(handler, /if \(!model\) return;/, 'no print without a built model');
  });

  it('the print model is built from the CURRENT mode response (mode-correct documents)', () => {
    assert.match(workspace, /buildPrintModelForMode\(mode, \{/);
    assert.match(workspace, /const model = buildPrintModelForMode/);
  });

  it('EXCEL — per-mode export through the run route (mode-correct dataset)', () => {
    const handler = workspace.slice(workspace.indexOf('const handleExport'), workspace.indexOf('  };', workspace.indexOf('const handleExport')));
    assert.match(handler, /\/api\/reports\/run/);
    assert.match(handler, /\.\.\.activeRequest, format: 'excel'/, 'the export carries the ACTIVE mode request');
    // Permission gate: the Excel button only renders for canExport viewers.
    const actions = workspace.slice(workspace.indexOf('canExport &&'), workspace.indexOf('canExport &&') + 200);
    assert.match(actions, /handleExport/, 'the export button is gated by canExport');
    assert.match(workspace, /const canExport = !!activeDefinition/);
  });

  it('the report MODE persists per user (reopening after print restores it)', () => {
    assert.match(workspace, /slot: 'reportMode'/);
    assert.match(workspace, /validate: \(raw\) => \(raw === 'flat' \|\| raw === 'employee' \|\| raw === 'monitoring' \? raw : null\)/);
  });

  it('employee expansion fetches THAT employee’s records server-side (no client full-table)', () => {
    const expansion = workspace.slice(
      workspace.indexOf('function EmployeeRecordsExpansion'),
      workspace.indexOf('function EmployeeComparisonSection'),
    );
    assert.match(expansion, /useReportRun<FollowUpReportRow>\('follow-ups', request as never, !!request\)/);
    assert.match(expansion, /\.\.\.baseRequest, employeeId/);
  });

  it('the page mounts the workspace INSTEAD of three generic ReportViews', () => {
    assert.match(page, /<FollowUpsReportWorkspace onClose=\{\(\) => setReportOpen\(false\)\} \/>/);
    assert.doesNotMatch(page, /<ReportView/);
    assert.doesNotMatch(page, /renderAnalytics=/);
    // Filters + mode persist; the page keeps only the open state.
    assert.match(page, /const \[reportOpen, setReportOpen\] = useState\(false\);/);
    assert.doesNotMatch(page, /const \[reportMode, setReportMode\]/);
  });

  it('ReportView remains untouched for the OTHER report pages (generic infrastructure)', () => {
    const view = src('src/components/shared/reports/ReportView.tsx');
    assert.match(view, /export function ReportView/);
  });
});
