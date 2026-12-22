import { formatTimelineAsJson, formatTimelineAsMarkdown } from './audit-report';
import {
  APPLICATION_ONLY_DISCLAIMER,
  createEvidenceLifecycleRecord,
} from './lifecycle-model';
import { applyLifecycleTransition, applyLifecycleTransitions } from './lifecycle-events';
import { entriesForEvidence, generateAuditTimeline, sharedCorrelationKeys } from './timeline-generator';
import {
  EvidenceLifecycleRecord,
  LifecycleEvent,
  OnChainFact,
  OperationalEvent,
} from './types';

export * from './types';
export * from './lifecycle-model';
export * from './lifecycle-events';
export * from './timeline-generator';
export * from './audit-report';

const NETWORK = 'public';
const TX_HASH = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
const ACCOUNT = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
const ASSET = `USD:${ACCOUNT}`;
const LEDGER = 51234567;

export function buildDemoEvidence(): EvidenceLifecycleRecord[] {
  const txEvidence = createEvidenceLifecycleRecord({
    evidenceId: 'ev-horizon-tx-1',
    networkIdentifier: NETWORK,
    relatedTransactionHash: TX_HASH,
    relatedLedgerSequence: LEDGER,
    relatedAccountRefs: [ACCOUNT],
    evidenceCategory: 'transaction_record',
    sourceData: {
      sourceKind: 'horizon',
      sourceDescription: 'Horizon REST /transactions/{hash}',
      sourceRecordId: 'horizon-tx-1',
      observedAt: '2026-12-21T12:00:00.000Z',
      ledgerSequence: LEDGER,
      payload: { hash: TX_HASH, successful: true, fee_charged: '100' },
    },
    applicationMetadata: {
      createdAt: '2026-12-21T12:00:05.000Z',
      collectionTimestamp: '2026-12-21T12:00:05.000Z',
      collectedBy: 'compliance-collector',
    },
  });

  const accountSnapshot = createEvidenceLifecycleRecord({
    evidenceId: 'ev-app-balance-1',
    networkIdentifier: NETWORK,
    relatedLedgerSequence: LEDGER - 10,
    relatedAccountRefs: [ACCOUNT],
    relatedAssetRefs: [ASSET],
    evidenceCategory: 'account_balance',
    sourceData: {
      sourceKind: 'application_db',
      sourceDescription: 'Application account balance snapshotter',
      sourceRecordId: 'snapshot-8821',
      observedAt: '2026-12-21T11:58:00.000Z',
      ledgerSequence: LEDGER - 10,
      payload: { account: ACCOUNT, asset: ASSET, balance: '1250.5000000' },
    },
    applicationMetadata: {
      createdAt: '2026-12-21T11:58:02.000Z',
      collectionTimestamp: '2026-12-21T11:58:02.000Z',
      collectedBy: 'snapshot-job',
    },
  });

  const contractEvidence = createEvidenceLifecycleRecord({
    evidenceId: 'ev-soroban-state-1',
    networkIdentifier: NETWORK,
    relatedTransactionHash: TX_HASH,
    relatedLedgerSequence: LEDGER,
    relatedAccountRefs: [ACCOUNT],
    evidenceCategory: 'soroban_contract_state',
    sourceData: {
      sourceKind: 'soroban_rpc',
      sourceDescription: 'Soroban RPC getLedgerEntries',
      sourceRecordId: 'soroban-entry-1',
      observedAt: '2026-12-21T12:00:01.000Z',
      ledgerSequence: LEDGER,
      payload: { key: 'policy_version', value: '3' },
    },
    applicationMetadata: {
      createdAt: '2026-12-21T12:00:06.000Z',
      collectionTimestamp: '2026-12-21T12:00:06.000Z',
      collectedBy: 'compliance-collector',
    },
  });

  return [txEvidence, accountSnapshot, contractEvidence];
}

