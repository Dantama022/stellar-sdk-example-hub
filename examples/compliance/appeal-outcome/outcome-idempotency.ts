import { createHash } from 'crypto';
import { Appeal } from '../appeals/types';

/** The same finalized outcome always yields the same operation id. */
export function operationId(appeal: Appeal): string {
  const final = appeal.reconsiderations[appeal.reconsiderations.length - 1];
  const seed = [appeal.appealId, appeal.decisionId, final.outcome, final.decidedAt].join('|');
  return `op-${createHash('sha256').update(seed).digest('hex').slice(0, 16)}`;
}
