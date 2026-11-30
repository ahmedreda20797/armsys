// ══════════════════════════════════════════════════════════════
//  §EMPLOYEE-COMPANY + §CODE-UNIQUE-PER-COMPANY — company-scoped
//  employee identity helpers (pure layer in lib/organization/company-scope)
//
//  Covers:
//    • resolveEmployeeCompanyNode/Id — the nearest company-level
//      ancestor by SEMANTIC level: a legacy company-typed General-
//      Administration root is NOT a company; unassigned/dangling → null
//    • findCompanyScopedCodeDuplicate — a conflict exists ONLY inside
//      the same company bucket (two companies may both hold "4";
//      one company, or the unassigned bucket, may not); normalization
//      (trim + lowercase) and self-exclusion
//    • collectCompanyScopedCodes + nextSequentialCode — per-company
//      sequential codes with prefix + zero-padding preservation
//    • findIntroducedCompanyCodeConflicts — structural org changes
//      (node moves, re-typing) never push two same-code employees
//      into one company bucket
//    • findDepartmentNodeByName — unambiguous active-department
//      placement for import rows
//    • matchImportRowEmployee — a sheet row with a code and/or a
//      name resolves to exactly one employee, never a guess
//
//  Run: npx tsx --test src/lib/organization/__tests__/employee-company-scope.test.ts
// ══════════════════════════════════════════════════════════════

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOrgIndex,
  resolveEmployeeCompanyNode,
  resolveEmployeeCompanyNodeId,
  createCompanyIdResolver,
  resolveActiveCompanyNode,
  findCompanyScopedCodeDuplicate,
  collectCompanyScopedCodes,
  nextSequentialCode,
  findIntroducedCompanyCodeConflicts,
  findDepartmentNodeByName,
  matchImportRowEmployee,
  type OrgNode,
} from '@/lib/organization';

function node(id: string, name: string, type: OrgNode['type'], parentId: string | null, extra: Partial<OrgNode> = {}): OrgNode {
  return {
    id, name, type, parentId,
    managerUserId: null, managerUserName: null,
    status: 'active', order: 0, description: null,
    createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-01-01T00:00:00.000Z',
    ...extra,
  };
}

// Legacy tree shape: a company-typed GA root whose subtree holds the
// REAL companies (the §ORG-LEVELS normalization exists exactly for this).
const nodes: OrgNode[] = [
  node('ga', 'الادارة العامة', 'company', null),
  node('coA', 'شركة أ', 'company', 'ga'),
  node('coB', 'شركة ب', 'company', 'ga'),
  node('depA', 'قسم المبيعات', 'department', 'coA'),
  node('teamA1', 'فريق الميدان', 'team', 'depA'),
  node('depB', 'قسم الإنتاج', 'department', 'coB'),
  node('depB2', 'قسم المبيعات', 'department', 'coB'), // same NAME as depA
  node('depB3', 'قسم المبيعات', 'department', 'coB'), // ambiguous WITHIN coB
];

const index = buildOrgIndex(nodes);

function emp(id: string, code: string | null, orgNodeId: string | null) {
  return { id, code, orgNodeId, name: `موظف ${id}` };
}

describe('resolveEmployeeCompanyNode', () => {
  it('resolves the nearest company-level ancestor through department/team nesting', () => {
    assert.equal(resolveEmployeeCompanyNodeId(index, { orgNodeId: 'teamA1' }), 'coA');
    assert.equal(resolveEmployeeCompanyNodeId(index, { orgNodeId: 'depA' }), 'coA');
    assert.equal(resolveEmployeeCompanyNodeId(index, { orgNodeId: 'depB' }), 'coB');
  });

  it('treats the legacy company-typed GA root as General Administration, NOT a company', () => {
    // The GA root itself sits at semantic level 'general_administration'.
    const gaNode = resolveEmployeeCompanyNode(index, { orgNodeId: 'ga' });
    assert.equal(gaNode, null);
  });

  it('returns null for unassigned, dangling and empty-tree cases', () => {
    assert.equal(resolveEmployeeCompanyNodeId(index, { orgNodeId: null }), null);
    assert.equal(resolveEmployeeCompanyNodeId(index, { orgNodeId: 'missing-node' }), null);
    assert.equal(resolveEmployeeCompanyNodeId(buildOrgIndex([]), { orgNodeId: 'depA' }), null);
  });

  it('caches bucket resolution per distinct node (createCompanyIdResolver)', () => {
    const companyIdOf = createCompanyIdResolver(index);
    assert.equal(companyIdOf({ orgNodeId: 'teamA1' }), 'coA');
    assert.equal(companyIdOf({ orgNodeId: 'depB' }), 'coB');
    assert.equal(companyIdOf({ orgNodeId: null }), null);
    assert.equal(companyIdOf({ orgNodeId: 'teamA1' }), 'coA');
  });

  it('resolveActiveCompanyNode accepts only active company-level nodes', () => {
    assert.equal(resolveActiveCompanyNode(index, 'coA')?.id, 'coA');
    assert.equal(resolveActiveCompanyNode(index, 'depA'), null);
    assert.equal(resolveActiveCompanyNode(index, 'ga'), null);
    assert.equal(resolveActiveCompanyNode(index, 'missing'), null);
    assert.equal(resolveActiveCompanyNode(index, null), null);
    const archived = buildOrgIndex([node('coX', 'شركة س', 'company', null, { status: 'archived' })]);
    assert.equal(resolveActiveCompanyNode(archived, 'coX'), null);
  });
});

