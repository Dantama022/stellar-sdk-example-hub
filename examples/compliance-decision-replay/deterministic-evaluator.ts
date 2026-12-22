import { evaluateSnapshotDeterministically, validateHistoricalRecord } from './replay-model';
import { PolicySnapshotLoader } from './policy-snapshot-loader';
import { HistoricalDecisionRecord, ReplayExecutionResult, ReplayStatus } from './types';

const SUPPORTED_EVALUATOR_VERSIONS = new Set(['1.0.0', '1.1.0']);

export function replayHistoricalDecision(
  record: HistoricalDecisionRecord,
  policyLoader: PolicySnapshotLoader,
  replayExecutionId: string,
  verificationTimestamp: string
): ReplayExecutionResult {
  const recordErrors = validateHistoricalRecord(record);
  if (recordErrors.length > 0) {
    return {
      replayExecutionId,
      decisionId: record.decisionId,
      status: 'UNVERIFIABLE_HISTORICAL_DECISION',
      originalOutcome: record.originalOutcome,
      replayedOutcome: null,
      originalExplanation: record.originalExplanation,
      replayedExplanation: null,
      missingDependencies: recordErrors,
      reason: `Historical record incomplete: ${recordErrors.join('; ')}`,
      verificationTimestamp,
    };
  }

  if (!SUPPORTED_EVALUATOR_VERSIONS.has(record.evaluatorVersion)) {
    return {
      replayExecutionId,
      decisionId: record.decisionId,
      status: 'INCOMPLETE_REPLAY',
      originalOutcome: record.originalOutcome,
      replayedOutcome: null,
      originalExplanation: record.originalExplanation,
      replayedExplanation: null,
      missingDependencies: [`evaluator:${record.evaluatorVersion}`],
      reason: `Evaluator version ${record.evaluatorVersion} is unavailable.`,
      verificationTimestamp,
    };
  }

  const policyLoad = policyLoader.load(record.originalPolicyId, record.originalPolicyVersion);
  if (!policyLoad.snapshot) {
    return {
      replayExecutionId,
      decisionId: record.decisionId,
      status: 'INCOMPLETE_REPLAY',
      originalOutcome: record.originalOutcome,
      replayedOutcome: null,
      originalExplanation: record.originalExplanation,
      replayedExplanation: null,
      missingDependencies: [`policy:${record.originalPolicyId}@${record.originalPolicyVersion}`],
      reason: policyLoad.error ?? 'Missing policy snapshot.',
      verificationTimestamp,
    };
  }

  const replayed = evaluateSnapshotDeterministically(record.inputSnapshot, policyLoad.snapshot);

  let status: ReplayStatus;
  let reason: string;
  if (replayed.outcome !== record.originalOutcome) {
    status = 'OUTCOME_MISMATCH';
    reason = `Original outcome ${record.originalOutcome} differs from replayed outcome ${replayed.outcome}.`;
  } else if (replayed.explanation !== record.originalExplanation) {
    status = 'OUTCOME_MATCH_EXPLANATION_DIFF';
    reason = 'Outcome matches, but explanation text differs.';
  } else {
    status = 'EXACT_MATCH';
    reason = 'Replayed outcome and explanation match historical record.';
  }

  return {
    replayExecutionId,
    decisionId: record.decisionId,
    status,
    originalOutcome: record.originalOutcome,
    replayedOutcome: replayed.outcome,
    originalExplanation: record.originalExplanation,
    replayedExplanation: replayed.explanation,
    missingDependencies: [],
    reason,
    verificationTimestamp,
  };
}
