import { APPLICATION_ONLY_DISCLAIMER, validateEvidenceLifecycleRecord } from './lifecycle-model';
import {
  AuditTimeline,
  AuditTimelineEntry,
  EvidenceLifecycleRecord,
  LifecycleEvent,
  OnChainFact,
  OperationalEvent,
} from './types';

export interface TimelineInput {
  generatedAt: string;
  evidenceRecords: EvidenceLifecycleRecord[];
  lifecycleEvents: LifecycleEvent[];
  onChainFacts?: OnChainFact[];
  operationalEvents?: OperationalEvent[];
}

function correlationKeys(input: {
  networkIdentifier: string;
  relatedTransactionHash?: string;
  relatedLedgerSequence?: number;
  relatedAccountRefs: string[];
  relatedAssetRefs?: string[];
}): string[] {
  const keys = [`network:${input.networkIdentifier}`];
  if (input.relatedTransactionHash) {
    keys.push(`tx:${input.relatedTransactionHash.toLowerCase()}`);
  }
  if (input.relatedLedgerSequence !== undefined) {
    keys.push(`ledger:${input.relatedLedgerSequence}`);
  }
  for (const account of input.relatedAccountRefs) {
    keys.push(`account:${account.toUpperCase()}`);
  }
  for (const asset of input.relatedAssetRefs ?? []) {
    keys.push(`asset:${asset}`);
  }
  return Array.from(new Set(keys)).sort();
}

