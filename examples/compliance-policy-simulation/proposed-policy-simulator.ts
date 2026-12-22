import { evaluateScenarioAgainstPolicy } from './simulation-model';
import { PolicyConfiguration, PolicyDecision, PolicyRule, ScenarioInput } from './types';

export interface PolicyParameterChanges {
  readonly newVersion: string;
  readonly maxAmountWithoutApprovalOverride?: number;
  readonly additionalRequiredEvidence?: readonly string[];
  readonly minSignersRequiredOverride?: number;
}

/**
 * Clones and mutates a policy configuration into a proposed snapshot without altering the baseline.
 */
export function buildProposedPolicy(
  baseline: PolicyConfiguration,
  changes: PolicyParameterChanges
): PolicyConfiguration {
  const updatedRules: PolicyRule[] = baseline.rules.map((rule) => {
    const nextCondition = { ...rule.condition };
    if (
      changes.maxAmountWithoutApprovalOverride !== undefined &&
      nextCondition.maxAmountWithoutApproval !== undefined
    ) {
      return {
        ...rule,
        condition: {
          ...nextCondition,
          maxAmountWithoutApproval: changes.maxAmountWithoutApprovalOverride,
        },
      };
    }
    if (
      changes.minSignersRequiredOverride !== undefined &&
      nextCondition.minSignersRequired !== undefined
    ) {
      return {
        ...rule,
        condition: {
          ...nextCondition,
          minSignersRequired: changes.minSignersRequiredOverride,
        },
      };
    }
    return rule;
  });

  if (changes.additionalRequiredEvidence && changes.additionalRequiredEvidence.length > 0) {
    updatedRules.push({
      id: 'RULE-PROPOSED-EVIDENCE',
      description: 'Proposed additional evidence requirement',
      enabled: true,
      priority: 5,
      condition: {
        requiredEvidenceTypes: changes.additionalRequiredEvidence,
      },
      outcomeOnMatch: 'REQUIRES_ADDITIONAL_APPROVAL',
    });
  }

  return {
    ...baseline,
    version: changes.newVersion,
    rules: updatedRules,
  };
}

/**
 * Simulates all scenarios against the proposed policy configuration.
 */
export function simulateProposedPolicy(
  scenarios: readonly ScenarioInput[],
  proposedPolicy: PolicyConfiguration
): readonly PolicyDecision[] {
  return scenarios.map((s) => evaluateScenarioAgainstPolicy(s, proposedPolicy));
}
