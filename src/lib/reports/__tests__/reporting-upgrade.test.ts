// ══════════════════════════════════════════════════════════════
//  Strategic Reporting Upgrade — regression tests
//
//  Business-behavior pins for the upgrade's new contracts:
//    §REPORT-IDENTITY  — one resolved scope identity drives header/
//                        filename/title; filename safety; RFC 5987
//                        round-trip (Arabic survives).
//    §METRIC-DEFINITIONS — missing data is NEVER zero: the availability
//                        pass turns non-computable metrics into an
//                        explicit null + reason, everywhere.
//    §TECHNICAL-IDENTIFIERS — the `present` resolver never lets a
//                        boolean / raw id / version number reach a user.
//    §REPORT-ANALYTICS — attention items are evidence-linked (their
//                        recordIds ⊆ the rows), and corrective-action
//                        context is counts-only, absent when no action.
// ══════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  deriveReportScopeIdentity,
  reportFileName,
  reportSubjectLine,
  contentDispositionFor,
  fileNameFromDisposition,
} from '@/lib/reports/identity';
import {
  applyMetricAvailability,
  resolveCellDisplayValue,
  resolveMetricDefinition,
  METRIC_DEFINITIONS,
} from '@/lib/reports/metric-definitions';
import { buildFollowUpsAnalytics } from '@/lib/reports/runners/follow-ups';
import type { EmployeeOrgRef } from '@/lib/reports/employee-org';
import type { ResolvedReportRequest } from '@/lib/reports/scope';
import type { ReportRunnerResult } from '@/lib/reports/types';
import type { FollowUpReportRow } from '@/lib/reports/runners/follow-ups';

// ── fixtures ──

function ref(id: string, name: string, department: string | null, team: string | null, code: string | null = null): EmployeeOrgRef {
  return { id, name, code, department, team, orgNodeId: null, searchKey: `${name} ${code ?? ''}` };
}

function resolved(over: Partial<ResolvedReportRequest> = {}): ResolvedReportRequest {
  return {
    employeeScope: { mode: 'all' },
    department: null,
    team: null,
    search: null,
    period: { label: '2026-12', monthKeys: ['2026-12'] },
    filters: {},
    ...over,
  };
}

// ─────────────────────────────────────────────────────────────
//  §REPORT-IDENTITY
// ─────────────────────────────────────────────────────────────

describe('report identity — one resolved subject (Part 7)', () => {
  const orgRefs = [
    ref('e1', 'محمد أيمن', 'مبيعات', 'فريق AA', 'EMP-067'),
    ref('e2', 'سارة', 'مبيعات', 'فريق AA'),
    ref('e3', 'كريم', 'جودة', null),
  ];
  const population = new Set(['e1', 'e2', 'e3']);

  it('a single-employee scope resolves to the employee subject with org context', () => {
    const identity = deriveReportScopeIdentity(
      resolved({ employeeScope: { mode: 'single', employeeId: 'e1' } }),
      orgRefs,
      population,
    );
    assert.equal(identity.kind, 'employee');
    assert.equal(identity.single, true);
    assert.equal(identity.name, 'محمد أيمن');
    assert.equal(identity.code, 'EMP-067');
    assert.equal(identity.department, 'مبيعات');
    assert.equal(identity.team, 'فريق AA');
    assert.equal(identity.employeeCount, 1);
  });

  it('a department scope resolves to the department subject and counts its population', () => {
    const identity = deriveReportScopeIdentity(
      resolved({ department: 'مبيعات' }),
      orgRefs,
      population,
    );
    assert.equal(identity.kind, 'department');
    assert.equal(identity.name, 'مبيعات');
    assert.equal(identity.employeeCount, 2, 'only the department members count');
  });

  it('a multi-selection spanning one department keeps the department label', () => {
    const identity = deriveReportScopeIdentity(
      resolved({ employeeScope: { mode: 'multiple', employeeIds: ['e1', 'e2'] } }),
      orgRefs,
      population,
    );
    assert.equal(identity.kind, 'department');
    assert.equal(identity.employeeCount, 2);
  });

  it('a selection narrowed by the population drops excluded employees from the subject count', () => {
    // e2 was excluded by the lifecycle gate — the identity must NOT
    // count them (the rows were computed over e1 only).
    const identity = deriveReportScopeIdentity(
      resolved({ employeeScope: { mode: 'multiple', employeeIds: ['e1', 'e2'] } }),
      orgRefs,
      new Set(['e1']),
    );
    assert.equal(identity.employeeCount, 1);
  });

  it('an unscoped run resolves to the company subject', () => {
    const identity = deriveReportScopeIdentity(resolved(), orgRefs, population);
    assert.equal(identity.kind, 'company');
    assert.equal(identity.single, false);
    assert.equal(identity.employeeCount, 3);
  });

  it('the subject line for an employee is "name — code"', () => {
    const line = reportSubjectLine({
      kind: 'employee', single: true, name: 'محمد أيمن', code: 'EMP-067',
      department: null, team: null,
    });
    assert.equal(line, 'محمد أيمن — EMP-067');
  });
});