export function runDemo(): void {
  const [txEvidence, accountSnapshot, contractEvidence] = buildDemoEvidence();
  const allEvents: LifecycleEvent[] = [];

  const txLifecycle = applyLifecycleTransitions(txEvidence, [
    {
      eventType: 'collected',
      occurredAt: '2026-12-21T12:00:05.000Z',
      actorId: 'compliance-collector',
      details: 'Collected transaction record from Horizon',
      sourceReference: 'horizon-tx-1',
    },
    {
      eventType: 'validated',
      occurredAt: '2026-12-21T12:05:00.000Z',
      actorId: 'validator-service',
      details: 'Ledger sequence and hash cross-checked against Soroban RPC invocation result',
    },
    {
      eventType: 'reviewed',
      occurredAt: '2026-12-21T12:20:00.000Z',
      actorId: 'reviewer-alice',
      details: 'Reviewed for treasury compliance policy',
    },
    {
      eventType: 'exported',
      occurredAt: '2026-12-21T13:00:00.000Z',
      actorId: 'audit-exporter',
      details: 'Exported into quarterly audit package AUD-2026-Q4',
    },
    {
      eventType: 'archived',
      occurredAt: '2026-12-21T13:05:00.000Z',
      actorId: 'retention-job',
      details: 'Archived after audit package export',
    },
  ]);
  allEvents.push(...txLifecycle.events);

  const accountCollected = applyLifecycleTransition(accountSnapshot, allEvents, {
    eventType: 'collected',
    occurredAt: '2026-12-21T11:58:02.000Z',
    actorId: 'snapshot-job',
    details: 'Collected application database account balance snapshot',
    sourceReference: 'snapshot-8821',
  });
  allEvents.push(accountCollected.event);

  const accountUpdated = applyLifecycleTransition(accountCollected.updatedRecord, allEvents, {
    eventType: 'updated',
    occurredAt: '2026-12-21T12:10:00.000Z',
    actorId: 'snapshot-job',
    details: 'Attached normalized asset identifier and ledger context',
  });
  allEvents.push(accountUpdated.event);

  const rejectedAttempt = applyLifecycleTransition(contractEvidence, allEvents, {
    eventType: 'collected',
    occurredAt: '2026-12-21T12:00:06.000Z',
    actorId: 'compliance-collector',
    details: 'Collected Soroban contract state entry',
    sourceReference: 'soroban-entry-1',
  });
  allEvents.push(rejectedAttempt.event);
  const rejected = applyLifecycleTransition(rejectedAttempt.updatedRecord, allEvents, {
    eventType: 'rejected',
    occurredAt: '2026-12-21T12:15:00.000Z',
    actorId: 'reviewer-bob',
    details: 'Marked invalid: contract state value conflicted with independent indexer',
  });
  allEvents.push(rejected.event);

  const onChainFacts: OnChainFact[] = [
    {
      factId: 'ledger-fact-1',
      networkIdentifier: NETWORK,
      ledgerSequence: LEDGER,
      transactionHash: TX_HASH,
      accountRef: ACCOUNT,
      occurredAt: '2026-12-21T12:00:00.000Z',
      origin: 'ledger_verified',
      description: 'Ledger closed with transaction applied and fee charged',
      proof: {
        ledgerHash: 'f3e1a2b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f70',
        verificationMethod: 'Horizon ledger response matched Soroban RPC getLedgerEntries',
      },
    },
  ];

  const operationalEvents: OperationalEvent[] = [
    {
      eventId: 'op-event-1',
      occurredAt: '2026-12-21T12:30:00.000Z',
      origin: 'application_generated',
      description: 'Compliance case COMP-4821 opened for transaction review',
      networkIdentifier: NETWORK,
      relatedTransactionHash: TX_HASH,
      relatedAccountRefs: [ACCOUNT],
      actorId: 'case-manager',
    },
  ];

  const timeline = generateAuditTimeline({
    generatedAt: '2026-12-21T14:00:00.000Z',
    evidenceRecords: [
      txLifecycle.finalRecord,
      accountUpdated.updatedRecord,
      rejected.updatedRecord,
    ],
    lifecycleEvents: [...allEvents, allEvents[0]],
    onChainFacts,
    operationalEvents,
  });

  console.log(formatTimelineAsMarkdown(timeline));
  console.log(`\nJSON timeline bytes: ${formatTimelineAsJson(timeline).length}`);
  console.log(
    `Events for ${txEvidence.evidenceId}: ${entriesForEvidence(timeline, txEvidence.evidenceId).length}; ` +
      `correlated with ledger-fact-1: ${sharedCorrelationKeys(timeline, 'ledger-fact-1').length}`,
  );
  console.log(`Disclaimer: ${APPLICATION_ONLY_DISCLAIMER}`);
}

if (require.main === module) {
  runDemo();
}
