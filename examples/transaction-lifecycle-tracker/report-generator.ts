import { LifecycleReport } from './types';

export function formatLifecycleReportAsJson(report: LifecycleReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatLifecycleReportAsConsole(report: LifecycleReport): string {
  const lines: string[] = [
    '=== Transaction Lifecycle Report ===',
    `Tx Hash:       ${report.transaction.transactionHash}`,
    `Fingerprint:   ${report.transaction.envelopeFingerprint}`,
    `Network:       ${report.transaction.networkId}`,
    `Source:        ${report.transaction.sourceAccount}`,
    `Current State: ${report.currentState.toUpperCase()}`,
    `Transitions:   ${report.transitions.length}`,
  ];

  for (const t of report.transitions) {
    lines.push(
      `  - ${t.timestamp} | ${t.fromState} -> ${t.toState} (by ${t.actor})${t.message ? `: ${t.message}` : ''}`,
    );
  }

  if (report.preflight) {
    lines.push(`Preflight:     ${report.preflight.status.toUpperCase()} - ${report.preflight.summary}`);
  }
  if (report.simulation) {
    lines.push(`Simulation:    ${report.simulation.status.toUpperCase()}`);
  }
  if (report.approvalAndSignatures) {
    const a = report.approvalAndSignatures;
    lines.push(
      `Approvals:     ${a.applicationApprovalsReceived}/${a.applicationApprovalsRequired} | Signatures weight: ${a.stellarWeightCollected}/${a.stellarWeightRequired}`,
    );
  }
  if (report.submissionAttempts.length > 0) {
    lines.push(`Submissions:   ${report.submissionAttempts.length} attempt(s)`);
  }
  if (report.confirmation) {
    lines.push(
      `Confirmation:  ${report.confirmation.status.toUpperCase()}${report.confirmation.ledger !== undefined ? ` (ledger ${report.confirmation.ledger})` : ''}`,
    );
  }

  if (report.outstandingRequirements.length > 0) {
    lines.push('Outstanding:');
    for (const req of report.outstandingRequirements) {
      lines.push(`  - ${req}`);
    }
  }

  if (report.errors.length > 0) {
    lines.push('Errors:');
    for (const err of report.errors) {
      lines.push(`  ! ${err}`);
    }
  }

  return lines.join('\n');
}
