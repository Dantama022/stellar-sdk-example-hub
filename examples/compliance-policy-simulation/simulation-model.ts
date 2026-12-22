import { PolicyConfiguration, PolicyDecision, ScenarioInput } from './types';

/**
 * Deterministic policy evaluation model.
 * Evaluates a single scenario against a policy configuration in O(R log R + R * E)
 * where R is the number of rules and E is the number of evidence/operation checks.
 */
export function evaluateScenarioAgainstPolicy(
  scenario: ScenarioInput,
  policy: PolicyConfiguration
): PolicyDecision {
  const missingFields: string[] = [];
  if (!scenario.metadataComplete) {
    missingFields.push('metadataComplete');
  }
  if (Number.isNaN(scenario.amountXlm) || scenario.amountXlm < 0) {
    missingFields.push('amountXlm');
  }

  if (missingFields.length > 0) {
    return {
      scenarioId: scenario.scenarioId,
      policyVersion: policy.version,
      outcome: 'INSUFFICIENT_INFORMATION',
      triggeredRuleIds: [],
      explanations: [`Scenario missing or invalid required fields: ${missingFields.join(', ')}`],
      incomplete: true,
      missingFields,
    };
  }

  const sortedRules = [...policy.rules]
    .filter((r) => r.enabled)
    .sort((a, b) => a.priority - b.priority);

  const triggeredRuleIds: string[] = [];
  const explanations: string[] = [];
  let finalOutcome = policy.defaultOutcome;

  const providedEvidenceSet = new Set(scenario.providedEvidenceTypes);

  for (const rule of sortedRules) {
    const cond = rule.condition;
    let matched = false;

    if (cond.allowedNetworks && !cond.allowedNetworks.includes(scenario.network)) {
      matched = true;
      explanations.push(`[${rule.id}] Network ${scenario.network} is not in allowed networks.`);
    } else if (
      cond.restrictedOperations &&
      cond.restrictedOperations.includes(scenario.operationCategory)
    ) {
      matched = true;
      explanations.push(`[${rule.id}] Operation ${scenario.operationCategory} is restricted.`);
    } else if (
      cond.minSignersRequired !== undefined &&
      scenario.signerCount < cond.minSignersRequired
    ) {
      matched = true;
      explanations.push(
        `[${rule.id}] Signer count ${scenario.signerCount} is below required ${cond.minSignersRequired}.`
      );
    } else if (cond.requiredEvidenceTypes && cond.requiredEvidenceTypes.length > 0) {
      const missingEvidence = cond.requiredEvidenceTypes.filter(
        (ev) => !providedEvidenceSet.has(ev)
      );
      if (missingEvidence.length > 0) {
        matched = true;
        explanations.push(
          `[${rule.id}] Missing required evidence: ${missingEvidence.join(', ')}.`
        );
      }
    } else if (
      cond.requiresManualReviewAboveAmount !== undefined &&
      scenario.amountXlm > cond.requiresManualReviewAboveAmount
    ) {
      matched = true;
      explanations.push(
        `[${rule.id}] Amount ${scenario.amountXlm} XLM exceeds manual review threshold ${cond.requiresManualReviewAboveAmount} XLM.`
      );
    } else if (
      cond.maxAmountWithoutApproval !== undefined &&
      scenario.amountXlm > cond.maxAmountWithoutApproval
    ) {
      matched = true;
      explanations.push(
        `[${rule.id}] Amount ${scenario.amountXlm} XLM exceeds auto-approval threshold ${cond.maxAmountWithoutApproval} XLM.`
      );
    }

    if (matched) {
      triggeredRuleIds.push(rule.id);
      finalOutcome = rule.outcomeOnMatch;
      break;
    }
  }

  if (triggeredRuleIds.length === 0) {
    explanations.push(`No restrictive rules triggered; applied default outcome ${finalOutcome}.`);
  }

  return {
    scenarioId: scenario.scenarioId,
    policyVersion: policy.version,
    outcome: finalOutcome,
    triggeredRuleIds,
    explanations,
    incomplete: false,
    missingFields: [],
  };
}
