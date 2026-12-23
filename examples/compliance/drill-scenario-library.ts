/**
 * Reusable catalog of offline compliance recovery drill scenarios (ISSUE-548).
 */
import { DrillScenarioDefinition } from './drill-types';

const BUILT_IN_SCENARIOS: readonly DrillScenarioDefinition[] = [
  {
    scenarioId: 'scenario-full-restore-happy',
    title: 'Full Backup Verification, Restore & Validation',
    description:
      'Executes an end-to-end recovery drill over a verified backup bundle, validates ' +
      'referential and lifecycle consistency, records measured RTO, and rechecks DR readiness.',
    mode: 'full_execution',
    expectedOutcome: 'passed',
    tags: ['baseline', 'full-restore', 'rto', 'lifecycle'],
  },
  {
    scenarioId: 'scenario-dry-run-preview',
    title: 'Non-Destructive Dry-Run Recovery Preview',
    description:
      'Verifies backup integrity and previews dependency-ordered recovery steps without ' +
      'writing restored dataset files.',
    mode: 'dry_run',
    expectedOutcome: 'passed',
    tags: ['dry-run', 'planning'],
  },
  {
    scenarioId: 'scenario-selected-lifecycle-restore',
    title: 'Selected Dataset Restore with Transitive Dependencies',
    description:
      'Requests restoration of `ds-lifecycle` only and verifies that all required upstream ' +
      'datasets are pulled in and restored in dependency order.',
    mode: 'full_execution',
    targetDatasetIds: ['ds-lifecycle'],
    expectedOutcome: 'passed',
    tags: ['selective', 'dependencies'],
  },
  {
    scenarioId: 'scenario-tampered-backup-rejection',
    title: 'Tampered Backup Detection & Recovery Block',
    description:
      'Clones the backup into a scratch directory, mutates a dataset payload before ' +
      'verification, and confirms the drill rejects restoration without altering the source backup.',
    mode: 'full_execution',
    expectedOutcome: 'failed',
    expectedFailureCodes: ['digest_mismatch'],
    faultInjection: {
      point: 'corrupt_backup_before_verify',
      targetDatasetId: 'ds-evidence',
      description: 'Tamper scratch clone of ds-evidence before verification.',
    },
    tags: ['negative', 'integrity', 'tamper'],
  },
  {
    scenarioId: 'scenario-interrupted-restore-resume',
    title: 'Mid-Restoration Interruption & Checkpoint Resume',
    description:
      'Interrupts restoration after `ds-policies`, persists a digest-verified checkpoint, ' +
      'and verifies the drill pauses cleanly for resumption.',
    mode: 'full_execution',
    expectedOutcome: 'paused_checkpoint',
    faultInjection: {
      point: 'interrupt_after_dataset',
      targetDatasetId: 'ds-policies',
      description: 'Simulate transient worker halt after restoring ds-policies.',
    },
    tags: ['resilience', 'checkpoint', 'resume'],
  },
  {
    scenarioId: 'scenario-rto-overrun',
    title: 'RTO Threshold Breach Detection',
    description:
      'Completes full restoration and validation, then injects an overrun recovery duration ' +
      'to verify the drill flags `rto_breached`.',
    mode: 'full_execution',
    expectedOutcome: 'failed',
    expectedFailureCodes: ['rto_breached'],
    rtoTargetSeconds: 300,
    faultInjection: {
      point: 'simulate_rto_overrun',
      simulatedTotalRecoverySeconds: 600,
      description: 'Simulate 600s total restore duration exceeding 300s target.',
    },
    tags: ['negative', 'rto', 'sla'],
  },
  {
    scenarioId: 'scenario-missing-dependency-halt',
    title: 'Incomplete Backup Missing Dependency Rejection',
    description:
      'Runs against an incomplete backup bundle missing a required dependency and confirms ' +
      'the drill fails safely before writing partial datasets.',
    mode: 'full_execution',
    expectedOutcome: 'failed',
    expectedFailureCodes: ['incomplete_manifest'],
    tags: ['negative', 'dependencies', 'incomplete'],
  },
];

export function getBuiltInDrillScenarios(): DrillScenarioDefinition[] {
  return BUILT_IN_SCENARIOS.map((s) => ({
    ...s,
    targetDatasetIds: s.targetDatasetIds ? [...s.targetDatasetIds] : undefined,
    expectedFailureCodes: s.expectedFailureCodes ? [...s.expectedFailureCodes] : undefined,
    faultInjection: s.faultInjection ? { ...s.faultInjection } : undefined,
    tags: [...s.tags],
  }));
}

export function getDrillScenarioById(scenarioId: string): DrillScenarioDefinition | undefined {
  const found = BUILT_IN_SCENARIOS.find((s) => s.scenarioId === scenarioId);
  if (!found) {
    return undefined;
  }
  return {
    ...found,
    targetDatasetIds: found.targetDatasetIds ? [...found.targetDatasetIds] : undefined,
    expectedFailureCodes: found.expectedFailureCodes ? [...found.expectedFailureCodes] : undefined,
    faultInjection: found.faultInjection ? { ...found.faultInjection } : undefined,
    tags: [...found.tags],
  };
}