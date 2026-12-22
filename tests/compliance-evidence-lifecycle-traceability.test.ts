import {
  APPLICATION_ONLY_DISCLAIMER,
  ALLOWED_TRANSITIONS,
  LifecycleModelError,
  applyLifecycleTransition,
  applyLifecycleTransitions,
  createEvidenceLifecycleRecord,
  entriesForEvidence,
  formatTimelineAsJson,
  formatTimelineAsMarkdown,
  generateAuditTimeline,
  isTransitionAllowed,
  sharedCorrelationKeys,
  validateEvidenceLifecycleRecord,
} from '../examples/compliance-evidence-lifecycle-traceability';

const TX_HASH = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
const ACCOUNT = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';

function makeRecord(overrides: Partial<Parameters<typeof createEvidenceLifecycleRecord>[0]> = {}) {
  return createEvidenceLifecycleRecord({
    evidenceId: 'ev-1',
    networkIdentifier: 'public',
    relatedTransactionHash: TX_HASH,
    relatedLedgerSequence: 51234567,
    relatedAccountRefs: [ACCOUNT],
    evidenceCategory: 'transaction_record',
    sourceData: {
      sourceKind: 'horizon',
      sourceDescription: 'Horizon REST /transactions',
      sourceRecordId: 'horizon-1',
      observedAt: '2026-12-21T12:00:00.000Z',
      ledgerSequence: 51234567,
      payload: { hash: TX_HASH, successful: true },
    },
    applicationMetadata: {
      createdAt: '2026-12-21T12:00:05.000Z',
      collectionTimestamp: '2026-12-21T12:00:05.000Z',
    },
    ...overrides,
  });
}

describe('evidence lifecycle model', () => {
  test('validates required fields and separates source data from application metadata', () => {
    const record = makeRecord();
    expect(() => validateEvidenceLifecycleRecord(record)).not.toThrow();
    expect(record.applicationMetadata.lifecycleStatus).toBe('created');
    expect(record.applicationMetadata.verificationStatus).toBe('unverified');
    expect(record.sourceData.sourceDescription).toContain('Horizon');

    expect(() => validateEvidenceLifecycleRecord({ ...record, evidenceId: '' })).toThrow(
      LifecycleModelError,
    );
    expect(() => validateEvidenceLifecycleRecord({ ...record, networkIdentifier: '' })).toThrow(
      LifecycleModelError,
    );
    expect(() =>
      validateEvidenceLifecycleRecord({
        ...record,
        sourceData: { ...record.sourceData, observedAt: 'bad' },
      }),
    ).toThrow(LifecycleModelError);
    expect(() =>
      validateEvidenceLifecycleRecord({
        ...record,
        relatedLedgerSequence: -1,
      }),
    ).toThrow(LifecycleModelError);
  });

  test('supports account/ledger-related evidence without a transaction hash', () => {
    const record = makeRecord({
      evidenceId: 'ev-account-snapshot',
      relatedTransactionHash: undefined,
      relatedAssetRefs: [`USD:${ACCOUNT}`],
      evidenceCategory: 'account_balance',
    });
    expect(record.relatedTransactionHash).toBeUndefined();
    expect(record.relatedAssetRefs).toEqual([`USD:${ACCOUNT}`]);
    expect(record.relatedLedgerSequence).toBe(51234567);
  });
});

