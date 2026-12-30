import { NextRequest, NextResponse } from 'next/server';
import { getAll, createRecord, createRecordWithId, sortByDateField, withRelatedCounts } from '@/lib/db';
import { verifyPermission, requireAuth } from '@/lib/verify-permission';
import { resolvePageScope, stripRestrictedFields } from '@/config/permissions';
import { resolveEmployeeScope, filterEmployeesByScope } from '@/lib/scope';
import { asScopeViewer, hasUnrestrictedEmployeeScope, loadScopeAssignments } from '@/lib/scope/server';
import { resolveActor } from '@/lib/auth/actor-resolver';
import {
  ORG_NODES_TABLE,
  DEFAULT_EMPLOYEE_STATUS,
  DEFAULT_ASSESSMENT_CLASSIFICATION,
  isValidAssessmentClassification,
  MEMBERSHIP_EVENTS_TABLE,
  buildMembershipEvent,
  validateOrgAssignmentTarget,
  resolveDepartmentDisplayName,
  buildOrgIndex,
  createCompanyIdResolver,
  resolveEmployeeCompanyNode,
  findCompanyScopedCodeDuplicate,
  collectCompanyScopedCodes,
  nextSequentialCode,
  type OrgNode,
  type EmployeeCompanyInput,
} from '@/lib/organization';
import { loadOrgIndex, resolveEmployeeOrgLabels } from '@/lib/reports/employee-org';

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // M0.2: the employee list requires the existing 'employees' page
    // permission (view = read or edit) — permission alignment. M0.3:
    // the scope rides on the SAME permission entry. Permission
    // answers "can you use this page"; scope answers "WHOSE rows do
    // you get". Every stock role preset already grants employees ≥
    // read, so existing consumers are unaffected at the permission
    // layer. Admin bypass unchanged.
    const permCheck = await verifyPermission(request, 'employees', 'view');
    if (!permCheck.allowed) {
      return NextResponse.json({ error: permCheck.error }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const includeCounts = searchParams.get('counts') === 'true';

    let employees = await getAll('employees');

    // ─── DATA SCOPE (Milestone 10 engine, ACTIVATED by M0.3) ───
    // The scope rides on the permission entry. The 'all' fast path
    // (no org-graph load, no filtering) now covers exactly the tiers
    // that resolve 'all': the admin bypass and the HR / quality
    // preset grants. The manager preset resolves 'subtree' (managed
    // org nodes ∪ own) and any unconfigured non-admin entry FAILS
    // CLOSED to 'own' — empty for viewers without the employee
    // linkage. The backend, never the UI, enforces it. Query
    // parameters can never widen this: the only one read here is
    // 'counts'; any client-side filtering happens on the ALREADY
    // scoped response.
    const scope = resolvePageScope(auth.permissions, 'employees', auth.role);
    if (scope !== 'all') {
      const orgNodes = await getAll<OrgNode>(ORG_NODES_TABLE);
      const scopeContext = resolveEmployeeScope(
        {
          userId: auth.userId,
          role: auth.role,
          linkedEmployeeId: auth.linkedEmployeeId ?? null,
        },
        'employees',
        auth.permissions,
        {
          orgNodes,
          employees: employees as Array<{ id: string; orgNodeId?: string | null }>,
          // §ASSIGNED — materialize the canonical assignment pairs
          // ONLY for the assigned scope (lazy; no other scope pays).
          assignments: scope === 'assigned' ? await loadScopeAssignments() : undefined,
        },
      );
      employees = filterEmployeesByScope(
        employees as Array<{ id: string }>,
        scopeContext,
      ) as typeof employees;
    }

    // Sort by employee code numerically (1 → 100), supports "001", "EMP-01", plain numbers
    const extractCode = (code: any) => {
      const num = parseInt(String(code || '').replace(/\D/g, ''));
      return isNaN(num) ? Infinity : num;
    };
    employees.sort((a: any, b: any) => {
      const codeA = extractCode(a.code);
      const codeB = extractCode(b.code);
      if (codeA !== codeB) return codeA - codeB;
      // Same code or both empty: newest first
      return (b.createdAt || 0) - (a.createdAt || 0);
    });

    // ─── CANONICAL ORGANIZATION LABELS (org-tree migration) ───
    // The Organization Tree is the source of current organizational
    // identity: the `department` value returned here resolves from
    // employee.orgNodeId through the ONE shared resolver (lib/reports/
    // employee-org). The stored free-text string survives only for
    // employees without an orgNodeId. Property name unchanged — the
    // contract keeps its shape, the value changes source (§23). One
    // batched orgNodes read; pure per-row resolution (no N+1).
    //
    // §EMPLOYEE-COMPANY — the response also carries the canonical
    // COMPANY identity (companyId/company, nearest company-level
    // ancestor) and the rolled-up team label, so the employees page
    // can build its per-company, per-department directory from the
    // same authority the server enforces — never from client guesses.
    const orgIndex = await loadOrgIndex();
    const enrichWithOrgLabels = (e: Record<string, any>) => {
      const labels = resolveEmployeeOrgLabels(orgIndex, e as never);
      const companyNode = resolveEmployeeCompanyNode(orgIndex, e as never);
      return {
        ...e,
        department: labels.department,
        team: labels.team,
        companyId: companyNode?.id ?? null,
        company: companyNode?.name ?? null,
      };
    };

    // Field-level access (Part J): sensitive employee fields (mobile)
    // are stripped server-side for users without edit access —
    // restricted data must never reach the browser.
    const stripForViewer = (e: Record<string, any>) =>
      stripRestrictedFields(e, 'employees', auth.permissions);

    // Only compute related counts when explicitly requested
    // This avoids 5 extra table scans on the default list view
    if (includeCounts) {
      const employeesWithCounts = await withRelatedCounts(employees as any[]);
      return NextResponse.json(employeesWithCounts.map((e: any) => enrichWithOrgLabels(e)).map(stripForViewer));
    }

    return NextResponse.json(
      (employees as Record<string, any>[]).map(enrichWithOrgLabels).map(stripForViewer),
    );
  } catch (error) {
    console.error('Fetch employees error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    // Verify permission: need 'create' on 'employees'
    const permCheck = await verifyPermission(request, 'employees', 'create');
    if (!permCheck.allowed) {
      return NextResponse.json({ error: permCheck.error }, { status: 403 });
    }

    // ── CREATE-SCOPE (M0.4) ──
    // There is no existing record to scope, so the rule is: the
    // created employee must land INSIDE the creator's scope. A new
    // employee is organization-unassigned (this route accepts no
    // orgNodeId), and an unassigned employee is outside every
    // restricted scope (team/department/subtree/own) — so creating
    // workforce records requires an UNRESTRICTED employee scope
    // (admin / HR 'all' by preset). Scoped viewers are denied
    // fail-closed; the scope is read from the authenticated
    // identity only, never from the body.
    const unrestricted = await hasUnrestrictedEmployeeScope(
      asScopeViewer(permCheck.user!),
      permCheck.user!.permissions,
    );
    if (!unrestricted) {
      return NextResponse.json(
        { error: 'صلاحية غير كافية لإنشاء موظف خارج نطاق بياناتك' },
        { status: 403 },
      );
    }

    const body = await request.json();
    const { code, name, department, position, shiftStart, shiftEnd, hireDate, mobile, residence, createdById, orgNodeId } = body;

    if (!name) {
      return NextResponse.json({ error: 'Name is required' }, { status: 400 });
    }

    // ── ORGANIZATION ASSIGNMENT AT CREATION (canonical orgNodeId) ──
    // The create form selects an EXISTING Organization Tree node; the
    // server — never the client label — is authoritative: the node
    // must exist and be active, and the display `department` string
    // is DERIVED from the node (nearest department ancestor), not
    // stored from client input. Legacy records keep their free-text
    // `department`; the tree pointer remains the single relationship
    // source of truth (same doctrine as reports/employee-org.ts).
    // Scope note: creation already requires an UNRESTRICTED employee
    // scope (checked above), so accepting the assignment here does
    // not widen who can create or where the record can land.
    let assignmentNodeId: string | null = null;
    let assignmentDepartment: string | null = null;
    const orgNodes = await getAll<OrgNode>(ORG_NODES_TABLE);
    if (orgNodeId !== undefined && orgNodeId !== null && orgNodeId !== '') {
      if (typeof orgNodeId !== 'string') {
        return NextResponse.json({ error: 'معرّف العقدة التنظيمية غير صالح' }, { status: 400 });
      }
      const assignment = validateOrgAssignmentTarget(orgNodes, orgNodeId);
      if (!assignment.ok) {
        return NextResponse.json({ error: assignment.reason }, { status: 400 });
      }
      assignmentNodeId = assignment.node.id;
      assignmentDepartment = resolveDepartmentDisplayName(orgNodes, assignment.node.id);
    }

    // ── COMPANY BUCKET (§CODE-UNIQUE-PER-COMPANY) ── the company the
    // new employee will belong to, resolved from the canonical tree —
    // unassigned creation lands in the null "بدون شركة" bucket.
    const orgIndex = buildOrgIndex(orgNodes);
    const companyIdOf = createCompanyIdResolver(orgIndex);
    const targetCompanyId = companyIdOf({ orgNodeId: assignmentNodeId });
    const allEmployees = await getAll<EmployeeCompanyInput>('employees');

    // §IDENTITY — reject a duplicate employee CODE WITHIN THE SAME
    // COMPANY. Codes are per-company sequences: "4" may exist in
    // company A and company B, but never twice in one company (or
    // twice in the unassigned bucket). Risk Center identity merging
    // and every factor aggregation rely on this; a same-company
    // duplicate would silently create a second profile for the same
    // human. The GLOBAL check of the pre-org era is gone — it made
    // per-company codes impossible.
    const requestedCode = typeof code === 'string' ? code.trim() : '';
    if (requestedCode) {
      const duplicate = findCompanyScopedCodeDuplicate(
        allEmployees,
        requestedCode,
        companyIdOf,
        targetCompanyId,
      );
      if (duplicate) {
        return NextResponse.json(
          { error: `الرقم الوظيفي مستخدم بالفعل داخل نفس الشركة (${requestedCode}) — الموظف: ${duplicate.name ?? ''}` },
          { status: 409 },
        );
      }
    }

    // Auto-generate a sequential code if not provided — scoped to the
    // company bucket (each company's sequence starts at 1), keeping
    // the legacy prefix + zero-padding convention.
    const finalCode = requestedCode
      || nextSequentialCode(collectCompanyScopedCodes(allEmployees, companyIdOf, targetCompanyId));

    const employee = await createRecord('employees', {
      code: finalCode,
      name,
      // The org node is the canonical assignment; the display string
      // is derived from it at write time. Without an org selection the
      // legacy free-text path (Excel upload, API contracts) is unchanged.
      department: assignmentDepartment ?? (department || null),
      position: position || null,
      shiftStart: shiftStart || null,
      shiftEnd: shiftEnd || null,
      hireDate: hireDate || null,
      mobile: mobile || null,
      residence: residence || null,
      createdById: createdById || null,
      orgNodeId: assignmentNodeId,
      // M0.6-A: lifecycle default. Legacy employees (no field) keep
      // reading as active via normalizeEmployeeStatus.
      status: DEFAULT_EMPLOYEE_STATUS,
      // Assessment eligibility default: new employees are subject to
      // assessment unless an authorized creator explicitly classifies
      // them otherwise (validated — never inferred from title/role).
      assessmentClassification: isValidAssessmentClassification(body?.assessmentClassification)
        ? body.assessmentClassification
        : DEFAULT_ASSESSMENT_CLASSIFICATION,
    });

    // ── APPEND-ONLY MEMBERSHIP LEDGER ('joined') ──
    // Same bookkeeping the privileged move route appends: creation
    // with an org selection is the employee's FIRST assignment. A
    // ledger failure never undoes the creation.
    if (assignmentNodeId) {
      try {
        const actor = await resolveActor(permCheck.user?.id);
        const event = buildMembershipEvent({
          employeeId: employee.id,
          employeeName: employee.name ?? null,
          previousNodeId: null,
          nextNodeId: assignmentNodeId,
          actorUserId: actor.id,
        });
        await createRecordWithId(MEMBERSHIP_EVENTS_TABLE, event.id, event);
      } catch (ledgerError) {
        console.error('membershipEvents append failed:', ledgerError);
      }
    }

    return NextResponse.json(employee, { status: 201 });
  } catch (error) {
    console.error('Create employee error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