describe('report filename — descriptive, safe, Arabic-preserving (Part 7.1)', () => {
  const identity = {
    kind: 'employee' as const, single: true, name: 'محمد أيمن', code: 'EMP-067',
    department: 'مبيعات', team: null,
  };

  it('composes "report - subject - period" with Arabic preserved', () => {
    const name = reportFileName('تقرير خصومات الجودة', identity, '01-30 ديسمبر 2026');
    assert.equal(name, 'تقرير خصومات الجودة - محمد أيمن — EMP-067 - 01-30 ديسمبر 2026.xlsx');
  });

  it('strips filesystem-unsafe characters and empty segments never leave a dangling dash', () => {
    const name = reportFileName('تقرير: خطير?', { kind: 'company', single: false, name: null, employeeCount: 0 }, '2026-12');
    assert.ok(!/[?:]/.test(name), 'unsafe chars stripped');
    assert.ok(!name.includes(' -  - '), 'no dangling segment');
    assert.ok(name.endsWith('.xlsx'));
  });

  it('the Content-Disposition round-trips the Arabic name through RFC 5987', () => {
    const name = reportFileName('تقرير المتابعات', identity, '2026-12');
    const disposition = contentDispositionFor(name);
    assert.ok(disposition.startsWith('attachment;'), 'attachment disposition');
    assert.ok(/filename\*=UTF-8''/.test(disposition), 'RFC 5987 parameter present');
    assert.equal(fileNameFromDisposition(disposition), name, 'client extraction restores the Arabic name');
  });

  it('extraction falls back to the plain filename when RFC 5987 is absent', () => {
    assert.equal(fileNameFromDisposition('attachment; filename="report_123.xlsx"'), 'report_123.xlsx');
    assert.equal(fileNameFromDisposition(null), null);
  });
});

// ─────────────────────────────────────────────────────────────
//  §METRIC-DEFINITIONS — missing ≠ zero
// ─────────────────────────────────────────────────────────────

describe('metric availability — missing data is never zero (Part 3.3)', () => {
  it('a declared availability entry turns the metric into an explicit null', () => {
    const { summary, metricAvailability } = applyMetricAvailability(
      { avgResolutionDays: 0 },
      { avgResolutionDays: 'NOT_MEASURABLE' },
    );
    assert.equal(summary.avgResolutionDays, null);
    assert.equal(metricAvailability.avgResolutionDays, 'NOT_MEASURABLE');
  });

  it('a real calculated zero survives as zero (0% measured is a fact, not missing)', () => {
    const { summary, metricAvailability } = applyMetricAvailability(
      { completionRate: 0 },
      { completionRate: 'AVAILABLE' },
    );
    assert.equal(summary.completionRate, 0);
    assert.equal(metricAvailability.completionRate, undefined);
  });

  it('a non-finite runner value degrades to NOT_MEASURABLE, never NaN on the wire', () => {
    const { summary, metricAvailability } = applyMetricAvailability({ avgResolutionDays: Number.NaN }, undefined);
    assert.equal(summary.avgResolutionDays, null);
    assert.equal(metricAvailability.avgResolutionDays, 'NOT_MEASURABLE');
  });

  it('every metric id the runner emits resolves to ONE central authoritative definition', () => {
    for (const metricId of ['totalCount', 'openCount', 'closedCount', 'overdueCount', 'completionRate', 'avgResolutionDays', 'measurableResolutions']) {
      const def = METRIC_DEFINITIONS[metricId];
      assert.ok(def, `${metricId} has a central definition`);
      assert.ok(def.definition.length > 20, `${metricId} has a real business definition`);
      assert.ok(def.calculation.length > 10, `${metricId} documents its calculation source`);
    }
  });

  it('the central definition overrides the report-spec label (one vocabulary)', () => {
    const resolvedDef = resolveMetricDefinition(
      { metricId: 'avgResolutionDays', label: 'تسمية محلية مخالفة', origin: 'canonical' },
    );
    assert.notEqual(resolvedDef.label, 'تسمية محلية مخالفة');
    assert.equal(resolvedDef.kind, 'duration');
  });
});

