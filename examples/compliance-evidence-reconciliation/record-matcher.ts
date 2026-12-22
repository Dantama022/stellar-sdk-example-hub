import { payloadFingerprint } from './normalizer';
import {
  DuplicateReference,
  EvidenceCategory,
  EvidenceRecord,
  MatchConfidence,
  MatchExplanation,
  MatchGroup,
  MatchResult,
  MatchingConfig,
  MatchingStrategyConfig,
} from './types';

export const DEFAULT_MATCHING_STRATEGIES: MatchingStrategyConfig[] = [
  {
    strategyId: 'transaction_hash',
    enabled: true,
    requireNetworkMatch: false,
    categories: [
      'transaction_record',
      'transaction_operation_result',
      'contract_invocation_result',
      'compliance_evaluation_record',
    ],
  },
  {
    strategyId: 'account_snapshot',
    enabled: true,
    requireNetworkMatch: true,
    categories: [
      'account_balance',
      'account_configuration',
      'trustline_authorization',
      'compliance_evaluation_record',
    ],
  },
  {
    strategyId: 'ledger_sequence',
    enabled: true,
    requireNetworkMatch: true,
    categories: [
      'account_balance',
      'account_configuration',
      'transaction_record',
      'transaction_operation_result',
      'asset_metadata',
      'trustline_authorization',
      'soroban_contract_state',
      'contract_invocation_result',
      'compliance_evaluation_record',
    ],
  },
  {
    strategyId: 'contract_state',
    enabled: true,
    requireNetworkMatch: true,
    categories: ['soroban_contract_state', 'contract_invocation_result'],
  },
];

export const DEFAULT_MATCHING_CONFIG: MatchingConfig = {
  strategies: DEFAULT_MATCHING_STRATEGIES,
  timestampToleranceMs: 60 * 1000,
};

export function computeMatchKey(
  record: EvidenceRecord,
  strategy: MatchingStrategyConfig,
): string | undefined {
  const prefix = strategy.requireNetworkMatch ? record.network : 'any-network';
  switch (strategy.strategyId) {
    case 'transaction_hash':
      return record.transactionHash ? `tx|${prefix}|${record.transactionHash}` : undefined;
    case 'account_snapshot':
      return record.accountRef
        ? `account|${prefix}|${record.accountRef}|${record.category}`
        : undefined;
    case 'ledger_sequence':
      return record.ledgerSequence !== undefined && record.ledgerSequence !== null
        ? `ledger|${prefix}|${record.ledgerSequence}`
        : undefined;
    case 'contract_state':
      return record.contractRef
        ? `contract|${prefix}|${record.contractRef}|${record.ledgerSequence ?? 'any-ledger'}`
        : undefined;
  }
}

export function detectDuplicates(records: EvidenceRecord[]): DuplicateReference[] {
  const duplicates: DuplicateReference[] = [];
  const seenIdentity = new Map<string, EvidenceRecord>();
  const seenFingerprint = new Map<string, EvidenceRecord>();
  const reported = new Set<string>();

  for (const record of records) {
    const identityKey = `${record.sourceSystem}|${record.sourceRecordId}`;
    const fingerprint = payloadFingerprint(record);
    const identityMatch = seenIdentity.get(identityKey);
    const fingerprintMatch = seenFingerprint.get(fingerprint);

    if (identityMatch) {
      duplicates.push({
        duplicateEvidenceId: record.evidenceId,
        originalEvidenceId: identityMatch.evidenceId,
        scope: 'within_source',
        reason: 'Same source system and source record identifier',
      });
      reported.add(record.evidenceId);
      continue;
    }
    seenIdentity.set(identityKey, record);

    if (fingerprintMatch && !reported.has(record.evidenceId)) {
      duplicates.push({
        duplicateEvidenceId: record.evidenceId,
        originalEvidenceId: fingerprintMatch.evidenceId,
        scope: fingerprintMatch.sourceSystem === record.sourceSystem ? 'within_source' : 'across_sources',
        reason: 'Identical normalized evidence payload and observation timestamp',
      });
      reported.add(record.evidenceId);
    }
    if (!seenFingerprint.has(fingerprint)) {
      seenFingerprint.set(fingerprint, record);
    }
  }

  return duplicates;
}

