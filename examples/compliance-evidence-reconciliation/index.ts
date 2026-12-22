import { annotateConflictRefs, groupConflicts, resolveConflictManually } from './conflict-resolver';
import { annotateEvidenceStatuses, evaluateConsistency } from './consistency-rules';
import { APPLICATION_ONLY_DISCLAIMER, RECONCILIATION_RULE_VERSION, validateEvidenceRecord } from './evidence-model';
import {
  DEMO_ACCOUNT_A,
  DEMO_ACCOUNT_B,
  DEMO_BASE_TIME,
  DEMO_CONTRACT_ID,
  DEMO_LEDGER,
  DEMO_TX_HASH,
} from './fixtures';
import { assessmentById, evaluateFreshness } from './freshness-evaluator';
import { HorizonEvidenceAdapter } from './horizon-adapter';
import { normalizeEvidenceRecords } from './normalizer';
import { ReconciliationHistory } from './reconciliation-history';
import { formatReportAsJson, formatReportAsMarkdown, generateReport } from './report-generator';
import { DEFAULT_MATCHING_STRATEGIES, matchRecords } from './record-matcher';
import { SorobanRpcEvidenceAdapter } from './soroban-adapter';
import { collectFromAdapters, DeterministicArrayAdapter, UnavailableSourceAdapter } from './source-adapter';
import { MatchingConfig, RawEvidenceRecord } from './types';

export * from './types';
export * from './evidence-model';
export * from './source-adapter';
export * from './horizon-adapter';
export * from './soroban-adapter';
export * from './normalizer';
export * from './record-matcher';
export * from './freshness-evaluator';
export * from './consistency-rules';
export * from './conflict-resolver';
export * from './reconciliation-history';
export * from './report-generator';
export * from './fixtures';

function applicationDatabaseRecords(): RawEvidenceRecord[] {
  const staleObservedAt = '2026-12-19T12:00:00.000Z';
  return [
    {
      sourceRecordId: 'app-snapshot-001',
      category: 'account_balance',
      network: 'mainnet',
      accountRef: DEMO_ACCOUNT_A.toLowerCase(),
      ledgerSequence: DEMO_LEDGER,
      observedAt: DEMO_BASE_TIME,
      retrievedAt: DEMO_BASE_TIME,
      payload: {
        account: DEMO_ACCOUNT_A,
        asset: `USD:${DEMO_ACCOUNT_B}`,
        balance: '1250.5000000',
        ledger: DEMO_LEDGER,
      },
      sourceMetadata: { collectionJob: 'compliance-snapshotter@2.1.0' },
    },
    {
      sourceRecordId: 'app-snapshot-001',
      category: 'account_balance',
      network: 'mainnet',
      accountRef: DEMO_ACCOUNT_A.toLowerCase(),
      ledgerSequence: DEMO_LEDGER,
      observedAt: DEMO_BASE_TIME,
      retrievedAt: DEMO_BASE_TIME,
      payload: {
        account: DEMO_ACCOUNT_A,
        asset: `USD:${DEMO_ACCOUNT_B}`,
        balance: '1250.5000000',
        ledger: DEMO_LEDGER,
      },
      sourceMetadata: { collectionJob: 'compliance-snapshotter@2.1.0', retry: true },
    },
    {
      sourceRecordId: 'app-snapshot-stale-001',
      category: 'account_balance',
      network: 'mainnet',
      accountRef: DEMO_ACCOUNT_A,
      ledgerSequence: DEMO_LEDGER - 4000,
      observedAt: staleObservedAt,
      retrievedAt: staleObservedAt,
      payload: {
        account: DEMO_ACCOUNT_A,
        asset: `USD:${DEMO_ACCOUNT_B}`,
        balance: '1100.0000000',
        ledger: DEMO_LEDGER - 4000,
      },
      sourceMetadata: { collectionJob: 'compliance-snapshotter@2.1.0', cached: true },
    },
    {
      sourceRecordId: 'app-compliance-001',
      category: 'compliance_evaluation_record',
      network: 'public',
      accountRef: DEMO_ACCOUNT_A,
      transactionHash: DEMO_TX_HASH.toUpperCase(),
      ledgerSequence: DEMO_LEDGER,
      observedAt: DEMO_BASE_TIME,
      retrievedAt: DEMO_BASE_TIME,
      payload: {
        transaction_hash: DEMO_TX_HASH,
        account: DEMO_ACCOUNT_A,
        policy_id: 'treasury-compliance@3',
        decision: 'review_required',
      },
      sourceMetadata: { evaluationEngine: 'policy-engine@1.4' },
    },
    {
      sourceRecordId: 'app-contract-state-001',
      category: 'soroban_contract_state',
      network: 'public',
      contractRef: DEMO_CONTRACT_ID.toLowerCase(),
      ledgerSequence: DEMO_LEDGER,
      observedAt: DEMO_BASE_TIME,
      retrievedAt: DEMO_BASE_TIME,
      payload: {
        contract_id: DEMO_CONTRACT_ID,
        ledger: DEMO_LEDGER,
        key: 'policy_version',
        value: '3',
      },
      sourceMetadata: { collectionJob: 'contract-indexer@1.0' },
    },
  ];
}

