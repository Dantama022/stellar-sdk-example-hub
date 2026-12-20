import { StrKey } from '@stellar/stellar-sdk';
import { AccountCollectionEntry, AccountConfig, ObservedHolding } from './types';

export function validateAccountConfigs(accounts: AccountConfig[]): {
  valid: AccountConfig[];
  invalid: Array<{ accountId: string; reason: string }>;
} {
  const valid: AccountConfig[] = [];
  const invalid: Array<{ accountId: string; reason: string }> = [];
  const seen = new Set<string>();

  for (const acc of accounts) {
    if (!acc.accountId || !StrKey.isValidEd25519PublicKey(acc.accountId)) {
      invalid.push({ accountId: acc.accountId, reason: 'Invalid Stellar Ed25519 public key.' });
      continue;
    }
    if (seen.has(acc.accountId)) {
      continue;
    }
    seen.add(acc.accountId);
    valid.push(acc);
  }

  return { valid, invalid };
}

export async function collectAccounts(
  accounts: AccountConfig[],
  fetcher: (accountId: string) => Promise<ObservedHolding[]>,
  options: { concurrency?: number } = {},
): Promise<AccountCollectionEntry[]> {
  const concurrency = Math.max(1, options.concurrency ?? 4);
  const results: AccountCollectionEntry[] = [];
  const queue = [...accounts];

  async function worker(): Promise<void> {
    while (queue.length > 0) {
      const target = queue.shift() as AccountConfig;
      const retrievedAt = new Date().toISOString();
      try {
        const holdings = await fetcher(target.accountId);
        results.push({
          accountId: target.accountId,
          status: 'ok',
          holdings,
          retrievedAt,
        });
      } catch (err) {
        results.push({
          accountId: target.accountId,
          status: 'error',
          holdings: [],
          retrievedAt,
          errorMessage: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, Math.max(1, accounts.length)) }, () =>
    worker(),
  );
  await Promise.all(workers);
  return results;
}
