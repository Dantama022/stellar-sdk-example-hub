import { evaluateBackupFreshness } from '../../examples/compliance/dr-freshness-evaluator';
import {
  buildHealthyDrScenario,
  buildStaleBackupDrScenario,
} from '../../examples/compliance/dr-fixtures/fixtures';

describe('ISSUE-547 DR Freshness Evaluator', () => {
  test('marks verified recent backups as fresh', () => {
    const scenario = buildHealthyDrScenario('2026-12-22T12:20:00.000Z');
    try {
      const result = evaluateBackupFreshness(
        scenario.input.inventory,
        scenario.input.backups,
        scenario.input.evaluatedAt,
        scenario.input.policy,
      );

      expect(result.overallStatus).toBe('fresh');
      expect(result.freshCount).toBe(scenario.input.inventory.length);
      expect(result.staleCount).toBe(0);
      expect(result.missingCount).toBe(0);
    } finally {
      scenario.cleanup();
    }
  });

  test('flags stale verified backup and does not let newer tampered backup reset freshness', () => {
    const scenario = buildStaleBackupDrScenario('2026-12-22T15:00:00.000Z');
    try {
      const result = evaluateBackupFreshness(
        scenario.input.inventory,
        scenario.input.backups,
        scenario.input.evaluatedAt,
        scenario.input.policy,
      );

      expect(result.overallStatus).toBe('stale');
      const decisions = result.datasets.find((d) => d.datasetId === 'ds-decisions')!;
      expect(decisions.latestVerifiedBackupId).toBe('bkp-old-verified');
      expect(decisions.latestRawBackupId).toBe('bkp-new-tampered');
      expect(decisions.newerUnverifiedBackupPresent).toBe(true);
      expect(
        decisions.findings.some((f) => f.code === 'newer_unverified_backup'),
      ).toBe(true);
    } finally {
      scenario.cleanup();
    }
  });

  test('reports approaching_stale when age crosses warning threshold ratio', () => {
    const scenario = buildHealthyDrScenario('2026-12-22T12:50:00.000Z');
    try {
      const result = evaluateBackupFreshness(
        scenario.input.inventory,
        scenario.input.backups,
        scenario.input.evaluatedAt,
        scenario.input.policy,
      );

      const decisions = result.datasets.find((d) => d.datasetId === 'ds-decisions')!;
      expect(decisions.status).toBe('approaching_stale');
      expect(decisions.latestVerifiedAgeMinutes).toBe(50);
    } finally {
      scenario.cleanup();
    }
  });
});