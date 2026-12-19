import { Account, FeeBumpTransaction, Keypair, Networks, Transaction, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { getJson, HorizonAccount, JsonFetcher, parseUnits, validateAccount } from './horizon';

export interface AccountState extends HorizonAccount {
  subentry_count: number;
  num_sponsoring: number;
  num_sponsored: number;
  flags: { auth_immutable: boolean };
  thresholds: { low_threshold: number; med_threshold: number; high_threshold: number };
  signers: Array<{ key: string; type: string; weight: number; sponsor?: string }>;
  data: Record<string, string>;
}
export interface Snapshot {
  account: AccountState;
  offers: Array<{ id: string; sponsor?: string }>;
}
export interface LedgerState { sequence: number; base_reserve_in_stroops: number; base_fee_in_stroops: number }

export async function inspect(id: string, fetcher: JsonFetcher = fetch): Promise<Snapshot> {
  validateAccount(id);
  const account = await getJson<AccountState>('testnet', `/accounts/${id}`, fetcher);
  if (account.account_id !== id || !/^\d+$/.test(account.sequence) ||
      !Array.isArray(account.balances) || !Array.isArray(account.signers) || !account.flags ||
      !account.thresholds || !account.data ||
      [account.subentry_count, account.num_sponsoring, account.num_sponsored].some(n => !Number.isSafeInteger(n) || n < 0)) {
    throw new Error('Incomplete account inspection');
  }
  if ([account.thresholds.low_threshold, account.thresholds.med_threshold, account.thresholds.high_threshold].some(n => !Number.isInteger(n) || n < 0 || n > 255) ||
      account.signers.some(s => !Number.isInteger(s.weight) || s.weight < 0 || s.weight > 255) || typeof account.flags.auth_immutable !== 'boolean') throw new Error('Invalid account authorization metadata');
  if (2 + account.subentry_count + account.num_sponsoring - account.num_sponsored < 0) throw new Error('Invalid sponsorship counters');
  const offers: Snapshot['offers'] = [];
  let cursor = '';
  for (let page = 0; page < 100; page++) {
    const result = await getJson<{ _embedded: { records: Array<{ id: string; paging_token: string; sponsor?: string }> } }>(
      'testnet', `/accounts/${id}/offers?limit=200&order=asc${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, fetcher);
    const rows = result._embedded?.records;
    if (!Array.isArray(rows)) throw new Error('Incomplete offers inspection');
    offers.push(...rows);
    if (!rows.length) return { account, offers };
    const next = rows[rows.length - 1].paging_token;
    if (!next || next === cursor) throw new Error('Invalid offers cursor');
    cursor = next;
  }
  throw new Error('Offer inspection budget exceeded');
}

export async function ledger(fetcher: JsonFetcher = fetch): Promise<LedgerState> {
  const root = await getJson<{ network_passphrase: string }>('testnet', '/', fetcher);
  if (root.network_passphrase !== Networks.TESTNET) throw new Error('Network mismatch');
  const response = await getJson<{ _embedded: { records: LedgerState[] } }>('testnet', '/ledgers?order=desc&limit=1', fetcher);
  const value = response._embedded?.records?.[0];
  if (!value || [value.sequence, value.base_reserve_in_stroops, value.base_fee_in_stroops].some(n => !Number.isSafeInteger(n) || n <= 0)) {
    throw new Error('Invalid ledger parameters');
  }
  return value;
}
export function native(account: AccountState) {
  const balance = account.balances.find(b => b.asset_type === 'native');
  if (!balance) throw new Error('Missing native balance');
  return { balance: parseUnits(balance.balance), buying: parseUnits(balance.buying_liabilities ?? '0'), selling: parseUnits(balance.selling_liabilities ?? '0') };
}
export function available(account: AccountState, reserve: bigint): bigint {
  return native(account).balance - native(account).selling - reserve * BigInt(2 + account.subentry_count + account.num_sponsoring - account.num_sponsored);
}
export function build(account: AccountState, operations: xdr.Operation[], baseFee: bigint): Transaction {
  if (baseFee <= 0n || !operations.length || operations.length > 100) throw new Error('Invalid fee or operation count');
  const builder = new TransactionBuilder(new Account(account.account_id, account.sequence), { fee: baseFee.toString(), networkPassphrase: Networks.TESTNET });
  operations.forEach(op => builder.addOperation(op));
  return builder.setTimeout(60).build();
}

/** Deliberately supports Ed25519 authorization only; other signer types fail closed. */
export function authorize(tx: Transaction | FeeBumpTransaction, account: AccountState, level: 'low' | 'med' | 'high') {
  const threshold = account.thresholds[`${level}_threshold`];
  if (!Number.isInteger(threshold) || threshold < 0 || threshold > 255) throw new Error('Invalid authorization threshold');
  const seen = new Set<string>();
  let weight = 0;
  for (const signer of account.signers) {
    if (seen.has(signer.key) || signer.type !== 'ed25519_public_key') continue;
    const key = Keypair.fromPublicKey(signer.key);
    if (tx.signatures.some(sig => sig.hint().equals(key.signatureHint()) && key.verify(tx.hash(), sig.signature()))) {
      seen.add(signer.key);
      weight += signer.weight;
    }
  }
  if (weight < Math.max(1, threshold)) throw new Error(`Insufficient ${level} authorization for ${account.account_id}`);
}
export function assertNotExpired(tx: Transaction) {
  if (!tx.timeBounds || BigInt(tx.timeBounds.maxTime) <= BigInt(Math.floor(Date.now() / 1000))) throw new Error('Transaction expired; prepare and review again');
}
export type ExternalSigner<T extends Transaction | FeeBumpTransaction> = (unsigned: T) => Promise<T>;
export async function signUnchanged<T extends Transaction | FeeBumpTransaction>(tx: T, sign: ExternalSigner<T>): Promise<T> {
  const hash = tx.hash().toString('hex');
  const signatures = tx.signatures.map(s => s.toXDR('base64'));
  const signed = await sign(tx);
  if (signed.hash().toString('hex') !== hash || signatures.some(s => !signed.signatures.some(v => v.toXDR('base64') === s))) {
    throw new Error('Signer changed transaction or removed signatures');
  }
  return signed;
}
export interface Submission { hash: string; successful: boolean; ledger?: number }
export interface Submitter {
  submitTransaction(tx: Transaction | FeeBumpTransaction): Promise<Submission>;
}
export async function submitConfirmed(server: Submitter, tx: Transaction | FeeBumpTransaction) {
  const result = await server.submitTransaction(tx);
  if (result.hash !== tx.hash().toString('hex') || result.successful !== true) throw new Error('Transaction was not confirmed successful');
  return result;
}
