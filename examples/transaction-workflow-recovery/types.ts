/** Types for transaction workflow recovery (ISSUE-471). */

export const STAGES = [
  'preparation',
  'validation',
  'simulation',
  'approval',
  'signing',
  'submission',
  'confirmation',
] as const;
export type Stage = (typeof STAGES)[number];

export interface StageRecord {
  stage: Stage;
  status: 'started' | 'completed' | 'failed';
  at: string;
}

export interface SubmissionAttempt {
  attemptId: string;
  txHash: string;
  at: string;
  /** 'unknown' = the call timed out or the process died before a response. NOT a failure. */
  outcome: 'accepted' | 'rejected' | 'unknown';
}

/**
 * Persisted per-workflow state. Contains NO secrets: only public identifiers,
 * the transaction hash/fingerprint and lifecycle bookkeeping.
 */
export interface WorkflowCheckpoint {
  version: 1;
  workflowId: string;
  networkPassphrase: string;
  sourceAccount: string;
  /** Hash of the unsigned transaction contents; changes when the contents change. */
  txFingerprint?: string;
  /** Network transaction hash (known once the transaction is built for this network). */
  txHash?: string;
  /** The transaction's own sequence number (decimal string). */
  txSequence?: string;
  /** Unix seconds; maxTime 0 means no expiry. */
  timeBounds?: { minTime: number; maxTime: number };
  stages: StageRecord[];
  submissionAttempts: SubmissionAttempt[];
  finalStatus?: 'confirmed' | 'failed' | 'expired';
  updatedAt: string;
}

export type InterruptionKind =
  | 'none'
  | 'incomplete_stage' // a stage started and never completed
  | 'result_unpersisted_possible' // side-effecting stage started: it may have completed unseen
  | 'between_stages'; // last stage completed, next one never started

export interface Interruption {
  interrupted: boolean;
  kind: InterruptionKind;
  /** Stage that was interrupted, or the next stage to run for `between_stages`. */
  stage?: Stage;
  lastCompletedStage?: Stage;
  note: string;
}

export interface NetworkTxStatus {
  status: 'SUCCESS' | 'FAILED' | 'NOT_FOUND';
  ledger?: number;
}

/** Injected so the example runs offline; back it with Horizon/RPC in real use. */
export interface NetworkLookup {
  getTransaction(hash: string): Promise<NetworkTxStatus>;
  getAccountSequence(account: string): Promise<string>;
}

export interface Reconciliation {
  status: 'confirmed' | 'failed_on_network' | 'not_found' | 'unavailable' | 'no_hash';
  hashesChecked: string[];
  /** The account sequence has already reached/passed this transaction's sequence. */
  sequenceConflict: boolean;
  /** Time bounds have passed (wall clock vs maxTime). */
  expired: boolean;
  evidence: string[];
}

export type RecoveryDecisionType =
  | 'resume_stage'
  | 'retry_safe_operation'
  | 'await_network_confirmation'
  | 'require_resubmission_review'
  | 'require_manual_intervention'
  | 'workflow_completed'
  | 'recovery_blocked';

export interface RecoveryDecision {
  decision: RecoveryDecisionType;
  stage?: Stage;
  explanation: string;
  evidence: string[];
  /** Signing and submission always need explicit authorization. */
  requiresAuthorization: boolean;
  requiresFreshValidation: boolean;
  /** True only for read-only / idempotent operations. */
  safeToAutomate: boolean;
}

export const SIDE_EFFECT_STAGES: readonly Stage[] = ['signing', 'submission'];
export const IDEMPOTENT_STAGES: readonly Stage[] = [
  'preparation',
  'validation',
  'simulation',
  'confirmation',
];
