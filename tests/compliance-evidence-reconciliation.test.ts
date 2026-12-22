import {
  APPLICATION_ONLY_DISCLAIMER,
  ConflictResolutionError,
  DEMO_ACCOUNT_A,
  DEMO_ACCOUNT_B,
  DEMO_BASE_TIME,
  DEMO_CONTRACT_ID,
  DEMO_LEDGER,
  DEMO_TX_HASH,
  DeterministicArrayAdapter,
  EvidenceModelError,
  HorizonEvidenceAdapter,
  ReconciliationHistory,
  SorobanRpcEvidenceAdapter,
  UnavailableSourceAdapter,
  annotateConflictRefs,
  annotateEvidenceStatuses,
  applySourcePrecedence,
} from '../examples/compliance-evidence-reconciliation';
import {
  evaluateConsistency,
  extractFieldValue,
} from '../examples/compliance-evidence-reconciliation/consistency-rules';
import {
  groupConflicts,
  resolveConflictManually,
  summarizeConflicts,
} from '../examples/compliance-evidence-reconciliation/conflict-resolver';
import { validateEvidenceRecord } from '../examples/compliance-evidence-reconciliation/evidence-model';
import { evaluateFreshness } from '../examples/compliance-evidence-reconciliation/freshness-evaluator';
import {
  fieldPresence,
  normalizeAccountRef,
  normalizeContractRef,
  normalizeEvidenceRecord,
  normalizeLedgerSequence,
  normalizeNetworkIdentifier,
  normalizeTimestamp,
  normalizeTransactionHash,
} from '../examples/compliance-evidence-reconciliation/normalizer';
import {
  DEFAULT_MATCHING_CONFIG,
  matchRecords,
} from '../examples/compliance-evidence-reconciliation/record-matcher';
import {
  formatReportAsJson,
  formatReportAsMarkdown,
  generateReport,
} from '../examples/compliance-evidence-reconciliation/report-generator';
import {
  collectFromAdapters,
  normalizeSourceIdentifier,
} from '../examples/compliance-evidence-reconciliation/source-adapter';
import { EvidenceRecord, RawEvidenceRecord } from '../examples/compliance-evidence-reconciliation/types';

const AS_OF = '2026-12-21T13:00:00.000Z';

function normalize(
  record: RawEvidenceRecord,
  sourceSystem: string,
  sourceKind: EvidenceRecord['sourceKind'] = 'application_db',
) {
  return normalizeEvidenceRecord(record, sourceSystem, sourceKind, {
    defaultRetrievedAt: AS_OF,
  });
}

function makePair(
  overrides: Partial<RawEvidenceRecord> = {},
  secondOverrides: Partial<RawEvidenceRecord> = {},
): EvidenceRecord[] {
  const base: RawEvidenceRecord = {
    sourceRecordId: 'r1',
    category: 'transaction_record',
    network: 'public',
    transactionHash: DEMO_TX_HASH,
    ledgerSequence: DEMO_LEDGER,
    accountRef: DEMO_ACCOUNT_A,
    observedAt: DEMO_BASE_TIME,
    retrievedAt: DEMO_BASE_TIME,
    payload: {
      transaction_hash: DEMO_TX_HASH,
      ledger: DEMO_LEDGER,
      account: DEMO_ACCOUNT_A,
      successful: true,
    },
    ...overrides,
  };
  return [
    normalize(base, 'source-a', 'horizon'),
    normalize(
      {
        ...base,
        sourceRecordId: 'r2',
        payload: { ...base.payload },
        ...secondOverrides,
      },
      'source-b',
      'soroban_rpc',
    ),
  ];
}

function fullPipeline(records: EvidenceRecord[], asOf = AS_OF) {
  const matches = matchRecords(records);
  const freshness = evaluateFreshness(records, [], undefined, asOf);
  const findings = evaluateConsistency(records, matches, freshness);
  const conflicts = groupConflicts(findings);
  return { matches, freshness, findings, conflicts };
}

