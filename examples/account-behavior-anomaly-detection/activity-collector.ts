import { CollectionResult, HistoricalTransaction } from './types';

export interface ActivityCollectorOptions {
  minLedger?: number;
  maxLedger?: number;
  startTimeIso?: string;
  endTimeIso?: string;
}

/**
 * Normalizes, filters, and deduplicates historical transactions collected from
 * Horizon or a deterministic fixture. Read-only; never modifies account state.
 */
export function collectNormalizedActivity(
  accountId: string,
  network: string,
  rawTransactions: HistoricalTransaction[],
  options: ActivityCollectorOptions = {},
): CollectionResult {
  const seenHashes = new Set<string>();
  const transactions: HistoricalTransaction[] = [];
  const coverageWarnings: string[] = [];
  let duplicatesRemoved = 0;
  let incompleteRecordsExcluded = 0;

  const startMs = options.startTimeIso ? Date.parse(options.startTimeIso) : undefined;
  const endMs = options.endTimeIso ? Date.parse(options.endTimeIso) : undefined;

  for (const tx of rawTransactions) {
    if (!tx.hash || !tx.createdAt || Number.isNaN(Date.parse(tx.createdAt)) || !tx.ledger) {
      incompleteRecordsExcluded += 1;
      continue;
    }

    if (seenHashes.has(tx.hash)) {
      duplicatesRemoved += 1;
      continue;
    }
    seenHashes.add(tx.hash);

    if (options.minLedger !== undefined && tx.ledger < options.minLedger) {
      continue;
    }
    if (options.maxLedger !== undefined && tx.ledger > options.maxLedger) {
      continue;
    }

    const txMs = Date.parse(tx.createdAt);
    if (startMs !== undefined && txMs < startMs) {
      continue;
    }
    if (endMs !== undefined && txMs > endMs) {
      continue;
    }

    if (tx.operations.length < tx.operationCount) {
      coverageWarnings.push(
        `Transaction ${tx.hash} reports ${tx.operationCount} operation(s), but only ${tx.operations.length} were loaded.`,
      );
    }

    transactions.push(tx);
  }

  transactions.sort((a, b) => {
    const timeDiff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
    if (timeDiff !== 0) {
      return timeDiff;
    }
    return a.hash.localeCompare(b.hash);
  });

  if (incompleteRecordsExcluded > 0) {
    coverageWarnings.push(
      `Excluded ${incompleteRecordsExcluded} incomplete transaction record(s) missing hash, ledger, or valid timestamp.`,
    );
  }
  if (duplicatesRemoved > 0) {
    coverageWarnings.push(`Removed ${duplicatesRemoved} duplicate transaction record(s).`);
  }

  return {
    accountId,
    network,
    transactions,
    duplicatesRemoved,
    incompleteRecordsExcluded,
    coverageWarnings,
  };
}
