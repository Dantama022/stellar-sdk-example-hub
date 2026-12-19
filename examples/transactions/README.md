# Stellar precondition safety audit

Related workflow: [Fee-bump recovery](fee-bump-recovery/README.md) demonstrates
status inspection, capped replacement fees, external signing and durable attempt tracking.

`precondition-safety-audit.ts` decodes a transaction envelope, inspects its
time bounds, ledger bounds, and sequence-related preconditions, and evaluates
them against supplied snapshots. It never signs or submits a transaction.

## Setup

From the repository root:

```bash
npm install
```

The example uses the installed `@stellar/stellar-sdk`.

## Execute

Pass a base64 transaction envelope and explicit snapshots:

```bash
npx ts-node examples/transactions/precondition-safety-audit.ts \
  --xdr '<base64 transaction envelope>' \
  --network-id testnet \
  --network-passphrase 'Test SDF Network ; September 2015' \
  --current-time 1800000000 \
  --current-ledger 500 \
  --account-sequence 100 \
  --warning-threshold 300 \
  --json
```

Add `--strict` to make any unverifiable condition unsafe. The CLI writes JSON
when `--json` is present and a human-readable report otherwise.

## Programmatic use

```ts
import { auditTransaction } from './precondition-safety-audit';

const report = auditTransaction(envelopeXdr, {
  network: {
    identifier: 'testnet',
    passphrase: 'Test SDF Network ; September 2015',
  },
  networkSnapshot: {
    networkIdentifier: 'testnet',
    networkPassphrase: 'Test SDF Network ; September 2015',
    currentTimestamp: 1_800_000_000,
    currentLedgerSequence: 500,
  },
  accountSequenceSnapshot: {
    sequence: '100',
    sequenceAgeSeconds: 120,
    sequenceLedger: 450,
  },
  policy: {
    strict: true,
    expirationWarningThresholdSeconds: 300,
  },
});
```

The account sequence snapshot is intentionally a caller-supplied local
snapshot. A transaction sequence must be one greater than the supplied account
sequence to be locally consistent. The report marks the snapshot as
non-authoritative and does not treat it as definitive network state.

## Sample output

```json
{
  "transactionSourceAccount": "G...",
  "transactionSequenceNumber": "101",
  "transactionFormat": "v1",
  "preconditionType": "v2",
  "timeBounds": {
    "minTime": "1799999990",
    "maxTime": "1800000100"
  },
  "ledgerBounds": {
    "minLedger": 0,
    "maxLedger": 600
  },
  "suppliedCurrentTimestamp": 1800000000,
  "suppliedCurrentLedgerSequence": 500,
  "validationFindings": [],
  "unverifiableConditions": [],
  "overallSafety": "safe"
}
```

The exact findings depend on the supplied snapshots and policy.

## Limitations

- Stellar transaction XDR does not contain a network identifier or passphrase.
  The selected passphrase is a parsing/hash context, not proof that the
  envelope was created for that network.
- A successful local audit is only preflight. It does not prove that the
  network will accept the transaction.
- Account sequence age requires a caller-supplied `sequenceAgeSeconds`.
  Sequence ledger-gap checks require `sequenceLedger` plus the supplied current
  ledger sequence.
- A missing snapshot is reported as unverifiable. Strict mode marks any report
  with unverifiable conditions unsafe.
- The example does not sign, submit, or otherwise mutate a transaction.
