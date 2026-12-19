import { Account, Asset, FeeBumpTransaction, Keypair, MuxedAccount, Networks, Operation, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import { AccountState, authorize, inspect, signUnchanged, submitConfirmed } from '../examples/_shared/execution';
import { JsonFetcher } from '../examples/_shared/horizon';
import { auditMerge } from '../examples/accounts/account-merge-readiness-audit/src/report';
import { executeMerge } from '../examples/accounts/account-merge-readiness-audit/src/execute';
import { parseAddress, validateDestination } from '../examples/payments/muxed-account-attribution/src/address';
import { preparePayment } from '../examples/payments/muxed-account-attribution/src/payment';
import { attribute, PaymentRecord } from '../examples/payments/muxed-account-attribution/src/attribution';
import { mappingKey, reconcile } from '../examples/payments/muxed-account-attribution/src/reconciliation';
import { transactionStatus } from '../examples/transactions/fee-bump-recovery/src/status';
import { replacementFee } from '../examples/transactions/fee-bump-recovery/src/fees';
import { eligibleInner } from '../examples/transactions/fee-bump-recovery/src/eligibility';
import { recover } from '../examples/transactions/fee-bump-recovery/src/recovery';
import { constructSponsorship, planSponsorship, validatePlanEnvelope, executeSponsorship, PlanInput } from '../examples/sponsorship/sponsorship-transaction-planner/src/planner';

const sourceKey = Keypair.random();
const payerKey = Keypair.random();
const source = sourceKey.publicKey();
const payer = payerKey.publicKey();
const issuer = Keypair.random().publicKey();
function state(id: string): AccountState {
  return { account_id: id, sequence: '1', subentry_count: 0, num_sponsoring: 0, num_sponsored: 0,
    flags: { auth_immutable: false }, thresholds: { low_threshold: 1, med_threshold: 1, high_threshold: 1 },
    signers: [{ key: id, type: 'ed25519_public_key', weight: 1 }], data: {},
    balances: [{ asset_type: 'native', balance: '100' }] };
}
function network(accounts = [state(source), state(payer)]): JsonFetcher {
  return jest.fn(async (url: string | URL | Request) => {
    const path = new URL(String(url)).pathname;
    if (path === '/') return response({ network_passphrase: Networks.TESTNET });
    if (path === '/ledgers') return response({ _embedded: { records: [{ sequence: 100, base_reserve_in_stroops: 5000000, base_fee_in_stroops: 100 }] } });
    if (path === '/fee_stats') return response({ last_ledger_base_fee: '100', max_fee: { p95: '150' } });
    if (path.startsWith('/transactions/')) return response({}, 404);
    if (path.endsWith('/offers')) return response({ _embedded: { records: [] } });
    const account = accounts.find(a => path === `/accounts/${a.account_id}`);
    return account ? response(account) : response({}, 404);
  }) as JsonFetcher;
}
function response(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status }); }
function inner(passphrase: string = Networks.TESTNET) {
  const tx = new TransactionBuilder(new Account(source, '1'), { fee: '100', networkPassphrase: passphrase })
    .addOperation(Operation.payment({ destination: payer, asset: Asset.native(), amount: '1' })).setTimeout(60).build();
  tx.sign(sourceKey);
  return tx;
}
const signOuter = async (tx: FeeBumpTransaction) => { tx.sign(payerKey); return tx; };