export function generateAuditTimeline(input: TimelineInput): AuditTimeline {
  for (const record of input.evidenceRecords) {
    validateEvidenceLifecycleRecord(record);
  }
  const recordsById = new Map(input.evidenceRecords.map((r) => [r.evidenceId, r]));
  const seenIds = new Set<string>();
  const duplicateEventIdsIgnored: string[] = [];
  const warnings: string[] = [];
  const outOfOrderEvents: string[] = [];
  const entries: AuditTimelineEntry[] = [];
  let sequence = 0;

  const pushUnique = (id: string, build: () => AuditTimelineEntry): void => {
    if (seenIds.has(id)) {
      duplicateEventIdsIgnored.push(id);
      return;
    }
    seenIds.add(id);
    sequence += 1;
    entries.push({ ...build(), sequence });
  };

  const lastEventByEvidence = new Map<string, number>();
  for (const event of input.lifecycleEvents) {
    const record = recordsById.get(event.evidenceId);
    if (!record) {
      warnings.push(`Lifecycle event ${event.eventId} references unknown evidence ${event.evidenceId}`);
    }
    const previous = lastEventByEvidence.get(event.evidenceId);
    if (previous !== undefined && Date.parse(event.occurredAt) < previous) {
      outOfOrderEvents.push(event.eventId);
      warnings.push(`Lifecycle event ${event.eventId} occurred before a previously recorded event`);
    }
    lastEventByEvidence.set(
      event.evidenceId,
      Math.max(previous ?? 0, Date.parse(event.occurredAt)),
    );

    pushUnique(event.eventId, () => ({
      sequence: 0,
      occurredAt: event.occurredAt,
      origin: 'application_generated',
      entryId: event.eventId,
      kind: 'lifecycle_event',
      evidenceId: event.evidenceId,
      networkIdentifier: record?.networkIdentifier ?? 'unknown',
      relatedTransactionHash: record?.relatedTransactionHash,
      relatedLedgerSequence: record?.relatedLedgerSequence,
      relatedAccountRefs: record ? [...record.relatedAccountRefs] : [],
      relatedAssetRefs: record ? [...record.relatedAssetRefs] : [],
      summary: `${event.eventType}: ${event.details}`,
      actorId: event.actorId,
      lifecycleStatus: event.newStatus,
      sourceReference: event.sourceReference,
      authenticatedByStellarLedger: false,
      correlationBasis: record
        ? correlationKeys({
            networkIdentifier: record.networkIdentifier,
            relatedTransactionHash: record.relatedTransactionHash,
            relatedLedgerSequence: record.relatedLedgerSequence,
            relatedAccountRefs: record.relatedAccountRefs,
            relatedAssetRefs: record.relatedAssetRefs,
          })
        : ['network:unknown'],
    }));
  }

  for (const fact of input.onChainFacts ?? []) {
    pushUnique(fact.factId, () => ({
      sequence: 0,
      occurredAt: fact.occurredAt,
      origin: 'ledger_verified',
      entryId: fact.factId,
      kind: 'on_chain_fact',
      networkIdentifier: fact.networkIdentifier,
      relatedTransactionHash: fact.transactionHash,
      relatedLedgerSequence: fact.ledgerSequence,
      relatedAccountRefs: fact.accountRef ? [fact.accountRef] : [],
      relatedAssetRefs: [],
      summary: fact.description,
      authenticatedByStellarLedger: true,
      correlationBasis: correlationKeys({
        networkIdentifier: fact.networkIdentifier,
        relatedTransactionHash: fact.transactionHash,
        relatedLedgerSequence: fact.ledgerSequence,
        relatedAccountRefs: fact.accountRef ? [fact.accountRef] : [],
      }),
    }));
  }

  for (const op of input.operationalEvents ?? []) {
    pushUnique(op.eventId, () => ({
      sequence: 0,
      occurredAt: op.occurredAt,
      origin: 'application_generated',
      entryId: op.eventId,
      kind: 'operational_event',
      networkIdentifier: op.networkIdentifier ?? 'unspecified',
      relatedTransactionHash: op.relatedTransactionHash,
      relatedLedgerSequence: op.relatedLedgerSequence,
      relatedAccountRefs: op.relatedAccountRefs ? [...op.relatedAccountRefs] : [],
      relatedAssetRefs: [],
      summary: op.description,
      actorId: op.actorId,
      authenticatedByStellarLedger: false,
      correlationBasis: correlationKeys({
        networkIdentifier: op.networkIdentifier ?? 'unspecified',
        relatedTransactionHash: op.relatedTransactionHash,
        relatedLedgerSequence: op.relatedLedgerSequence,
        relatedAccountRefs: op.relatedAccountRefs ?? [],
      }),
    }));
  }

  const originPriority: Record<AuditTimelineEntry['origin'], number> = {
    ledger_verified: 0,
    application_generated: 1,
    external_source: 2,
  };
  entries.sort(
    (a, b) =>
      Date.parse(a.occurredAt) - Date.parse(b.occurredAt) ||
      originPriority[a.origin] - originPriority[b.origin] ||
      a.entryId.localeCompare(b.entryId),
  );
  entries.forEach((entry, index) => {
    entry.sequence = index + 1;
  });

  const networks = Array.from(
    new Set([
      ...input.evidenceRecords.map((r) => r.networkIdentifier),
      ...entries.map((e) => e.networkIdentifier),
    ]),
  ).filter((n) => n !== 'unknown' && n !== 'unspecified');

  return {
    generatedAt: input.generatedAt,
    networkIdentifiers: networks.sort(),
    entries,
    evidenceIds: input.evidenceRecords.map((r) => r.evidenceId),
    duplicateEventIdsIgnored,
    outOfOrderEvents,
    warnings,
    disclaimer: APPLICATION_ONLY_DISCLAIMER,
  };
}

export function entriesForEvidence(
  timeline: AuditTimeline,
  evidenceId: string,
): AuditTimelineEntry[] {
  return timeline.entries.filter((entry) => entry.evidenceId === evidenceId);
}

export function sharedCorrelationKeys(
  timeline: AuditTimeline,
  entryId: string,
): Array<{ entryId: string; keys: string[] }> {
  const target = timeline.entries.find((e) => e.entryId === entryId);
  if (!target) {
    return [];
  }
  const keySet = new Set(target.correlationBasis);
  return timeline.entries
    .filter((e) => e.entryId !== entryId && e.correlationBasis.some((k) => keySet.has(k)))
    .map((e) => ({
      entryId: e.entryId,
      keys: e.correlationBasis.filter((k) => keySet.has(k)),
    }));
}
