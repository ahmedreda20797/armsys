// ══════════════════════════════════════════════════════════════
//  Standards & Compliance — Phase 3A data contracts
//
//  RTDB tables (additive; no migration of existing data):
//    standards               — the library (standard + version + licensing)
//    standardRequirements    — the clause/requirement hierarchy
//    complianceAssessments   — an assessment run (scope + owner + period)
//    requirementAssessments  — one row per requirement per assessment
//    complianceEvidence      — the evidence repository
//    complianceActions       — implementation roadmap actions
//    complianceAudits        — internal audits + findings
//
//  §CONTENT-INTEGRITY — every requirement distinguishes the official
//  reference identity (clause code + original title) from QNALYS
//  original interpretation/guidance. No copyrighted ISO full text is
//  stored or rendered; the seed carries original paraphrased summaries
//  with licensing metadata (contentBasis: 'original_summary').
// ══════════════════════════════════════════════════════════════

export type StandardStatus = 'active' | 'draft' | 'superseded' | 'archived';

export interface StandardRecord {
  id: string;
  /** Short code — 'ISO9001' | 'ISO27001'. */
  code: string;
  name: string;
  nameEn: string;
  /** Edition, e.g. 'ISO 9001:2015'. */
  version: string;
  issuer: string;
  publishedAt?: string | null;
  effectiveAt?: string | null;
  description: string;
  scope: string;
  status: StandardStatus;
  /** Reference source attribution. */
  sourceReference: string;
  license: {
    /** 'original_summary' — QNALYS-authored paraphrase, never ISO full text. */
    contentBasis: 'original_summary';
    attribution: string;
    restrictions: string;
  };
  versionHistory: Array<{ version: string; changedAt: string; note: string }>;
  createdAt: string;
  updatedAt: string;
}

export type RequirementLevel = 'clause' | 'subclause' | 'requirement';

export interface StandardRequirement {
  id: string;
  standardId: string;
  /** e.g. '4', '4.1', '8.5', 'A.5.1'. */
  clauseCode: string;
  /** Full identifier, e.g. 'ISO9001-8.5.1'. */
  reqIdentifier: string;
  parentId: string | null;
  level: RequirementLevel;
  title: string;
  /** QNALYS original explanatory summary (NOT ISO official wording). */
  summary: string;
  intent: string;
  applicabilityGuidance: string;
  expectedControls: string[];
  evidenceExamples: string[];
  implementationGuidance: string;
  /** Annex A controls (ISO 27001) carry their group name. */
  annexGroup?: string | null;
  relatedDepartments: string[];
  relatedKpis: string[];
  status: 'active' | 'deprecated';
  version: number;
  createdAt: string;
  updatedAt: string;
}

export type AssessmentScopeType = 'organization' | 'department' | 'team' | 'process' | 'activity';

export interface ComplianceAssessment {
  id: string;
  standardId: string;
  /** The edition the assessment runs against (frozen at creation). */
  standardVersion: string;
  title: string;
  scope: {
    type: AssessmentScopeType;
    /** Department id / team label / process name — interpreted per type. */
    refId: string | null;
    label: string;
  };
  periodLabel: string;
  ownerId: string;
  ownerName: string;
  reviewers: string[];
  approvalAuthority: string | null;
  status: 'draft' | 'in_review' | 'approved';
  createdAt: string;
  updatedAt: string;
}

export type AssessmentResult =
  | 'COMPLIANT'
  | 'PARTIALLY_COMPLIANT'
  | 'NON_COMPLIANT'
  | 'NOT_ASSESSED'
  | 'NOT_APPLICABLE'
  | 'PENDING_VERIFICATION';

export interface AssessmentHistoryEntry {
  at: string;
  actorId: string;
  field: string;
  from: string | null;
  to: string | null;
  note?: string;
}