describe('muxed attribution (#440)', () => {
  const address = new MuxedAccount(new Account(payer, '0'), '18446744073709551615').accountId();
  const record: PaymentRecord = { type: 'payment', id: '123', transaction_hash: 'a'.repeat(64), transaction_successful: true,
    to: payer, to_muxed: address, to_muxed_id: '18446744073709551615', asset_type: 'native', amount: '2' };
  test('parses ordinary and full uint64 muxed destinations without numeric loss', () => {
    expect(parseAddress(source).kind).toBe('regular');
    expect(parseAddress(address)).toMatchObject({ underlying: payer, muxedId: '18446744073709551615' });
    expect(() => parseAddress('Mbad')).toThrow();
    expect(() => validateDestination(address, false)).toThrow();
  });
  test('payment construction retains M address', () => {
    const tx = preparePayment(state(source), address, Asset.native(), '1', true, 100n);
    expect(tx.operations[0]).toMatchObject({ destination: address });
  });
  test('reconciles scoped identifiers and deduplicates operation identities', () => {
    const mappings = new Map([[mappingKey(payer, record.to_muxed_id!), 'customer-7']]);
    const seen = new Set<string>();
    expect(reconcile(record, mappings, seen)).toMatchObject({ status: 'matched', reference: 'customer-7' });
    expect(reconcile(record, mappings, seen).status).toBe('duplicate');
    expect(reconcile({ ...record, id: '124' }, new Map(), seen).status).toBe('unmapped');
    expect(attribute({ ...record, to_muxed: undefined, to_muxed_id: undefined }).muxedId).toBeUndefined();
    expect(() => attribute({ ...record, to_muxed_id: '2' })).toThrow();
    expect(() => mappingKey(payer, '18446744073709551616')).toThrow();
  });
});

describe('merge audit (#443)', () => {
  test('reports review status, precise XLM fee deductions, no reserve deduction', async () => {
    const report = await auditMerge(source, payer, 100n, network());
    expect(report.status).toBe('requires_review');
    expect(report.transferableXlmEstimate).toBe('99.99999');
    expect(report.destinationXlmEstimate).toBe('199.99999');
  });
  test.each([source, 'invalid'])('rejects unsuitable destination %s', async destination => {
    expect((await auditMerge(source, destination, 100n, network())).status).not.toBe('ready');
  });
  test('missing accounts and network errors fail inspection', async () => {
    expect((await auditMerge(source, payer, 100n, network([]))).status).toBe('inspection_failed');
    await expect(inspect(source, (async () => { throw new Error('offline'); }) as JsonFetcher)).rejects.toThrow();
  });
  test('credit, LP shares, data, sponsorship and immutable state block merging', async () => {
    const a = state(source);
    a.subentry_count = 3; a.num_sponsoring = 1; a.flags.auth_immutable = true;
    a.data = { hello: 'd29ybGQ=' };
    a.balances.push({ asset_type: 'credit_alphanum4', balance: '2', asset_code: 'USD', asset_issuer: issuer }, { asset_type: 'liquidity_pool_shares', balance: '1', liquidity_pool_id: 'b'.repeat(64) });
    const report = await auditMerge(source, payer, 100n, network([a, state(payer)]));
    expect(report.status).toBe('blocked');
    expect(report.assets.filter(a => !a.automatic)).toHaveLength(2);
    expect(report.blockers).toEqual(expect.arrayContaining([expect.stringContaining('sponsors'), expect.stringContaining('IMMUTABLE')]));
  });
  test('additional signers alone require review rather than being a subentry blocker', async () => {
    const a = state(source); a.subentry_count = 1;
    a.signers.push({ key: payer, type: 'ed25519_public_key', weight: 1 });
    expect((await auditMerge(source, payer, 100n, network([a, state(payer)]))).status).toBe('requires_review');
  });
  test('blocked audit cannot sign or submit and explicit confirmation is mandatory', async () => {
    const sign = jest.fn(); const submitTransaction = jest.fn();
    await expect(executeMerge({ source, destination: source, fee: 100n, confirm: async () => '', sign, server: { submitTransaction }, fetcher: network() })).rejects.toThrow();
    await expect(executeMerge({ source, destination: payer, fee: 100n, confirm: async () => '', sign, server: { submitTransaction }, fetcher: network() })).rejects.toThrow('confirmation');
    expect(sign).not.toHaveBeenCalled(); expect(submitTransaction).not.toHaveBeenCalled();
  });
  test('confirmed testnet merge submits and returns confirmed result', async () => {
    const submitTransaction = jest.fn(async (tx: Transaction | FeeBumpTransaction) => ({ hash: tx.hash().toString('hex'), successful: true }));
    const result = await executeMerge({ source, destination: payer, fee: 100n,
      confirm: async () => `MERGE ${source} INTO ${payer} ON TESTNET`,
      sign: async tx => { tx.sign(sourceKey); return tx; }, server: { submitTransaction }, fetcher: network() });
    expect(result.successful).toBe(true);
    expect(submitTransaction).toHaveBeenCalledTimes(1);
  });
  test('destination overflow includes buying liabilities and changed networks fail inspection', async () => {
    const target = state(payer); target.balances[0].balance = '922337203685.4775807';
    expect((await auditMerge(source, payer, 100n, network([state(source), target]))).blockers).toEqual(expect.arrayContaining([expect.stringContaining('overflow')]));
    const base = network();
    const wrongNetwork = (async (url, init) => new URL(String(url)).pathname === '/' ? response({ network_passphrase: Networks.PUBLIC }) : base(url, init)) as JsonFetcher;
    expect((await auditMerge(source, payer, 100n, wrongNetwork)).status).toBe('inspection_failed');
  });
});

