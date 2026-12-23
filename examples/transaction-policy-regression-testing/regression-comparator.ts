import { evaluateEnvelopeAgainstPolicy } from '../transaction-policy-engine/decision-engine';
import { PolicyEvaluationReport } from '../transaction-policy-engine/types';
import { validateEnvelopeFixture, validatePolicyVersionRecord } from './test-case-schema';
import { buildExplanationText, DEFAULT_DETERMINISTIC_TIMESTAMP } from './test-runner';
import {
  PolicyChangeAcknowledgement,
  PolicyVersionComparisonReport,
  PolicyVersionDifference,
  PolicyVersionRecord,
  RegressionFixture,
  RuleOutcomeChange,
} from './types';

export class PolicyComparisonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PolicyComparisonError';
  }
}

export interface ComparePolicyVersionsOptions {
  evaluatedAt?: string;
  acknowledgements?: PolicyChangeAcknowledgement[];
}

function compareRuleResults(
  baseline: PolicyEvaluationReport,
  candidate: PolicyEvaluationReport,
): RuleOutcomeChange[] {
  const baselineByRule = new Map(baseline.ruleResults.map((result) => [result.ruleId, result]));
  const candidateByRule = new Map(candidate.ruleResults.map((result) => [result.ruleId, result]));
  const ruleIds = Array.from(
    new Set([...baselineByRule.keys(), ...candidateByRule.keys()]),
  ).sort();

  const changes: RuleOutcomeChange[] = [];
  for (const ruleId of ruleIds) {
    const baselineResult = baselineByRule.get(ruleId);
    const candidateResult = candidateByRule.get(ruleId);
    const baselineOutcome = baselineResult?.outcome ?? null;
    const candidateOutcome = candidateResult?.outcome ?? null;
    const baselineStatus = baselineResult?.status ?? null;
    const candidateStatus = candidateResult?.status ?? null;
    const baselineReason = baselineResult?.reason ?? null;
    const candidateReason = candidateResult?.reason ?? null;

    const outcomeChanged = baselineOutcome !== candidateOutcome;
    const statusChanged = baselineStatus !== candidateStatus;
    const reasonChanged = baselineReason !== candidateReason;

    if (outcomeChanged || statusChanged || reasonChanged) {
      changes.push({
        ruleId,
        baselineOutcome,
        candidateOutcome,
        baselineStatus,
        candidateStatus,
        baselineReason,
        candidateReason,
        outcomeChanged,
        statusChanged,
        reasonChanged,
      });
    }
  }

  return changes;
}

function findAcknowledgement(
  acknowledgements: PolicyChangeAcknowledgement[],
  fixtureId: string,
  baselineDecision: PolicyVersionDifference['baselineDecision'],
  candidateDecision: PolicyVersionDifference['candidateDecision'],
): PolicyChangeAcknowledgement | undefined {
  return acknowledgements.find(
    (acknowledgement) =>
      acknowledgement &&
      acknowledgement.fixtureId === fixtureId &&
      acknowledgement.baselineDecision === baselineDecision &&
      acknowledgement.candidateDecision === candidateDecision &&
      typeof acknowledgement.reason === 'string' &&
      acknowledgement.reason.trim().length > 0 &&
      typeof acknowledgement.acknowledgedBy === 'string' &&
      acknowledgement.acknowledgedBy.trim().length > 0,
  );
}

function evaluateFixture(
  fixture: RegressionFixture,
  record: PolicyVersionRecord,
  evaluatedAt: string,
): PolicyEvaluationReport {
  const report = evaluateEnvelopeAgainstPolicy(fixture.input, record.policy, { evaluatedAt });
  if (report.errors.length > 0) {
    throw new PolicyComparisonError(
      `Evaluation errors for fixture "${fixture.id}" with ${record.policyId}@${record.version}: ${report.errors.join('; ')}`,
    );
  }
  return report;
}

/**
 * Evaluates the same fixtures against two versions of a policy and reports
 * decision, rule-outcome, explanation, and manual-review differences.
 * Decision changes must be explicitly acknowledged before exitCode becomes 0.
 */
