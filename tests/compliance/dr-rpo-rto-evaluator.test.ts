import {
  buildHealthyDrScenario,
  buildStaleBackupDrScenario,
  buildUnverifiedRtoScenario,
} from '../../examples/compliance/dr-fixtures/fixtures';
import { evaluateRpoRto } from '../../examples/compliance/dr-rpo-rto-evaluator';

describe('ISSUE-547 DR RPO/RTO Evaluator', () => {
  test('marks RPO and RTO compliant when backed by fresh verified backup and measured restore', () => {
    const scenario = buildHealthyDrScenario('2026-12-22T12:30:00.000Z');
    try {
      const assessment = evaluateRpoRto(
        scenario.input.inventory,
        scenario.input.backups,
        scenario.input.recoveryTimings,
        scenario.input.evaluatedAt,
        scenario.input.policy,
      );

      expect(assessment.rpoStatus).toBe('compliant');
      expect(assessment.rtoStatus).toBe('compliant');
      const decisionsRto = assessment.rtoResults.find((r) => r.datasetId === 'ds-decisions')!;
      expect(decisionsRto.evidenceSource).toBe('verified_restoration');
      expect(decisionsRto.totalRecoverySeconds).toBe(30);
    } finally {
      scenario.cleanup();
    }
  });

  test('detects critical RPO breach on stale verified backups', () => {
    const scenario = buildStaleBackupDrScenario('2026-12-22T15:00:00.000Z');
    try {
      const assessment = evaluateRpoRto(
        scenario.input.inventory,
        scenario.input.backups,
        scenario.input.recoveryTimings,
        scenario.input.evaluatedAt,
        scenario.input.policy,
      );

      expect(assessment.rpoStatus).toBe('breached');
      expect(assessment.rtoStatus).toBe('unverified');
      const decisionsRpo = assessment.rpoResults.find((r) => r.datasetId === 'ds-decisions')!;
      expect(decisionsRpo.status).toBe('breached');
      expect(decisionsRpo.marginMinutes).toBeLessThan(0);
    } finally {
      scenario.cleanup();
    }
  });

  test('refuses to mark simulated RTO estimates as compliant', () => {
    const scenario = buildUnverifiedRtoScenario();
    try {
      const assessment = evaluateRpoRto(
        scenario.input.inventory,
        scenario.input.backups,
        scenario.input.recoveryTimings,
        scenario.input.evaluatedAt,
        scenario.input.policy,
      );

      expect(assessment.rpoStatus).toBe('compliant');
      expect(assessment.rtoStatus).toBe('unverified');
      expect(
        assessment.findings.some((f) => f.code === 'rto_simulated_only'),
      ).toBe(true);
    } finally {
      scenario.cleanup();
    }
  });
});