describe('fee bump recovery (#442)', () => {
  test('distinguishes successful, failed, missing and temporarily unavailable records', async () => {
    for (const [body, code, expected] of [[{ successful: true }, 200, 'succeeded'], [{ successful: false }, 200, 'failed'], [{}, 404, 'unknown'], [{}, 503, 'temporary_error']] as const) {
      const fetcher = (async () => response(body, code)) as JsonFetcher;
      expect((await transactionStatus('a'.repeat(64), fetcher)).state).toBe(expected);
    }
  });
  test('10x per operation replacement accounts for outer operation and cap', async () => {
    expect(await replacementFee(100n, 1, 2000n, network())).toMatchObject({ baseFee: 1000n, total: 2000n });
    await expect(replacementFee(100n, 1, 1999n, network())).rejects.toThrow('cap');
  });
  test('wrong network, stale sequence and missing signatures are rejected', () => {
    const tx = inner();
    expect(eligibleInner(tx.toXDR(), tx.hash().toString('hex'), state(source)).toXDR()).toBe(tx.toXDR());
    const wrong = inner(Networks.PUBLIC);
    expect(() => eligibleInner(wrong.toXDR(), wrong.hash().toString('hex'), state(source))).toThrow();
    expect(() => eligibleInner(tx.toXDR(), tx.hash().toString('hex'), { ...state(source), sequence: '2' })).toThrow();
    tx.signatures.splice(0);
    expect(() => eligibleInner(tx.toXDR(), tx.hash().toString('hex'), state(source))).toThrow('authorization');
  });
  test('preserves inner envelope, submits once and retains attempt after network failure', async () => {
    const tx = inner(); const claimed = new Set<string>();
    const attempts = { claim: jest.fn(async (key: string) => { if (claimed.has(key)) return false; claimed.add(key); return true; }) };
    const submitTransaction = jest.fn(async (bump: Transaction | FeeBumpTransaction) => {
      expect((bump as FeeBumpTransaction).innerTransaction.toXDR()).toBe(tx.toXDR());
      throw new Error('timeout');
    });
    const options = { envelope: tx.toXDR(), originalHash: tx.hash().toString('hex'), source, payer, maxFee: 3000n, acknowledgeUnknown: true, sign: signOuter, attempts, server: { submitTransaction }, fetcher: network() };
    expect(await recover(options)).toMatchObject({ originalHash: options.originalHash, submissionError: expect.stringContaining('timeout'), finalStatus: { state: 'unknown' } });
    await expect(recover(options)).rejects.toThrow('already attempted');
    expect(submitTransaction).toHaveBeenCalledTimes(1);
  });
  test('insufficient payer balance prevents signing or submission', async () => {
    const tx = inner(); const poor = state(payer); poor.balances[0].balance = '1';
    await expect(recover({ envelope: tx.toXDR(), originalHash: tx.hash().toString('hex'), source, payer, maxFee: 3000n, acknowledgeUnknown: true, sign: signOuter, attempts: { claim: async () => true }, server: { submitTransaction: jest.fn() }, fetcher: network([state(source), poor]) })).rejects.toThrow('insufficient');
  });
  test('successful and failed fee-bump responses preserve both hashes', async () => {
    for (const successful of [true, false]) {
      const tx = inner(); const base = network(); let included = false;
      const fetcher = (async (url, init) => included && new URL(String(url)).pathname.startsWith('/transactions/') ? response({ successful }) : base(url, init)) as JsonFetcher;
      const result = await recover({ envelope: tx.toXDR(), originalHash: tx.hash().toString('hex'), source, payer, maxFee: 3000n, acknowledgeUnknown: true, sign: signOuter, attempts: { claim: async () => true },
        server: { submitTransaction: async bump => { included = true; return { hash: bump.hash().toString('hex'), successful }; } }, fetcher });
      expect(result.finalStatus.state).toBe(successful ? 'succeeded' : 'failed');
      expect(result.replacementHash).not.toBe(result.originalHash);
    }
  });
});

