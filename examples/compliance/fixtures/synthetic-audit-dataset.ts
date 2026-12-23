/**
 * Synthetic Compliance Audit Trail Fixtures (ISSUE-541).
 *
 * All Stellar Ed25519 public keys, assets, and transaction hashes are generated
 * deterministically from synthetic seeds/bytes so the dataset works completely
 * offline without live network access or hardcoded private keys/credentials.
 */

import { createHash } from 'crypto';
import { Asset, StrKey } from '@stellar/stellar-sdk';
import { canonicalizeAsset, ComplianceAuditEvent, fromLifecycleReader } from '../audit-correlation';
import { LifecycleEventStore } from '../decision-lifecycle/lifecycle-event-store';

export function makeSyntheticPublicKey(seedByte: number): string {
  const raw = Buffer.alloc(32, seedByte & 0xff);
  raw[0] = (seedByte * 7) & 0xff;
  raw[31] = (seedByte * 13 + 3) & 0xff;
  return StrKey.encodeEd25519PublicKey(raw);
}

export function makeSyntheticTxHash(label: string): string {
  return createHash('sha256').update(`stellar-compliance-synthetic-tx:${label}`).digest('hex');
}

export interface SyntheticAuditDataset {
  references: {
    txHashShared: string;
    txHashComparableA: string;
    txHashComparableB: string;
    txHashAppealLinked: string;
    txHashIsolated: string;
    accountAlice: string;
    accountBob: string;
    accountIssuerUsdc: string;
    accountIssuerEurc: string;
    accountIsolated: string;
    assetUsdc: Asset;
    assetNative: Asset;
    sharedEvidenceId: string;
    sharedPolicyId: string;
    sharedPolicyVersion: string;
    sharedAppealId: string;
    sharedRemediationId: string;
  };
  events: ComplianceAuditEvent[];
  incompleteAndMalformedEvents: ComplianceAuditEvent[];
  lifecycleIntegratedEvents: ComplianceAuditEvent[];
}

