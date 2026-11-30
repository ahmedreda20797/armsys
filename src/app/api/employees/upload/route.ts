import { NextRequest, NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import { getAll, createRecord, createRecordWithId, updateRecord } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { asScopeViewer, hasUnrestrictedEmployeeScope } from '@/lib/scope/server';
import { resolveActor } from '@/lib/auth/actor-resolver';
import {
  ORG_NODES_TABLE,
  DEFAULT_EMPLOYEE_STATUS,
  MEMBERSHIP_EVENTS_TABLE,
  buildMembershipEvent,
  buildOrgIndex,
  createCompanyIdResolver,
  findCompanyScopedCodeDuplicate,
  findDepartmentNodeByName,
  resolveActiveCompanyNode,
  resolveDepartmentDisplayName,
  type OrgNode,
  type EmployeeCompanyInput,
} from '@/lib/organization';

const COLUMN_MAP: Record<string, string> = {
  'كود': 'code', 'كود الموظف': 'code', 'الكود': 'code', 'code': 'code',
  'اسم': 'name', 'الاسم': 'name', 'اسم الموظف': 'name', 'name': 'name',
  'القسم': 'department', 'قسم': 'department', 'department': 'department',
  'الوظيفة': 'position', 'وظيفة': 'position', 'position': 'position', 'المسمى الوظيفي': 'position',
  'بداية الدوام': 'shiftStart', 'بداية': 'shiftStart', 'من': 'shiftStart', 'shiftStart': 'shiftStart',
  'نهاية الدوام': 'shiftEnd', 'نهاية': 'shiftEnd', 'إلى': 'shiftEnd', 'shiftEnd': 'shiftEnd',
  'تاريخ التعيين': 'hireDate', 'تاريخ': 'hireDate', 'hireDate': 'hireDate',
  'رقم الموبايل': 'mobile', 'موبايل': 'mobile', 'تليفون': 'mobile', 'هاتف': 'mobile', 'mobile': 'mobile', 'رقم الهاتف': 'mobile', 'رقم التليفون': 'mobile',
};

function normalizeHeader(header: unknown): string {
  const trimmed = String(header ?? '').trim();
  return COLUMN_MAP[trimmed] || COLUMN_MAP[trimmed.toLowerCase()] || trimmed;
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '' || trimmed === 'ـــ' || trimmed === '---' || trimmed === '-') return null;
    const n = Number(trimmed);
    return isNaN(n) ? null : n;
  }
  return null;
}

function parseExcelDate(value: unknown): string | null {
  const num = toNumber(value);
  if (num !== null && num > 30000 && num < 100000) {
    const excelEpoch = new Date(1899, 11, 30);
    const date = new Date(excelEpoch.getTime() + num * 86400000);
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const year = date.getFullYear();
    return `${day}/${month}/${year}`;
  }
  const str = String(value ?? '').trim();
  if (!str || str === 'ـــ' || str === '---' || str === '-') return null;
  return str;
}

function parseExcelTime(value: unknown): string | null {
  const num = toNumber(value);
  if (num !== null && num > 0 && num < 2) {
    const totalMinutes = Math.round(num * 24 * 60);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  }
  const str = String(value ?? '').trim();
  if (!str || str === 'ـــ' || str === '---' || str === '-' || str === '/') return null;
  return str;
}

function cleanText(value: unknown): string | null {
  const str = String(value ?? '').trim();
  if (!str || str === 'ـــ' || str === '---' || str === '-') return null;
  return str;
}