describe('sponsorship planner (#441)', () => {
  const input: PlanInput = { sponsor: payer, sponsored: source, action: 'create', entry: { type: 'trustline', asset: new Asset('USD', issuer), limit: '100' } };
  test('constructs ordered operations and validates round-trip XDR', async () => {
    const plan = await planSponsorship(input, network());
    const tx = constructSponsorship(plan);
    expect(tx.operations.map(op => op.type)).toEqual(['beginSponsoringFutureReserves', 'changeTrust', 'endSponsoringFutureReserves']);
    const roundTrip = TransactionBuilder.fromXDR(tx.toXDR(), Networks.TESTNET) as Transaction;
    expect(() => validatePlanEnvelope(roundTrip, plan)).not.toThrow();
    const wrong = new TransactionBuilder(new Account(payer, '1'), { fee: '100', networkPassphrase: Networks.TESTNET }).addOperation(plan.operations[2]).addOperation(plan.operations[1]).addOperation(plan.operations[0]).setTimeout(60).build();
    expect(() => validatePlanEnvelope(wrong, plan)).toThrow();
    expect(() => authorize(tx, state(payer), 'med')).toThrow();
  });
  test('separate parties sign and successful submission is followed by inspection', async () => {
    const owner = state(source); const fetcher = network([owner, state(payer)]);
    const submitTransaction = jest.fn(async (tx: Transaction | FeeBumpTransaction) => {
      owner.subentry_count = 1; owner.num_sponsored = 1;
      owner.balances.push({ asset_type: 'credit_alphanum4', asset_code: 'USD', asset_issuer: issuer, balance: '0', sponsor: payer });
      return { hash: tx.hash().toString('hex'), successful: true };
    });
    const result = await executeSponsorship(input, async tx => { tx.sign(sourceKey); tx.sign(payerKey); return tx; }, { submitTransaction }, async () => true, fetcher);
    expect(result.changesVerified).toBe(true);
  });
  test('reserve-poor sponsor and reserve-poor removal owner fail preflight', async () => {
    const poor = state(payer); poor.balances[0].balance = '1';
    await expect(planSponsorship(input, network([state(source), poor]))).rejects.toThrow('reserve');
    const owner = state(source); owner.subentry_count = 1; owner.num_sponsored = 1; owner.balances[0].balance = '1';
    owner.balances.push({ asset_type: 'credit_alphanum4', asset_code: 'USD', asset_issuer: issuer, balance: '0', sponsor: payer });
    await expect(planSponsorship({ ...input, action: 'remove' }, network([owner, state(payer)]))).rejects.toThrow('released reserve');
  });
  test('absent relationship, invalid parties and unsupported entries are rejected', async () => {
    await expect(planSponsorship({ ...input, action: 'remove' }, network())).rejects.toThrow('existing sponsorship');
    await expect(planSponsorship({ ...input, sponsor: source }, network())).rejects.toThrow();
    await expect(planSponsorship({ ...input, entry: { type: 'unsupported' } } as unknown as PlanInput, network())).rejects.toThrow('Unsupported');
  });
});

test('signing cannot mutate business operations and failed responses are not success', async () => {
  await expect(signUnchanged(inner(), async () => new TransactionBuilder(new Account(source, '1'), { fee: '100', networkPassphrase: Networks.TESTNET }).addOperation(Operation.payment({ destination: payer, asset: Asset.native(), amount: '2' })).setTimeout(60).build())).rejects.toThrow('changed');
  const tx = inner();
  await expect(submitConfirmed({ submitTransaction: async () => ({ hash: tx.hash().toString('hex'), successful: false }) }, tx)).rejects.toThrow('not confirmed');
});