export function buildSyntheticAuditDataset(): SyntheticAuditDataset {
  const accountAlice = makeSyntheticPublicKey(1);
  const accountBob = makeSyntheticPublicKey(2);
  const accountIssuerUsdc = makeSyntheticPublicKey(3);
  const accountIssuerEurc = makeSyntheticPublicKey(4);
  const accountIsolated = makeSyntheticPublicKey(9);

  const assetUsdc = new Asset('USDC', accountIssuerUsdc);
  const assetEurc = new Asset('EURC', accountIssuerEurc);
  const assetNative = Asset.native();

  const usdcRef = canonicalizeAsset(assetUsdc);
  const eurcRef = canonicalizeAsset(assetEurc);
  const xlmRef = canonicalizeAsset(assetNative);

  const txHashShared = makeSyntheticTxHash('shared-payment-001');
  const txHashComparableA = makeSyntheticTxHash('comparable-payment-002');
  const txHashComparableB = makeSyntheticTxHash('comparable-payment-003');
  const txHashAppealLinked = makeSyntheticTxHash('appeal-linked-004');
  const txHashIsolated = makeSyntheticTxHash('isolated-payment-005');

  const sharedEvidenceId = 'ev-kyc-bundle-100';
  const sharedPolicyId = 'pol-sanctions-screening';
  const sharedPolicyVersion = '2.1.0';
  const sharedAppealId = 'apl-2026-042';
  const sharedRemediationId = 'rem-2026-019';

  const events: ComplianceAuditEvent[] = [
    // Decision dec-001: APPROVED for txHashShared, accountAlice, USDC, ev-kyc-bundle-100@rev-1, pol-sanctions@2.1.0, reviewer-alice
    {
      eventId: 'evt-001-1',
      decisionId: 'dec-001',
      eventType: 'decision_created',
      decisionState: 'created',
      previousState: null,
      timestamp: '2026-12-01T09:00:00.000Z',
      sequence: 1,
      actorId: 'system-intake',
      transaction: {
        transactionHash: txHashShared,
        network: 'testnet',
        ledger: 5201001,
        operationType: 'payment',
        amount: '1500.00',
      },
      accounts: [
        { publicKey: accountAlice, role: 'source' },
        { publicKey: accountBob, role: 'destination' },
      ],
      assets: [usdcRef],
      policy: { policyId: sharedPolicyId, version: sharedPolicyVersion, ruleSet: 'v2-standard' },
      workflowId: 'wf-dec-001',
    },
    {
      eventId: 'evt-001-2',
      decisionId: 'dec-001',
      eventType: 'evidence_review',
      decisionState: 'evidence_review',
      previousState: 'created',
      timestamp: '2026-12-01T10:00:00.000Z',
      sequence: 2,
      actorId: 'reviewer-alice',
      evidence: [
        {
          evidenceId: sharedEvidenceId,
          revisionId: 'rev-1',
          category: 'kyc_verification',
          contentHash: makeSyntheticTxHash('evidence-kyc-100-r1'),
        },
      ],
      reviewer: {
        reviewerId: 'reviewer-alice',
        role: 'primary_reviewer',
        approvalStatus: 'pending',
        reviewedAt: '2026-12-01T10:00:00.000Z',
      },
    },
    {
      eventId: 'evt-001-3',
      decisionId: 'dec-001',
      eventType: 'human_approval',
      decisionState: 'approved',
      previousState: 'evidence_review',
      timestamp: '2026-12-01T11:00:00.000Z',
      sequence: 3,
      actorId: 'reviewer-alice',
      policy: { policyId: sharedPolicyId, version: sharedPolicyVersion, ruleSet: 'v2-standard' },
      reviewer: {
        reviewerId: 'reviewer-alice',
        role: 'approver',
        approvalStatus: 'approved',
        reviewedAt: '2026-12-01T11:00:00.000Z',
        rationaleCode: 'CLEARED_STANDARD',
      },
      remediationId: sharedRemediationId,
    },

    // Decision dec-002: REJECTED on the SAME txHashShared + SAME exact evidence rev-1 + SAME policy version!
    {
      eventId: 'evt-002-1',
      decisionId: 'dec-002',
      eventType: 'decision_created',
      decisionState: 'created',
      previousState: null,
      timestamp: '2026-12-02T09:00:00.000Z',
      sequence: 1,
      actorId: 'system-intake',
      transaction: {
        transactionHash: txHashShared,
        network: 'testnet',
        ledger: 5201001,
        operationType: 'payment',
        amount: '1500.00',
      },
      accounts: [{ publicKey: accountAlice, role: 'source' }],
      assets: [usdcRef],
      policy: { policyId: sharedPolicyId, version: sharedPolicyVersion, ruleSet: 'v2-standard' },
      workflowId: 'wf-dec-002',
    },
    {
      eventId: 'evt-002-2',
      decisionId: 'dec-002',
      eventType: 'human_approval',
      decisionState: 'rejected',
      previousState: 'created',
      timestamp: '2026-12-02T12:00:00.000Z',
      sequence: 2,
      actorId: 'reviewer-bob',
      evidence: [
        {
          evidenceId: sharedEvidenceId,
          revisionId: 'rev-1',
          category: 'kyc_verification',
          contentHash: makeSyntheticTxHash('evidence-kyc-100-r1'),
        },
      ],
      reviewer: {
        reviewerId: 'reviewer-bob',
        role: 'approver',
        approvalStatus: 'rejected',
        reviewedAt: '2026-12-02T12:00:00.000Z',
        rationaleCode: 'MANUAL_HOLD',
      },
      appealId: sharedAppealId,
    },

    // Decision dec-003: Comparable transaction (different hash, same asset USDC + payment + amount 1550)
    // evaluated under SAME policy version -> REJECTED while dec-001 was APPROVED.
    // Also shares reviewer-alice, evidenceId with different revision (rev-2), and sharedRemediationId.
    {
      eventId: 'evt-003-1',
      decisionId: 'dec-003',
      eventType: 'decision_created',
      decisionState: 'created',
      previousState: null,
      timestamp: '2026-12-05T08:00:00.000Z',
      sequence: 1,
      actorId: 'system-intake',
      transaction: {
        transactionHash: txHashComparableA,
        network: 'testnet',
        ledger: 5202500,
        operationType: 'payment',
        amount: '1550.00',
      },
      accounts: [{ publicKey: accountBob, role: 'source' }],
      assets: [usdcRef],
      policy: { policyId: sharedPolicyId, version: sharedPolicyVersion, ruleSet: 'v2-standard' },
      evidence: [
        {
          evidenceId: sharedEvidenceId,
          revisionId: 'rev-2',
          category: 'kyc_verification',
        },
      ],
    },
    {
      eventId: 'evt-003-2',
      decisionId: 'dec-003',
      eventType: 'human_approval',
      decisionState: 'rejected',
      previousState: 'created',
      timestamp: '2026-12-05T14:00:00.000Z',
      sequence: 2,
      actorId: 'reviewer-alice',
      reviewer: {
        reviewerId: 'reviewer-alice',
        role: 'approver',
        approvalStatus: 'rejected',
        reviewedAt: '2026-12-05T14:00:00.000Z',
      },
      remediationId: sharedRemediationId,
    },

    // Decision dec-004: Linked via shared appealId (apl-2026-042), native XLM asset, later date (Dec 15)
    // Also has conflicting intra-decision reviewer approvals without correction/appeal_reconsideration!
    {
      eventId: 'evt-004-1',
      decisionId: 'dec-004',
      eventType: 'decision_created',
      decisionState: 'created',
      previousState: null,
      timestamp: '2026-12-15T10:00:00.000Z',
      sequence: 1,
      actorId: 'system-intake',
      transaction: {
        transactionHash: txHashAppealLinked,
        network: 'testnet',
        ledger: 5209000,
        operationType: 'path_payment_strict_send',
        amount: '250.00',
      },
      accounts: [{ publicKey: accountAlice, role: 'destination' }],
      assets: [xlmRef],
      policy: { policyId: sharedPolicyId, version: '2.2.0', ruleSet: 'v2-updated' },
      appealId: sharedAppealId,
    },
    {
      eventId: 'evt-004-2',
      decisionId: 'dec-004',
      eventType: 'approval_recorded',
      decisionState: 'approved',
      previousState: 'created',
      timestamp: '2026-12-15T11:00:00.000Z',
      sequence: 2,
      actorId: 'reviewer-bob',
      reviewer: {
        reviewerId: 'reviewer-bob',
        role: 'primary_reviewer',
        approvalStatus: 'approved',
        reviewedAt: '2026-12-15T11:00:00.000Z',
      },
    },
    {
      eventId: 'evt-004-3',
      decisionId: 'dec-004',
      eventType: 'approval_recorded',
      decisionState: 'rejected',
      previousState: 'approved',
      timestamp: '2026-12-15T11:30:00.000Z',
      sequence: 3,
      actorId: 'reviewer-carol',
      reviewer: {
        reviewerId: 'reviewer-carol',
        role: 'secondary_reviewer',
        approvalStatus: 'rejected',
        reviewedAt: '2026-12-15T11:30:00.000Z',
      },
    },

    // Decision dec-005: Shares native XLM and comparable EURC payment with different policy
    {
      eventId: 'evt-005-1',
      decisionId: 'dec-005',
      eventType: 'decision_created',
      decisionState: 'created',
      previousState: null,
      timestamp: '2026-12-16T09:00:00.000Z',
      sequence: 1,
      actorId: 'system-intake',
      transaction: {
        transactionHash: txHashComparableB,
        network: 'testnet',
        ledger: 5210000,
        operationType: 'payment',
        amount: '500.00',
      },
      accounts: [{ publicKey: accountBob, role: 'destination' }],
      assets: [xlmRef],
      policy: { policyId: 'pol-travel-rule', version: '1.0.0' },
    },
    {
      eventId: 'evt-005-2',
      decisionId: 'dec-005',
      eventType: 'human_approval',
      decisionState: 'approved',
      previousState: 'created',
      timestamp: '2026-12-16T10:00:00.000Z',
      sequence: 2,
      actorId: 'reviewer-carol',
      reviewer: {
        reviewerId: 'reviewer-carol',
        role: 'approver',
        approvalStatus: 'approved',
        reviewedAt: '2026-12-16T10:00:00.000Z',
      },
    },

    // Decision dec-isolated-01: Completely isolated from every other decision
    {
      eventId: 'evt-iso-1',
      decisionId: 'dec-isolated-01',
      eventType: 'decision_created',
      decisionState: 'created',
      previousState: null,
      timestamp: '2026-12-18T08:00:00.000Z',
      sequence: 1,
      actorId: 'system-intake',
      transaction: {
        transactionHash: txHashIsolated,
        network: 'testnet',
        ledger: 5215000,
        operationType: 'change_trust',
      },
      accounts: [{ publicKey: accountIsolated, role: 'source' }],
      assets: [eurcRef],
      evidence: [{ evidenceId: 'ev-unique-999', revisionId: 'rev-1' }],
      policy: { policyId: 'pol-trustline-only', version: '1.0.0' },
    },
    {
      eventId: 'evt-iso-2',
      decisionId: 'dec-isolated-01',
      eventType: 'human_approval',
      decisionState: 'approved',
      previousState: 'created',
      timestamp: '2026-12-18T09:00:00.000Z',
      sequence: 2,
      actorId: 'reviewer-isolated',
      reviewer: {
        reviewerId: 'reviewer-isolated',
        role: 'approver',
        approvalStatus: 'approved',
        reviewedAt: '2026-12-18T09:00:00.000Z',
      },
    },
  ];

  const incompleteAndMalformedEvents: ComplianceAuditEvent[] = [
    // Valid event but incomplete decision (missing transaction, accounts, policy, reviewer, outcome)
    {
      eventId: 'evt-inc-1',
      decisionId: 'dec-incomplete-01',
      eventType: 'decision_created',
      decisionState: 'created',
      previousState: null,
      timestamp: '2026-12-19T10:00:00.000Z',
      sequence: 1,
      actorId: 'system-intake',
    },
    // Valid event with non-standard hash and invalid account public key (produces warnings)
    {
      eventId: 'evt-warn-1',
      decisionId: 'dec-warnings-01',
      eventType: 'decision_created',
      decisionState: 'created',
      previousState: null,
      timestamp: '2026-12-19T11:00:00.000Z',
      sequence: 1,
      actorId: 'system-intake',
      transaction: {
        transactionHash: 'not-a-64-char-hex-hash',
      },
      accounts: [{ publicKey: 'G_INVALID_KEY' }],
      assets: [{ assetId: 'USDC', code: 'USDC', isNative: false }],
    },
    // Malformed event: invalid timestamp & missing actorId
    {
      eventId: 'evt-bad-1',
      decisionId: 'dec-malformed-01',
      eventType: 'decision_created',
      decisionState: 'created',
      previousState: null,
      timestamp: 'not-a-valid-date',
      actorId: '',
    },
  ];

  // ISSUE-540 integration fixture: construct via LifecycleEventStore and adapt with fromLifecycleReader
  const lifecycleStore = new LifecycleEventStore();
  lifecycleStore.append({
    eventId: 'lc-d1-e1',
    decisionId: 'dec-lc-01',
    type: 'decision_created',
    previousState: null,
    resultingState: 'created',
    timestamp: '2026-12-01T08:00:00.000Z',
    actorId: 'system',
    references: {
      transactionHash: txHashShared,
      workflowId: 'wf-lc-01',
      evidence: [{ evidenceId: sharedEvidenceId, revisionId: 'rev-1' }],
    },
    metadata: {
      accountPublicKey: accountAlice,
      assetId: usdcRef.assetId,
      policyId: sharedPolicyId,
      policyVersion: sharedPolicyVersion,
    },
  });
  lifecycleStore.append({
    eventId: 'lc-d1-e2',
    decisionId: 'dec-lc-01',
    type: 'initial_verification',
    previousState: 'created',
    resultingState: 'verification_complete',
    timestamp: '2026-12-01T08:30:00.000Z',
    actorId: 'system',
  });
  lifecycleStore.append({
    eventId: 'lc-d1-e3',
    decisionId: 'dec-lc-01',
    type: 'evidence_review',
    previousState: 'verification_complete',
    resultingState: 'evidence_review',
    timestamp: '2026-12-01T09:00:00.000Z',
    actorId: 'reviewer-alice',
    references: {
      evidence: [{ evidenceId: sharedEvidenceId, revisionId: 'rev-1' }],
    },
  });
  lifecycleStore.append({
    eventId: 'lc-d1-e4',
    decisionId: 'dec-lc-01',
    type: 'human_approval',
    previousState: 'evidence_review',
    resultingState: 'approved',
    timestamp: '2026-12-01T09:30:00.000Z',
    actorId: 'reviewer-alice',
    metadata: {
      approvalStatus: 'approved',
    },
  });

  const lifecycleIntegratedEvents = fromLifecycleReader(lifecycleStore);

  return {
    references: {
      txHashShared,
      txHashComparableA,
      txHashComparableB,
      txHashAppealLinked,
      txHashIsolated,
      accountAlice,
      accountBob,
      accountIssuerUsdc,
      accountIssuerEurc,
      accountIsolated,
      assetUsdc,
      assetNative,
      sharedEvidenceId,
      sharedPolicyId,
      sharedPolicyVersion,
      sharedAppealId,
      sharedRemediationId,
    },
    events,
    incompleteAndMalformedEvents,
    lifecycleIntegratedEvents,
  };
}