function parseExcelFile(buffer: ArrayBuffer): { rows: unknown[][]; headers: string[]; rawHeaders: string[] } {
  try {
    const workbook = XLSX.read(new Uint8Array(buffer), { type: 'array' });
    const sheetName = workbook.SheetNames[0];
    if (!sheetName) return { rows: [], headers: [], rawHeaders: [] };
    const sheet = workbook.Sheets[sheetName];
    const rawData: unknown[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true });
    if (rawData.length < 2) return { rows: [], headers: [], rawHeaders: [] };

    let headerRowIndex = 0;
    for (let i = 0; i < rawData.length; i++) {
      const row = rawData[i] as unknown[];
      const nonEmpty = row.filter((c) => String(c ?? '').trim() !== '');
      if (nonEmpty.length >= 2) { headerRowIndex = i; break; }
    }

    const rawHeaders = (rawData[headerRowIndex] as unknown[]).map((h) => String(h ?? '').trim());
    const headers = rawHeaders.map(normalizeHeader);
    const rows: unknown[][] = [];
    for (let i = headerRowIndex + 1; i < rawData.length; i++) {
      const row = rawData[i];
      if (row.every((v) => !v && v !== 0)) continue;
      rows.push(row);
    }
    return { rows, headers, rawHeaders };
  } catch (error) {
    console.error('Excel parse error:', error);
    return { rows: [], headers: [], rawHeaders: [] };
  }
}

