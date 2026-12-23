import { Asset, Keypair } from '@stellar/stellar-sdk';
import {
  canonicalizeAsset,
  ComplianceAuditEvent,
  isValidStellarPublicKey,
  isValidTransactionHash,
  validateAuditEvents,
} from '../../examples/compliance/audit-correlation';
import {
  describeQuerySemantics,
  queryAuditEvents,
  queryByAccount,
  queryByAsset,
  queryByDecisionId,
  queryByEvidence,
  queryByPolicyVersion,
  queryByReviewer,
  queryByTimeRange,
  queryByTransactionHash,
} from '../../examples/compliance/audit-query-engine';
import {
  buildSyntheticAuditDataset,
  makeSyntheticPublicKey,
} from '../../examples/compliance/fixtures';

describe('ISSUE-541 Audit Trail Query Engine', () => {
  const dataset = buildSyntheticAuditDataset();
  const { events, references } = dataset;

  describe('single-dimension structured filters', () => {
    it('filters by decision identifier', () => {
      const res = queryByDecisionId(events, 'dec-001');
      expect(res.matchingDecisionIds).toEqual(['dec-001']);
      expect(res.matchingEvents).toHaveLength(3);
      expect(res.decisionSummaries).toHaveLength(1);
      expect(res.decisionSummaries[0].isComplete).toBe(true);
    });

    it('matches exact Stellar transaction hashes case-insensitively', () => {
      const lower = queryByTransactionHash(events, references.txHashShared);
      const upper = queryByTransactionHash(events, references.txHashShared.toUpperCase());
      expect(isValidTransactionHash(references.txHashShared)).toBe(true);
      expect(lower.matchingDecisionIds).toEqual(['dec-001', 'dec-002']);
      expect(upper.matchingDecisionIds).toEqual(['dec-001', 'dec-002']);
    });

    it('matches exact Stellar Ed25519 account public keys', () => {
      expect(isValidStellarPublicKey(references.accountAlice)).toBe(true);
      const res = queryByAccount(events, references.accountAlice);
      expect(res.matchingDecisionIds).toEqual(['dec-001', 'dec-002', 'dec-004']);
    });

    it('filters by Stellar SDK Asset instances and canonical asset IDs', () => {
      const bySdkAsset = queryByAsset(events, references.assetUsdc);
      expect(bySdkAsset.matchingDecisionIds).toEqual(['dec-001', 'dec-002', 'dec-003']);

      const byNative = queryByAsset(events, Asset.native());
      expect(byNative.matchingDecisionIds).toEqual(['dec-004', 'dec-005']);

      const byCode = queryAuditEvents(events, { assetCode: 'EURC' });
      expect(byCode.matchingDecisionIds).toEqual(['dec-isolated-01']);
      expect(canonicalizeAsset(Asset.native())).toEqual({
        assetId: 'native',
        code: 'XLM',
        isNative: true,
      });
    });

    it('filters by evidence ID and optional revision ID', () => {
      const allRevisions = queryByEvidence(events, references.sharedEvidenceId);
      expect(allRevisions.matchingDecisionIds).toEqual(['dec-001', 'dec-002', 'dec-003']);

      const rev1Only = queryByEvidence(events, references.sharedEvidenceId, 'rev-1');
      expect(rev1Only.matchingDecisionIds).toEqual(['dec-001', 'dec-002']);

      const rev2Only = queryByEvidence(events, references.sharedEvidenceId, 'rev-2');
      expect(rev2Only.matchingDecisionIds).toEqual(['dec-003']);
    });

    it('filters by policy version (canonical policyId@version and version string)', () => {
      const canonical = queryByPolicyVersion(
        events,
        `${references.sharedPolicyId}@${references.sharedPolicyVersion}`,
      );
      expect(canonical.matchingDecisionIds).toEqual(['dec-001', 'dec-002', 'dec-003']);

      const byVersionAndPolicy = queryByPolicyVersion(events, '2.2.0', references.sharedPolicyId);
      expect(byVersionAndPolicy.matchingDecisionIds).toEqual(['dec-004']);
    });

    it('filters by reviewer identifier', () => {
      const alice = queryByReviewer(events, 'reviewer-alice');
      expect(alice.matchingDecisionIds).toEqual(['dec-001', 'dec-003']);

      const carol = queryByReviewer(events, 'reviewer-carol');
      expect(carol.matchingDecisionIds).toEqual(['dec-004', 'dec-005']);
    });

    it('filters by event type and decision state', () => {
      const approvals = queryAuditEvents(events, { eventType: 'approval_recorded' });
      expect(approvals.matchingDecisionIds).toEqual(['dec-004']);
      expect(approvals.matchingEvents).toHaveLength(2);

      const rejected = queryAuditEvents(events, { decisionState: 'rejected' });
      expect(rejected.matchingDecisionIds).toEqual(['dec-002', 'dec-003', 'dec-004']);
    });

    it('filters by inclusive and exclusive time ranges', () => {
      const inclusive = queryByTimeRange(events, {
        from: '2026-12-01T09:00:00.000Z',
        to: '2026-12-02T12:00:00.000Z',
        inclusive: true,
      });
      expect(inclusive.matchingDecisionIds).toEqual(['dec-001', 'dec-002']);
      expect(inclusive.matchingEvents.map((e) => e.eventId)).toContain('evt-001-1');
      expect(inclusive.matchingEvents.map((e) => e.eventId)).toContain('evt-002-2');

      const exclusive = queryByTimeRange(events, {
        from: '2026-12-01T09:00:00.000Z',
        to: '2026-12-02T12:00:00.000Z',
        inclusive: false,
      });
      expect(exclusive.matchingEvents.map((e) => e.eventId)).not.toContain('evt-001-1');
      expect(exclusive.matchingEvents.map((e) => e.eventId)).not.toContain('evt-002-2');
    });
  });

  describe('combined AND / OR / NOT filter semantics', () => {
    it('combines distinct fields with AND by default and OR when requested', () => {
      const andRes = queryAuditEvents(events, {
        reviewerId: 'reviewer-alice',
        decisionState: 'rejected',
      });
      expect(andRes.matchingDecisionIds).toEqual(['dec-003']);
      expect(andRes.semanticsDescription).toContain('AND(reviewerId, decisionState)');

      const orRes = queryAuditEvents(events, {
        reviewerId: 'reviewer-isolated',
        appealId: references.sharedAppealId,
        combinator: 'OR',
      });
      expect(orRes.matchingDecisionIds).toEqual(['dec-002', 'dec-004', 'dec-isolated-01']);
      expect(orRes.semanticsDescription).toContain('OR(reviewerId, appealId)');
    });

    it('uses OR set membership within multi-value fields', () => {
      const res = queryAuditEvents(events, {
        decisionIds: ['dec-001', 'dec-isolated-01'],
        decisionStates: ['approved'],
      });
      expect(res.matchingDecisionIds).toEqual(['dec-001', 'dec-isolated-01']);
      expect(res.matchingEvents.every((e) => e.decisionState === 'approved')).toBe(true);
    });

    it('evaluates nested boolean AND / OR / NOT expressions accurately', () => {
      const expr = {
        operator: 'AND' as const,
        conditions: [
          {
            operator: 'OR' as const,
            conditions: [
              { accountPublicKey: references.accountAlice },
              { accountPublicKey: references.accountBob },
            ],
          },
          {
            operator: 'NOT' as const,
            condition: { decisionId: 'dec-001' },
          },
        ],
      };

      const res = queryAuditEvents(events, expr);
      expect(res.matchingDecisionIds).toEqual(['dec-002', 'dec-003', 'dec-004', 'dec-005']);
      expect(describeQuerySemantics(expr)).toContain('NOT(');
    });
  });

  describe('ISSUE-540 lifecycle interoperability and incomplete/malformed records', () => {
    it('queries events adapted from ISSUE-540 LifecycleEventStore', () => {
      const combined = [...events, ...dataset.lifecycleIntegratedEvents];
      const byTx = queryByTransactionHash(combined, references.txHashShared);
      expect(byTx.matchingDecisionIds).toEqual(['dec-001', 'dec-002', 'dec-lc-01']);

      const byReviewer = queryByReviewer(dataset.lifecycleIntegratedEvents, 'reviewer-alice');
      expect(byReviewer.matchingDecisionIds).toEqual(['dec-lc-01']);
    });

    it('flags incomplete, malformed, and secret-bearing audit records with clear warnings', () => {
      const syntheticSecret = Keypair.random().secret();
      const secretEvent: ComplianceAuditEvent = {
        eventId: 'evt-secret-test',
        decisionId: 'dec-secret-test',
        eventType: 'decision_created',
        decisionState: 'created',
        timestamp: '2026-12-20T00:00:00.000Z',
        actorId: 'system',
        accounts: [{ publicKey: makeSyntheticPublicKey(22) }],
        metadata: { accidentalKey: syntheticSecret },
      };

      const validation = validateAuditEvents([
        ...dataset.incompleteAndMalformedEvents,
        secretEvent,
      ]);

      expect(validation.malformedEvents.map((e) => e.eventId)).toEqual([
        'evt-bad-1',
        'evt-secret-test',
      ]);
      expect(validation.warnings.map((w) => w.code)).toEqual(
        expect.arrayContaining([
          'invalid_transaction_hash',
          'invalid_account_key',
          'invalid_asset',
          'invalid_timestamp',
          'missing_field',
          'secret_key_detected',
        ]),
      );

      const queryRes = queryAuditEvents([...dataset.incompleteAndMalformedEvents, secretEvent], {});
      expect(queryRes.matchingDecisionIds).not.toContain('dec-secret-test');
      expect(queryRes.matchingDecisionIds).not.toContain('dec-malformed-01');
      expect(queryRes.warnings.some((w) => w.code === 'incomplete_decision_record')).toBe(true);
    });

    it('emits warnings for invalid or inverted query time ranges', () => {
      const inverted = queryByTimeRange(events, {
        from: '2026-12-20T00:00:00.000Z',
        to: '2026-12-01T00:00:00.000Z',
      });
      expect(inverted.matchingEvents).toHaveLength(0);
      expect(inverted.warnings.some((w) => w.code === 'invalid_query_parameter')).toBe(true);

      const invalidDate = queryByTimeRange(events, { from: 'not-a-date' });
      expect(invalidDate.matchingEvents).toHaveLength(0);
      expect(invalidDate.warnings.some((w) => w.code === 'invalid_query_parameter')).toBe(true);
    });
  });
});
