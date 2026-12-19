# Account merge readiness audit — ISSUE-443

Uses the repository's `@stellar/stellar-sdk` 13.3.0. All network calls are pinned
to Testnet and accept an injected fetch implementation for offline tests. No keys
are loaded and importing these modules never submits a transaction.

```ts
import { Horizon } from '@stellar/stellar-sdk';
import { auditMerge } from './src/report';
import { executeMerge } from './src/execute';

const report = await auditMerge(sourceAddress, destinationAddress, 100n);
console.log(JSON.stringify(report, null, 2));
// Optional, after reviewing the report. Implement these callbacks in your UI:
const result = await executeMerge({
  source: sourceAddress, destination: destinationAddress, fee: 100n,
  server: new Horizon.Server('https://horizon-testnet.stellar.org'),
  confirm: async freshReport => promptForConfirmation(freshReport),
  sign: async transaction => externalWalletSign(transaction),
});
console.log(result.hash, result.successful);
```

`sourceAddress`, `destinationAddress`, `promptForConfirmation` and
`externalWalletSign` are application inputs/adapters, not bundled functions.
The confirmation callback must return exactly
`MERGE <source G-address> INTO <destination G-address> ON TESTNET`.
Do not implement it as an unconditional string return in a real application.
The signing callback returns the same transaction with signatures added. It may
use an external wallet or independently collected signatures; secrets stay outside
the example. The source's **high** threshold must be met. Ed25519 signers are
supported; other authorization mechanisms need an extended verifier.

The structured report includes both complete account snapshots, offers, flags,
signers, trustlines, sequence, sponsorship counts, dependencies, asset exposure,
fee, XLM estimates, blockers, warnings and status. `inspection_failed` includes
missing accounts, invalid identifiers, provider failures, incomplete responses or
network mismatch. `blocked` means a definite observed constraint prevents this
single-operation merge. `requires_review` means protocol checks passed but external
dependencies still need human review. `acknowledgeDependencies` can mark a reviewed
report `ready`; execution always obtains its own new audit and confirmation.

Only remaining **XLM** transfers. Credit assets and liquidity-pool shares must be
handled with separate operations, then their trustlines removed, even at zero
balance. Cancel offers and remove data/other non-signer subentries first. Additional
signers are reported as access/authorization concerns rather than automatically
classified as non-signer subentry blockers. Immutable authorization, outstanding
sponsoring reserves, excessively high sequence, insufficient fee balance and a
destination overflow including buying liabilities block execution. Sponsored
entries and account sponsorship need review; sponsorship alone is not always a
merge blocker. Claimable balances, issuer obligations and off-chain applications
are not exhaustively discoverable from an account response.

The estimate is `(source XLM - specified transaction fee) + destination XLM`.
The specified fee is a conservative charge estimate for this single-operation
transaction, not a guarantee of the final charged fee. The merge releases source
reserves rather than subtracting the minimum reserve from the transfer. Existing
sponsoring obligations must be resolved first. Ledger parameters are fetched;
the destination must already exist. This workflow does not create destinations,
wrap fees, support muxed merge destinations or execute cleanup automatically.

Merging deletes the source account in the normal lifecycle and is irreversible.
The old address cannot authorize future activity while absent; recreating that
address later does not restore its trustlines, data, signers or sponsorship state.
Applications, deposit instructions and pre-signed workflows referencing it can
break. Review assets issued by the source even if it holds no corresponding
trustline. Immediately before submission the example inspects both accounts
again, rejects changed snapshots and checks time bounds. Races remain possible:
the ledger is authoritative. On timeout, reconcile the signed transaction hash;
do not assume failure and blindly prepare another merge.

Protocol references: [account merge result semantics](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0001.md),
[sponsorship restrictions](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0033.md).
Offline coverage is in `tests/stellar-account-workflows.test.ts` at repository root.
Tests, lint and TypeScript checks have intentionally not been run in this change.
