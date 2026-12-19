# Fee-bump recovery — ISSUE-442

This Testnet-only SDK 13.3.0 example separates status inspection, fee estimation,
eligibility, signing, submission and monitoring. It intentionally supports signed
v1 classic **same-source payment transactions** with ordinary G sources, finite
time bounds and no advanced preconditions. Unsupported envelopes, other operation
types, Soroban/resource fees and already wrapped fee bumps are rejected rather
than applying inappropriate classic fee arithmetic.

Complete application walkthrough (supply G-addresses and wallet adapters):

```ts
import { Asset, Horizon, Operation } from '@stellar/stellar-sdk';
import { build, inspect, ledger, signUnchanged } from '../../_shared/execution';
import { transactionStatus } from './src/status';
import { recover, monitor } from './src/recovery';
import { FileAttemptStore } from './src/attempt-store';

const server = new Horizon.Server('https://horizon-testnet.stellar.org');
const snapshot = await inspect(sourceAddress);
const current = await ledger();
const original = await signUnchanged(build(snapshot.account, [Operation.payment({
  destination: recipientAddress, asset: Asset.native(), amount: '1',
})], BigInt(current.base_fee_in_stroops)), signSourceWithWallet);
const originalHash = original.hash().toString('hex');
// Submit at most once and retain the envelope/hash even if the call times out.
try { await server.submitTransaction(original); } catch { /* inspect next */ }
const status = await transactionStatus(originalHash);
console.log(status);
// Recovery is optional. Ask the operator to approve the unknown/pending state
// and fee cap; never call recover just because an HTTP request timed out.
if (status.state === 'unknown' && await approveRecovery()) {
  const report = await recover({
    source: sourceAddress, payer: feePayerAddress,
    envelope: original.toXDR(), originalHash, maxFee: 100000n,
    acknowledgeUnknown: true, sign: signFeePayerWithWallet,
    attempts: new FileAttemptStore(existingPrivateAttemptsDirectory), server,
  });
  console.log(report);
  console.log(await monitor(report.originalHash, report.replacementHash));
}
```

Wallet adapters return the supplied transaction with signatures added. The inner
payment needs medium-threshold source authorization; the outer fee payer needs
low-threshold authorization. Only Ed25519 verification is supported here. Original
signatures and inner XDR must remain identical. The hash and signatures bind the
network passphrase: an envelope alone does not contain a recoverable network
identity. Hashes must come from the trusted original preparation record.

Horizon gives `succeeded` or `failed` for ledger records, `unknown` for 404 and
`temporary_error` for unavailable/malformed responses. It does **not** expose its
pending queue. `pendingStatus` represents a trusted RPC submission PENDING response,
not a conclusion from 404. A missing record may be pending, unsubmitted, expired,
pruned or on the wrong network. Definitively included failed transactions consume
sequence/fees and cannot be repaired by wrapping them. The example refuses
successful, failed and temporary-error states. It requires deliberate approval
before acting on unknown status and rechecks status and source sequence before
submission. Fee bumping fixes a fee bid, not invalid operations or resource limits.

The fee policy fetches `fee_stats`, compares ledger base fee and p95 max-fee bid
with **10 × original fee per operation**, rounded upward. The SDK's base fee is a
per-operation bid; total includes one extra operation for the wrapper. Exceeding
the caller's total cap aborts rather than silently bidding less. This conservative
replacement rule assumes the original is the queue entry: other recovery systems
must coordinate. Replacing an already bumped queue entry would require its bid,
which is deliberately unsupported. Statistics change quickly and the eventual
charged fee can differ from the maximum bid. Payer spendable balance subtracts
reserve obligations and selling liabilities using fetched network parameters.

Before submitting, the example atomically claims a network/original-hash key and
stores both hashes and signed envelope. `FileAttemptStore` uses exclusive creation
and file sync; use a durable local directory with reliable exclusive-create
semantics. A crash can leave an incomplete claim, which must block new attempts
until manually reconciled. Directory creation, backup and host/filesystem crash
durability are deployment responsibilities; a transactional database is preferred
for distributed production workers. Never delete claims automatically on errors.
All workers must share the same store; don't switch directories to retry.

Submission reports both hashes, payer, original/replacement maximum fees, response
or error and the observed final status. `monitor` performs one lookup for each
hash; call it a bounded number of times with application-controlled delays.
There is no automatic replacement loop. A timeout remains ambiguous. Track the
inner hash even if another fee bump won inclusion; business effects occur at most
once for the same inner source/sequence. Rebuilding a new inner transaction with
a new sequence is a different business operation and is outside this workflow.

[Fee-bump protocol and SDK usage](https://developers.stellar.org/docs/build/guides/transactions/fee-bump-transactions).
Offline tests: `tests/stellar-account-workflows.test.ts`; not executed in this change.
