// ══════════════════════════════════════════════════════════════
//  GET /api/standards/audits/[id] — detail
//  PUT /api/standards/audits/[id] — meta/status; findings lifecycle:
//    add finding → link CAPA (existing module) → verify effectiveness →
//    close. Audit findings, nonconformities, corrective actions, and
//    effectiveness verification stay SEPARATE states (Part 9 doctrine).
// ══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { getById, updateRecord } from '@/lib/db';
import { requireAuth, verifyPermission } from '@/lib/verify-permission';
import { normalizeAudit, stripUndefined } from '@/lib/standards/service';
import type { AuditFinding, InternalAudit } from '@/lib/standards/types';

const FINDING_FLOW: Record<AuditFinding['status'], AuditFinding['status'][]> = {
  open: ['corrective_action', 'closed'],
  corrective_action: ['verified', 'closed'],
  verified: ['closed'],
  closed: [],
};

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const gate = await verifyPermission(request, 'standards', 'view');
    if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });

    const { id } = await params;
    const audit = await getById<InternalAudit>('complianceAudits', id);
    if (!audit) return NextResponse.json({ error: 'التدقيق غير موجود' }, { status: 404 });
    return NextResponse.json(normalizeAudit(audit));
  } catch (error) {
    console.error('[GET /api/standards/audits/[id]] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireAuth(request);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { id } = await params;
    const body = await request.json();
    const now = new Date().toISOString();
    const audit = await getById<InternalAudit>('complianceAudits', id);
    if (!audit) return NextResponse.json({ error: 'التدقيق غير موجود' }, { status: 404 });

    const patch: Record<string, unknown> = { updatedAt: now };

    // ── Add a finding (manage authority) ──
    if (body.op === 'add_finding') {
      const gate = await verifyPermission(request, 'standards', 'manage');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      const { type, description } = body;
      if (!['nonconformity', 'observation', 'ofi'].includes(type) || !description) {
        return NextResponse.json({ error: 'type و description إلزاميان' }, { status: 400 });
      }
      const finding: AuditFinding = {
        id: `f-${Date.now().toString(36)}-${audit.findings.length}`,
        type,
        description: String(description),
        requirementId: body.requirementId ? String(body.requirementId) : null,
        severity: ['low', 'medium', 'high', 'critical'].includes(body.severity) ? body.severity : null,
        evidenceIds: Array.isArray(body.evidenceIds) ? body.evidenceIds.map(String) : [],
        capaId: null,
        status: 'open',
        verifiedAt: null,
        createdAt: now,
      };
      patch.findings = [...audit.findings, finding];
    }

    // ── Finding lifecycle (link CAPA → verify → close) ──
    if (body.op === 'finding_transition') {
      const gate = await verifyPermission(request, 'standards', 'manage');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      const finding = audit.findings.find((f) => f.id === body.findingId);
      if (!finding) return NextResponse.json({ error: 'النتيجة غير موجودة' }, { status: 404 });
      const to = String(body.to);
      if (!FINDING_FLOW[finding.status].includes(to as AuditFinding['status'])) {
        return NextResponse.json({ error: `لا يمكن الانتقال من ${finding.status} إلى ${to}` }, { status: 409 });
      }
      if (to === 'verified' && !finding.capaId) {
        return NextResponse.json({ error: 'التحقق من الفعالية يتطلب إجراء تصحيحياً مرتبطاً' }, { status: 409 });
      }
      patch.findings = audit.findings.map((f) =>
        f.id === body.findingId
          ? {
              ...f,
              status: to as AuditFinding['status'],
              capaId: body.capaId ? String(body.capaId) : f.capaId,
              verifiedAt: to === 'verified' ? now : f.verifiedAt,
            }
          : f,
      );
    }

    // ── Meta (status/conclusions/checklist) ──
    if (body.status) {
      const gate = await verifyPermission(request, 'standards', 'manage');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      const allowed: Record<string, string[]> = {
        planned: ['in_progress', 'cancelled'],
        in_progress: ['completed'],
        completed: [],
        cancelled: [],
      };
      const to = String(body.status);
      if (!allowed[audit.status]?.includes(to)) {
        return NextResponse.json({ error: `لا يمكن الانتقال من ${audit.status} إلى ${to}` }, { status: 409 });
      }
      patch.status = to;
    }
    if (body.conclusions !== undefined) {
      const gate = await verifyPermission(request, 'standards', 'manage');
      if (!gate.allowed) return NextResponse.json({ error: gate.error }, { status: 403 });
      patch.conclusions = String(body.conclusions);
    }
    if (body.scheduledAt !== undefined) patch.scheduledAt = body.scheduledAt;

    const updated = await updateRecord('complianceAudits', id, stripUndefined(patch));
    return NextResponse.json(updated);
  } catch (error) {
    console.error('[PUT /api/standards/audits/[id]] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
