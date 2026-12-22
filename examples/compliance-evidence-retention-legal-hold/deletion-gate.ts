import { LegalHoldManager } from './legal-hold-manager';
import { RetentionAuditTrail } from './retention-audit-trail';
import { RetentionPolicyError } from './retention-policy';
import {
  DeletionEvaluation,
  DeletionRequest,
  LegalHold,
  RetentionAssignment,
  RetentionEvidenceInput,
  RetentionPolicy,
} from './types';

export class DeletionGate {
  constructor(
    private readonly holdManager: LegalHoldManager,
    private readonly auditTrail: RetentionAuditTrail = new RetentionAuditTrail(),
  ) {}

  evaluateDeletion(
    request: DeletionRequest,
    evidence: RetentionEvidenceInput,
    policy: RetentionPolicy | undefined,
    assignment: RetentionAssignment | undefined,
    asOf: string,
  ): DeletionEvaluation {
    const requirements = policy?.deletionEligibilityRequirements;
    const isExpired = assignment ? Date.parse(asOf) >= Date.parse(assignment.expirationDate) : false;
    const activeHolds: LegalHold[] = this.holdManager.activeHoldsForEvidence(
      evidence.evidenceId,
      evidence,
    );
    const applicableHoldIds = activeHolds.map((h) => h.holdId);
    const blockingReasons: string[] = [];

    if (!assignment) {
      blockingReasons.push('No frozen retention assignment exists for this evidence');
    }
    if (requirements?.requiresExpiration && !isExpired) {
      blockingReasons.push(
        assignment
          ? `Retention period has not expired (expiration ${assignment.expirationDate})`
          : 'Retention period has not expired',
      );
    }
    if (requirements?.requiresNoActiveLegalHold && activeHolds.length > 0) {
      blockingReasons.push(`Active legal hold(s) block deletion: ${applicableHoldIds.join(', ')}`);
    }
    if (requirements?.requiresAuthorization && !request.authorizationReference) {
      blockingReasons.push('Separate deletion authorization reference is required');
    }
    if (
      requirements?.requiresAuthorization &&
      !requirements.authorizedRoles.includes(request.requesterRole)
    ) {
      blockingReasons.push(
        `Requester role '${request.requesterRole}' is not authorized to approve deletion`,
      );
    }

    let decision: DeletionEvaluation['decision'];
    if (blockingReasons.length === 0) {
      decision = 'approved';
    } else if (
      blockingReasons.length === 1 &&
      blockingReasons[0].includes('authorization reference')
    ) {
      decision = 'requires_authorization';
    } else {
      decision = 'denied';
    }

    const explanation =
      `Expiration is not deletion: expired=${isExpired}; ` +
      `active holds=${applicableHoldIds.length}; ` +
      `decision=${decision}. ` +
      (blockingReasons.length > 0
        ? `Blocking reasons: ${blockingReasons.join('; ')}`
        : 'All deletion eligibility requirements satisfied.');

    const evaluation: DeletionEvaluation = {
      requestId: request.requestId,
      evidenceId: evidence.evidenceId,
      evaluatedAt: asOf,
      isExpired,
      expirationDate: assignment?.expirationDate,
      eligibleForDeletion: decision === 'approved',
      blockingReasons,
      applicableHoldIds,
      requiredAuthorization: requirements?.requiresAuthorization ?? true,
      policyRequirements: requirements ?? {
        requiresExpiration: true,
        requiresNoActiveLegalHold: true,
        requiresAuthorization: true,
        authorizedRoles: [],
      },
      decision,
      explanation,
    };

    this.auditTrail.record({
      timestamp: asOf,
      actorId: request.requestedBy,
      kind: decision === 'approved' ? 'deletion_approved' : 'deletion_denied',
      evidenceId: evidence.evidenceId,
      policyId: policy?.policyId,
      details: explanation,
    });

    return evaluation;
  }

  executeDeletion(
    evaluation: DeletionEvaluation,
    actorId: string,
    asOf: string,
  ): { deleted: true; decisionId: string } {
    if (evaluation.decision !== 'approved' || !evaluation.eligibleForDeletion) {
      throw new RetentionPolicyError(
        `Deletion of ${evaluation.evidenceId} is not authorized: ${evaluation.blockingReasons.join('; ')}`,
      );
    }
    const decision = this.auditTrail.record({
      timestamp: asOf,
      actorId,
      kind: 'deletion_executed',
      evidenceId: evaluation.evidenceId,
      details: `Executed authorized deletion for request ${evaluation.requestId}`,
    });
    return { deleted: true, decisionId: decision.decisionId };
  }
}
