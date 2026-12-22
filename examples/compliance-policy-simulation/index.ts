import { evaluateBaselinePolicy } from './baseline-evaluator';
import { compareDecisions } from './decision-comparator';
import { analyzeImpact } from './impact-analyzer';
import { buildProposedPolicy, simulateProposedPolicy } from './proposed-policy-simulator';
import { runRegressionChecks } from './regression-checker';
import { formatSimulationReportMarkdown } from './report-generator';
import { buildReproducibilityMetadata } from './reproducibility';
import { loadDeterministicScenarios } from './scenario-manager';
import { validateScenarios } from './scenario-validator';
import { PolicyConfiguration, SimulationReport } from './types';

export function runCompliancePolicySimulationDemo(): SimulationReport {
  const baselineConfig: PolicyConfiguration = {
    policyId: 'STELLAR-COMPLIANCE-CORE',
    version: '1.0.0',
    evaluatorVersion: '1.0.0',
    defaultOutcome: 'ALLOWED',
    rules: [
      {
        id: 'RULE-NETWORK',
        description: 'Restrict to PUBLIC and TESTNET',
        enabled: true,
        priority: 1,
        condition: { allowedNetworks: ['PUBLIC', 'TESTNET'] },
        outcomeOnMatch: 'DENIED',
      },
      {
        id: 'RULE-MIN-SIGNERS',
        description: 'Require at least 2 signers',
        enabled: true,
        priority: 2,
        condition: { minSignersRequired: 2 },
        outcomeOnMatch: 'DENIED',
      },
      {
        id: 'RULE-AUTO-APPROVAL-LIMIT',
        description: 'Require additional approval above 5000 XLM',
        enabled: true,
        priority: 3,
        condition: { maxAmountWithoutApproval: 5000 },
        outcomeOnMatch: 'REQUIRES_ADDITIONAL_APPROVAL',
      },
    ],
  };

  const scenarios = loadDeterministicScenarios();
  const validation = validateScenarios(scenarios);
  if (!validation.valid) {
    throw new Error(`Scenario validation failed: ${validation.errors.join('; ')}`);
  }

  const baselineResult = evaluateBaselinePolicy(scenarios, baselineConfig);
  const proposedConfig = buildProposedPolicy(baselineConfig, {
    newVersion: '1.1.0-proposed',
    maxAmountWithoutApprovalOverride: 2500,
    additionalRequiredEvidence: ['SOURCE_ACCOUNT_CHECK'],
  });

  const proposedDecisions = simulateProposedPolicy(scenarios, proposedConfig);
  const differences = compareDecisions(baselineResult.decisions, proposedDecisions);
  const impactMetrics = analyzeImpact(scenarios, differences);
  const regressionFindings = runRegressionChecks(differences, proposedDecisions);
  const reproducibility = buildReproducibilityMetadata(
    'SIM-2026-12-22-001',
    baselineConfig,
    proposedConfig,
    scenarios,
    proposedDecisions
  );

  const safetyWarnings: string[] = [];
  if (impactMetrics.coverageWarning) safetyWarnings.push(impactMetrics.coverageWarning);
  if (baselineResult.incompleteCount > 0) {
    safetyWarnings.push(
      `${baselineResult.incompleteCount} scenario(s) had incomplete evaluation data.`
    );
  }

  return {
    simulationId: 'SIM-2026-12-22-001',
    simulationTimestamp: '2026-12-22T14:58:00.000Z',
    disclaimer:
      'Simulated outcomes represent application-level compliance policy decisions, not Stellar ledger execution results.',
    baselineConfig,
    proposedConfig,
    baselineDecisions: baselineResult.decisions,
    proposedDecisions,
    differences,
    impactMetrics,
    regressionFindings,
    safetyWarnings,
    reproducibility,
  };
}

if (require.main === module) {
  const report = runCompliancePolicySimulationDemo();
  console.log(formatSimulationReportMarkdown(report));
}
