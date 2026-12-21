import { Stage, WorkflowCheckpoint } from './types';

export class RetryRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RetryRefusedError';
  }
}

export function isStageCompleted(cp: WorkflowCheckpoint, stage: Stage): boolean {
  return cp.stages.some((s) => s.stage === stage && s.status === 'completed');
}

export function hasUncertainSubmission(cp: WorkflowCheckpoint): boolean {
  return cp.submissionAttempts.some((a) => a.outcome === 'unknown');
}

/** Idempotency gate used before ANY stage is re-run. */
export function assertSafeToRun(
  cp: WorkflowCheckpoint,
  stage: Stage,
  currentFingerprint?: string,
): void {
  if (isStageCompleted(cp, stage))
    throw new RetryRefusedError(`"${stage}" already completed; it will not be repeated`);
  if (currentFingerprint && cp.txFingerprint && currentFingerprint !== cp.txFingerprint) {
    throw new RetryRefusedError(
      'Transaction contents changed since the checkpoint; fresh validation is required first',
    );
  }
  if (stage === 'submission' && hasUncertainSubmission(cp)) {
    throw new RetryRefusedError(
      'A previous submission attempt has an unknown outcome; resubmission needs manual review',
    );
  }
}

export function nextAttemptId(cp: WorkflowCheckpoint): string {
  return `${cp.workflowId}-attempt-${cp.submissionAttempts.length + 1}`;
}
