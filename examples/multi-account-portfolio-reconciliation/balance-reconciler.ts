import {
  AccountCollectionEntry,
  ExpectedBalanceRecord,
  ReconciliationItem,
} from './types';

const STROOPS = 10_000_000n;

export function parseDecimalToStroops(value: string): bigint {
  const trimmed = value.trim();
  const negative = trimmed.startsWith('-');
  const abs = negative ? trimmed.slice(1) : trimmed;
  if (!/^\d+(\.\d{1,7})?$/.test(abs)) {
    throw new Error(`Invalid decimal value: "${value}"`);
  }
  const [whole, frac = ''] = abs.split('.');
  const result = BigInt(whole) * STROOPS + BigInt(frac.padEnd(7, '0'));
  return negative ? -result : result;
}

export function formatStroopsToDecimal(value: bigint): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = abs / STROOPS;
  const frac = (abs % STROOPS).toString().padStart(7, '0');
  return `${negative ? '-' : ''}${whole}.${frac}`;
}

export function reconcileBalances(
  collections: AccountCollectionEntry[],
  expected: ExpectedBalanceRecord[],
  options: { toleranceAmount?: string; maxSnapshotAgeHours?: number; now?: Date } = {},
): { items: ReconciliationItem[]; warnings: string[] } {
  const toleranceStroops = parseDecimalToStroops(options.toleranceAmount ?? '0');
  const now = options.now ?? new Date();
  const warnings: string[] = [];

  if (options.maxSnapshotAgeHours !== undefined) {
    const maxAgeMs = options.maxSnapshotAgeHours * 3600 * 1000;
    for (const exp of expected) {
      if (now.getTime() - Date.parse(exp.snapshotTimestamp) > maxAgeMs) {
        warnings.push(
          `Expected balance for ${exp.accountId} (${exp.assetCanonical}) is stale (${exp.snapshotTimestamp}).`,
        );
      }
    }
  }

  const collectionByAccount = new Map(collections.map((c) => [c.accountId, c]));
  const observedMap = new Map<string, string>();
  for (const col of collections) {
    if (col.status !== 'ok') {
      continue;
    }
    for (const h of col.holdings) {
      observedMap.set(`${col.accountId}::${h.assetCanonical}`, h.balance);
    }
  }

  const expectedMap = new Map<string, ExpectedBalanceRecord>();
  for (const e of expected) {
    expectedMap.set(`${e.accountId}::${e.assetCanonical}`, e);
  }

  const allKeys = Array.from(new Set([...expectedMap.keys(), ...observedMap.keys()])).sort();
  const items: ReconciliationItem[] = [];

  for (const key of allKeys) {
    const [accountId, assetCanonical] = key.split('::');
    const col = collectionByAccount.get(accountId);
    const exp = expectedMap.get(key);
    const obs = observedMap.get(key);

    if (!col || col.status === 'error') {
      items.push({
        accountId,
        assetCanonical,
        expectedAmount: exp?.expectedAmount ?? null,
        observedAmount: null,
        difference: null,
        status: 'account_unavailable',
        explanation:
          col?.errorMessage ??
          'Account data could not be retrieved; unavailable balance is never treated as zero.',
      });
      continue;
    }

    if (exp && obs === undefined) {
      items.push({
        accountId,
        assetCanonical,
        expectedAmount: exp.expectedAmount,
        observedAmount: null,
        difference: formatStroopsToDecimal(-parseDecimalToStroops(exp.expectedAmount)),
        status: 'missing_holding',
        explanation: 'Expected asset holding was not found on the account.',
      });
      continue;
    }

    if (!exp && obs !== undefined) {
      items.push({
        accountId,
        assetCanonical,
        expectedAmount: null,
        observedAmount: obs,
        difference: formatStroopsToDecimal(parseDecimalToStroops(obs)),
        status: 'unexpected_holding',
        explanation: 'Observed asset holding is absent from the expected balance records.',
      });
      continue;
    }

    const expStroops = parseDecimalToStroops((exp as ExpectedBalanceRecord).expectedAmount);
    const obsStroops = parseDecimalToStroops(obs as string);
    const diffStroops = obsStroops - expStroops;
    const absDiff = diffStroops < 0n ? -diffStroops : diffStroops;

    if (diffStroops === 0n) {
      items.push({
        accountId,
        assetCanonical,
        expectedAmount: (exp as ExpectedBalanceRecord).expectedAmount,
        observedAmount: obs as string,
        difference: '0.0000000',
        status: 'match',
        explanation: 'Observed balance matches expected balance exactly.',
      });
    } else if (absDiff <= toleranceStroops) {
      items.push({
        accountId,
        assetCanonical,
        expectedAmount: (exp as ExpectedBalanceRecord).expectedAmount,
        observedAmount: obs as string,
        difference: formatStroopsToDecimal(diffStroops),
        status: 'within_tolerance',
        explanation: `Difference is within configured tolerance (${options.toleranceAmount}).`,
      });
    } else {
      items.push({
        accountId,
        assetCanonical,
        expectedAmount: (exp as ExpectedBalanceRecord).expectedAmount,
        observedAmount: obs as string,
        difference: formatStroopsToDecimal(diffStroops),
        status: 'mismatch',
        explanation: 'Observed balance differs from expected balance beyond tolerance.',
      });
    }
  }

  return { items, warnings };
}
