import { Asset, Operation, Transaction, xdr } from '@stellar/stellar-sdk';
import { available, authorize, build, ExternalSigner, inspect, ledger, signUnchanged, Snapshot, Submitter, submitConfirmed } from '../../../_shared/execution';
import { getJson, JsonFetcher, parseUnits, SCALE, validateAccount } from '../../../_shared/horizon';

export type Entry =
  | { type: 'trustline'; asset: Asset; limit: string }
  | { type: 'signer'; key: string; weight: number }
  | { type: 'data'; name: string; value: string }
  | { type: 'offer'; selling: Asset; buying: Asset; amount: string; price: string };
export interface PlanInput { sponsor: string; sponsored: string; entry: Entry; action: 'create' | 'remove'; offerId?: string }
export interface Plan {
  input: PlanInput; sponsor: Snapshot; sponsored: Snapshot; operations: xdr.Operation[];
  fee: bigint; reserve: bigint; network: 'testnet'; requiredSigners: string[];
  warnings: string[];
}
function creation(input: PlanInput): xdr.Operation {
  const source = input.sponsored;
  const e = input.entry;
  switch (e.type) {
    case 'trustline':
      if (e.asset.isNative() || e.asset.getIssuer() === source || parseUnits(e.limit) <= 0n) throw new Error('Invalid credit trustline');
      return Operation.changeTrust({ source, asset: e.asset, limit: e.limit });
    case 'signer':
      validateAccount(e.key);
      if (e.key === source || !Number.isInteger(e.weight) || e.weight < 1 || e.weight > 255) throw new Error('Invalid additional signer');
      return Operation.setOptions({ source, signer: { ed25519PublicKey: e.key, weight: e.weight } });
    case 'data':
      if (!e.name || Buffer.byteLength(e.name) > 64 || Buffer.byteLength(e.value) > 64) throw new Error('Data name/value exceeds protocol limits');
      return Operation.manageData({ source, name: e.name, value: e.value });
    case 'offer':
      if (e.selling.equals(e.buying) || parseUnits(e.amount) <= 0n || parseUnits(e.price) <= 0n) throw new Error('Invalid offer');
      return Operation.manageSellOffer({ source, selling: e.selling, buying: e.buying, amount: e.amount, price: e.price, offerId: '0' });
    default: throw new Error('Unsupported sponsorship entry type');
  }
}
function removal(input: PlanInput): xdr.Operation {
  const source = input.sponsor;
  const account = input.sponsored;
  switch (input.entry.type) {
    case 'trustline': return Operation.revokeTrustlineSponsorship({ source, account, asset: input.entry.asset });
    case 'signer': return Operation.revokeSignerSponsorship({ source, account, signer: { ed25519PublicKey: input.entry.key } });
    case 'data': return Operation.revokeDataSponsorship({ source, account, name: input.entry.name });
    case 'offer':
      if (!input.offerId || !/^[1-9]\d*$/.test(input.offerId)) throw new Error('Existing offer ID required');
      return Operation.revokeOfferSponsorship({ source, seller: account, offerId: input.offerId });
    default: throw new Error('Unsupported sponsorship entry type');
  }
}
async function entrySponsor(input: PlanInput, owner: Snapshot, fetcher: JsonFetcher): Promise<{ exists: boolean; sponsor?: string }> {
  const e = input.entry;
  switch (e.type) {
    case 'trustline': {
      const b = owner.account.balances.find(b => b.asset_code === e.asset.getCode() && b.asset_issuer === e.asset.getIssuer());
      return { exists: !!b, sponsor: b?.sponsor };
    }
    case 'signer': {
      const signer = owner.account.signers.find(s => s.key === e.key);
      return { exists: !!signer, sponsor: signer?.sponsor };
    }
    case 'offer': {
      const offer = owner.offers.find(o => o.id === input.offerId);
      return { exists: !!offer, sponsor: offer?.sponsor };
    }
    case 'data': {
      if (!Object.prototype.hasOwnProperty.call(owner.account.data, e.name)) return { exists: false };
      const data = await getJson<{ value: string; sponsor?: string }>('testnet', `/accounts/${input.sponsored}/data/${encodeURIComponent(e.name)}`, fetcher);
      return { exists: true, sponsor: data.sponsor };
    }
    default: throw new Error('Unsupported sponsorship entry type');
  }
}
export async function planSponsorship(input: PlanInput, fetcher: JsonFetcher = fetch): Promise<Plan> {
  validateAccount(input.sponsor); validateAccount(input.sponsored);
  if (input.sponsor === input.sponsored || !['create', 'remove'].includes(input.action)) throw new Error('Invalid sponsorship parties/action');
  // Validate SDK parameters even for revocation, before using entry fields.
  creation(input);
  const [sponsor, sponsored, current] = await Promise.all([inspect(input.sponsor, fetcher), inspect(input.sponsored, fetcher), ledger(fetcher)]);
  const reserve = BigInt(current.base_reserve_in_stroops);
  const existing = await entrySponsor(input, sponsored, fetcher);
  if (input.action === 'create' && existing.exists) throw new Error('Entry already exists; this planner only sponsors new entries');
  if (input.action === 'remove' && (!existing.exists || existing.sponsor !== input.sponsor)) throw new Error('Verified existing sponsorship required; unavailable metadata must be inspected with RPC');
  const operations = input.action === 'create' ? [
    Operation.beginSponsoringFutureReserves({ source: input.sponsor, sponsoredId: input.sponsored }),
    creation(input),
    Operation.endSponsoringFutureReserves({ source: input.sponsored }),
  ] : [removal(input)];
  const fee = BigInt(current.base_fee_in_stroops) * BigInt(operations.length);
  if (available(sponsor.account, reserve) < fee + (input.action === 'create' ? reserve : 0n)) throw new Error('Sponsor cannot cover reserve and fee');
  if (input.action === 'remove' && available(sponsored.account, reserve) < reserve) throw new Error('Owner cannot assume released reserve');
  if (input.action === 'create' && input.entry.type === 'offer') {
    // Native-only sell offers keep liability estimation conservative and explicit.
    if (!input.entry.selling.isNative()) throw new Error('This planner supports native sell offers only');
    if (available(sponsored.account, reserve) < parseUnits(input.entry.amount)) throw new Error('Insufficient sell-side balance');
    const buying = input.entry.buying;
    const trust = sponsored.account.balances.find(b => b.asset_code === buying.getCode() && b.asset_issuer === buying.getIssuer());
    if (buying.getIssuer() !== input.sponsored && (!trust || trust.is_authorized !== true)) throw new Error('Authorized buying trustline required');
    if (trust && buying.getIssuer() !== input.sponsored) {
      if (!trust.limit) throw new Error('Buying trustline limit unavailable');
      const liability = (parseUnits(input.entry.amount) * parseUnits(input.entry.price) + SCALE - 1n) / SCALE;
      if (parseUnits(trust.limit) - parseUnits(trust.balance) - parseUnits(trust.buying_liabilities ?? '0') < liability + 1n) throw new Error('Insufficient buying trustline capacity');
    }
    // Price rounding and execution remain ledger-authoritative; report this limitation.
  }
  if (available(sponsored.account, reserve) < 0n) throw new Error('Sponsored account is below reserve/liability requirements');
  return { input, sponsor, sponsored, operations, fee, reserve, network: 'testnet', requiredSigners: input.action === 'create' ? [input.sponsor, input.sponsored] : [input.sponsor], warnings: ['Reserve estimate uses inspected ledger parameters; submit may fail if state changes', 'Offer execution can trade immediately or leave no residual sponsored offer'] };
}
export function constructSponsorship(plan: Plan) {
  return build(plan.sponsor.account, plan.operations, plan.fee / BigInt(plan.operations.length));
}
export function validatePlanEnvelope(tx: Transaction, plan: Plan) {
  const expected = constructSponsorship(plan);
  // Constructed time bounds can differ; validate all other envelope fields explicitly.
  if (tx.networkPassphrase !== expected.networkPassphrase || tx.source !== plan.input.sponsor ||
      tx.sequence !== expected.sequence || tx.fee !== expected.fee ||
      tx.operations.length !== plan.operations.length ||
      tx.toEnvelope().v1().tx().operations().some((op, i) => op.toXDR('base64') !== plan.operations[i].toXDR('base64')) ||
      tx.memo.type !== 'none' || tx.extraSigners?.length || tx.ledgerBounds || tx.minAccountSequence || tx.minAccountSequenceAge || tx.minAccountSequenceLedgerGap ||
      !tx.timeBounds || BigInt(tx.timeBounds.minTime) !== 0n || BigInt(tx.timeBounds.maxTime) <= BigInt(Math.floor(Date.now() / 1000)) || BigInt(tx.timeBounds.maxTime) > BigInt(Math.floor(Date.now() / 1000) + 65)) throw new Error('Invalid plan envelope, ordering, sequence, fee or time bounds');
}
export async function executeSponsorship(input: PlanInput, sign: ExternalSigner<Transaction>, server: Submitter, confirm: (plan: Plan) => Promise<boolean>, fetcher: JsonFetcher = fetch) {
  const plan = await planSponsorship(input, fetcher);
  if (!await confirm(plan)) throw new Error('Explicit testnet confirmation required');
  const signed = await signUnchanged(constructSponsorship(plan), sign);
  const fresh = await planSponsorship(input, fetcher);
  validatePlanEnvelope(signed, fresh);
  authorize(signed, fresh.sponsor.account, 'med');
  if (input.action === 'create') authorize(signed, fresh.sponsored.account, input.entry.type === 'signer' ? 'high' : 'med');
  const result = await submitConfirmed(server, signed);
  const after = await inspect(input.sponsored, fetcher);
  const observed = await entrySponsor(input, after, fetcher);
  return { transactionHash: result.hash, submissionStatus: 'succeeded', affectedAccounts: [input.sponsor, input.sponsored], operations: signed.operations.map(op => op.type), entry: observed, changesVerified: input.action === 'create' ? observed.sponsor === input.sponsor : observed.exists && observed.sponsor === undefined, warnings: plan.warnings };
}
