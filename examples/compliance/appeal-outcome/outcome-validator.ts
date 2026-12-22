import { Appeal } from '../appeals/types';
import { ImplementationError } from './errors';
import {
  AppealSource,
  ImplementationConfig,
  ImplementationOutcome,
  ImplementationRequest,
} from './types';

export interface ValidatedOutcome {
  appeal: Appeal;
  outcome: ImplementationOutcome;
}

function invalid(message: string): never {
  throw new ImplementationError('invalid_outcome', message);
}

export function validateOutcome(
  request: ImplementationRequest,
  source: AppealSource,
  config: ImplementationConfig,
): ValidatedOutcome {
  let appeal: Appeal;
  try {
    appeal = source.getAppeal(request.appealId);
    source.getDecision(request.decisionId);
  } catch (error) {
    throw new ImplementationError('not_found', (error as Error).message);
  }
  if (
    !request.actor.roles.some((r) => config.implementerRoles.includes(r)) ||
    request.actor.actorId === appeal.submittedBy
  ) {
    throw new ImplementationError(
      'unauthorized',
      `${request.actor.actorId} may not implement this outcome.`,
    );
  }
  if (appeal.decisionId !== request.decisionId) {
    invalid('The appeal does not reference this decision.');
  }
  if (appeal.history.some((h) => h.to === 'withdrawn')) invalid('The appeal was withdrawn.');
  if (!appeal.finalOutcome || !appeal.impact) invalid('The appeal review is not complete.');

  const final = appeal.reconsiderations[appeal.reconsiderations.length - 1];
  if (final?.outcome !== appeal.finalOutcome) {
    invalid('The final outcome does not match the recorded reconsideration.');
  }
  if (final.originalDecisionId !== appeal.decisionId || !final.reviewerId || !final.reason) {
    invalid('The reconsideration record is incomplete.');
  }
  if (appeal.status !== appeal.finalOutcome && appeal.status !== 'closed') {
    invalid(`Appeal status ${appeal.status} contradicts its final outcome.`);
  }
  const changes = appeal.impact.changesEffectiveDecision;
  if (
    (appeal.finalOutcome === 'upheld' && changes) ||
    (['overturned', 'modified'].includes(appeal.finalOutcome) && !changes)
  ) {
    invalid(`Outcome ${appeal.finalOutcome} contradicts its impact analysis.`);
  }
  const outcome: ImplementationOutcome =
    appeal.finalOutcome === 'returned_for_verification'
      ? 'returned_for_revalidation'
      : appeal.finalOutcome;
  return { appeal, outcome };
}
