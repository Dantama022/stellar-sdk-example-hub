import { ApprovalManager } from './approval-manager';
import {
  ApprovalRequest,
  ApprovalWorkflowConfig,
  ReadinessEvaluation,
  ReadinessState,
  SignatureValidationSummary,
} from './types';

export function evaluateAuthorizationReadiness(
  config: ApprovalWorkflowConfig,
  request: ApprovalRequest,
  signatureSummary: SignatureValidationSummary,
  currentEnvelopeFingerprint: string,
  expectedNetworkPassphrase: string,
  now: Date = new Date(),
): ReadinessEvaluation {
  const manager = new ApprovalManager(config);
  const activeDecisions = manager.getActiveDecisions(request);

  const approvalsReceived = Array.from(activeDecisions.values()).filter((d) => d === 'approve').length;
  const hasRejection = Array.from(activeDecisions.values()).some((d) => d === 'reject');
  const expired = Boolean(request.expiresAt && now.getTime() > Date.parse(request.expiresAt));
  const envelopeMatchesApproved = currentEnvelopeFingerprint === request.envelopeFingerprint;
  const networkMatches =
    expectedNetworkPassphrase === request.networkPassphrase &&
    config.allowedNetworks.includes(request.networkId);

  const applicationApprovalSatisfied = approvalsReceived >= config.requiredApprovals && !hasRejection;
  const stellarSignatureAuthSatisfied = signatureSummary.satisfied;

  const outstandingRequirements: string[] = [];
  if (!envelopeMatchesApproved) {
    outstandingRequirements.push('Transaction envelope fingerprint no longer matches the approved request.');
  }
  if (!networkMatches) {
    outstandingRequirements.push('Transaction network does not match the expected/allowed network.');
  }
  if (expired) {
    outstandingRequirements.push('Approval request has expired.');
  }
  if (hasRejection) {
    outstandingRequirements.push('One or more authorized participants rejected the request.');
  }
  if (!applicationApprovalSatisfied && !hasRejection) {
    outstandingRequirements.push(
      `Application approvals incomplete (${approvalsReceived}/${config.requiredApprovals}).`,
    );
  }
  if (!stellarSignatureAuthSatisfied) {
    outstandingRequirements.push(
      `Stellar signer weight incomplete (${signatureSummary.validAuthorizedWeight}/${signatureSummary.requiredWeight ?? 'unknown'}).`,
    );
  }

  let state: ReadinessState;
  if (!envelopeMatchesApproved || !networkMatches) {
    state = 'invalid';
  } else if (expired) {
    state = 'expired';
  } else if (hasRejection) {
    state = 'rejected';
  } else if (!applicationApprovalSatisfied) {
    state = 'pending_approval';
  } else if (!stellarSignatureAuthSatisfied) {
    state = signatureSummary.totalSubmitted === 0 ? 'approval_complete' : 'awaiting_signatures';
  } else {
    state = 'ready_for_submission';
  }

  return {
    state,
    applicationApprovalSatisfied,
    stellarSignatureAuthSatisfied,
    envelopeMatchesApproved,
    networkMatches,
    expired,
    approvalsReceived,
    approvalsRequired: config.requiredApprovals,
    validAuthorizedWeight: signatureSummary.validAuthorizedWeight,
    requiredWeight: signatureSummary.requiredWeight,
    outstandingRequirements,
  };
}