export function comparePolicyVersions(
  fixtures: RegressionFixture[],
  baseline: PolicyVersionRecord,
  candidate: PolicyVersionRecord,
  options: ComparePolicyVersionsOptions = {},
): PolicyVersionComparisonReport {
  const baselineValidation = validatePolicyVersionRecord(baseline);
  if (!baselineValidation.valid) {
    throw new PolicyComparisonError(
      `Invalid baseline policy: ${baselineValidation.errors.join('; ')}`,
    );
  }
  const candidateValidation = validatePolicyVersionRecord(candidate);
  if (!candidateValidation.valid) {
    throw new PolicyComparisonError(
      `Invalid candidate policy: ${candidateValidation.errors.join('; ')}`,
    );
  }
  if (baseline.policyId !== candidate.policyId) {
    throw new PolicyComparisonError(
      `Cannot compare different policies: "${baseline.policyId}" vs "${candidate.policyId}"`,
    );
  }

  const seenFixtureIds = new Set<string>();
  for (const fixture of fixtures) {
    if (!fixture || typeof fixture.id !== 'string' || !fixture.id.trim()) {
      throw new PolicyComparisonError('Each fixture must have a non-empty id.');
    }
    if (seenFixtureIds.has(fixture.id)) {
      throw new PolicyComparisonError(`Duplicate fixture id: "${fixture.id}"`);
    }
    seenFixtureIds.add(fixture.id);
    const validation = validateEnvelopeFixture(fixture.input);
    if (!validation.valid) {
      throw new PolicyComparisonError(
        `Invalid fixture "${fixture.id}": ${validation.errors.join('; ')}`,
      );
    }
  }

  const evaluatedAt = options.evaluatedAt ?? DEFAULT_DETERMINISTIC_TIMESTAMP;
  const acknowledgements = options.acknowledgements ?? [];
  const differences: PolicyVersionDifference[] = [];

  for (const fixture of fixtures) {
    const baselineReport = evaluateFixture(fixture, baseline, evaluatedAt);
    const candidateReport = evaluateFixture(fixture, candidate, evaluatedAt);
    const ruleChanges = compareRuleResults(baselineReport, candidateReport);
    const baselineExplanation = buildExplanationText(baselineReport);
    const candidateExplanation = buildExplanationText(candidateReport);
    const decisionChanged = baselineReport.decision !== candidateReport.decision;
    const manualReviewChanged =
      (baselineReport.decision === 'manual_review') !==
      (candidateReport.decision === 'manual_review');
    const explanationChanged = baselineExplanation !== candidateExplanation;

    if (!decisionChanged && !manualReviewChanged && !explanationChanged && ruleChanges.length === 0) {
      continue;
    }

    const acknowledgement = decisionChanged
      ? findAcknowledgement(
          acknowledgements,
          fixture.id,
          baselineReport.decision,
          candidateReport.decision,
        )
      : undefined;

    differences.push({
      fixtureId: fixture.id,
      policyId: baseline.policyId,
      baselineVersion: baseline.version,
      candidateVersion: candidate.version,
      baselineDecision: baselineReport.decision,
      candidateDecision: candidateReport.decision,
      decisionChanged,
      newlyRejected: baselineReport.decision === 'allow' && candidateReport.decision === 'deny',
      newlyApproved: baselineReport.decision === 'deny' && candidateReport.decision === 'allow',
      manualReviewChanged,
      explanationChanged,
      baselineExplanation,
      candidateExplanation,
      ruleChanges,
      acknowledged: acknowledgement !== undefined,
      acknowledgement,
      requiresAcknowledgment: decisionChanged && acknowledgement === undefined,
    });
  }

  const unexpectedDifferences = differences.filter((difference) => difference.requiresAcknowledgment);
  const acknowledgedDifferences = differences.filter((difference) => difference.acknowledged);

  return {
    policyId: baseline.policyId,
    baselineVersion: baseline.version,
    candidateVersion: candidate.version,
    evaluatedAt,
    deterministic: true,
    transactionsSubmitted: 0,
    differences,
    unexpectedDifferences,
    acknowledgedDifferences,
    requiresAcknowledgment: unexpectedDifferences.length > 0,
    exitCode: unexpectedDifferences.length > 0 ? 1 : 0,
    summary: {
      totalFixtures: fixtures.length,
      changedFixtures: differences.length,
      unexpectedChanges: unexpectedDifferences.length,
      acknowledgedChanges: acknowledgedDifferences.length,
      newlyRejected: differences.filter((difference) => difference.newlyRejected).length,
      newlyApproved: differences.filter((difference) => difference.newlyApproved).length,
    },
  };
}