export async function runDemo(): Promise<void> {
  const asOf = '2026-12-21T13:00:00.000Z';
  const adapters = [
    new HorizonEvidenceAdapter({
      includeDuplicate: true,
      includeNetworkMismatch: true,
      observedAt: DEMO_BASE_TIME,
    }),
    new SorobanRpcEvidenceAdapter({
      includeDuplicate: true,
      includeContractStateConflict: true,
      observedAt: DEMO_BASE_TIME,
    }),
    new DeterministicArrayAdapter('application-db', 'application_db', applicationDatabaseRecords()),
    new UnavailableSourceAdapter(
      'external-verification-service',
      'external_verification',
      'Verification provider returned HTTP 503',
      '2026-12-21T06:00:00.000Z',
    ),
  ];

  const collected = await collectFromAdapters(adapters, { asOf });
  const normalized = normalizeEvidenceRecords(collected.rawRecords, {
    defaultRetrievedAt: asOf,
  });
  for (const record of normalized) {
    validateEvidenceRecord(record);
  }

  const matchingConfig: MatchingConfig = {
    timestampToleranceMs: 60 * 1000,
    strategies: DEFAULT_MATCHING_STRATEGIES.map((strategy) =>
      strategy.strategyId === 'transaction_hash'
        ? { ...strategy, requireNetworkMatch: false }
        : strategy,
    ),
  };
  const matches = matchRecords(normalized, matchingConfig);
  const freshness = evaluateFreshness(normalized, collected.inventory, undefined, asOf);
  const findings = evaluateConsistency(normalized, matches, freshness);
  const conflicts = groupConflicts(findings);

  const networkConflict = conflicts.find((c) => c.ruleId === 'network_identity_agreement');
  if (networkConflict) {
    const decisionIndex = conflicts.indexOf(networkConflict);
    conflicts[decisionIndex] = resolveConflictManually(networkConflict, {
      choice: 'accept_source',
      decidedBy: 'compliance-analyst-1',
      reason:
        'Horizon mainnet endpoint is the authoritative network source for this transaction; testnet record came from a misconfigured collector.',
      decidedAt: '2026-12-21T13:10:00.000Z',
      authoritativeSourceId: 'horizon-mainnet',
      justificationReference: 'COMP-4821',
    });
  }

  const annotated = annotateConflictRefs(annotateEvidenceStatuses(normalized, findings), conflicts);
  const history = new ReconciliationHistory(RECONCILIATION_RULE_VERSION);
  const execution = history.recordExecution({
    executionId: 'recon-2026-12-21-001',
    executedAt: '2026-12-21T13:12:00.000Z',
    asOf,
    sourceInventory: collected.inventory,
    evidenceRecords: annotated,
    matches,
    freshness,
    findings,
    conflicts,
    recommendedActions: [
      'Re-fetch stale application account snapshots before compliance sign-off',
      'Re-run reconciliation after external-verification-service recovers',
      'Review remaining conflicts with source owners; do not auto-select a source',
    ],
  });

  const report = generateReport(execution);
  console.log(formatReportAsMarkdown(report));
  console.log(`\nJSON report bytes: ${formatReportAsJson(report).length}`);
  console.log(
    `\nFreshness by evidence: ${assessmentById(freshness).size}, ` +
      `history executions: ${history.listExecutions().length}`,
  );
  console.log(`Disclaimer: ${APPLICATION_ONLY_DISCLAIMER}`);
}

if (require.main === module) {
  void runDemo();
}
