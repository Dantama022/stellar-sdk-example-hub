import { parseTime, trackDeadline } from './deadline-tracker';
import {
  MonitoredStage,
  MonitoredWorkflow,
  Severity,
  SlaOutcome,
  SlaPolicy,
  SlaStage,
  StageEvaluation,
} from './types';

const DEFAULT_WARN = 0.8;

export function severityFor(actualMs: number, expectedMs: number): Severity {
  const ratio = actualMs / expectedMs;
  return ratio >= 2 ? 'critical' : ratio >= 1.5 ? 'major' : 'minor';
}

function evaluateStage(
  wf: MonitoredWorkflow,
  policy: SlaPolicy,
  stage: SlaStage,
  run: MonitoredStage,
  nowMs: number,
): StageEvaluation {
  const sla = policy.stages[stage]!;
  const base = {
    workflowId: wf.workflowId,
    workflowType: wf.workflowType,
    stage,
    policyId: policy.policyId,
    policyVersion: policy.version,
    expectedMs: sla.maxDurationMs,
    errorClass: run.errorClass,
    evaluatedAt: nowMs,
  };
  const notEvaluable = (reason: string, completed: boolean): StageEvaluation => ({
    ...base,
    outcome: 'not_evaluable',
    completed,
    reason,
  });

  const started = parseTime(run.startedAt);
  const hasCompletion = run.completedAt !== undefined && run.completedAt !== null;
  const completedAt = hasCompletion ? parseTime(run.completedAt) : undefined;

  if (started === undefined) return notEvaluable('missing or invalid start time', hasCompletion);
  if (hasCompletion && completedAt === undefined)
    return notEvaluable('invalid completion time', true);

  if (completedAt !== undefined) {
    if (completedAt < started)
      return notEvaluable('completion precedes start (clock inconsistency)', true);
    // Completed stages use the ACTUAL duration, regardless of what status says now.
    const actual = completedAt - started;
    const outcome: SlaOutcome =
      actual <= sla.maxDurationMs ? 'completed_within_sla' : 'completed_after_sla';
    return {
      ...base,
      outcome,
      actualMs: actual,
      completed: true,
      ...(outcome === 'completed_after_sla'
        ? { severity: severityFor(actual, sla.maxDurationMs) }
        : {}),
    };
  }

  const d = trackDeadline(started, sla.maxDurationMs, nowMs);
  if (!d) return notEvaluable('start time is in the future (clock inconsistency)', false);
  const warnAt = (sla.warnAtRatio ?? DEFAULT_WARN) * sla.maxDurationMs;
  const outcome: SlaOutcome = d.overdue
    ? 'breached'
    : d.elapsedMs >= warnAt
      ? 'approaching_deadline'
      : 'within_sla';
  return {
    ...base,
    outcome,
    actualMs: d.elapsedMs,
    remainingMs: d.remainingMs,
    completed: false,
    ...(d.overdue ? { severity: severityFor(d.elapsedMs, sla.maxDurationMs) } : {}),
  };
}

/**
 * Evaluates every stage that has monitoring data and an SLA. Stages that were
 * never reached produce nothing (they cannot be late yet). Pure function: it
 * has no way to sign, submit or modify a transaction.
 */
export function evaluateWorkflow(
  wf: MonitoredWorkflow,
  policy: SlaPolicy,
  nowMs: number,
): StageEvaluation[] {
  if (!policy.enabled) return [];
  const out: StageEvaluation[] = [];
  for (const stage of Object.keys(policy.stages) as SlaStage[]) {
    const run = wf.stages.find((s) => s.stage === stage);
    if (run) out.push(evaluateStage(wf, policy, stage, run, nowMs));
  }
  return out;
}
