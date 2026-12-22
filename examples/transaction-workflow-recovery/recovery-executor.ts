import { AuditRecorder } from './audit-recorder';
import { FileCheckpointStore } from './checkpoint-store';
import { assertSafeToRun, RetryRefusedError } from './retry-manager';
import { RecoveryDecision, SIDE_EFFECT_STAGES, Stage, WorkflowCheckpoint } from './types';

/** Application callbacks. Recovery code itself never builds, signs or submits. */
export interface StageActions {
  /** Re-checks sequence, time bounds, etc. Must be side-effect free. */
  revalidate(cp: WorkflowCheckpoint): Promise<{ ok: boolean; reasons: string[] }>;
  run(stage: Stage, cp: WorkflowCheckpoint): Promise<{ txHash?: string } | void>;
}

export interface Authorization {
  /** Stages the operator explicitly authorised. Signing and submission are separate. */
  stages: Stage[];
}

export interface ExecutionResult {
  executed: boolean;
  dryRun: boolean;
  stage?: Stage;
  reason: string;
}

export interface ExecuteOptions {
  dryRun?: boolean;
  authorization?: Authorization;
  now?: () => string;
}

export async function executeRecovery(
  cp: WorkflowCheckpoint,
  decision: RecoveryDecision,
  actions: StageActions,
  store: FileCheckpointStore,
  audit: AuditRecorder,
  options: ExecuteOptions = {},
): Promise<ExecutionResult> {
  const dryRun = options.dryRun ?? false;
  const stage = decision.stage;
  const refuse = (reason: string): ExecutionResult => {
    audit.record('recovery_outcome', { executed: false, reason });
    return { executed: false, dryRun, stage, reason };
  };

  if (decision.decision !== 'resume_stage' && decision.decision !== 'retry_safe_operation') {
    return refuse(`Decision "${decision.decision}" is not executable automatically`);
  }
  if (!stage) return refuse('Decision names no stage');

  const needsAuth = decision.requiresAuthorization || SIDE_EFFECT_STAGES.includes(stage);
  if (needsAuth && !options.authorization?.stages.includes(stage)) {
    return refuse(`"${stage}" requires explicit authorization`);
  }

  try {
    assertSafeToRun(cp, stage);
  } catch (e) {
    if (e instanceof RetryRefusedError) return refuse(e.message);
    throw e;
  }

  if (dryRun) {
    audit.record('stage_resumed', { stage, dryRun: true });
    return {
      executed: false,
      dryRun: true,
      stage,
      reason: `Dry run: would ${decision.decision} "${stage}"; no action taken`,
    };
  }

  const check = await actions.revalidate(cp);
  if (!check.ok) return refuse(`Revalidation failed: ${check.reasons.join('; ')}`);

  const at = (options.now ?? (() => new Date().toISOString()))();
  const next: WorkflowCheckpoint = {
    ...cp,
    stages: [...cp.stages, { stage, status: 'started', at }],
    updatedAt: at,
  };
  await store.save(next); // persist intent BEFORE acting so a crash is detectable
  audit.record('stage_resumed', { stage, dryRun: false });

  try {
    const result = await actions.run(stage, next);
    const done: WorkflowCheckpoint = {
      ...next,
      ...(result && result.txHash ? { txHash: result.txHash } : {}),
      stages: [...next.stages.slice(0, -1), { stage, status: 'completed', at }],
      updatedAt: at,
    };
    await store.save(done);
    audit.record('recovery_outcome', { executed: true, stage });
    return { executed: true, dryRun: false, stage, reason: `"${stage}" completed` };
  } catch (e) {
    // The started record stays: the stage may or may not have taken effect.
    audit.record('recovery_outcome', {
      executed: false,
      stage,
      error: (e as Error).message.slice(0, 200),
    });
    return {
      executed: false,
      dryRun: false,
      stage,
      reason: `"${stage}" threw; outcome uncertain, checkpoint left as started`,
    };
  }
}
