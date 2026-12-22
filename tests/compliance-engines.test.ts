import { runCompliancePolicySimulationDemo } from '../examples/compliance-policy-simulation';
import { runComplianceDecisionReplayDemo } from '../examples/compliance-decision-replay';
import { runComplianceEvidenceProvenanceDemo } from '../examples/compliance-evidence-provenance';
import { runComplianceEvidenceLifecycleDemo } from '../examples/compliance-evidence-lifecycle';

describe('Compliance Policy & Evidence Engines (ISSUE-508 to ISSUE-511)', () => {
  test('ISSUE-508: Policy simulation produces reproducible impact analysis', () => {
    const run1 = runCompliancePolicySimulationDemo();
    const run2 = runCompliancePolicySimulationDemo();

    expect(run1.reproducibility.inputFingerprint).toBe(run2.reproducibility.inputFingerprint);
    expect(run1.reproducibility.outputFingerprint).toBe(run2.reproducibility.outputFingerprint);
    expect(run1.impactMetrics.totalScenarios).toBe(5);
    expect(run1.baselineConfig.version).toBe('1.0.0');
    expect(run1.proposedConfig.version).toBe('1.1.0-proposed');
  });

  test('ISSUE-509: Decision replay distinguishes exact matches, explanation diffs, mismatches, and missing deps', () => {
    const report = runComplianceDecisionReplayDemo();

    expect(report.metrics.totalReplayed).toBe(4);
    expect(report.metrics.exactMatches).toBe(1);
    expect(report.metrics.explanationDifferences).toBe(1);
    expect(report.metrics.outcomeMismatches).toBe(1);
    expect(report.metrics.incompleteReplays).toBe(1);
    expect(report.auditTrail.length).toBe(4);
  });

  test('ISSUE-510: Evidence provenance detects tampered and missing evidence', () => {
    const report = runComplianceEvidenceProvenanceDemo();

    expect(report.tamperedCount).toBe(1);
    expect(report.missingCount).toBe(1);
    expect(report.verifiedCount).toBe(1);
    expect(report.chainComplete).toBe(false);
  });

  test('ISSUE-511: Evidence lifecycle enforces legal holds and state transitions', () => {
    const report = runComplianceEvidenceLifecycleDemo();

    expect(report.totalRecords).toBe(2);
    expect(report.archivedCount).toBe(1);
    expect(report.underLegalHoldCount).toBe(1);
    expect(report.disposedCount).toBe(0);
    const blockedDisposal = report.auditEvents.find(
      (e) => e.evidenceId === 'EVD-LC-002' && e.action === 'TRANSITION_DISPOSED'
    );
    expect(blockedDisposal?.allowed).toBe(false);
  });
});
