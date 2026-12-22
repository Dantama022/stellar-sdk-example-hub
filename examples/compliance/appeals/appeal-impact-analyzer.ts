import { AppealError } from './errors';
import { AppealImpact, DownstreamTask, ReconsiderationDecision, ReviewDecision } from './types';

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return [...a].sort().join('\n') === [...b].sort().join('\n');
}

export function analyzeImpact(
  decision: ReviewDecision,
  result: ReconsiderationDecision,
): AppealImpact {
  let effectiveOutcome = decision.outcome;
  let effectiveConditions = [...decision.conditions];
  let affected: string[] = [];

  if (result.outcome === 'overturned') {
    if (!result.revisedOutcome || result.revisedOutcome === decision.outcome) {
      throw new AppealError(
        'invalid_reconsideration',
        'An overturned decision needs a revised outcome that differs from the original.',
      );
    }
    effectiveOutcome = result.revisedOutcome;
    effectiveConditions = [...(result.revisedConditions ?? [])];
    affected = result.affectedVerificationIds ?? decision.verificationIds;
  } else if (result.outcome === 'modified') {
    effectiveOutcome = result.revisedOutcome ?? decision.outcome;
    effectiveConditions = [...(result.revisedConditions ?? decision.conditions)];
    if (
      effectiveOutcome === decision.outcome &&
      sameSet(effectiveConditions, decision.conditions)
    ) {
      throw new AppealError(
        'invalid_reconsideration',
        'A modified decision must change the outcome or the conditions.',
      );
    }
    affected = result.affectedVerificationIds ?? decision.verificationIds;
  } else if (result.outcome === 'returned_for_verification') {
    affected = result.affectedVerificationIds ?? decision.verificationIds;
  }

  const unknown = affected.filter((id) => !decision.verificationIds.includes(id));
  if (unknown.length > 0) {
    throw new AppealError(
      'invalid_reconsideration',
      `Unknown verification ids for this decision: ${unknown.join(', ')}.`,
    );
  }

  return {
    originalOutcome: decision.outcome,
    effectiveOutcome,
    effectiveConditions,
    changesEffectiveDecision:
      effectiveOutcome !== decision.outcome || !sameSet(effectiveConditions, decision.conditions),
    verificationIdsToRevalidate: [...affected],
    technicalVerification: 'not_established_by_appeal',
  };
}

export function buildDownstreamTasks(
  appealId: string,
  decisionId: string,
  outcome: ReconsiderationDecision['outcome'],
  impact: AppealImpact,
  now: string,
): DownstreamTask[] {
  const type =
    outcome === 'returned_for_verification' ? 'renewed_verification' : 'revalidate_verification';
  const tasks: DownstreamTask[] = impact.verificationIdsToRevalidate.map((verificationId) => ({
    taskId: `${appealId}:${type}:${verificationId}`,
    type,
    decisionId,
    verificationId,
    createdAt: now,
    status: 'open',
  }));
  if (impact.changesEffectiveDecision) {
    tasks.push({
      taskId: `${appealId}:update_decision_record`,
      type: 'update_decision_record',
      decisionId,
      createdAt: now,
      status: 'open',
    });
  }
  return tasks;
}