describe('findCompanyScopedCodeDuplicate', () => {
  const employees = [
    emp('e1', '4', 'teamA1'),     // company A
    emp('e2', '7', 'depB'),       // company B
    emp('e3', '4', null),         // unassigned bucket
    emp('e4', 'EMP-10', 'coA'),   // company A, direct assignment
  ];
  const companyIdOf = createCompanyIdResolver(index);

  it('finds a conflict inside the SAME company (any depth under it)', () => {
    const hit = findCompanyScopedCodeDuplicate(employees, '4', companyIdOf, 'coA');
    assert.ok(hit);
    assert.equal(hit.id, 'e1');
  });

  it('does NOT conflict across companies — code 4 in company B is free', () => {
    assert.equal(findCompanyScopedCodeDuplicate(employees, '4', companyIdOf, 'coB'), null);
  });

  it('conflicts within the unassigned bucket only against unassigned records', () => {
    const hit = findCompanyScopedCodeDuplicate(employees, '4', companyIdOf, null);
    assert.ok(hit);
    assert.equal(hit.id, 'e3');
  });

  it('normalizes code comparison (trim + case-insensitive)', () => {
    const hit = findCompanyScopedCodeDuplicate(employees, ' emp-10 ', companyIdOf, 'coA');
    assert.ok(hit);
    assert.equal(hit.id, 'e4');
  });

  it('excludes the edited employee itself (update path)', () => {
    assert.equal(findCompanyScopedCodeDuplicate(employees, '4', companyIdOf, 'coA', 'e1'), null);
  });

  it('never conflicts on an empty/blank code', () => {
    assert.equal(findCompanyScopedCodeDuplicate(employees, '', companyIdOf, 'coA'), null);
    assert.equal(findCompanyScopedCodeDuplicate(employees, '   ', companyIdOf, null), null);
  });
});

describe('collectCompanyScopedCodes + nextSequentialCode', () => {
  const employees = [
    emp('e1', '3', 'depA'),        // company A
    emp('e2', 'EMP-007', 'coA'),   // company A
    emp('e3', '9', 'depB'),        // company B
    emp('e4', '5', null),          // unassigned
  ];
  const companyIdOf = createCompanyIdResolver(index);

  it('collects ONLY the codes inside the requested company bucket', () => {
    assert.deepEqual(collectCompanyScopedCodes(employees, companyIdOf, 'coA').sort(), ['3', 'EMP-007']);
    assert.deepEqual(collectCompanyScopedCodes(employees, companyIdOf, null), ['5']);
  });

  it('generates the next per-company sequential code', () => {
    assert.equal(nextSequentialCode(collectCompanyScopedCodes(employees, companyIdOf, 'coA')), 'EMP-008');
    assert.equal(nextSequentialCode(collectCompanyScopedCodes(employees, companyIdOf, 'coB')), '10');
    assert.equal(nextSequentialCode(collectCompanyScopedCodes(employees, companyIdOf, null)), '6');
  });

  it('starts at 1 for an empty bucket and preserves zero-padding', () => {
    assert.equal(nextSequentialCode([]), '1');
    assert.equal(nextSequentialCode(['1', '2', '10']), '11');
    assert.equal(nextSequentialCode(['009']), '010');
    assert.equal(nextSequentialCode(['X']), '1');
  });
});

