// ══════════════════════════════════════════════════════════════
//  Phase 3C — Canonical assessment subject selection (§3).
//
//  Subjects are REAL QNALYS records — never manually typed names:
//    • employees from the canonical `employees` table (org labels via
//      the ONE shared resolver — never per-row reads, no N+1);
//    • departments/teams from the organization tree (canonical node
//      ids, hierarchy context);
//    • organization-wide uses the caller's authorized scope.
//
//  VISIBILITY: employees are filtered by the canonical employee-scope
//  engine server-side — the selector never exposes out-of-scope or
//  sensitive data (§12/§16).
// ══════════════════════════════════════════════════════════════

import { getAll } from '@/lib/db';
import { loadOrgIndex, resolveEmployeeOrgLabels } from '@/lib/reports/employee-org';
import { employeeIdsInSubtree } from '@/lib/organization/graph';
import type { EmployeeScopeContext } from '@/lib/scope';
import type { OrgNode } from '@/lib/organization/types';
import type { AssessmentLevel, AssessmentSubjectSnapshot } from './types';

export interface SubjectOption {
  refId: string;
  source: 'employees' | 'org_nodes' | 'organization_wide';
  level: AssessmentLevel;
  name: string;
  code?: string | null;
  jobTitle?: string | null;
  department?: string | null;
  team?: string | null;
  manager?: string | null;
  employmentStatus?: string | null;
}

type EmployeeRow = {
  id: string; name?: string; code?: string; department?: string;
  orgNodeId?: string | null; status?: string; jobTitle?: string; position?: string;
};

function employeeStatusOf(e: EmployeeRow): string {
  return e.status ?? 'active';
}

/** Scoped employee selector options — canonical ids + org context. */
export async function listEmployeeSubjects(scopeCtx: {
  isUnrestricted: boolean;
  includes: (employeeId: string) => boolean;
}): Promise<SubjectOption[]> {
  const rows = await getAll<EmployeeRow>('employees');
  const orgIndex = await loadOrgIndex();
  const scoped = scopeCtx.isUnrestricted ? rows : rows.filter((e) => scopeCtx.includes(e.id));
  const options: SubjectOption[] = [];
  for (const e of scoped) {
    const labels = resolveEmployeeOrgLabels(orgIndex, e as never);
    const node = e.orgNodeId ? orgIndex.byId.get(e.orgNodeId) : null;
    options.push({
      refId: e.id,
      source: 'employees',
      level: 'employee',
      name: String(e.name ?? e.id),
      code: e.code ?? null,
      jobTitle: e.jobTitle ?? e.position ?? null,
      department: labels.department,
      team: labels.team,
      manager: node?.managerUserName ?? null,
      employmentStatus: employeeStatusOf(e),
    });
  }
  return options.sort((a, b) => String(a.name).localeCompare(String(b.name), 'ar'));
}

/** Department / team selector options from the organization tree. */
export async function listOrgNodeSubjects(
  kinds: Array<'department' | 'team'>,
): Promise<SubjectOption[]> {
  const orgIndex = await loadOrgIndex();
  const nodes = await getAll<OrgNode>('orgNodes');
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const options: SubjectOption[] = [];
  for (const node of orgIndex.orderedIds) {
    const n = orgIndex.byId.get(node) ?? byId.get(node);
    if (!n || !kinds.includes(n.type as 'department' | 'team')) continue;
    if (n.status && n.status !== 'active') continue;
    const parent = n.parentId ? orgIndex.byId.get(n.parentId) : null;
    options.push({
      refId: n.id,
      source: 'org_nodes',
      level: n.type === 'department' ? 'department' : 'team',
      name: n.name,
      department: n.type === 'department' ? n.name : parent?.type === 'department' ? parent.name : null,
      team: n.type === 'team' ? n.name : null,
      manager: n.managerUserName ?? null,
      employmentStatus: n.status ?? null,
    });
  }
  return options;
}

/**
 * Employee ids inside UNIT subjects' subtrees (department / team /
 * process / workflow → canonical organization graph) from ONE graph
 * load — the list-route shape, so no route ever reads per row.
 */
export async function unitEmployeeIdsByNode(nodeIds: ReadonlyArray<string>): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (nodeIds.length === 0) return out;
  const orgIndex = await loadOrgIndex();
  const employees = await getAll<{ id: string; orgNodeId?: string | null }>('employees');
  const byNode = new Map<string, string[]>();
  for (const e of employees) {
    if (!e.orgNodeId) continue;
    byNode.set(e.orgNodeId, [...(byNode.get(e.orgNodeId) ?? []), e.id]);
  }
  for (const nodeId of new Set(nodeIds)) {
    out.set(nodeId, [...employeeIdsInSubtree(orgIndex, nodeId, byNode)]);
  }
  return out;
}

/** Employee ids of ONE unit's subtree — the single-subject shape. */
export async function unitEmployeeIds(nodeId: string): Promise<string[]> {
  return (await unitEmployeeIdsByNode([nodeId])).get(nodeId) ?? [];
}

/**
 * Is a unit inside the viewer's scope? A unit aggregates its subtree
 * employees' operational data, so it is inside the scope exactly when
 * EVERY subtree employee is (the canonical employee-scope engine is the
 * only membership authority). A unit with no employees aggregates
 * nothing personal and passes vacuously; a PARTIALLY visible unit
 * never does (fail-closed).
 */
export function unitWithinScope(
  employeeIds: readonly string[],
  scopeCtx: { isUnrestricted: boolean; includes(employeeId: string): boolean },
): boolean {
  if (scopeCtx.isUnrestricted) return true;
  return employeeIds.every((id) => scopeCtx.includes(id));
}

/**
 * Resolve the canonical snapshot stored ON the assessment (§3):
 * historical assessments preserve who/what was assessed and the
 * organizational context applicable at creation time.
 */
export async function resolveSubjectSnapshot(
  level: AssessmentLevel,
  refId: string | null,
): Promise<AssessmentSubjectSnapshot | null> {
  if (level === 'organization' || !refId) return null;

  if (level === 'employee') {
    const rows = await getAll<EmployeeRow>('employees');
    const e = rows.find((r) => r.id === refId);
    if (!e) return null;
    const orgIndex = await loadOrgIndex();
    const labels = resolveEmployeeOrgLabels(orgIndex, e as never);
    const node = e.orgNodeId ? orgIndex.byId.get(e.orgNodeId) : null;
    return {
      refId: e.id,
      source: 'employees',
      name: String(e.name ?? e.id),
      code: e.code ?? null,
      jobTitle: e.jobTitle ?? e.position ?? null,
      department: labels.department,
      team: labels.team,
      manager: node?.managerUserName ?? null,
      employmentStatus: employeeStatusOf(e) as AssessmentSubjectSnapshot['employmentStatus'],
    };
  }

  // department / team / process / workflow → organization node
  const orgIndex = await loadOrgIndex();
  const node = orgIndex.byId.get(refId);
  if (!node) return null;
  const parent = node.parentId ? orgIndex.byId.get(node.parentId) : null;
  return {
    refId: node.id,
    source: 'org_nodes',
    name: node.name,
    department: node.type === 'department' ? node.name : parent?.type === 'department' ? parent.name : null,
    team: node.type === 'team' ? node.name : null,
    manager: node.managerUserName ?? null,
    employmentStatus: (node.status ?? null) as AssessmentSubjectSnapshot['employmentStatus'],
  };
}
