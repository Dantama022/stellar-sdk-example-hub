# Stellar audits 455–458

Run `npm run run-example -- 455-stellar-audits` from a configured checkout.
The walkthrough uses SDK-built fixtures, synthetic public accounts and in-memory history.
It never calls Horizon, signs or submits. Only the Jest fixtures use temporary signing keys.
Run focused tests with `npm test -- --runInBand tests/stellar-audits --coverage=false`.

The reusable modules are in `src/stellar-audits`. They target the repository's
@stellar/stellar-sdk 13.3.0 dependency. The examples below use the fixture exports
from `src/examples/455-stellar-audits.ts`.

## 455 · Fee-bump integrity

```ts
const inner = payment();
const outer = wrap(inner, { payer, baseFee: '200', maxTotal: '1000' });
const report = auditFeeBump(outer.toXDR(), inner, policy);
```

Keep an independent trusted original and network passphrase. The application accepts
classic V1 transactions and G-address payers. Fees are decimal stroops. The example
uses a 100-stroop minimum base bid and limits totals to JavaScript safe integers.
The outer bid covers the inner operation count plus one. A one-operation payment
bidding 100 stroops inside the wrapper above has an outer bid of 400 stroops.
Check that the payer can cover the fee while maintaining reserves and liabilities.
The charged amount can differ from the bid.

The audit compares canonical outer XDR and the complete inner envelope, including
signatures, separately from the two signature checks. Finish inner authorization
before wrapping. Changing inner signatures changes what the fee payer authorizes.
The default expects master public keys for the inner sources and fee payer.
Supply explicit required Ed25519 key lists as the fourth argument for other arrangements.
Hints narrow candidates. Only verified signatures count. A matching list does not
establish live signer thresholds, ledger validity or authorization for every signer type.
See [Stellar fee bumps](https://developers.stellar.org/docs/build/guides/transactions/fee-bump-transactions).

## 456 · Horizon results

```ts
const config = { endpoint: 'https://horizon-testnet.stellar.org', passphrase: Networks.TESTNET };
const receipt = await retrieve(hash, config);
const observed = await observe(account, config);
```

These optional read-only calls check the Horizon root passphrase against the supplied
network. Use a trusted HTTPS endpoint. The result reader requests ascending operations
including failures. One 200-record page covers a classic transaction. The standalone
`decode` reads TransactionResult XDR. `operationResult` handles outer failure codes and
the payment, create-account, change-trust and account-merge result arms, including
the merged balance in stroops. Other arms, including nested fee-bump results, require
additional interpretation. Use `retrieve(hash, config, true)` to retain raw result XDR
for private diagnostics.

The report checks the envelope hash, operation counts, IDs, order, types, transaction
status and ledger metadata. Indexes start at zero. Treat incomplete associations as
provisional. A successful operation result in a failed transaction has no committed
operation effects. Fees and sequence consumption are separate. A missing record
may reflect retention or ingestion delays. Check the network and history before retrying.

## 457 · Proposed signer changes

```ts
const impact = simulate(snapshot, {
  add: [{ key: other, weight: 1 }],
  thresholds: { high: 3 },
}, [[account, payer], [account, payer, other]], {
  minimum: { medium: 2 }, requireSharedHigh: true,
});
```

Use add, update, remove, master and thresholds together. Master weight is separate.
Only unique Ed25519 public keys are supported, with up to 20 additional signers.
Use remove to disable an additional signer. Weights and thresholds are bytes.
The model needs a positive signing weight even for a zero threshold and considers
at most 20 signatures per envelope. It shows a strongest-first combination per
threshold and evaluates the supplied groups independently. Review external key
availability and account recovery before making changes. Feasibility does not
verify signatures, possession of keys or the authorization of a proposed update.
Refresh snapshots before acting.

## 458 · Authorization policy drift

```ts
const audit = auditDrift(base, observed, { flag: 'MEDIUM_RISK' });
// Only after investigation, in a separate approval workflow:
const proposal = draft(base, observed, reason, new Date().toISOString());
const updatedHistory = approve(history, proposal, applicationApproved);
```

Use an approved, versioned JSON baseline, with public data only. Validate it on load.
The report uses the highest configured severity across changes. Missing or unsupported
account information produces INDETERMINATE. An invalid baseline throws. NO_DRIFT only
means the compared configuration matched. Independently inspect threshold feasibility.
Differences warrant investigation and do not by themselves prove unauthorized activity.

The example keeps history in memory. Detection never replaces a baseline. Approval
requires an explicit true decision, a reason, matching network and account, and the
next version. The returned history retains earlier public snapshots. The application
must authenticate reviewers, bind approval to the reviewed proposal and persist the
new version atomically against the latest approved version. Never store secret keys.
