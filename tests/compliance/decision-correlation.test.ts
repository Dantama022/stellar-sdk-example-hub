import {
  AuditCorrelationRelationshipType,
  ComplianceAuditEvent,
  NON_ATTRIBUTION_NOTE,
} from '../../examples/compliance/audit-correlation';
import { correlateDecisions } from '../../examples/compliance/decision-correlation';
import {
  buildSyntheticAuditDataset,
  makeSyntheticPublicKey,
} from '../../examples/compliance/fixtures';

describe('ISSUE-541 Cross-Decision Correlation Engine', () => {
  const dataset = buildSyntheticAuditDataset();
  const { events, references } = dataset;

  it('identifies all 8 relationship types with exact source events and explanations', () => {
    const report = correlateDecisions(events);

    const expectedTypes: AuditCorrelationRelationshipType[] = [
      'shared_transaction',
      'shared_account',
      'shared_asset',
      'shared_evidence',
      'shared_policy_version',
      'shared_reviewer',
      'related_appeal',
      'related_remediation',
    ];

    for (const relType of expectedTypes) {
      expect(report.byRelationshipType[relType]).toBeGreaterThan(0);
    }

    for (const corr of report.correlations) {
      expect(corr.matchingFields.length).toBeGreaterThan(0);
      expect(corr.sourceEventIds.length).toBeGreaterThanOrEqual(2);
      expect(corr.explanation).toContain(corr.decisionIds[0]);
      expect(corr.explanation).toContain(corr.decisionIds[1]);
      expect(corr.nonAttributionNote).toBe(NON_ATTRIBUTION_NOTE);
      expect(Object.keys(corr.decisionEventRefs).sort()).toEqual(corr.decisionIds);
    }
  });

  it('distinguishes exact identifier matches from composite and weak metadata matches', () => {
    const issuerA = makeSyntheticPublicKey(31);
    const issuerB = makeSyntheticPublicKey(32);
    const customEvents: ComplianceAuditEvent[] = [
      {
        eventId: 'e-a1',
        decisionId: 'd-a',
        eventType: 'decision_created',
        decisionState: 'created',
        timestamp: '2026-12-01T00:00:00.000Z',
        actorId: 'system',
        assets: [{ assetId: `USDC:${issuerA}`, code: 'USDC', issuer: issuerA, isNative: false }],
        evidence: [{ evidenceId: 'ev-shared', revisionId: 'r1' }],
        policy: { policyId: 'pol-aml', version: '1.0.0' },
      },
      {
        eventId: 'e-b1',
        decisionId: 'd-b',
        eventType: 'decision_created',
        decisionState: 'created',
        timestamp: '2026-12-02T00:00:00.000Z',
        actorId: 'system',
        assets: [{ assetId: `USDC:${issuerB}`, code: 'USDC', issuer: issuerB, isNative: false }],
        evidence: [{ evidenceId: 'ev-shared', revisionId: 'r2' }],
        policy: { policyId: 'pol-aml', version: '2.0.0' },
      },
    ];

    const withWeak = correlateDecisions(customEvents, { includeWeakMetadataMatches: true });
    const assetMatch = withWeak.correlations.find((c) => c.relationshipType === 'shared_asset');
    expect(assetMatch?.matchStrength).toBe('metadata_attribute');
    expect(assetMatch?.confidence).toBe('low');

    const policyMatch = withWeak.correlations.find(
      (c) => c.relationshipType === 'shared_policy_version',
    );
    expect(policyMatch?.matchStrength).toBe('metadata_attribute');
    expect(policyMatch?.confidence).toBe('low');

    const evidenceMatch = withWeak.correlations.find(
      (c) => c.relationshipType === 'shared_evidence',
    );
    expect(evidenceMatch?.matchStrength).toBe('composite_identifier');
    expect(evidenceMatch?.confidence).toBe('medium');

    const withoutWeak = correlateDecisions(customEvents, { includeWeakMetadataMatches: false });
    expect(withoutWeak.correlations.some((c) => c.confidence === 'low')).toBe(false);
    expect(withoutWeak.correlations.map((c) => c.relationshipType)).toEqual(['shared_evidence']);

    // Same exact policy version (dec-001 & dec-002) should not also emit a weaker policy-family duplicate,
    // while differing versions of the same policy family (dec-001 & dec-004) should.
    const full = correlateDecisions(events);
    const d1d2Policy = full.correlations.filter(
      (c) =>
        c.relationshipType === 'shared_policy_version' &&
        c.decisionIds[0] === 'dec-001' &&
        c.decisionIds[1] === 'dec-002',
    );
    expect(d1d2Policy).toHaveLength(1);
    expect(d1d2Policy[0].confidence).toBe('medium');

    const d1d4Policy = full.correlations.filter(
      (c) =>
        c.relationshipType === 'shared_policy_version' &&
        c.decisionIds[0] === 'dec-001' &&
        c.decisionIds[1] === 'dec-004',
    );
    expect(d1d4Policy).toHaveLength(1);
    expect(d1d4Policy[0].confidence).toBe('low');
  });

  it('tracks repeated reviewer involvement accurately', () => {
    const report = correlateDecisions(events);
    const alice = report.reviewerInvolvement.find((r) => r.reviewerId === 'reviewer-alice');
    expect(alice).toBeDefined();
    expect(alice?.decisionIds).toEqual(['dec-001', 'dec-003']);
    expect(alice?.repeatedInvolvement).toBe(true);

    const isolated = report.reviewerInvolvement.find((r) => r.reviewerId === 'reviewer-isolated');
    expect(isolated?.decisionIds).toEqual(['dec-isolated-01']);
    expect(isolated?.repeatedInvolvement).toBe(false);
  });

  it('filters correlations by relationship type, date range, and minimum confidence', () => {
    const filtered = correlateDecisions(events, {
      relationshipTypes: ['shared_transaction', 'related_appeal'],
      dateRange: {
        from: '2026-12-01T00:00:00.000Z',
        to: '2026-12-10T00:00:00.000Z',
      },
      minConfidence: 'high',
    });

    expect(filtered.correlations).toHaveLength(1);
    expect(filtered.correlations[0].relationshipType).toBe('shared_transaction');
    expect(filtered.correlations[0].decisionIds).toEqual(['dec-001', 'dec-002']);
    expect(filtered.correlations[0].matchingFields[0].matchedValue).toBe(references.txHashShared);
  });

  it('identifies uncorrelated isolated decisions and handles incomplete records safely', () => {
    const report = correlateDecisions([...events, ...dataset.incompleteAndMalformedEvents]);
    expect(report.uncorrelatedDecisionIds).toContain('dec-isolated-01');
    expect(report.uncorrelatedDecisionIds).toContain('dec-incomplete-01');
    expect(report.warnings.length).toBeGreaterThan(0);
    expect(report.rulesDocumentation.length).toBeGreaterThan(0);
  });
});
