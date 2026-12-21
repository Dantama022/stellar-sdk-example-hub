import {
  Interruption,
  Reconciliation,
  RecoveryDecision,
  STAGES,
  WorkflowCheckpoint,
} from './types';

export interface RecoveryReport {
  workflowId: string;
  txFingerprint?: string;
  txHash?: string;
  networkPassphrase: string;
  sourceAccount: string;
  lastCheckpointAt: string;
  interruption: Interruption;
  reconciliation: Reconciliation;
  recommendation: RecoveryDecision;
  completedStages: string[];
  pendingStages: string[];
  warnings: string[];
}

export function buildReport(
  cp: WorkflowCheckpoint,
  interruption: Interruption,
  reconciliation: Reconciliation,
  recommendation: RecoveryDecision,
): RecoveryReport {
  const completed = STAGES.filter((s) =>
    cp.stages.some((r) => r.stage === s && r.status === 'completed'),
  );
  const warnings: string[] = [];
  if (cp.submissionAttempts.some((a) => a.outcome === 'unknown'))
    warnings.push('A submission attempt has an unknown outcome; do not resubmit without review.');
  if (reconciliation.status === 'unavailable')
    warnings.push('Network state could not be read; results are provisional.');
  if (reconciliation.expired) warnings.push('Transaction time bounds have expired.');
  if (reconciliation.sequenceConflict) warnings.push('Account sequence already consumed.');
  if (recommendation.requiresFreshValidation)
    warnings.push('Fresh validation is required before continuing.');
  return {
    workflowId: cp.workflowId,
    txFingerprint: cp.txFingerprint,
    txHash: cp.txHash,
    networkPassphrase: cp.networkPassphrase,
    sourceAccount: cp.sourceAccount,
    lastCheckpointAt: cp.updatedAt,
    interruption,
    reconciliation,
    recommendation,
    completedStages: completed,
    pendingStages: STAGES.filter((s) => !completed.includes(s)),
    warnings,
  };
}

export const reportToJson = (r: RecoveryReport): string => JSON.stringify(r, null, 2);

export function reportToText(r: RecoveryReport): string {
  return [
    `Workflow ${r.workflowId}`,
    `  network: ${r.networkPassphrase}   source: ${r.sourceAccount}`,
    `  tx: ${r.txHash ?? 'n/a'}   fingerprint: ${r.txFingerprint ?? 'n/a'}`,
    `  last checkpoint: ${r.lastCheckpointAt}`,
    `  interruption: ${r.interruption.kind}${r.interruption.stage ? ` at ${r.interruption.stage}` : ''} (${r.interruption.note})`,
    `  network: ${r.reconciliation.status}`,
    `  completed: ${r.completedStages.join(', ') || 'none'}`,
    `  pending:   ${r.pendingStages.join(', ') || 'none'}`,
    `  RECOMMENDATION: ${r.recommendation.decision}${r.recommendation.stage ? ` (${r.recommendation.stage})` : ''}`,
    `    ${r.recommendation.explanation}`,
    ...r.warnings.map((w) => `  ! ${w}`),
  ].join('\n');
}
