/**
 * Compliance evidence retention policy conflict detection (ISSUE-520),
 * policy impact assessment with migration planning (ISSUE-521),
 * backup/recovery (ISSUE-546), DR readiness (ISSUE-547),
 * recovery drill orchestration (ISSUE-548), and drill analysis/remediation (ISSUE-549).
 *
 * Run: npx ts-node examples/compliance/index.ts
 */
import { buildMigrationJsonReport } from './retention-migration-verification';
import { approveMigration, executeMigration, verifyMigration } from './retention-migration-approval';
import { assessEvidenceImpact, comparePolicies } from './retention-policy-impact';
import { buildMigrationPlan } from './retention-policy-migration';
import { resolveRetentionRequirements } from './retention-conflict-resolution';
import {
  buildRetentionJsonReport,
  simulateRetentionEvaluation,
} from './retention-policy-simulation';
import { matchPolicies } from './retention-policy-matching';
import { EvidenceRecord, RetentionPolicy } from './types';

// ISSUE-520 & ISSUE-521 exports
export * from './types';
export * from './retention-policy-matching';
export * from './retention-policy-conflicts';
export * from './retention-conflict-resolution';
export * from './retention-policy-simulation';
export * from './retention-policy-impact';
export * from './retention-policy-migration';
export * from './retention-migration-approval';
export * from './retention-migration-verification';

// ISSUE-546: Backup, integrity verification, recovery planning & restoration
export * from './backup-recovery-types';
export * from './backup-planner';
export * from './backup-creator';
export * from './backup-integrity-verifier';
export * from './recovery-planner';
export * from './dataset-restorer';
export * from './recovery-validator';
export * from './backup-recovery-report';
export { runBackupRecoveryDemo } from './backup-recovery';

// ISSUE-547: Disaster recovery readiness, freshness, RPO/RTO & coverage
export * from './dr-readiness-types';
export * from './dr-freshness-evaluator';
export * from './dr-rpo-rto-evaluator';
export * from './dr-coverage-analyzer';
export * from './dr-redundancy-checker';
export * from './dr-readiness-evaluator';
export * from './dr-readiness-report';
export { runDrReadinessDemo } from './dr-readiness';

// ISSUE-548: Recovery drill orchestrator, safety controls & checkpoints
export * from './drill-types';
export * from './drill-safety-guard';
export * from './drill-scenario-library';
export * from './drill-checkpoint-store';
export * from './drill-orchestrator';
export * from './drill-report';
export { runRecoveryDrillDemo } from './recovery-drill';

// ISSUE-549: Drill results analysis, remediation tracking & regressions
export * from './drill-analysis-types';
export * from './drill-failure-classifier';
export * from './drill-results-analyzer';
export * from './drill-remediation-tracker';
export * from './drill-remediation-effectiveness';
export * from './drill-regression-detector';
export * from './drill-analysis-report';
export { runDrillAnalysisDemo } from './drill-analysis';

function makePolicy(overrides: Partial<RetentionPolicy> = {}): RetentionPolicy {
  return {
    policyId: 'operational-retention',
    policyVersion: '1.0.0',
    status: 'active',
    priority: 10,
    scope: { evidenceCategories: ['transaction_evidence'] },
    retentionDurationDays: 365,
    deletionEligibility: 'deletion_requires_review',
    legalHoldInteraction: 'overridden_by_legal_hold',
    effectiveFrom: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeEvidence(overrides: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return {
    evidenceId: 'ev-synthetic-1',
    category: 'transaction_evidence',
    reference: {
      network: 'testnet',
      transactionHash: 'synthetic-tx-hash-0001',
    },
    collectedAt: '2026-06-01T00:00:00.000Z',
    legalHolds: [],
    policyHistory: [],
    ...overrides,
  };
}

export function runDemo(): void {
  const timestamp = '2026-12-22T00:00:00.000Z';

  // ---- ISSUE-520: conflict detection, resolution, and simulation ----
  const evidence = makeEvidence({
    legalHolds: [{ holdId: 'hold-litigation-1', active: true, description: 'Ongoing investigation' }],
  });
  const investigationPolicy = makePolicy({
    policyId: 'investigation-retention',
    policyVersion: '1.2.0',
    priority: 50,
    retentionDurationDays: 730,
    deletionEligibility: 'deletion_allowed',
    scope: { evidenceCategories: ['transaction_evidence'], networks: ['testnet'] },
  });
  const operationalPolicy = makePolicy();

  const simulation = simulateRetentionEvaluation(
    evidence,
    [operationalPolicy, investigationPolicy],
    { timestamp },
  );
  const conflictReport = buildRetentionJsonReport(evidence, simulation);

  const matches = matchPolicies(evidence, [operationalPolicy, investigationPolicy]).matches;
  const resolution = resolveRetentionRequirements(
    evidence,
    matches,
    simulation.conflicts,
    undefined,
    timestamp,
  );

  // ---- ISSUE-521: impact assessment and migration planning ----
  const records: EvidenceRecord[] = [
    evidence,
    makeEvidence({
      evidenceId: 'ev-synthetic-2',
      collectedAt: '2026-07-01T00:00:00.000Z',
    }),
  ];

  const currentPolicy = makePolicy();
  const proposedPolicy = makePolicy({
    policyVersion: '2.0.0',
    retentionDurationDays: 545,
    deletionEligibility: 'deletion_requires_review',
  });

  const comparison = comparePolicies(currentPolicy, proposedPolicy);
  const assessments = assessEvidenceImpact(records, currentPolicy, proposedPolicy);
  const plan = buildMigrationPlan(
    'migration-2026-001',
    timestamp,
    currentPolicy,
    proposedPolicy,
    comparison,
    assessments,
  );

  const approved = approveMigration(plan, {
    approvedBy: 'compliance-lead-carol',
    approvedAt: timestamp,
  });
  const execution = executeMigration(approved, {
    currentPolicy,
    proposedPolicy,
    evidenceRecords: records,
    timestamp,
  });
  const verification = verifyMigration(
    execution.plan,
    execution.result,
    proposedPolicy,
    execution.result.updatedRecords.length === records.length
      ? execution.result.updatedRecords
      : [
          ...execution.result.updatedRecords,
          ...records.filter(
            (r) => !execution.result.updatedRecords.some((u) => u.evidenceId === r.evidenceId),
          ),
        ],
    timestamp,
  );
  const migrationReport = buildMigrationJsonReport(
    execution.plan,
    execution.result,
    verification,
  );

  console.log('ISSUE-520 conflict report:', JSON.stringify(conflictReport, null, 2));
  console.log('ISSUE-520 resolution:', resolution.explanation);
  console.log('ISSUE-521 migration report:', JSON.stringify(migrationReport, null, 2));
}

if (require.main === module) {
  runDemo();
}