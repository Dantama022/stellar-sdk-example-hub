import {
  Account,
  Asset,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { audit, serialize } from '../workflow-replay/envelope';
import { State } from '../workflow-replay/machine';
import { migrateBatch } from '../workflow-replay/schema';
import { replay } from '../workflow-replay/replay';

const network = Networks.TESTNET;
export function payment(amount = '1') {
  const [sender, destination] = [1, 2].map((n) =>
    StrKey.encodeEd25519PublicKey(Buffer.alloc(32, n)),
  );
  return new TransactionBuilder(new Account(sender, '7'), {
    networkPassphrase: network,
    fee: '100',
    timebounds: { minTime: 1, maxTime: 2000000000 },
  })
    .addOperation(Operation.payment({ asset: Asset.native(), destination, amount }))
    .build();
}

export function envelopes() {
  const inner = payment();
  const payer = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 3));
  const outer = TransactionBuilder.buildFeeBumpTransaction(payer, '200', inner, network);
  const original = serialize(inner);
  return {
    payment: audit(original, network),
    feeBump: audit(serialize(outer), network),
    malformed: audit('not Base64!', network),
    unexpected: audit(xdr.Memo.memoText('unexpected').toXDR('base64'), network),
    modified: audit(serialize(payment('2')), network, { expected: original }),
  };
}

export const at = '2026-01-01T00:00:00Z';
export function history(
  path: State[] = [
    'created',
    'prepared',
    'validated',
    'awaiting_approval',
    'approved',
    'ready_to_submit',
    'submitted',
  ],
) {
  return path.map((type, i) => ({
    receivedAt: at,
    payload: {
      version: 3,
      workflowId: 'demo',
      id: 'e' + (i + 1),
      type,
      producer: i % 2 ? 'worker-b' : 'worker-a',
      sequence: i + 1,
      timestamp: at,
      previous: i ? 'e' + i : undefined,
    },
  }));
}

export async function run() {
  console.log(envelopes());
  const rows = history();
  const legacy = {
    version: 1,
    eventId: 'e1',
    state: 'created',
    workflowId: 'demo',
    producer: 'worker-a',
    timestamp: at,
    sequence: 1,
  };
  const [preview] = [...migrateBatch([legacy], at)];
  console.log('Migration preview', preview[0].outcome);
  const prefix = replay('demo', [{ payload: legacy }, rows[1]]);
  const suffix = replay('demo', rows.slice(2).reverse(), { checkpoint: prefix.checkpoint });
  console.log('Reconstructed', suffix.snapshot, suffix.recommendation);
  const competing = ['confirmed', 'recovery_pending'].map((type, i) => ({
    payload: {
      ...rows[6].payload,
      id: 'decision' + i,
      producer: 'worker-' + i,
      type,
      sequence: 8,
      previous: 'e7',
    },
  }));
  const conflict = replay('demo', [...rows, ...competing]);
  console.log('Last unambiguous state', conflict.snapshot?.state, conflict.firstInvalid);
}