describe('evidence model validation', () => {
  test('validates required fields, categories, and normalization invariants', () => {
    const valid = normalize(
      {
        sourceRecordId: 'r1',
        category: 'account_balance',
        network: 'mainnet',
        accountRef: DEMO_ACCOUNT_A,
        observedAt: DEMO_BASE_TIME,
        payload: { balance: '10.0000000' },
      },
      'source-a',
    );
    expect(() => validateEvidenceRecord(valid)).not.toThrow();
    expect(valid.network).toBe('public');
    expect(valid.originalPayload).toEqual({ balance: '10.0000000' });

    expect(() => validateEvidenceRecord({ ...valid, evidenceId: '' })).toThrow(
      EvidenceModelError,
    );
    expect(() =>
      validateEvidenceRecord({ ...valid, category: 'unknown_category' as EvidenceRecord['category'] }),
    ).toThrow(EvidenceModelError);
    expect(() => validateEvidenceRecord({ ...valid, observedAt: 'not-a-date' })).toThrow(
      EvidenceModelError,
    );
    expect(() => validateEvidenceRecord({ ...valid, ledgerSequence: 1.5 })).toThrow(
      EvidenceModelError,
    );
  });
});

describe('source adapters and failure handling', () => {
  test('normalizes source identifiers and isolates failing adapters', async () => {
    expect(normalizeSourceIdentifier(' Horizon Mainnet ')).toBe('horizon-mainnet');
    const horizon = new HorizonEvidenceAdapter({ includeDuplicate: true, includeNetworkMismatch: true });
    const soroban = new SorobanRpcEvidenceAdapter({ includeContractStateConflict: true });
    const failing = new UnavailableSourceAdapter('external-verifier', 'external_verification', 'HTTP 503');
    const collected = await collectFromAdapters([horizon, soroban, failing], { asOf: AS_OF });

    expect(collected.inventory).toHaveLength(3);
    expect(collected.unavailableSources).toHaveLength(1);
    expect(collected.unavailableSources[0].error).toBe('HTTP 503');
    expect(collected.rawRecords.length).toBeGreaterThan(5);
    expect(collected.rawRecords.some((r) => r.sourceSystem === 'horizon-mainnet')).toBe(true);
    expect(collected.rawRecords.some((r) => r.sourceSystem === 'soroban-rpc-public')).toBe(true);
    expect(collected.rawRecords.some((r) => r.sourceSystem === 'external-verifier')).toBe(false);
  });

  test('captures thrown errors from deterministic adapters without discarding successful results', async () => {
    const good = new DeterministicArrayAdapter('db', 'application_db', [
      {
        sourceRecordId: 'db-1',
        category: 'account_configuration',
        network: 'testnet',
        payload: { thresholds: 'low' },
      },
    ]);
    const bad = new DeterministicArrayAdapter('broken', 'external_verification', [], 'timeout');
    const collected = await collectFromAdapters([good, bad], { asOf: AS_OF });
    expect(collected.results.find((r) => r.sourceId === 'broken')?.error).toBe('timeout');
    expect(collected.rawRecords).toHaveLength(1);
  });

  test('rejects duplicate source adapter identifiers', async () => {
    const adapter = new DeterministicArrayAdapter('same-source', 'application_db', []);
    await expect(collectFromAdapters([adapter, adapter], { asOf: AS_OF })).rejects.toThrow(
      /Duplicate evidence source adapter/,
    );
  });
});

