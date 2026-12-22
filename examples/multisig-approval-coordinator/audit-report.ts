import {
  ApprovalAuditReport,
  ApprovalRequest,
  ReadinessEvaluation,
  SignatureValidationSummary,
} from './types';

export const MULTISIG_DISCLAIMER =
  'Application-level approval participants are distinct from Stellar protocol-level account signers. An application approval never constitutes a valid cryptographic signature. This tool does not store private keys or automatically submit transactions.';

export function generateApprovalAuditReport(
  request: ApprovalRequest,
  signatureValidation: SignatureValidationSummary,
  readiness: ReadinessEvaluation,
  generatedAt: string = new Date().toISOString(),
): ApprovalAuditReport {
  return {
    requestId: request.requestId,
    transactionHash: request.transactionHash,
    envelopeFingerprint: request.envelopeFingerprint,
    networkId: request.networkId,
    sourceAccount: request.sourceAccount,
    policyVersion: request.policyVersion,
    generatedAt,
    decisions: request.decisions,
    signatureValidation,
    readiness,
    disclaimer: MULTISIG_DISCLAIMER,
  };
}

export function formatApprovalReportAsJson(report: ApprovalAuditReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatApprovalReportAsConsole(report: ApprovalAuditReport): string {
  const lines: string[] = [
    '=== Multi-Signature Approval & Authorization Report ===',
    `Request ID:          ${report.requestId}`,
    `Policy Version:      ${report.policyVersion}`,
    `Network:             ${report.networkId}`,
    `Source Account:      ${report.sourceAccount}`,
    `Tx Hash:             ${report.transactionHash}`,
    `Readiness State:     ${report.readiness.state.toUpperCase()}`,
    `App Approvals:       ${report.readiness.approvalsReceived}/${report.readiness.approvalsRequired} (${report.readiness.applicationApprovalSatisfied ? 'SATISFIED' : 'PENDING'})`,
    `Stellar Signatures:  weight ${report.readiness.validAuthorizedWeight}/${report.readiness.requiredWeight ?? 'unknown'} (${report.readiness.stellarSignatureAuthSatisfied ? 'SATISFIED' : 'PENDING'})`,
  ];

  if (report.readiness.outstandingRequirements.length > 0) {
    lines.push('', 'Outstanding Requirements:');
    for (const req of report.readiness.outstandingRequirements) {
      lines.push(`  - ${req}`);
    }
  }

  lines.push('', `Disclaimer: ${report.disclaimer}`);
  return lines.join('\n');
}
