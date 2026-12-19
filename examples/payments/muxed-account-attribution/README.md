# Muxed payment attribution — ISSUE-440

Uses installed SDK 13.3.0 parsing (`StrKey`, `MuxedAccount`) and payment construction.
An M-address encodes a G-account and a uint64 identifier. It has no independent
balance or sequence. The identifier is kept as a decimal string, including values
larger than JavaScript's safe integer range; it is not a memo or sequence number.

```ts
import { Asset, Account, MuxedAccount } from '@stellar/stellar-sdk';
import { inspect, ledger } from '../../_shared/execution';
import { preparePayment } from './src/payment';
import { mappingKey, reconcile } from './src/reconciliation';

const destination = new MuxedAccount(new Account(serviceAccount, '0'), '42').accountId();
const holder = await inspect(senderAccount);
const current = await ledger();
const unsigned = preparePayment(holder.account, destination, Asset.native(), '1',
  true, BigInt(current.base_fee_in_stroops));
console.log(unsigned.toXDR()); // Review and sign independently; no submission occurs.
const mappings = new Map([[mappingKey(serviceAccount, '42'), 'customer-42']]);
const seen = new Set<string>();
console.log(reconcile(horizonPaymentOperation, mappings, seen));
```

Supply funded Testnet G-addresses and a successful Horizon `payment` operation
record as inputs. Confirm the recipient actually supports muxed attribution before
passing `true`; unsupported M destinations are rejected, never downgraded to G.
Credit-asset authorization, account existence, minimum balances and liabilities
remain payment preflight responsibilities. Signing/submission is optional and
separate; use your wallet and Testnet Horizon only. Do not put seeds in code or logs.

Attribution requires Horizon fields `type`, `id` (operation ID), `transaction_hash`,
`transaction_successful`, `to`, `asset_type`, `amount`, plus credit asset code/issuer.
Muxed records require `to_muxed` and, when provided, consistent `to_muxed_id`.
`created_at` and optional enriched `ledger` are preserved. Missing muxed fields
on ordinary G payments remain ordinary/unmapped; no identifier is guessed from
a memo. Incomplete/inconsistent responses and unsupported operation types throw.
The mapping key is `(underlying G-account, muxed ID)`, since IDs are not globally
unique. Map configuration should be created with `mappingKey`, which validates the
address and uint64 range. Empty references are rejected when matched.

Reconciliation returns `matched`, `unmapped` or `duplicate`. Unknown IDs stay
unmapped for review. Two operations in the same transaction remain distinct.
The in-memory `seen` set illustrates identity only: production must atomically
store network + transaction hash + operation ID with business effects in a durable
database, and isolate customer mappings by network. Store unresolved payments for
later review; do not credit a default customer. This helper is for classic Horizon
payment operations, not path payments or Soroban transfer-event schemas.

Network reads use injected fetchers through shared inspection helpers; provider
errors propagate and no partial attribution is treated as a credit.
[SDK muxed API](https://stellar.github.io/js-stellar-base/MuxedAccount.html).
Offline tests: `tests/stellar-account-workflows.test.ts`. No checks were executed.
