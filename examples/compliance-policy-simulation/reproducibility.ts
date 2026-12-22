import * as crypto from 'crypto';
import {
  PolicyConfiguration,
  PolicyDecision,
  ReproducibilityMetadata,
  ScenarioInput,
} from './types';

function canonicalHash(value: unknown): string {
  const json = JSON.stringify(value);
  return crypto.createHash('sha256').update(json).digest('hex');
}

export function buildReproducibilityMetadata(
  simulationId: string,
  baseline: PolicyConfiguration,
  proposed: PolicyConfiguration,
  scenarios: readonly ScenarioInput[],
  proposedDecisions: readonly PolicyDecision[]
): ReproducibilityMetadata {
  const datasetVersion = scenarios[0]?.datasetVersion ?? 'UNKNOWN';
  return {
    simulationId,
    baselinePolicyVersion: baseline.version,
    proposedPolicyVersion: proposed.version,
    datasetVersion,
    evaluatorVersion: proposed.evaluatorVersion,
    inputFingerprint: canonicalHash({ baseline, proposed, scenarios }),
    outputFingerprint: canonicalHash(proposedDecisions),
  };
}