describe('evidence normalization', () => {
  test('normalizes timestamps to UTC and distinguishes missing from explicit null', () => {
    expect(normalizeTimestamp('2026-12-21T13:00:00+01:00').value).toBe('2026-12-21T12:00:00.000Z');
    expect(normalizeTimestamp(new Date(DEMO_BASE_TIME)).value).toBe(DEMO_BASE_TIME);
    expect(normalizeTimestamp(undefined).presence).toBe('missing');
    expect(normalizeTimestamp(null).presence).toBe('explicit_null');
    expect(normalizeTimestamp('garbage').note).toBe('invalid_timestamp_string');
    expect(fieldPresence({ x: null }, 'x')).toBe('explicit_null');
    expect(fieldPresence({}, 'x')).toBe('missing');
    expect(fieldPresence({ x: 0 }, 'x')).toBe('present');
  });

  test('normalizes networks without equating unknown identifiers', () => {
    expect(normalizeNetworkIdentifier('https://horizon.stellar.org').value).toBe('public');
    expect(normalizeNetworkIdentifier('stellar:testnet').value).toBe('testnet');
    expect(normalizeNetworkIdentifier('MAINNET').value).toBe('public');
    expect(normalizeNetworkIdentifier('private-net').value).toBe('custom:private-net');
    expect(normalizeNetworkIdentifier(null).presence).toBe('explicit_null');
  });

  test('normalizes hashes, strkeys, ledgers, and asset precision while preserving original payloads', () => {
    expect(normalizeTransactionHash(`0x${DEMO_TX_HASH.toUpperCase()}`).value).toBe(DEMO_TX_HASH);
    expect(normalizeTransactionHash('short').note).toBe('transaction_hash_not_64_hex_chars');
    expect(normalizeAccountRef(DEMO_ACCOUNT_A.toLowerCase()).value).toBe(DEMO_ACCOUNT_A);
    expect(normalizeContractRef(DEMO_CONTRACT_ID.toLowerCase()).value).toBe(DEMO_CONTRACT_ID);
    expect(normalizeLedgerSequence(String(DEMO_LEDGER)).value).toBe(DEMO_LEDGER);
    expect(normalizeLedgerSequence('abc').note).toBe('invalid_ledger_sequence');

    const record = normalize(
      {
        sourceRecordId: 'norm-1',
        category: 'account_balance',
        network: 'testnet',
        transactionHash: DEMO_TX_HASH.toUpperCase(),
        ledgerSequence: String(DEMO_LEDGER),
        accountRef: DEMO_ACCOUNT_A.toLowerCase(),
        observedAt: '2026-12-21T14:00:00+02:00',
        payload: {
          asset: { code: 'usd', issuer: DEMO_ACCOUNT_B.toLowerCase() },
          balance: '1250.5000000',
        },
      },
      'src',
    );
    expect(record.payload.asset).toBe(`USD:${DEMO_ACCOUNT_B}`);
    expect(record.payload.balance).toBe('1250.5000000');
    expect(record.originalPayload.asset).toEqual({
      code: 'usd',
      issuer: DEMO_ACCOUNT_B.toLowerCase(),
    });
    expect(record.observedAt).toBe('2026-12-21T12:00:00.000Z');
    expect(record.normalizationNotes.length).toBeGreaterThan(0);
  });
});

