import {
  Account,
  Asset,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { auditFeeBump, wrap } from '../stellar-audits/fee-bump';
import { reconcile } from '../stellar-audits/results';
import { Change, normalize, simulate, Snapshot } from '../stellar-audits/impact';
import { approve, auditDrift, Baseline, draft, Observation } from '../stellar-audits/drift';

export const network = {
  endpoint: 'https://horizon-testnet.stellar.org',
  passphrase: Networks.TESTNET,
};
export const [account, payer, other] = [1, 2, 3].map((n) =>
  StrKey.encodeEd25519PublicKey(Buffer.alloc(32, n)),
);
export const policy = { payer, baseFee: '200', maxTotal: '1000' };

export function payment(source = account, count = 1, amount = '1') {
  const builder = new TransactionBuilder(new Account(source, '9'), {
    fee: '100',
    networkPassphrase: network.passphrase,
    timebounds: { minTime: 1, maxTime: 2000000000 },
  });
  for (let i = 0; i < count; i++)
    builder.addOperation(Operation.payment({ destination: other, asset: Asset.native(), amount }));
  return builder.build();
}

// Synthetic result fixtures use the SDK's discriminated XDR unions.
export function resultXdr(results: xdr.OperationResult[], failed = false) {
  return new xdr.TransactionResult({
    feeCharged: xdr.Int64.fromString(String(100 * results.length)),
    result: failed
      ? xdr.TransactionResultResult.txFailed(results)
      : xdr.TransactionResultResult.txSuccess(results),
    ext: xdr.TransactionResultExt.fromXDR(Buffer.alloc(4)),
  }).toXDR('base64');
}

export function history(count = 1, failed = false) {
  const tx = payment(account, count);
  const hash = tx.hash().toString('hex');
  const rows = tx.operations.map((_, i) => ({
    id: String(100 + i),
    type: 'payment',
    type_i: 1,
    transaction_hash: hash,
    transaction_successful: !failed,
  }));
  const results = rows.map((_, i) =>
    xdr.OperationResult.opInner(
      xdr.OperationResultTr.payment(
        failed && i === count - 1
          ? xdr.PaymentResult.paymentUnderfunded()
          : xdr.PaymentResult.paymentSuccess(),
      ),
    ),
  );
  const record = {
    hash,
    ledger_attr: 123,
    successful: !failed,
    operation_count: count,
    envelope_xdr: tx.toXDR(),
    result_xdr: resultXdr(results, failed),
  };
  return { hash, rows, record };
}

export const snapshot: Snapshot = {
  account,
  master: 1,
  signers: [{ key: payer, weight: 1 }],
  thresholds: { low: 1, medium: 2, high: 2 },
  flags: {
    auth_required: false,
    auth_revocable: false,
    auth_immutable: false,
    auth_clawback_enabled: false,
  },
};
export const base: Baseline = {
  snapshot: normalize(snapshot),
  network: network.passphrase,
  version: 1,
  createdAt: '2026-01-01T00:00:00Z',
  reason: 'Initial approved configuration',
};
export function observation(current?: Snapshot): Observation {
  return { network: network.passphrase, observedAt: '2026-01-02T00:00:00Z', snapshot: current };
}

export async function run() {
  const inner = payment();
  const encoded = wrap(inner, policy).toXDR();
  console.log('Unsigned layers', auditFeeBump(encoded, inner, policy));
  console.log('Fee cap', auditFeeBump(encoded, inner, { ...policy, maxTotal: '300' }));
  console.log('Wrong envelope', auditFeeBump(inner.toXDR(), inner, policy));
  for (const fixture of [history(), history(2), history(2, true)]) {
    console.log(reconcile(fixture.hash, network, fixture.record, fixture.rows));
  }
  const { hash, record, rows } = history();
  console.log(reconcile(hash, network));
  console.log(reconcile(hash, network, { ...record, result_xdr: 'malformed' }, rows, true));
  console.log(reconcile(hash, network, record, []));

  const proposals: Change[] = [
    {},
    { add: [{ key: other, weight: 1 }] },
    { remove: [payer] },
    { thresholds: { medium: 3 } },
    { thresholds: { high: 1 } },
    { master: 0 },
    { master: 0, update: [{ key: payer, weight: 2 }] },
    { remove: [payer], master: 0 },
    { add: [{ key: other, weight: 1 }], remove: [payer] },
  ];
  for (const change of proposals) {
    const impact = simulate(snapshot, change, [
      [account, payer],
      [payer, other],
    ]);
    console.log(impact, auditDrift(base, observation(impact.after)));
  }
  console.log('Unavailable', auditDrift(base, observation()));
  const proposed = draft(
    base,
    observation(simulate(snapshot, proposals[1]).after),
    'Add approved recovery signer',
    '2026-01-03T00:00:00Z',
  );
  // Demonstrate a separate, explicit approval decision on local example data only.
  console.log(
    'Example version history',
    approve([base], proposed, true).map((b) => b.version),
  );
}
