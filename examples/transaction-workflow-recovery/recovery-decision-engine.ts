import { hasUncertainSubmission } from './retry-manager';
import {
  IDEMPOTENT_STAGES,
  Interruption,
  RecoveryDecision,
  Reconciliation,
  SIDE_EFFECT_STAGES,
  Stage,
  WorkflowCheckpoint,
} from './types';

export interface DecisionInput {
  checkpoint: WorkflowCheckpoint;
  interruption: Interruption;
  reconciliation: Reconciliation;
  /** Fingerprint of the transaction as it exists now, if the app rebuilt it. */
  currentFingerprint?: string;
}

function decision(
  d: Partial<RecoveryDecision> & Pick<RecoveryDecision, 'decision' | 'explanation' | 'evidence'>,
): RecoveryDecision {
  return {
    requiresAuthorization: false,
    requiresFreshValidation: false,
    safeToAutomate: false,
    ...d,
  };
}

/**
 * Pure function: same inputs, same decision. Uncertain outcomes are never
 * converted into "failed", and a transaction is never resubmitted automatically.
 */
export function decideRecovery(input: DecisionInput): RecoveryDecision {
  const { checkpoint: cp, interruption: i, reconciliation: r } = input;
  const evidence = [i.note, ...r.evidence];

  if (cp.finalStatus === 'confirmed' || r.status === 'confirmed') {
    return decision({
      decision: 'workflow_completed',
      explanation:
        'The transaction is confirmed on the network; nothing to resume. Persist the confirmation and close the workflow.',
      evidence,
      safeToAutomate: true,
    });
  }
  if (cp.finalStatus) {
    return decision({
      decision: 'recovery_blocked',
      explanation: `Workflow is terminal ("${cp.finalStatus}"); recovery will not reopen it.`,
      evidence,
    });
  }

  const contentsChanged =
    !!input.currentFingerprint &&
    !!cp.txFingerprint &&
    input.currentFingerprint !== cp.txFingerprint;
  if (contentsChanged) {
    const mayHaveSubmitted =
      hasUncertainSubmission(cp) ||
      cp.submissionAttempts.length > 0 ||
      cp.stages.some((s) => s.stage === 'submission');
    if (mayHaveSubmitted) {
      return decision({
        decision: 'require_resubmission_review',
        explanation:
          'Transaction contents changed after a submission may have occurred. A human must confirm the earlier attempt cannot still land before anything is rebuilt.',
        evidence: [...evidence, 'fingerprint changed'],
        requiresFreshValidation: true,
      });
    }
    return decision({
      decision: 'resume_stage',
      stage: 'validation',
      explanation:
        'Transaction contents changed since the checkpoint; restart from validation so earlier results are not reused.',
      evidence: [...evidence, 'fingerprint changed'],
      requiresFreshValidation: true,
      safeToAutomate: true,
    });
  }

  if (!i.interrupted) {
    return decision({
      decision: 'recovery_blocked',
      explanation: 'Workflow is not interrupted but is not confirmed either; inspect it manually.',
      evidence,
    });
  }

  const stage = i.stage as Stage;
  const afterSigning =
    stage === 'submission' ||
    stage === 'confirmation' ||
    hasUncertainSubmission(cp) ||
    cp.submissionAttempts.length > 0;

  if (afterSigning) {
    if (r.status === 'failed_on_network') {
      return decision({
        decision: 'require_resubmission_review',
        stage,
        explanation:
          'The network reports the transaction as failed. Rebuilding and resubmitting needs a reviewer to confirm the cause first.',
        evidence,
        requiresFreshValidation: true,
      });
    }
    if (r.expired || r.sequenceConflict) {
      return decision({
        decision: 'require_resubmission_review',
        stage,
        explanation: r.expired
          ? 'Time bounds have passed and the transaction was not seen on the network; it can no longer be included. A reviewer must approve a rebuild.'
          : 'The account sequence has already advanced past this transaction without it being seen; it can no longer be included. A reviewer must approve a rebuild.',
        evidence,
        requiresFreshValidation: true,
      });
    }
    if (r.status === 'unavailable' || r.status === 'not_found' || r.status === 'no_hash') {
      if (r.status === 'no_hash' && stage === 'submission') {
        return decision({
          decision: 'require_manual_intervention',
          stage,
          explanation:
            'Submission was interrupted and no transaction hash was persisted, so the network cannot be queried. Manual investigation is required.',
          evidence,
        });
      }
      return decision({
        decision: 'await_network_confirmation',
        stage: 'confirmation',
        explanation:
          r.status === 'unavailable'
            ? 'Network lookup was unavailable; that is uncertainty, not proof of failure. Re-check (read-only) before any other action.'
            : 'The transaction is not yet visible but may still be included until its time bounds expire. Keep polling; do not resubmit.',
        evidence,
        safeToAutomate: true,
      });
    }
  }

  if (IDEMPOTENT_STAGES.includes(stage)) {
    return decision({
      decision: i.kind === 'between_stages' ? 'resume_stage' : 'retry_safe_operation',
      stage,
      explanation: `"${stage}" has no external side effects and can be re-run safely.`,
      evidence,
      requiresFreshValidation: stage !== 'preparation',
      safeToAutomate: true,
    });
  }
  if (SIDE_EFFECT_STAGES.includes(stage) || stage === 'approval') {
    return decision({
      decision: 'resume_stage',
      stage,
      explanation:
        stage === 'approval'
          ? 'Approval must be given again by an authorised approver.'
          : `"${stage}" is a deliberate action; resume only with explicit authorization after revalidation.`,
      evidence,
      requiresAuthorization: true,
      requiresFreshValidation: true,
    });
  }
  return decision({
    decision: 'require_manual_intervention',
    stage,
    explanation: 'No safe automatic recovery path.',
    evidence,
  });
}