describe('cross-source record matching and duplicates', () => {
  test('matches transaction records by normalized hash and detects within-source duplicates', () => {
    const [a, b] = makePair({}, { transactionHash: DEMO_TX_HASH.toUpperCase() });
    const duplicate = { ...a, evidenceId: 'ev:source-a:dup' };
    const matches = matchRecords([a, b, duplicate]);
    expect(matches.groups.some((g) => g.strategyId === 'transaction_hash')).toBe(true);
    expect(matches.duplicates.some((d) => d.scope === 'within_source')).toBe(true);
  });

  test('matches account snapshots by account identifier and network context', () => {
    const records = [
      normalize(
        {
          sourceRecordId: 's1',
          category: 'account_balance',
          network: 'mainnet',
          accountRef: DEMO_ACCOUNT_A.toLowerCase(),
          observedAt: DEMO_BASE_TIME,
          payload: { balance: '10.0000000' },
        },
        'src-1',
      ),
      normalize(
        {
          sourceRecordId: 's2',
          category: 'account_balance',
          network: 'public',
          accountRef: DEMO_ACCOUNT_A,
          observedAt: DEMO_BASE_TIME,
          payload: { balance: '10.0000000' },
        },
        'src-2',
      ),
    ];
    const group = matchRecords(records, {
      strategies: DEFAULT_MATCHING_CONFIG.strategies.filter((s) => s.strategyId === 'account_snapshot'),
      timestampToleranceMs: 60000,
    }).groups[0];
    expect(group.strategyId).toBe('account_snapshot');
    expect(group.evidenceIds).toHaveLength(2);
    expect(group.confidence).toBe('high');
  });

  test('detects cross-source identical duplicates and ambiguous coarse matches', () => {
    const [a, b] = makePair();
    const crossSource = duplicateWithNewSource(a, 'source-c');
    const duplicateResult = matchRecords([a, b, crossSource]);
    expect(duplicateResult.duplicates.some((d) => d.scope === 'across_sources')).toBe(true);

    const otherEntity = normalize(
      {
        sourceRecordId: 'other-ledger-entity',
        category: 'account_balance',
        network: 'public',
        accountRef: DEMO_ACCOUNT_B,
        ledgerSequence: DEMO_LEDGER,
        observedAt: DEMO_BASE_TIME,
        payload: { balance: '1.0000000' },
      },
      'source-c',
    );
    const ambiguous = matchRecords([a, b, otherEntity]);
    const ledgerGroup = ambiguous.groups.find((g) => g.strategyId === 'ledger_sequence');
    expect(ledgerGroup?.ambiguous).toBe(true);
    expect(ambiguous.ambiguousMatchIds).toContain(ledgerGroup?.matchId);
    expect(ledgerGroup?.explanations.length).toBeGreaterThan(1);
  });
});

function duplicateWithNewSource(record: EvidenceRecord, sourceSystem: string): EvidenceRecord {
  return {
    ...record,
    evidenceId: `ev:${sourceSystem}:${record.sourceRecordId}`,
    sourceSystem,
    sourceKind: 'application_db',
  };
}

describe('freshness evaluation', () => {
  test('detects stale evidence separately from conflicting values and identifies unresponsive sources', () => {
    const stale = normalize(
      {
        sourceRecordId: 'stale-1',
        category: 'account_balance',
        network: 'public',
        accountRef: DEMO_ACCOUNT_A,
        observedAt: '2026-12-19T12:00:00.000Z',
        retrievedAt: '2026-12-19T12:00:00.000Z',
        payload: { balance: '1.0000000' },
      },
      'stale-source',
    );
    const result = evaluateFreshness(
      [stale],
      [
        {
          sourceId: 'external-verifier',
          sourceKind: 'external_verification',
          status: 'unavailable',
          recordCount: 0,
          retrievedAt: '2026-12-21T05:00:00.000Z',
          error: 'HTTP 503',
        },
      ],
      {
        maxObservationAgeMs: 24 * 60 * 60 * 1000,
        maxRetrievalAgeMs: 24 * 60 * 60 * 1000,
        unresponsiveSourceAfterMs: 6 * 60 * 60 * 1000,
      },
      AS_OF,
    );
    expect(result.staleEvidenceIds).toEqual([stale.evidenceId]);
    expect(result.assessments[0].status).toBe('stale');
    expect(result.unresponsiveSources[0].sourceId).toBe('external-verifier');
    expect(result.unresponsiveSources[0].reason).toContain('no successful retrieval');
  });
});

