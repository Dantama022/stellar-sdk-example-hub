# Sponsorship transaction planner — ISSUE-441

Uses SDK 13.3.0 operations and Testnet only. Planning, unsigned construction,
independent signing, preflight and submission are separate exported functions.
No secret keys, funding, signing or submission occurs on import.

```ts
import { Asset, Horizon } from '@stellar/stellar-sdk';
import { planSponsorship, constructSponsorship, executeSponsorship, PlanInput } from './src/planner';

const input: PlanInput = {
  sponsor: sponsoringAddress, sponsored: ownerAddress, action: 'create',
  entry: { type: 'trustline', asset: new Asset('USD', issuerAddress), limit: '100' },
};
const plan = await planSponsorship(input);
console.log(plan.requiredSigners, plan.warnings);
console.log(constructSponsorship(plan).toXDR());
// Optional: display the plan in your UI and gather signatures independently.
const result = await executeSponsorship(input, async tx => {
  const sponsorSigned = await sponsorWalletSign(tx);
  return ownerWalletSign(sponsorSigned);
}, new Horizon.Server('https://horizon-testnet.stellar.org'), confirmPlanInUi);
console.log(result);
// Removal is a separate explicit workflow, with fresh reserve checks:
const removal = await planSponsorship({ ...input, action: 'remove' });
console.log(constructSponsorship(removal).toXDR());
```

Addresses, signing callbacks and confirmation callback are supplied by the caller.
Callbacks return transactions with signatures added; a changed body or removed
signature is rejected. Ed25519 weighted authorization is verified against live
account thresholds; unsupported signer types need a separate verifier. A sponsor
is the transaction source (sequence and fee payer), and the begin operation source.
The owner is the creation operation and end operation source. Owner authorization
is required even though another account pays the reserve. Signer creation needs
the owner's high threshold; other supported creations need medium. This example
conservatively requires the sponsor's medium threshold, including for removal.

Supported new entries: credit trustlines, additional Ed25519 signers, data entries
and native sell offers. Each takes one base reserve unit. Existing entries cannot
be newly sponsored by this creation workflow. Unsupported entry types are rejected;
account creation, liquidity-pool trustlines, sponsorship transfer and claimable
balances need separate planners with their own reserve rules. Native sell offers
require available XLM and an authorized buying trustline, unless owner is issuer.
Offers may execute immediately and leave no residual entry, so successful
submission alone does not prove a persistent sponsored offer exists. Buying-side
capacity, rounding, liabilities and concurrent market changes are ultimately
validated by Stellar; this planner is not a ledger simulator.

Creation order is begin-sponsoring (sponsor), create (owner), end-sponsoring
(owner), atomically within one transaction. Envelope validation rejects changed
ordering, operation sources, sequence, network, fee, memo and unsupported
preconditions; it requires short finite time bounds. Signed envelope validation
uses a fresh account/ledger inspection before submission. Invalid plans or missing
signatures cannot reach the submitter. Concurrent ledger changes can still cause
failure; no client preflight replaces protocol validation.

Horizon account inspection returns sponsorship counts, account sponsor, trustline
and signer sponsors and paginated offer sponsors. Data entry sponsorship is queried
from its data endpoint when available. Missing per-entry sponsorship metadata is
**not** inferred from account counts: removal fails closed and requires inspection
through an interface exposing the entry sponsor (for example RPC ledger entries).
Counts are not a reverse listing of every sponsored entry, including those on
other accounts. The example does not claim exhaustive reverse discovery.

Minimum reserve estimates use `(2 + subentries + sponsoring - sponsored) ×
base reserve`, subtract selling liabilities, and budget fees. Sponsor must cover
the added reserve plus fees; revocation requires the entry to exist with the exact
sponsor and the owner to afford one additional reserve. Ending a future-reserve
bracket does not revoke existing sponsorship. Explicit `revoke*Sponsorship`
operations remove the selected reserve relationship, leaving the ledger entry
and its assets intact. Sponsor-initiated removal uses the sponsor's authorization;
it is rejected if owner cannot assume reserve. No unsafe auto-removal occurs.

After successful submission, inspect the owner again and report hash, accounts,
operation types, observed entry and `changesVerified`. Later concurrent changes or
an immediately filled offer may yield false even after successful inclusion.
A failed response throws instead of claiming sponsorship was established. On
timeout, retain the signed hash and inspect status before any retry.

[Sponsored reserve guide](https://developers.stellar.org/docs/build/guides/transactions/sponsored-reserves),
[CAP-33 rules](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0033.md).
Offline mocks are in `tests/stellar-account-workflows.test.ts`. No tests or tooling
were run for this change, as requested.
