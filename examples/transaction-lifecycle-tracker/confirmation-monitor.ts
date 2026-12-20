import { ConfirmationOutcome } from './types';

export type TransactionLookupResult =
  | { kind: 'pending' }
  | { kind: 'confirmed'; ledger: number; operationResultsSummary?: string[] }
  | { kind: 'failed'; ledger?: number; errorMessage: string }
  | { kind: 'lookup_error'; errorMessage: string };

export interface ConfirmationMonitorOptions {
  maxAttempts?: number;
  pollIntervalMs?: number;
  timeoutMs?: number;
}

/**
 * Monitors transaction confirmation using an injected lookup function.
 * Temporary lookup errors do not incorrectly mark the transaction as failed.
 */
export async function monitorTransactionConfirmation(
  lookup: () => Promise<TransactionLookupResult>,
  options: ConfirmationMonitorOptions = {},
): Promise<ConfirmationOutcome> {
  const maxAttempts = options.maxAttempts ?? 5;
  const pollIntervalMs = options.pollIntervalMs ?? 0;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const startedAt = Date.now();
  let lastError: string | undefined;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (Date.now() - startedAt > timeoutMs) {
      return {
        status: 'timeout',
        checkedAt: new Date().toISOString(),
        ...(lastError ? { errorMessage: lastError } : {}),
      };
    }

    try {
      const result = await lookup();
      if (result.kind === 'confirmed') {
        return {
          status: 'confirmed',
          checkedAt: new Date().toISOString(),
          ledger: result.ledger,
          ...(result.operationResultsSummary
            ? { operationResultsSummary: result.operationResultsSummary }
            : {}),
        };
      }
      if (result.kind === 'failed') {
        return {
          status: 'failed',
          checkedAt: new Date().toISOString(),
          ...(result.ledger !== undefined ? { ledger: result.ledger } : {}),
          errorMessage: result.errorMessage,
        };
      }
      if (result.kind === 'lookup_error') {
        lastError = result.errorMessage;
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }

    if (attempt < maxAttempts && pollIntervalMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }
  }

  return {
    status: lastError ? 'lookup_error' : 'pending',
    checkedAt: new Date().toISOString(),
    ...(lastError ? { errorMessage: lastError } : {}),
  };
}