describe('consistency rules and conflicts', () => {
  test('evaluates consistent, inconsistent, incomplete, and stale classifications', () => {
    const consistent = makePair();
    const consistentResult = fullPipeline(consistent);
    expect(
      consistentResult.findings.find((f) => f.ruleId === 'network_identity_agreement')
        ?.classification,
    ).toBe('consistent');

    const mismatched = makePair({}, { network: 'testnet' });
    const mismatchResult = fullPipeline(mismatched);
    const networkFinding = mismatchResult.findings.find(
      (f) => f.ruleId === 'network_identity_agreement',
    );
    expect(networkFinding?.classification).toBe('inconsistent');
    expect(networkFinding?.observedValues).toHaveLength(2);
    expect(mismatchResult.conflicts).toHaveLength(1);
    expect(mismatchResult.conflicts[0].sourceValues.map((v) => v.sourceSystem)).toEqual([
      'source-a',
      'source-b',
    ]);

    const incomplete = makePair({}, { payload: { successful: true } });
    expect(extractFieldValue(incomplete[1], 'asset').presence).toBe('missing');
    const explicitNull = makePair({}, { payload: { asset: null } });
    expect(extractFieldValue(explicitNull[1], 'asset').presence).toBe('explicit_null');

    const stalePair = makePair(
      { observedAt: '2026-12-19T12:00:00.000Z', retrievedAt: '2026-12-19T12:00:00.000Z' },
      { observedAt: DEMO_BASE_TIME, retrievedAt: DEMO_BASE_TIME },
    );
    const staleResult = fullPipeline(stalePair);
    expect(
      staleResult.findings.find((f) => f.ruleId === 'evidence_timestamp_compatibility')
        ?.classification,
    ).toBe('stale');
  });

  test('groups related inconsistencies and preserves source values during manual resolution', () => {
    const records = makePair({}, { network: 'testnet' });
    const { findings } = fullPipeline(records);
    const [conflict] = groupConflicts(findings);
    expect(conflict.status).toBe('open');

    const resolved = resolveConflictManually(conflict, {
      choice: 'accept_source',
      decidedBy: 'analyst-1',
      reason: 'Mainnet Horizon endpoint confirmed by ticket COMP-1',
      decidedAt: '2026-12-21T13:10:00.000Z',
      authoritativeSourceId: 'source-a',
    });
    expect(resolved.status).toBe('resolved');
    expect(resolved.resolutionHistory).toHaveLength(1);
    expect(resolved.sourceValues).toEqual(conflict.sourceValues);
    expect(resolved.sourceValues.some((v) => v.sourceSystem === 'source-b' && v.value === 'testnet')).toBe(
      true,
    );
    expect(summarizeConflicts([resolved]).resolvedConflictIds).toEqual([conflict.conflictId]);

    expect(() =>
      resolveConflictManually(conflict, {
        choice: 'accept_source',
        decidedBy: 'analyst-1',
        reason: 'No source given',
        decidedAt: AS_OF,
      }),
    ).toThrow(ConflictResolutionError);
  });

  test('applies source precedence only with explicit justification and approval', () => {
    const records = makePair({}, { network: 'testnet' });
    const [conflict] = groupConflicts(fullPipeline(records).findings);
    expect(() =>
      applySourcePrecedence([conflict], { sourceOrder: ['source-a'], justification: '', approvedBy: '', approvedAt: AS_OF }, AS_OF),
    ).toThrow(ConflictResolutionError);

    const applied = applySourcePrecedence(
      [conflict],
      {
        sourceOrder: ['source-a', 'source-b'],
        justification: 'Horizon mainnet is authoritative for public network evidence',
        approvedBy: 'compliance-lead',
        approvedAt: AS_OF,
      },
      AS_OF,
    );
    expect(applied[0].status).toBe('resolved');
    expect(applied[0].resolutionHistory[0].authoritativeSourceId).toBe('source-a');
    expect(applied[0].resolutionHistory[0].reason).toContain('Explicit source precedence policy');
  });

  test('annotates evidence statuses and conflict references', () => {
    const records = makePair({}, { network: 'testnet' });
    const { findings, conflicts } = fullPipeline(records);
    const enriched = annotateConflictRefs(annotateEvidenceStatuses(records, findings), conflicts);
    expect(enriched.every((r) => r.reconciliationStatus === 'inconsistent')).toBe(true);
    expect(enriched.every((r) => r.conflictRefs.length === 1)).toBe(true);
  });
});

