# Offline transaction tools (451–454)

From a configured checkout run `npm run run-example -- 451-transaction-tools`.
The walkthrough uses synthetic public accounts, unsigned classic transactions and a mock gateway.
It removes its temporary job directory on exit. It makes no network requests.
The focused Jest cases live under `tests/transaction-tools` and use ephemeral Testnet fixture keys.

## Pre-signing assessment

Pass an SDK Transaction to `assess` from `src/transaction-tools/policy.ts`.
Decode external XDR with `TransactionBuilder.fromXDR(xdr, trustedNetworkPassphrase)` first.
Reject decoding failures. Only classic G-account flows are supported.

```ts
const report = assess(tx, {
  version: 'checkout-1',
  expectedSource: payer,
  maxFee: 500, // total stroops
  maxOperations: 3,
  permitted: ['payment', 'setOptions'],
  allowed: [merchant],
  restricted: [],
  review: ['payment'],
});
```

The default permits payments only. A restricted destination overrides an allowlist.
An empty allowlist denies all destinations. Sensitive operations always need review
even when permitted. An unfamiliar operation is blocked even if listed.
LOW indicates no detected policy violation. Independently verify signatures,
authorization, current ledger conditions and business controls. Treat memos and
account identifiers as potentially sensitive when sharing reports.

## Batch planner

`plan(batch, nowSeconds)` accepts a current sequence string, explicit network passphrase,
base fee per operation in stroops, positive timeout in seconds and ordered intents.
It supports payments and positive classic credit trustline limits. Provide
`accounts[id]` snapshots with existence, complete trustlines and spendable XLM
in stroops when known. Omitted snapshots leave those checks unresolved. Refresh
reserves, liabilities, balances, asset authorization and minimum fees before signing.
The example assumes a minimum bid of 100 stroops per operation.

The [classic transaction limit](https://developers.stellar.org/docs/learn/fundamentals/transactions/operations-and-transactions)
is 100 operations. Set a smaller groupSize or mark an intent with confirmPrevious
to start a new transaction. Each step depends on the preceding step's confirmation.
The SDK builder increments a private Account copy. Confirm each sequence, fee and
expiry before externally authorizing a step. Failed operations roll back together
within a transaction, although fees and sequence can still be consumed. A later
failure cannot undo an earlier transaction. Stop and reconcile before compensating.
The walkthrough displays hashes and summaries instead of envelope contents.

## Submission and recovery

Use one trusted network and endpoint per gateway. The optional Horizon adapter
expects a caller-configured server with a finite timeout and the matching network
passphrase. Verify the endpoint's network independently. No RPC adapter is implied.
For real use, retain the exact externally signed envelope in secure storage.
Pass only an opaque reference to register. Never pass keys, XDR or credentials
as references or endpoint parameters. Protect the application-owned storage directory.

```ts
const manager = new Submissions(new FileStore(directory), horizon(server, network));
const { key, created } = manager.register(signedTx, vaultReference);
if (created) await manager.submit(key, signedTx);
// After an interrupted attempt, reopen the same store and gateway.
const current = await manager.reconcile(key);
```

| State | Meaning and allowed next steps |
| --- | --- |
| CREATED | Registered. A worker may claim SUBMITTING or record EXPIRED before sending. |
| SUBMITTING | Attempt recorded before I/O. A bounded retry stays here. Otherwise transition to a terminal result, PENDING_RECONCILIATION or UNKNOWN after interrupted recovery. |
| PENDING_RECONCILIATION | Query by hash. Further polls may confirm, fail or become UNKNOWN. |
| UNKNOWN | Investigate manually. Resume reconciliation only, including after restart. |
| CONFIRMED | Matching successful receipt. Terminal. |
| FAILED | Definitive rejection or unsuccessful ledger receipt. Terminal. |
| EXPIRED | Local expiry before sending or an explicit too-late rejection. Terminal. |

The retry budget defaults to two retries and three lookup attempts with exponential
delays from 250 ms capped at 4 seconds. Only connection establishment failures and
explicit throttling are retried. Use a gateway whose 429 means no forwarding.
Timeouts, interrupted connections, service errors and ambiguous responses trigger
lookup. A lookup miss does not establish failure, even after expiry. An UNKNOWN
record needs investigation. Never rebuild on an uncertain result.
See [Horizon result codes](https://developers.stellar.org/docs/data/apis/horizon/api-reference/errors/result-codes/transactions).

Registration uses the network and transaction hash. The additional envelope digest
detects changed signatures. Append-only file revisions use atomic hard links on
one local filesystem. A conflicting worker must reload. Recover abandoned jobs
after stopping the old worker. Use transactional storage for distributed workers.
Local coordination cannot guarantee exactly-once processing across systems.

## Authorization snapshot

`readiness(tx, configurations, strategy)` takes a map keyed by source public key.
Supply low, medium and high thresholds plus unique Ed25519 signer keys and weights,
including the master account with weight zero if disabled. Use `heaviest` or
`listed` to suggest contributors for the remaining weight. Suggestions are one
possible quorum. The walkthrough models hypothetical signer sets separately from
actual verification. The tests build signed fixtures for signature verification.

The transaction source must authorize at the low level. Each operation uses its
own source or the transaction source and the corresponding
[operation threshold](https://developers.stellar.org/docs/learn/fundamentals/transactions/list-of-operations).
Verified weight can satisfy several requirements on the same account.
Signature hints only identify candidates. Duplicate signatures add no weight.
Unknown signers, missing configurations, possible unused signatures, extra signer
preconditions and unmodeled operations require independent review.
Fee bumps, muxed accounts, Soroban authorization, signed payloads, hash-X and
preauthorized transaction signers are outside this simulator. READY is a snapshot.
Recheck account changes and actual ledger authorization before submission.
