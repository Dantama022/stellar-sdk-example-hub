/**
 * Stellar Transaction Compliance Evidence Review Quality Assurance Sampling and Audit
 * Selection Engine (ISSUE-526).
 *
 * Run: npx ts-node examples/compliance-qa-sampling/index.ts
 */
import { DEFAULT_INDEPENDENCE_RULES, assignQaTasks } from './qa-assignment';
import { InMemoryReviewDataSource, QaSamplingEngine } from './qa-sampling';
import { exportSamplingRun, generateCoverageReport } from './qa-sampling-reports';
import { ReviewRecord, RiskLevel } from './types';

export * from './types';
export * from './qa-sampling-model';
export * from './qa-random-sampling';
export * from './qa-stratified-sampling';
export * from './qa-risk-weighted-sampling';
export * from './qa-sampling';
export * from './qa-assignment';
export * from './qa-sampling-reports';

export function syntheticReviews(count: number): ReviewRecord[] {
  const cats = ['payment-retention', 'sanctions-screening', 'account-closure'];
  const risks: RiskLevel[] = ['low', 'medium', 'high', 'critical'];
  return Array.from({ length: count }, (_, i) => ({
    reviewId: `rv-${String(i + 1).padStart(3, '0')}`,
    evidenceId: `ev-${i + 1}`,
    reviewerId: `rev-${['ana', 'ben', 'cy'][i % 3]}`,
    category: cats[i % cats.length],
    outcome: i % 5 === 0 ? 'escalated_for_specialist' : 'approved_for_retention',
    policyId: 'retention-policy',
    policyVersion: i < count / 2 ? '2' : '3',
    riskClassification: risks[i % risks.length],
    completedAt: new Date(Date.UTC(2026, 10, 1 + (i % 28))).toISOString(),
    status: i % 11 === 10 ? 'withdrawn' : 'completed',
    transactionHash: (i + 1).toString(16).padStart(64, '0'),
    escalated: i % 5 === 0,
    riskIndicators: { previousQaFailure: i % 7 === 0, missingDocumentation: i % 4 === 1 },
  }));
}

export function runDemo(): void {
  const now = '2026-12-01T09:00:00.000Z';
  const engine = new QaSamplingEngine(
    new InMemoryReviewDataSource(syntheticReviews(40)),
    () => now,
  );
  const run = engine.execute({
    runId: 'qa-2026-11-risk',
    strategy: 'risk_weighted',
    seed: 20261201,
    sampleSize: 6,
  });
  assignQaTasks(
    run,
    [{ reviewerId: 'rev-ana' }, { reviewerId: 'rev-dee' }, { reviewerId: 'rev-eli' }],
    DEFAULT_INDEPENDENCE_RULES,
    'qa-lead',
    now,
  );
  console.log('Reproducible:', engine.reproduce(run.runId).identical);
  console.log(JSON.stringify(generateCoverageReport(run, now), null, 2));
  console.log(JSON.stringify(exportSamplingRun(run).selections, null, 2));
}

if (require.main === module) {
  runDemo();
}
