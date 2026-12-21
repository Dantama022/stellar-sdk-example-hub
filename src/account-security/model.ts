import { Horizon, StrKey } from '@stellar/stellar-sdk';

export const levels = ['low', 'medium', 'high'] as const;
export type Thresholds = Record<(typeof levels)[number], number>;
export type Signer = { key: string; weight: number };
export type Flags = Horizon.HorizonApi.Flags;
export const flagNames = [
  'auth_required',
  'auth_immutable',
  'auth_revocable',
  'auth_clawback_enabled',
] as const;
export interface Identity {
  account: string;
  network: string;
  at: string;
}
export interface Snapshot extends Identity {
  source: 'fixture' | 'Horizon';
  signers?: Signer[];
  master?: number;
  thresholds?: Thresholds;
  flags?: Flags;
  homeDomain?: string | null;
  dataKeys?: string[];
  sponsorship?: { sponsoring: number; sponsored: number; sponsor?: string };
  balances?: { asset: string; balance: string; authorized?: boolean }[];
}

export const publicKey = (key: string) =>
  typeof key === 'string' && StrKey.isValidEd25519PublicKey(key);
export const byte = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 255;
export function validThresholds(t?: Thresholds): t is Thresholds {
  return !!t && levels.every((level) => byte(t[level]));
}
export function validSigners(account: string, signers?: Signer[]): signers is Signer[] {
  return (
    publicKey(account) &&
    Array.isArray(signers) &&
    signers.length <= 20 &&
    signers.every((s) => s && publicKey(s.key) && byte(s.weight) && s.weight > 0) &&
    new Set([account, ...signers.map((s) => s.key)]).size === signers.length + 1
  );
}
export function keys(s: Snapshot) {
  if (!validSigners(s.account, s.signers) || !byte(s.master)) return undefined;
  return [{ key: s.account, weight: s.master }, ...s.signers].filter((k) => k.weight > 0);
}
export function weight(signers: Signer[]) {
  return [...signers]
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 20)
    .reduce((sum, s) => sum + s.weight, 0);
}

export function snapshot(identity: Identity, row: Horizon.ServerApi.AccountRecord): Snapshot {
  if (!publicKey(identity.account) || row.account_id !== identity.account)
    throw Error('Unexpected account');
  const result: Snapshot = { ...identity, source: 'Horizon' };
  const raw = row.signers;
  if (Array.isArray(raw) && raw.every((s) => s?.type === 'ed25519_public_key')) {
    const master = raw.filter((s) => s.key === identity.account);
    const others = raw
      .filter((s) => s.key !== identity.account)
      .map(({ key, weight }) => ({ key, weight }));
    if (master.length === 1 && byte(master[0].weight) && validSigners(identity.account, others)) {
      result.master = master[0].weight;
      result.signers = others.sort((a, b) => (a.key < b.key ? -1 : 1));
    }
  }
  const t = row.thresholds;
  if (t) {
    const threshold = { low: t.low_threshold, medium: t.med_threshold, high: t.high_threshold };
    if (validThresholds(threshold)) result.thresholds = threshold;
  }
  if (flagNames.every((f) => typeof row.flags?.[f] === 'boolean'))
    result.flags = Object.fromEntries(flagNames.map((f) => [f, row.flags[f]])) as unknown as Flags;
  result.homeDomain = row.home_domain ?? null;
  if (row.data_attr && typeof row.data_attr === 'object')
    result.dataKeys = Object.keys(row.data_attr).sort();
  if ([row.num_sponsoring, row.num_sponsored].every((n) => Number.isSafeInteger(n) && n >= 0))
    result.sponsorship = {
      sponsoring: row.num_sponsoring,
      sponsored: row.num_sponsored,
      sponsor: row.sponsor && publicKey(row.sponsor) ? row.sponsor : undefined,
    };
  if (
    Array.isArray(row.balances) &&
    row.balances.every((b) => b?.asset_type && typeof b.balance === 'string')
  )
    result.balances = row.balances.map((b) => ({
      asset: 'asset_code' in b ? b.asset_code + ':' + b.asset_issuer : b.asset_type,
      balance: b.balance,
      authorized: 'is_authorized' in b ? b.is_authorized : undefined,
    }));
  return result;
}