describe('immutable lifecycle transition events', () => {
  test('emits an immutable application event per transition and preserves prior event history', () => {
    const initial = makeRecord();
    const collected = applyLifecycleTransition(initial, [], {
      eventType: 'collected',
      occurredAt: '2026-12-21T12:01:00.000Z',
      actorId: 'collector',
      details: 'Collected from Horizon',
      sourceReference: 'horizon-1',
    });
    expect(collected.event.origin).toBe('application_generated');
    expect(collected.event.previousStatus).toBe('created');
    expect(collected.event.newStatus).toBe('collected');
    expect(initial.applicationMetadata.lifecycleStatus).toBe('created');
    expect(collected.updatedRecord.applicationMetadata.lifecycleStatus).toBe('collected');

    const validated = applyLifecycleTransition(collected.updatedRecord, [collected.event], {
      eventType: 'validated',
      occurredAt: '2026-12-21T12:05:00.000Z',
      actorId: 'validator',
      details: 'Verified payload',
    });
    expect(validated.updatedRecord.applicationMetadata.verificationStatus).toBe('validated');
    expect(validated.event.eventId).not.toBe(collected.event.eventId);
  });

  test('demonstrates all lifecycle transitions sequentially and enforces transition rules', () => {
    const result = applyLifecycleTransitions(makeRecord(), [
      {
        eventType: 'collected',
        occurredAt: '2026-12-21T12:01:00.000Z',
        actorId: 'collector',
        details: 'collected',
      },
      {
        eventType: 'validated',
        occurredAt: '2026-12-21T12:02:00.000Z',
        actorId: 'validator',
        details: 'validated',
      },
      {
        eventType: 'reviewed',
        occurredAt: '2026-12-21T12:03:00.000Z',
        actorId: 'reviewer',
        details: 'reviewed',
      },
      {
        eventType: 'updated',
        occurredAt: '2026-12-21T12:04:00.000Z',
        actorId: 'curator',
        details: 'updated',
      },
      {
        eventType: 'validated',
        occurredAt: '2026-12-21T12:05:00.000Z',
        actorId: 'validator',
        details: 're-validated',
      },
      {
        eventType: 'reviewed',
        occurredAt: '2026-12-21T12:06:00.000Z',
        actorId: 'reviewer',
        details: 'reviewed again',
      },
      {
        eventType: 'exported',
        occurredAt: '2026-12-21T12:07:00.000Z',
        actorId: 'exporter',
        details: 'exported',
      },
      {
        eventType: 'archived',
        occurredAt: '2026-12-21T12:08:00.000Z',
        actorId: 'retention',
        details: 'archived',
      },
    ]);
    expect(result.events).toHaveLength(8);
    expect(result.finalRecord.applicationMetadata.lifecycleStatus).toBe('archived');
    expect(result.finalRecord.applicationMetadata.verificationStatus).toBe('archived');
    expect(isTransitionAllowed('archived', 'updated')).toBe(false);
    expect(ALLOWED_TRANSITIONS.created).toContain('rejected');

    expect(() =>
      applyLifecycleTransition(result.finalRecord, result.events, {
        eventType: 'reviewed',
        occurredAt: '2026-12-21T12:09:00.000Z',
        actorId: 'reviewer',
        details: 'should fail',
      }),
    ).toThrow(LifecycleModelError);

    expect(() =>
      applyLifecycleTransition(makeRecord(), [], {
        eventType: 'reviewed',
        occurredAt: '2026-12-21T12:01:00.000Z',
        actorId: 'reviewer',
        details: 'skip steps',
      }),
    ).toThrow(/Illegal lifecycle transition/);

    expect(() =>
      applyLifecycleTransition(makeRecord(), [], {
        eventType: 'collected',
        occurredAt: '2026-12-21T12:01:00.000Z',
        actorId: '',
        details: 'missing actor',
      }),
    ).toThrow(LifecycleModelError);
  });

  test('supports rejection/marking invalid and rejects out-of-order timestamps', () => {
    const collected = applyLifecycleTransitions(makeRecord(), [
      {
        eventType: 'collected',
        occurredAt: '2026-12-21T12:01:00.000Z',
        actorId: 'collector',
        details: 'collected',
      },
    ]);
    const rejected = applyLifecycleTransition(collected.finalRecord, collected.events, {
      eventType: 'rejected',
      occurredAt: '2026-12-21T12:02:00.000Z',
      actorId: 'reviewer',
      details: 'Marked invalid due to conflicting values',
    });
    expect(rejected.updatedRecord.applicationMetadata.verificationStatus).toBe('invalid');

    expect(() =>
      applyLifecycleTransition(collected.finalRecord, collected.events, {
        eventType: 'validated',
        occurredAt: '2026-12-21T11:00:00.000Z',
        actorId: 'validator',
        details: 'backdated event',
      }),
    ).toThrow(/precedes prior event/);
  });
});