export async function POST(request: NextRequest) {
  try {
    // M0.1: bulk employee writes require an authenticated caller with
    // the employees 'create' action (401 unauthenticated / 403 forbidden).
    const auth = await requireAuth(request);
    if (!auth) {
      return NextResponse.json({ error: 'مطلوب تسجيل الدخول' }, { status: 401 });
    }
    const permCheck = await verifyPermission(request, 'employees', 'create');
    if (!permCheck.allowed) {
      return NextResponse.json({ error: permCheck.error }, { status: 403 });
    }

    // ── BULK WRITE-SCOPE (M0.4) ──
    // The import both CREATES workforce records and UPDATES existing
    // employees matched by code inside the target company. Like the
    // single-record create, it requires an UNRESTRICTED employee scope;
    // a scoped viewer can neither create out-of-scope records nor
    // overwrite existing ones.
    const unrestricted = await hasUnrestrictedEmployeeScope(
      asScopeViewer(permCheck.user!),
      permCheck.user!.permissions,
    );
    if (!unrestricted) {
      return NextResponse.json(
        { error: 'صلاحية غير كافية لاستيراد موظفين خارج نطاق بياناتك' },
        { status: 403 },
      );
    }

    const formData = await request.formData();
    const file = formData.get('file') as File | null;
    if (!file) return NextResponse.json({ error: 'لم يتم اختيار ملف' }, { status: 400 });

    // ── IMPORT TARGET (§CODE-UNIQUE-PER-COMPANY) ── codes are unique
    // per COMPANY, so "match by code" is meaningless without one: the
    // sheet of company B re-imported blindly would overwrite company
    // A's employee "4". The caller names the target company and the
    // server validates it is an ACTIVE company-level node — never the
    // client's word. An empty target keeps the legacy unassigned
    // import ("بدون شركة"), the only option for a tree with no
    // companies; its bucket is matched against itself alone.
    const rawCompanyNodeId = formData.get('companyNodeId');
    if (rawCompanyNodeId !== null && typeof rawCompanyNodeId !== 'string') {
      return NextResponse.json({ error: 'معرّف الشركة غير صالح' }, { status: 400 });
    }
    const orgNodes = await getAll<OrgNode>(ORG_NODES_TABLE);
    const orgIndex = buildOrgIndex(orgNodes);
    const companyNodeId = rawCompanyNodeId ? rawCompanyNodeId.trim() : '';
    const companyNode = companyNodeId ? resolveActiveCompanyNode(orgIndex, companyNodeId) : null;
    if (companyNodeId && !companyNode) {
      return NextResponse.json({ error: 'الشركة المستهدفة غير موجودة أو غير نشطة' }, { status: 400 });
    }
    const targetCompanyId = companyNode?.id ?? null;

    const buffer = await file.arrayBuffer();
    const { rows, headers, rawHeaders } = parseExcelFile(buffer);

    if (rows.length === 0) {
      return NextResponse.json({ error: `لا توجد بيانات في الملف. الأعمدة: ${rawHeaders.join(', ')}` }, { status: 400 });
    }

    const colIdx: Record<string, number> = {};
    headers.forEach((h, i) => { colIdx[h] = i; });

    const employees = rows.map((row) => {
      const getVal = (key: string) => row[colIdx[key]] ?? '';
      return {
        code: cleanText(getVal('code')),
        name: cleanText(getVal('name')) || '',
        department: cleanText(getVal('department')),
        position: cleanText(getVal('position')),
        shiftStart: parseExcelTime(getVal('shiftStart')),
        shiftEnd: parseExcelTime(getVal('shiftEnd')),
        hireDate: parseExcelDate(getVal('hireDate')),
        mobile: cleanText(getVal('mobile')),
      };
    }).filter((emp) => emp.name !== '');

    if (employees.length === 0) {
      return NextResponse.json({ error: 'لم يتم العثور على عمود "الاسم". الأعمدة: ' + rawHeaders.join(', ') }, { status: 400 });
    }

    let created = 0;
    let updated = 0;
    let failed = 0;

    // getAll returns the SHARED cache array — copy it before tracking
    // the ids this import creates (a repeated code later in the same
    // file must update that new record, not create a second one).
    const workforce: EmployeeCompanyInput[] = [...(await getAll<EmployeeCompanyInput>('employees'))];
    const companyIdOf = createCompanyIdResolver(orgIndex);

    for (const emp of employees) {
      try {
        // Update-by-code, scoped to the TARGET company bucket: the
        // same code held by another company is a different person and
        // is never matched. One batched read up front replaces the
        // old per-row lookup.
        const existing = findCompanyScopedCodeDuplicate(workforce, emp.code, companyIdOf, targetCompanyId);
        if (existing) {
          // Profile fields only. A tree-managed employee's stored
          // department label is left alone (the tree is authoritative
          // and is never rewritten by a sheet value — same doctrine as
          // org moves); a legacy unassigned record keeps its free text.
          const { department: _sheetDepartment, ...profile } = emp;
          await updateRecord('employees', existing.id, existing.orgNodeId ? profile : emp);
          updated++;
          continue;
        }
        // M0.6-A: status is stamped on CREATE only — re-importing an
        // existing employee must not resurrect an inactive/archived one.
        // A new record lands on the department the row names when
        // exactly one active department of the company carries that
        // name, else directly on the company; the display label is
        // DERIVED from the node, as in POST /api/employees.
        const departmentNode = emp.department
          ? findDepartmentNodeByName(orgIndex, targetCompanyId, emp.department)
          : null;
        const placementNodeId = departmentNode?.id ?? targetCompanyId;
        const newRecord = await createRecord<EmployeeCompanyInput>('employees', {
          ...emp,
          department: (placementNodeId ? resolveDepartmentDisplayName(orgNodes, placementNodeId) : null) ?? emp.department,
          orgNodeId: placementNodeId,
          status: DEFAULT_EMPLOYEE_STATUS,
        });
        workforce.push({ id: newRecord.id, code: emp.code, orgNodeId: placementNodeId });
        created++;

        // First assignment ledger event — same bookkeeping as the
        // single-record create; a ledger failure never undoes it.
        if (placementNodeId) {
          try {
            const actor = await resolveActor(permCheck.user?.id);
            const event = buildMembershipEvent({
              employeeId: newRecord.id,
              employeeName: emp.name,
              previousNodeId: null,
              nextNodeId: placementNodeId,
              actorUserId: actor.id,
            });
            await createRecordWithId(MEMBERSHIP_EVENTS_TABLE, event.id, event);
          } catch (ledgerError) {
            console.error('membershipEvents append failed:', ledgerError);
          }
        }
      } catch { failed++; }
    }

    const imported = created + updated;
    return NextResponse.json({
      message: `تم استيراد ${imported} موظف بنجاح${companyNode ? ` إلى ${companyNode.name}` : ''}${updated > 0 ? ` (${updated} تم تحديثهم)` : ''}${failed > 0 ? ` — ${failed} لم يتم حفظهم` : ''}`,
      imported, updated, created, failed, total: employees.length,
      companyNodeId: targetCompanyId,
    });
  } catch (error) {
    console.error('Upload employees error:', error);
    return NextResponse.json({ error: 'خطأ في معالجة الملف: ' + String(error) }, { status: 500 });
  }
}