describe('technical identifiers — the `present` resolver (Part 6)', () => {
  it('booleans never print as true/false', () => {
    assert.equal(resolveCellDisplayValue(true, 'boolean'), 'نعم');
    assert.equal(resolveCellDisplayValue(false, 'boolean'), 'لا');
    assert.equal(resolveCellDisplayValue(true, 'boolean', 'en'), 'Yes');
  });

  it('an internal record reference never prints as a database id', () => {
    assert.equal(resolveCellDisplayValue('capa_8f3a91', 'link-ref'), 'مرتبطة');
    assert.equal(resolveCellDisplayValue(null, 'link-ref'), null, 'absent stays absent');
  });

  it('a scheme version prints as a business label', () => {
    assert.equal(resolveCellDisplayValue(3, 'scheme-version'), 'v3');
  });

  it('columns without a hint pass the value through untouched (additive)', () => {
    assert.equal(resolveCellDisplayValue('نص عادي', undefined), 'نص عادي');
  });
});

// ─────────────────────────────────────────────────────────────
//  §REPORT-ANALYTICS — evidence-linked attention + corrective context
// ─────────────────────────────────────────────────────────────

function fuRow(over: Partial<FollowUpReportRow> & { id: string; employeeId: string }): FollowUpReportRow {
  return {
    employeeName: over.employeeId,
    department: null,
    team: null,
    date: '2026-12-05',
    typeKey: 'quality',
    type: 'جودة',
    subject: 'موضوع',
    description: 'وصف',
    observations: '',
    positiveNotes: '',
    negativeNotes: '',
    priorityKey: 'medium',
    priority: 'متوسطة',
    statusKey: 'open',
    statusLabel: 'مفتوحة',
    resolutionMs: null,
    resolutionDays: null,
    resolutionLabel: 'لم تُحل',
    correctiveAction: '',
    rootCause: '',
    outcome: 'قيد المعالجة',
    evidenceItems: [],
    hasEvidence: false,
    evidence: null,
    riskScore: 0,
    riskLevel: 'منخفض',
    ...over,
  } as FollowUpReportRow;
}

describe('management attention — deterministic and evidence-linked (Part 10.4)', () => {
  it('every attention item cites only record ids that exist in the report rows', () => {
    const rows = [fuRow({ id: 'r1', employeeId: 'e1' }), fuRow({ id: 'r2', employeeId: 'e2', priorityKey: 'critical' })];
    const analytics = buildFollowUpsAnalytics(rows, [], resolved());
    const allIds = new Set(rows.map((r) => r.id));
    for (const item of analytics.managementAttention) {
      assert.ok(item.recordIds.length > 0, `${item.title} is evidence-linked`);
      for (const id of item.recordIds) {
        assert.ok(allIds.has(id), `${item.title} cites a real record id`);
      }
    }
  });

  it('a critical open record surfaces under high-priority attention', () => {
    const rows = [fuRow({ id: 'r1', employeeId: 'e1', priorityKey: 'critical' })];
    const analytics = buildFollowUpsAnalytics(rows, [], resolved());
    const item = analytics.managementAttention.find((a) => a.title === 'أولويات عالية مفتوحة');
    assert.ok(item, 'high-priority item present');
    assert.equal(item!.severity, 'critical');
    assert.deepEqual(item!.recordIds, ['r1']);
  });

  it('an empty scope produces no attention items (no invented findings)', () => {
    const analytics = buildFollowUpsAnalytics([], [], resolved());
    assert.deepEqual(analytics.managementAttention, []);
    assert.equal(analytics.correctiveActions, null);
  });

  it('corrective-action context is counts-only and states the no-causation rule', () => {
    const rows = [
      fuRow({ id: 'r1', employeeId: 'e1', correctiveAction: 'تم تدريب الموظف', statusKey: 'resolved' }),
      fuRow({ id: 'r2', employeeId: 'e2', correctiveAction: '' }),
    ];
    const analytics = buildFollowUpsAnalytics(rows, [], resolved());
    assert.ok(analytics.correctiveActions);
    assert.equal(analytics.correctiveActions!.recordsWithAction, 1);
    assert.equal(analytics.correctiveActions!.resolvedWithAction, 1);
    assert.equal(analytics.correctiveActions!.openWithAction, 0);
    assert.equal(analytics.correctiveActions!.recordsWithoutAction, 1);
    assert.ok(analytics.correctiveActions!.note.includes('لا تدعي'));
  });
});

// ─────────────────────────────────────────────────────────────
//  Runner-result contract sanity
// ─────────────────────────────────────────────────────────────

describe('runner result — availability rides the result (Part 3.3)', () => {
  it('a runner result may carry metricAvailability beside the summary', () => {
    const result: Partial<ReportRunnerResult> = {
      summary: { totalCount: 0 },
      metricAvailability: { avgResolutionDays: 'NOT_MEASURABLE' },
    };
    const { summary, metricAvailability } = applyMetricAvailability(result.summary!, result.metricAvailability);
    assert.equal(summary.totalCount, 0);
    assert.equal(summary.avgResolutionDays, null);
    assert.equal(metricAvailability.avgResolutionDays, 'NOT_MEASURABLE');
  });
});
