import { ComplianceAuditEvent } from '../../examples/compliance/audit-correlation';
import {
  buildSyntheticAuditDataset,
  makeSyntheticPublicKey,
  makeSyntheticTxHash,
} from '../../examples/compliance/fixtures';
import {
  buildInvestigationReport,
  exportInvestigationReportJson,
  formatInvestigationReportTerminal,
  runAuditCorrelationDemo,
} from '../../examples/compliance/investigation-report';
import {
  checkOutcomeConsistency,
  INVESTIGATION_CANDIDATE_DISCLAIMER,
} from '../../examples/compliance/outcome-consistency-check';

describe('ISSUE-541 Outcome Consistency Check & Investigation Reports', () => {
  const dataset = buildSyntheticAuditDataset();
  const { events } = dataset;

  describe('inconsistent-outcome candidate detection', () => {
    it('detects all 4 categories of potentially inconsistent outcomes without asserting violations', () => {
      const report = checkOutcomeConsistency(events);

      expect(report.summaryByCategory.similar_transactions_different_outcomes).toBeGreaterThan(0);
      expect(report.summaryByCategory.shared_evidence_conflicting_outcomes).toBeGreaterThan(0);
      expect(report.summaryByCategory.same_policy_version_different_outcomes).toBeGreaterThan(0);
      expect(report.summaryByCategory.conflicting_review_approvals).toBeGreaterThan(0);

      expect(report.disclaimer).toBe(INVESTIGATION_CANDIDATE_DISCLAIMER);
      for (const candidate of report.candidates) {
        expect(candidate.disclaimer).toBe(INVESTIGATION_CANDIDATE_DISCLAIMER);
        expect(candidate.rationale.toLowerCase()).not.toContain('confirmed violation');
        expect(candidate.sourceEventIds.length).toBeGreaterThan(0);
        expect(candidate.matchingAttributes.length).toBeGreaterThan(0);
      }

      // Specific expected pairs in synthetic dataset:
      // dec-001 (approved) vs dec-002 (rejected) on exact shared tx + exact shared evidence rev-1
      expect(
        report.candidates.some(
          (c) =>
            c.category === 'similar_transactions_different_outcomes' &&
            c.decisionIds.includes('dec-001') &&
            c.decisionIds.includes('dec-002') &&
            c.matchStrength === 'exact_identifier',
        ),
      ).toBe(true);

      // dec-001 (approved) vs dec-003 (rejected) on comparable USDC payment + same policy version
      expect(
        report.candidates.some(
          (c) =>
            c.category === 'same_policy_version_different_outcomes' &&
            c.decisionIds.includes('dec-001') &&
            c.decisionIds.includes('dec-003'),
        ),
      ).toBe(true);

      // dec-004 has intra-decision conflicting reviewer approvals (approved + rejected without correction)
      expect(
        report.candidates.some(
          (c) =>
            c.category === 'conflicting_review_approvals' &&
            c.decisionIds.length === 1 &&
            c.decisionIds[0] === 'dec-004',
        ),
      ).toBe(true);
    });

    it('produces zero candidates when related decisions have consistent outcomes', () => {
      const pk = makeSyntheticPublicKey(77);
      const txHash = makeSyntheticTxHash('consistent-tx');
      const consistentEvents: ComplianceAuditEvent[] = [
        {
          eventId: 'c-1',
          decisionId: 'd-c1',
          eventType: 'human_approval',
          decisionState: 'approved',
          timestamp: '2026-12-01T00:00:00.000Z',
          actorId: 'reviewer-1',
          transaction: { transactionHash: txHash, operationType: 'payment', amount: '100.00' },
          accounts: [{ publicKey: pk, role: 'source' }],
          evidence: [{ evidenceId: 'ev-ok', revisionId: '1' }],
          policy: { policyId: 'pol-1', version: '1.0.0' },
          reviewer: { reviewerId: 'reviewer-1', approvalStatus: 'approved' },
        },
        {
          eventId: 'c-2',
          decisionId: 'd-c2',
          eventType: 'human_approval',
          decisionState: 'approved',
          timestamp: '2026-12-02T00:00:00.000Z',
          actorId: 'reviewer-2',
          transaction: { transactionHash: txHash, operationType: 'payment', amount: '100.00' },
          accounts: [{ publicKey: pk, role: 'source' }],
          evidence: [{ evidenceId: 'ev-ok', revisionId: '1' }],
          policy: { policyId: 'pol-1', version: '1.0.0' },
          reviewer: { reviewerId: 'reviewer-2', approvalStatus: 'approved' },
        },
      ];

      const report = checkOutcomeConsistency(consistentEvents);
      expect(report.candidates).toHaveLength(0);
      expect(report.evaluatedDecisionCount).toBe(2);
    });

    it('skips decisions with incomplete/pending outcomes and reports them cleanly', () => {
      const report = checkOutcomeConsistency(dataset.incompleteAndMalformedEvents);
      expect(report.candidates).toHaveLength(0);
      expect(report.skippedDecisions.map((s) => s.decisionId)).toEqual([
        'dec-incomplete-01',
        'dec-warnings-01',
      ]);
      expect(report.warnings.length).toBeGreaterThan(0);
    });
  });

  describe('deterministic investigation reports and CLI demo', () => {
    const fixedTime = '2026-12-22T00:00:00.000Z';

    it('generates identical deterministic JSON regardless of input event order', () => {
      const reportA = buildInvestigationReport(events, { generatedAt: fixedTime });
      const reportB = buildInvestigationReport([...events].reverse(), { generatedAt: fixedTime });

      expect(exportInvestigationReportJson(reportA)).toBe(exportInvestigationReportJson(reportB));
      expect(reportA.matchingDecisions.length).toBe(6);
      expect(reportA.correlatedRecords.length).toBeGreaterThan(0);
      expect(reportA.relationshipExplanations.length).toBe(reportA.correlatedRecords.length);
      expect(reportA.relevantEventReferences.length).toBeGreaterThan(0);
      expect(reportA.potentialInconsistencies.length).toBeGreaterThan(0);
      expect(reportA.investigationLimitations.length).toBeGreaterThanOrEqual(4);
    });

    it('formats readable terminal output with all required investigation sections', () => {
      const report = buildInvestigationReport(
        [...events, ...dataset.incompleteAndMalformedEvents],
        { generatedAt: fixedTime },
      );
      const terminal = formatInvestigationReportTerminal(report);

      expect(terminal).toContain('== Query Parameters ==');
      expect(terminal).toContain('== Matching Decisions');
      expect(terminal).toContain('== Correlated Records & Explanations');
      expect(terminal).toContain('== Investigation Graph Summary ==');
      expect(terminal).toContain('== Potential Outcome Inconsistencies');
      expect(terminal).toContain('== Relevant Event References');
      expect(terminal).toContain('== Missing or Incomplete Audit Information');
      expect(terminal).toContain('== Investigation Limitations ==');
    });

    it('runs the full 7-scenario demo deterministically offline', () => {
      const demo1 = runAuditCorrelationDemo();
      const demo2 = runAuditCorrelationDemo();

      expect(demo1).toEqual(demo2);
      expect(demo1.byTransactionHash.matchingDecisionIds).toEqual(['dec-001', 'dec-002']);
      expect(demo1.bySharedAccount.matchingDecisionIds).toEqual(['dec-001', 'dec-002', 'dec-004']);
      expect(demo1.byCommonEvidence.matchingDecisionIds).toEqual(['dec-001', 'dec-002', 'dec-003']);
      expect(JSON.parse(demo1.relationshipGraphJson).nodes.length).toBeGreaterThan(0);
      expect(demo1.inconsistencyReport.potentialInconsistencies.length).toBeGreaterThan(0);
      expect(
        demo1.incompleteRecordsReport.missingOrIncompleteAuditInfo.warnings.length,
      ).toBeGreaterThan(0);
    });
  });
});
