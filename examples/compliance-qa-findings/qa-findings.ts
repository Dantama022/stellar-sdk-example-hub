import { Actor, Finding, FindingInput, FindingStatus, FindingsConfig } from './types';

export const FINDINGS_NOTICE =
  'Application-level QA findings only. Findings are not Stellar ledger events; transaction hashes are references. Recurring findings indicate where to look, not misconduct.';

export type FindingErrorCode =
  | 'duplicate_finding'
  | 'missing_evidence_reference'
  | 'invalid_input'
  | 'invalid_classification'
  | 'invalid_transition'
  | 'unauthorized_transition'
  | 'missing_owner'
  | 'verification_failed'
  | 'verification_required'
  | 'duplicate_closure'
  | 'not_found';

export class FindingError extends Error {
  constructor(
    public readonly code: FindingErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'FindingError';
  }
}

export const ALLOWED_TRANSITIONS: Record<FindingStatus, FindingStatus[]> = {
  detected: ['classified'],
  classified: ['assigned'],
  assigned: ['investigating'],
  investigating: ['remediation_proposed'],
  remediation_proposed: ['remediation_approved', 'investigating'],
  remediation_approved: ['remediation_implemented'],
  remediation_implemented: ['verified', 'reopened'],
  verified: ['closed', 'reopened'],
  closed: ['reopened'],
  reopened: ['classified', 'assigned', 'investigating'],
};

export const DEFAULT_FINDINGS_CONFIG: FindingsConfig = {
  transitionRoles: {
    detected: ['qa_reviewer'],
    classified: ['qa_reviewer', 'compliance_manager'],
    assigned: ['compliance_manager'],
    investigating: ['remediation_owner'],
    remediation_proposed: ['remediation_owner'],
    remediation_approved: ['compliance_manager'],
    remediation_implemented: ['remediation_owner'],
    verified: ['verifier'],
    closed: ['compliance_manager'],
    reopened: ['compliance_manager', 'verifier'],
  },
  requiredVerifications: 1,
  recurrenceThreshold: 3,
  dueSoonDays: 7,
};

/** In-memory findings store. All status changes go through `transition`, which writes the audit trail. */
export class FindingsRegistry {
  readonly config: FindingsConfig;
  private readonly findings = new Map<string, Finding>();
  private readonly dedupe = new Map<string, string>();

  constructor(
    config: Partial<FindingsConfig> = {},
    readonly clock: () => string = () => new Date().toISOString(),
  ) {
    this.config = { ...DEFAULT_FINDINGS_CONFIG, ...config };
  }

  create(input: FindingInput, actor: Actor): Finding {
    if (!input.findingId?.trim()) throw new FindingError('invalid_input', 'findingId is required');
    if (!input.evidenceId?.trim() || !input.qaReviewId?.trim()) {
      throw new FindingError(
        'missing_evidence_reference',
        `Finding "${input.findingId}" needs evidenceId and qaReviewId`,
      );
    }
    if (!Number.isInteger(input.affectedRecords) || input.affectedRecords < 1) {
      throw new FindingError('invalid_input', 'affectedRecords must be a positive integer');
    }
    this.authorize(actor, 'detected');
    if (this.findings.has(input.findingId)) {
      throw new FindingError('duplicate_finding', `Finding "${input.findingId}" already exists`);
    }
    const key = dedupeKey(input);
    const existing = this.dedupe.get(key);
    if (existing) {
      throw new FindingError(
        'duplicate_finding',
        `Same observation already recorded as "${existing}"`,
      );
    }
    const at = this.clock();
    const finding: Finding = {
      ...input,
      signals: [...input.signals],
      status: 'detected',
      detectedAt: at,
      escalated: false,
      classificationHistory: [],
      remediationActions: [],
      dependencies: [],
      verifications: [],
      audit: [],
    };
    this.findings.set(finding.findingId, finding);
    this.dedupe.set(key, finding.findingId);
    this.audit(
      finding,
      actor.actorId,
      'detected',
      `Finding detected in QA review ${input.qaReviewId}`,
      undefined,
      'detected',
    );
    return finding;
  }

  get(findingId: string): Finding {
    const f = this.findings.get(findingId);
    if (!f) throw new FindingError('not_found', `Unknown finding "${findingId}"`);
    return f;
  }

  list(): Finding[] {
    return [...this.findings.values()].sort((a, b) => a.findingId.localeCompare(b.findingId));
  }

  authorize(actor: Actor, to: FindingStatus): void {
    const allowed = this.config.transitionRoles[to];
    if (!actor.roles.some((r) => allowed.includes(r))) {
      throw new FindingError(
        'unauthorized_transition',
        `${actor.actorId} (${actor.roles.join(',') || 'no roles'}) may not move a finding to ${to}`,
      );
    }
  }

  /** Validates and applies a status change, recording one audit event. */
  transition(finding: Finding, to: FindingStatus, actor: Actor, details: string): void {
    if (finding.status === 'closed' && to === 'closed') {
      throw new FindingError(
        'duplicate_closure',
        `Finding "${finding.findingId}" is already closed`,
      );
    }
    if (!ALLOWED_TRANSITIONS[finding.status].includes(to)) {
      throw new FindingError(
        'invalid_transition',
        `Finding "${finding.findingId}": ${finding.status} -> ${to} is not allowed`,
      );
    }
    this.authorize(actor, to);
    const from = finding.status;
    finding.status = to;
    this.audit(finding, actor.actorId, to, details, from, to);
  }

  audit(
    finding: Finding,
    actorId: string,
    action: string,
    details: string,
    fromStatus?: FindingStatus,
    toStatus?: FindingStatus,
  ): void {
    finding.audit.push({
      sequence: finding.audit.length,
      at: this.clock(),
      actorId,
      action,
      fromStatus,
      toStatus,
      details,
    });
  }
}

function dedupeKey(i: FindingInput): string {
  return `${i.qaReviewId}|${i.evidenceId}|${[...i.signals].sort().join(',')}`;
}

/** Checks the audit trail is contiguous, starts at detection and replays to the current status. */
export function verifyAuditTrail(finding: Finding): { complete: boolean; issues: string[] } {
  const issues: string[] = [];
  finding.audit.forEach((e, i) => {
    if (e.sequence !== i) issues.push(`sequence gap at index ${i} (found ${e.sequence})`);
  });
  if (finding.audit[0]?.toStatus !== 'detected') issues.push('first event is not detection');
  let status: FindingStatus | undefined;
  for (const e of finding.audit) {
    if (!e.toStatus) continue;
    if (status !== undefined && e.fromStatus !== status) {
      issues.push(`event ${e.sequence} starts from ${e.fromStatus}, expected ${status}`);
    }
    status = e.toStatus;
  }
  if (status !== finding.status)
    issues.push(`audit ends at ${status}, finding is ${finding.status}`);
  return { complete: issues.length === 0, issues };
}