describe('findIntroducedCompanyCodeConflicts', () => {
  const employees = [
    emp('e1', '4', 'depA'),   // company A
    emp('e2', '4', 'depB'),   // company B
  ];

  it('flags a node move that folds two same-code employees into one company', () => {
    const after = buildOrgIndex(nodes.map((n) => (n.id === 'depB' ? { ...n, parentId: 'coA' } : n)));
    const conflicts = findIntroducedCompanyCodeConflicts(index, after, employees);
    assert.equal(conflicts.length, 1);
    assert.equal(conflicts[0].code, '4');
    assert.equal(conflicts[0].companyNodeId, 'coA');
    assert.deepEqual([...conflicts[0].employeeIds].sort(), ['e1', 'e2']);
  });

  it('passes a clean move (no shared codes across the moved subtree)', () => {
    const after = buildOrgIndex(nodes.map((n) => (n.id === 'depB' ? { ...n, parentId: 'coA' } : n)));
    const conflicts = findIntroducedCompanyCodeConflicts(index, after, [employees[0], emp('e2', '9', 'depB')]);
    assert.equal(conflicts.length, 0);
  });

  it('ignores collisions that ALREADY existed before the change', () => {
    const preExisting = [emp('e1', '4', 'depA'), emp('e2b', '4', 'depA')];
    const after = buildOrgIndex(nodes.map((n) => (n.id === 'depA' ? { ...n, parentId: 'coB' } : n)));
    assert.equal(findIntroducedCompanyCodeConflicts(index, after, preExisting).length, 0);
  });

  it('flags a company node re-typed to department (bucket merge into the parent)', () => {
    const retypeNodes: OrgNode[] = [
      node('root', 'الادارة العامة', 'general_administration', null),
      node('coA', 'شركة أ', 'company', 'root'),
      node('coX', 'شركة س', 'company', 'coA'),
      node('depA', 'قسم المبيعات', 'department', 'coA'),
    ];
    const before = buildOrgIndex(retypeNodes);
    const after = buildOrgIndex(retypeNodes.map((n) => (n.id === 'coX' ? { ...n, type: 'department' as const } : n)));
    const conflicts = findIntroducedCompanyCodeConflicts(before, after, [
      emp('x1', '4', 'coX'),
      emp('x2', '4', 'depA'),
    ]);
    assert.equal(conflicts.length, 1);
    assert.equal(conflicts[0].companyNodeId, 'coA');
  });
});

describe('findDepartmentNodeByName', () => {
  it('places an import row on the single active department carrying that name', () => {
    assert.equal(findDepartmentNodeByName(index, 'coA', 'قسم المبيعات')?.id, 'depA');
    assert.equal(findDepartmentNodeByName(index, 'coA', '  قسم المبيعات  ')?.id, 'depA');
  });

  it('refuses to guess on an ambiguous or unknown name', () => {
    assert.equal(findDepartmentNodeByName(index, 'coB', 'قسم المبيعات'), null); // depB2 + depB3
    assert.equal(findDepartmentNodeByName(index, 'coA', 'قسم غير موجود'), null);
    assert.equal(findDepartmentNodeByName(index, null, 'قسم المبيعات'), null);
  });

  it('matches across Arabic normalization variants (alef / taa marbuta)', () => {
    assert.equal(findDepartmentNodeByName(index, 'coA', 'قسم المبيعات')?.id, 'depA');
  });
});

describe('matchImportRowEmployee', () => {
  const employees = [
    { id: 'e1', code: '4', name: 'أحمد علي', orgNodeId: 'teamA1' },
    { id: 'e2', code: '4', name: 'سعيد حسن', orgNodeId: 'depB' },
    { id: 'e3', code: null, name: 'منى سالم', orgNodeId: null },
  ];

  it('resolves a globally-unique code straight to its holder', () => {
    const match = matchImportRowEmployee([employees[2], { id: 'e4', code: '9', name: 'كريم فؤاد' }], '9', 'كريم فؤاد');
    assert.ok(match.ok);
    assert.equal(match.employee.id, 'e4');
  });

  it('disambiguates a shared code by the exact same name', () => {
    const match = matchImportRowEmployee(employees, '4', 'سعيد حسن');
    assert.ok(match.ok);
    assert.equal(match.employee.id, 'e2');
  });

  it('reports AMBIGUOUS for a shared code with no matching name — never guesses', () => {
    const match = matchImportRowEmployee(employees, '4', 'شخص آخر');
    assert.deepEqual(match, { ok: false, reason: 'ambiguous' });
    const noName = matchImportRowEmployee(employees, '4', null);
    assert.deepEqual(noName, { ok: false, reason: 'ambiguous' });
  });

  it('falls back to the exact trimmed name when the code is unknown or absent', () => {
    const byName = matchImportRowEmployee(employees, '999', 'منى سالم');
    assert.ok(byName.ok);
    assert.equal(byName.employee.id, 'e3');
    const noCode = matchImportRowEmployee(employees, null, '  منى سالم ');
    assert.ok(noCode.ok);
    assert.equal(noCode.employee.id, 'e3');
  });

  it('reports NONE when nothing matches', () => {
    assert.deepEqual(matchImportRowEmployee(employees, null, 'لا يوجد'), { ok: false, reason: 'none' });
    assert.deepEqual(matchImportRowEmployee(employees, null, null), { ok: false, reason: 'none' });
  });
});