export function matchRecords(
  records: EvidenceRecord[],
  config: MatchingConfig = DEFAULT_MATCHING_CONFIG,
): MatchResult {
  const allDuplicates = detectDuplicates(records);
  const buckets = new Map<
    string,
    { strategy: MatchingStrategyConfig; key: string; records: EvidenceRecord[] }
  >();

  for (const record of records) {
    for (const strategy of config.strategies) {
      if (!strategy.enabled || !strategy.categories.includes(record.category)) {
        continue;
      }
      const key = computeMatchKey(record, strategy);
      if (!key) {
        continue;
      }
      const bucketKey = `${strategy.strategyId}::${key}`;
      const existing = buckets.get(bucketKey);
      if (existing) {
        existing.records.push(record);
      } else {
        buckets.set(bucketKey, { strategy, key, records: [record] });
      }
    }
  }

  const groups: MatchGroup[] = [];
  let sequence = 0;

  for (const bucket of buckets.values()) {
    if (bucket.records.length < 2) {
      continue;
    }
    sequence += 1;
    const strategy = bucket.strategy;
    const sources = Array.from(new Set(bucket.records.map((r) => r.sourceSystem))).sort();
    const ambiguityReasons: string[] = [];

    if (strategy.strategyId === 'ledger_sequence') {
      const entityKeys = new Set(
        bucket.records.map((r) => `${r.accountRef ?? ''}|${r.contractRef ?? ''}|${r.transactionHash ?? ''}`),
      );
      if (entityKeys.size > 1) {
        ambiguityReasons.push(
          'Ledger-sequence key spans multiple distinct account, contract, or transaction entities',
        );
      }
    }

    const recordsBySource = new Map<string, EvidenceRecord[]>();
    for (const record of bucket.records) {
      const list = recordsBySource.get(record.sourceSystem) ?? [];
      list.push(record);
      recordsBySource.set(record.sourceSystem, list);
    }
    for (const [sourceId, sourceRecords] of recordsBySource.entries()) {
      if (strategy.strategyId === 'account_snapshot') {
        const fingerprints = new Set(sourceRecords.map(payloadFingerprint));
        if (fingerprints.size > 1) {
          ambiguityReasons.push(
            `Source ${sourceId} contributed multiple distinct account snapshots to the same match key`,
          );
        }
      }
      const byEntityTime = new Map<string, Set<string>>();
      for (const record of sourceRecords) {
        const identity = [
          record.category,
          record.network,
          record.accountRef ?? '',
          record.contractRef ?? '',
          record.transactionHash ?? '',
          record.ledgerSequence ?? '',
          record.observedAt,
        ].join('|');
        const fingerprints = byEntityTime.get(identity) ?? new Set<string>();
        fingerprints.add(payloadFingerprint(record));
        byEntityTime.set(identity, fingerprints);
      }
      for (const fingerprints of byEntityTime.values()) {
        if (fingerprints.size > 1) {
          ambiguityReasons.push(
            `Source ${sourceId} emitted conflicting records for an identical entity identity and timestamp`,
          );
          break;
        }
      }
    }

    const ambiguous = ambiguityReasons.length > 0;
    const strongStrategy = strategy.strategyId !== 'ledger_sequence';
    let confidence: MatchConfidence = 'low';
    if (ambiguous) {
      confidence = sources.length > 1 && strongStrategy ? 'medium' : 'low';
    } else if (sources.length > 1 && strongStrategy) {
      confidence = 'high';
    } else if (sources.length > 1) {
      confidence = 'medium';
    }

    const explanations: MatchExplanation[] = [
      {
        strategyId: strategy.strategyId,
        matchKey: bucket.key,
        reason: `Matched ${bucket.records.length} evidence record(s) via ${strategy.strategyId} using key ${bucket.key}`,
      },
      ...ambiguityReasons.map((reason) => ({
        strategyId: strategy.strategyId,
        matchKey: bucket.key,
        reason,
      })),
    ];

    const duplicateIds = new Set(allDuplicates.map((d) => d.duplicateEvidenceId));
    const duplicates = allDuplicates.filter((d) => duplicateIds.has(d.duplicateEvidenceId) && bucket.records.some((r) => r.evidenceId === d.duplicateEvidenceId));

    groups.push({
      matchId: `match-${String(sequence).padStart(3, '0')}-${strategy.strategyId}`,
      strategyId: strategy.strategyId,
      matchKey: bucket.key,
      evidenceIds: bucket.records.map((r) => r.evidenceId),
      sources,
      confidence,
      ambiguous,
      ambiguityReasons,
      explanations,
      duplicates: duplicates.filter(
        (d) => bucket.records.some((r) => r.evidenceId === d.originalEvidenceId),
      ),
    });
  }

  return {
    groups,
    duplicates: allDuplicates,
    ambiguousMatchIds: groups.filter((g) => g.ambiguous).map((g) => g.matchId),
  };
}

export function isCategoryApplicable(
  category: EvidenceCategory,
  strategy: MatchingStrategyConfig,
): boolean {
  return strategy.categories.includes(category);
}
