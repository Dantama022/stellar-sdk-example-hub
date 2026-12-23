import { buildHealthyDrScenario } from '../../examples/compliance/dr-fixtures/fixtures';
import { evaluateRedundancy } from '../../examples/compliance/dr-redundancy-checker';

describe('ISSUE-547 DR Redundancy Checker', () => {
  test('passes when verified copies span two failure domains with off-site location', () => {
    const scenario = buildHealthyDrScenario();
    try {
      const result = evaluateRedundancy(
        scenario.input.backups,
        scenario.input.storageLocations,
        scenario.input.policy,
        scenario.input.sourceDirs,
      );

      expect(result.meetsMinCopies).toBe(true);
      expect(result.meetsFailureDomains).toBe(true);
      expect(result.meetsOffSiteRequirement).toBe(true);
      expect(result.isolationSafe).toBe(true);
      expect(result.findings).toHaveLength(0);
    } finally {
      scenario.cleanup();
    }
  });

  test('flags single local-only copy and overlapping source directory', () => {
    const scenario = buildHealthyDrScenario();
    try {
      const backupDir = scenario.input.backups[0].backupDir!;
      const result = evaluateRedundancy(
        scenario.input.backups,
        [
          {
            locationId: 'single-local',
            backupId: scenario.input.backups[0].bundle.backupId,
            pathOrUri: backupDir,
            failureDomain: 'local-disk',
            isOffSite: false,
            immutable: false,
            verifiedAccessible: true,
            recordedAt: scenario.input.evaluatedAt,
          },
        ],
        scenario.input.policy,
        [backupDir],
      );

      expect(result.isolationSafe).toBe(false);
      expect(result.meetsMinCopies).toBe(false);
      expect(result.meetsOffSiteRequirement).toBe(false);
      expect(result.findings.some((f) => f.code === 'backup_overlaps_source_directory')).toBe(true);
      expect(result.findings.some((f) => f.code === 'missing_offsite_copy')).toBe(true);
    } finally {
      scenario.cleanup();
    }
  });
});