describe('reconciliation history and reports', () => {
  test('preserves executions, findings, decisions, and comparison with previous run', async () => {
    const collected = await collectFromAdapters(
      [
        new HorizonEvidenceAdapter({ includeDuplicate: true, includeNetworkMismatch: true }),
        new SorobanRpcEvidenceAdapter({
          includeDuplicate: true,
          includeContractStateConflict: true,
        }),
      ],
      { asOf: AS_OF },
    );
    const records = collected.rawRecords.map((entry) =>
      normalizeEvidenceRecord(entry.record, entry.sourceSystem, entry.sourceKind, {
        defaultRetrievedAt: AS_OF,
      }),
    );
    const matchingConfig: import('../examples/compliance-evidence-reconciliation/types').MatchingConfig =
      {
        timestampToleranceMs: 60000,
        strategies: DEFAULT_MATCHING_CONFIG.strategies.map((s) =>
          s.strategyId === 'transaction_hash' ? { ...s, requireNetworkMatch: false } : s,
        ),
      };
    const matches = matchRecords(records, matchingConfig);
    const freshness = evaluateFreshness(records, collected.inventory, undefined, AS_OF);
    const findings = evaluateConsistency(records, matches, freshness);
    const conflicts = groupConflicts(findings);
    const networkConflict = conflicts.find((c) => c.ruleId === 'network_identity_agreement');
    const resolvedConflicts = networkConflict
      ? conflicts.map((c) =>
          c.conflictId === networkConflict.conflictId
            ? resolveConflictManually(c, {
                choice: 'accept_source',
                decidedBy: 'analyst-1',
                reason: 'Confirmed mainnet collector',
                decidedAt: AS_OF,
                authoritativeSourceId: 'horizon-mainnet',
              })
            : c,
        )
      : conflicts;

    const history = new ReconciliationHistory();
    const first = history.recordExecution({
      executionId: 'run-1',
      executedAt: AS_OF,
      asOf: AS_OF,
      sourceInventory: collected.inventory,
      evidenceRecords: records,
      matches,
      freshness,
      findings,
      conflicts: resolvedConflicts,
      recommendedActions: ['Re-fetch network mismatch evidence'],
    });
    expect(first.ruleVersion).toBeDefined();
    expect(first.resolvedConflictIds.length).toBeGreaterThanOrEqual(1);
    expect(first.unresolvedConflictIds.length).toBeGreaterThanOrEqual(1);

    const report = generateReport(first);
    expect(report.sourcesEvaluated).toHaveLength(2);
    expect(report.evidenceRecordsProcessed).toBe(records.length);
    expect(report.resolvedConflicts.length).toBeGreaterThanOrEqual(1);
    expect(report.unresolvedConflicts.length).toBeGreaterThanOrEqual(1);
    expect(report.duplicateRecords.length).toBeGreaterThanOrEqual(1);
    expect(report.applicationOnlyDisclaimer).toBe(APPLICATION_ONLY_DISCLAIMER);

    const json = formatReportAsJson(report);
    expect(JSON.parse(json).executionId).toBe('run-1');
    const markdown = formatReportAsMarkdown(report);
    expect(markdown).toContain('# Stellar Compliance Evidence Cross-Source Reconciliation Report');
    expect(markdown).toContain('## Sources Unavailable');
    expect(markdown).toContain('**RESOLVED**');
    expect(markdown).toContain('## Recommended Next Actions');

    const second = history.recordExecution({
      executionId: 'run-2',
      executedAt: AS_OF,
      asOf: AS_OF,
      sourceInventory: collected.inventory,
      evidenceRecords: records,
      matches,
      freshness,
      findings,
      conflicts: resolvedConflicts,
      recommendedActions: [],
    });
    expect(second.previousExecutionId).toBe('run-1');
    expect(history.listExecutions()).toHaveLength(2);
    expect(history.compareWithPrevious('run-2')?.previousExecutionId).toBe('run-1');
    expect(() =>
      history.recordExecution({
        executionId: 'run-1',
        executedAt: AS_OF,
        asOf: AS_OF,
        sourceInventory: [],
        evidenceRecords: [],
        matches,
        freshness,
        findings,
        conflicts: [],
        recommendedActions: [],
      }),
    ).toThrow(/already exists/);
  });
});
