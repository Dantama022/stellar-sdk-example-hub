import { StrKey } from '@stellar/stellar-sdk';
import { ExpectedBalanceRecord } from './types';

const ASSET_CANONICAL_REGEX = /^(native|[A-Za-z0-9]{1,12}:G[A-Z2-7]{55}|lp:[a-fA-F0-9]{64})$/;
const DECIMAL_REGEX = /^\d+(\.\d{1,7})?$/;

export class ExpectedBalanceValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExpectedBalanceValidationError';
  }
}

export function loadExpectedBalances(input: unknown): ExpectedBalanceRecord[] {
  if (!Array.isArray(input)) {
    throw new ExpectedBalanceValidationError('Expected balances must be a JSON array.');
  }

  const records: ExpectedBalanceRecord[] = [];
  input.forEach((raw, idx) => {
    if (!raw || typeof raw !== 'object') {
      throw new ExpectedBalanceValidationError(`expected[${idx}]: must be an object`);
    }
    const r = raw as Partial<ExpectedBalanceRecord>;
    if (!r.accountId || !StrKey.isValidEd25519PublicKey(r.accountId)) {
      throw new ExpectedBalanceValidationError(`expected[${idx}].accountId: invalid public key`);
    }
    if (!r.assetCanonical || !ASSET_CANONICAL_REGEX.test(r.assetCanonical)) {
      throw new ExpectedBalanceValidationError(
        `expected[${idx}].assetCanonical: ambiguous or invalid asset identifier "${String(r.assetCanonical)}"`,
      );
    }
    if (!r.expectedAmount || !DECIMAL_REGEX.test(r.expectedAmount)) {
      throw new ExpectedBalanceValidationError(
        `expected[${idx}].expectedAmount: invalid decimal amount`,
      );
    }
    if (!r.snapshotTimestamp || Number.isNaN(Date.parse(r.snapshotTimestamp))) {
      throw new ExpectedBalanceValidationError(
        `expected[${idx}].snapshotTimestamp: valid ISO timestamp required`,
      );
    }
    records.push({
      accountId: r.accountId,
      assetCanonical: r.assetCanonical,
      expectedAmount: r.expectedAmount,
      snapshotTimestamp: r.snapshotTimestamp,
      ...(r.referenceId ? { referenceId: r.referenceId } : {}),
    });
  });

  return records;
}
