import { ScenarioInput } from './types';

export interface ScenarioValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
}

/**
 * Validates scenario inputs and ensures no private keys or secret seeds are present.
 * Time complexity: O(S * F) where S is scenarios and F is fields per scenario.
 */
export function validateScenarios(scenarios: readonly ScenarioInput[]): ScenarioValidationResult {
  const errors: string[] = [];
  const seenIds = new Set<string>();

  for (const s of scenarios) {
    if (!s.scenarioId || s.scenarioId.trim().length === 0) {
      errors.push('Scenario missing scenarioId.');
    } else if (seenIds.has(s.scenarioId)) {
      errors.push(`Duplicate scenarioId detected: ${s.scenarioId}`);
    } else {
      seenIds.add(s.scenarioId);
    }

    // Guard against accidental Stellar secret seed exposure (S... 56 chars)
    const serialized = JSON.stringify(s);
    if (/\bS[A-Z2-7]{55}\b/.test(serialized)) {
      errors.push(`Scenario ${s.scenarioId} appears to contain a Stellar secret seed.`);
    }

    if (s.signerCount < 0) {
      errors.push(`Scenario ${s.scenarioId} has negative signerCount.`);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}