export interface RequirementAssessment {
  id: string;
  assessmentId: string;
  requirementId: string;
  /** Frozen requirement identity at assessment time (historical integrity). */
  requirementSnapshot: {
    reqIdentifier: string;
    title: string;
    clauseCode: string;
    version: number;
  };
  result: AssessmentResult;
  assessorId: string | null;
  assessorName: string | null;
  assessedAt: string | null;
  explanation: string;
  evidenceIds: string[];
  gaps: string;
  riskLevel: 'low' | 'medium' | 'high' | 'critical' | null;
  requiredActions: string[];
  reviewerId: string | null;
  reviewerName: string | null;
  reviewDecision: 'pending' | 'endorsed' | 'rejected' | null;
  reviewComments: string | null;
  reviewAt: string | null;
  approvalHistory: Array<{ actorId: string; action: string; at: string; note?: string }>;
  history: AssessmentHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export type EvidenceStatus =
  | 'DRAFT' | 'SUBMITTED' | 'UNDER_REVIEW' | 'VERIFIED'
  | 'REJECTED' | 'EXPIRED' | 'SUPERSEDED';

export interface ComplianceEvidence {
  id: string;
  title: string;
  description: string;
  type: string;
  standardId: string;
  requirementId: string | null;
  assessmentId: string | null;
  departmentId: string | null;
  /** Reference into the EXISTING storage/documents architecture. */
  documentRef: string;
  source: string;
  effectiveDate: string | null;
  expiryDate: string | null;
  submittedById: string;
  submittedByName: string;
  status: EvidenceStatus;
  reviewerId: string | null;
  reviewerName: string | null;
  reviewComments: string | null;
  reviewedAt: string | null;
  version: number;
  supersededById: string | null;
  history: AssessmentHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export type ImplementationActionStatus =
  | 'NOT_STARTED' | 'PLANNED' | 'IN_PROGRESS'
  | 'BLOCKED' | 'SUBMITTED_FOR_REVIEW' | 'VERIFIED' | 'CANCELLED';

export interface ComplianceAction {
  id: string;
  title: string;
  description: string;
  assessmentId: string | null;
  requirementId: string | null;
  gapRef: string | null;
  departmentId: string | null;
  /** Assigned owner — employeeId; visibility follows the employee scope. */
  assignedTo: string | null;
  assignedToName: string | null;
  priority: 'low' | 'medium' | 'high' | 'critical';
  startDate: string | null;
  dueDate: string | null;
  dependencies: string[];
  expectedOutcome: string;
  resources: string;
  completionEvidenceIds: string[];
  verificationRequirements: string;
  status: ImplementationActionStatus;
  /** Existing CAPA case this action links to (no duplicate CAPA engine). */
  capaId: string | null;
  history: AssessmentHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export type AuditFindingType = 'nonconformity' | 'observation' | 'ofi';

export interface AuditFinding {
  id: string;
  type: AuditFindingType;
  description: string;
  requirementId: string | null;
  severity: 'low' | 'medium' | 'high' | 'critical' | null;
  evidenceIds: string[];
  capaId: string | null;
  /** open → corrective_action → verified → closed */
  status: 'open' | 'corrective_action' | 'verified' | 'closed';
  verifiedAt: string | null;
  createdAt: string;
}

export type AuditStatus = 'planned' | 'in_progress' | 'completed' | 'cancelled';

export interface InternalAudit {
  id: string;
  title: string;
  programName: string;
  scheduledAt: string | null;
  scope: string;
  criteria: string;
  standardId: string;
  auditorIds: string[];
  auditorNames: string[];
  departmentIds: string[];
  checklistRequirementIds: string[];
  status: AuditStatus;
  findings: AuditFinding[];
  conclusions: string;
  createdAt: string;
  updatedAt: string;
}

/** Assessment-state dashboard payload (every metric states its basis). */
export interface ComplianceDashboard {
  scope: { assessmentId: string | null; label: string };
  basis: string;
  requirements: {
    total: number;
    applicable: number;
    notApplicable: number;
    assessed: number;
    compliant: number;
    partiallyCompliant: number;
    nonCompliant: number;
    notAssessed: number;
    pendingVerification: number;
    criticalGaps: number;
  };
  implementation: {
    actionsTotal: number;
    open: number;
    overdue: number;
    completed: number;
    verified: number;
  };
  evidence: {
    total: number;
    verified: number;
    pendingReview: number;
    rejected: number;
    expiredOrSuperseded: number;
  };
  audits: {
    upcoming: Array<{ id: string; title: string; scheduledAt: string | null }>;
    openFindings: number;
  };
  /** Implemented ≠ compliant — stated explicitly for the UI. */
  disclaimers: string[];
}
