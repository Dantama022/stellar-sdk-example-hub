/**
 * Appeal evidence assessment and reviewer decision support (ISSUE-538).
 *
 * Run: npx ts-node examples/compliance/appeal-evidence/index.ts [--json]
 */
import { formatDecisionSupportReport } from './appeal-evidence-report';
import { ASSESSED_AT, config, makeInput, observations, scenarios } from './fixtures';
import { buildDecisionSupportReport, DecisionSupportReport } from './reviewer-decision-support';

export * from './types';
export * from './appeal-evidence-normalizer';
export * from './original-evidence-comparator';
export * from './evidence-reliability-checker';
export * from './evidence-relevance-assessor';
export * from './reviewer-decision-support';
export * from './appeal-evidence-report';
export * from './horizon-observation-source';

export async function runEvidenceAssessmentDemo(): Promise<Record<string, DecisionSupportReport>> {
  const reports: Record<string, DecisionSupportReport> = {};
  for (const [name, evidence] of Object.entries(scenarios)) {
    reports[name] = await buildDecisionSupportReport(
      makeInput(evidence),
      config,
      ASSESSED_AT,
      observations,
    );
  }
  return reports;
}

if (require.main === module) {
  void runEvidenceAssessmentDemo().then((reports) => {
    if (process.argv.includes('--json')) {
      console.log(JSON.stringify(reports, null, 2));
      return;
    }
    for (const [name, report] of Object.entries(reports)) {
      console.log(`\n=== ${name} ===\n${formatDecisionSupportReport(report)}`);
    }
  });
}