describe('audit timeline generation', () => {
  test('builds chronological timeline distinguishing ledger-verified facts from application events', () => {
    const record = makeRecord();
    const lifecycle = applyLifecycleTransitions(record, [
      {
        eventType: 'collected',
        occurredAt: '2026-12-21T12:01:00.000Z',
        actorId: 'collector',
        details: 'collected',
      },
      {
        eventType: 'validated',
        occurredAt: '2026-12-21T12:05:00.000Z',
        actorId: 'validator',
        details: 'validated',
      },
    ]);

    const timeline = generateAuditTimeline({
      generatedAt: '2026-12-21T14:00:00.000Z',
      evidenceRecords: [lifecycle.finalRecord],
      lifecycleEvents: [...lifecycle.events, lifecycle.events[0]],
      onChainFacts: [
        {
          factId: 'ledger-1',
          networkIdentifier: 'public',
          ledgerSequence: 51234567,
          transactionHash: TX_HASH,
          accountRef: ACCOUNT,
          occurredAt: '2026-12-21T12:00:00.000Z',
          origin: 'ledger_verified',
          description: 'Transaction applied in ledger 51234567',
          proof: { ledgerHash: 'abc', verificationMethod: 'Horizon ledger proof' },
        },
      ],
      operationalEvents: [
        {
          eventId: 'op-1',
          occurredAt: '2026-12-21T12:10:00.000Z',
          origin: 'application_generated',
          description: 'Compliance case opened',
          relatedTransactionHash: TX_HASH,
        },
      ],
    });

    expect(timeline.entries).toHaveLength(4);
    expect(timeline.entries[0].entryId).toBe('ledger-1');
    expect(timeline.entries[0].authenticatedByStellarLedger).toBe(true);
    expect(timeline.entries.filter((e) => !e.authenticatedByStellarLedger)).toHaveLength(3);
    expect(timeline.duplicateEventIdsIgnored).toHaveLength(1);
    expect(entriesForEvidence(timeline, 'ev-1')).toHaveLength(2);
    expect(sharedCorrelationKeys(timeline, 'ledger-1').length).toBe(3);
    expect(timeline.disclaimer).toBe(APPLICATION_ONLY_DISCLAIMER);

    const json = formatTimelineAsJson(timeline);
    expect(JSON.parse(json).entries).toHaveLength(4);
    const markdown = formatTimelineAsMarkdown(timeline);
    expect(markdown).toContain('## Chronological Timeline');
    expect(markdown).toContain('Yes (ledger proof)');
    expect(markdown).toContain('No (application/external)');
  });

  test('warns on unknown evidence references and out-of-order lifecycle events', () => {
    const timeline = generateAuditTimeline({
      generatedAt: '2026-12-21T14:00:00.000Z',
      evidenceRecords: [makeRecord()],
      lifecycleEvents: [
        {
          eventId: 'e1',
          evidenceId: 'ev-1',
          eventType: 'collected',
          occurredAt: '2026-12-21T12:10:00.000Z',
          actorId: 'a',
          origin: 'application_generated',
          newStatus: 'collected',
          details: 'collected',
        },
        {
          eventId: 'e2',
          evidenceId: 'ev-unknown',
          eventType: 'validated',
          occurredAt: '2026-12-21T12:05:00.000Z',
          actorId: 'a',
          origin: 'application_generated',
          newStatus: 'validated',
          details: 'unknown evidence',
        },
        {
          eventId: 'e3',
          evidenceId: 'ev-1',
          eventType: 'validated',
          occurredAt: '2026-12-21T12:08:00.000Z',
          actorId: 'a',
          origin: 'application_generated',
          newStatus: 'validated',
          details: 'backdated',
        },
      ],
    });
    expect(timeline.warnings.some((w) => w.includes('unknown evidence'))).toBe(true);
    expect(timeline.outOfOrderEvents).toContain('e3');
  });
});
