# Account security examples 459–462

Use an existing configured checkout with the locked @stellar/stellar-sdk 13.3.0.
The standalone entry avoids loading unrelated examples. From the repository root:

```sh
npx --no-install ts-node src/examples/459-account-security.ts
npx --no-install ts-node src/examples/459-account-security.ts --json
```

The offline example uses synthetic public account IDs, six account configurations,
eight recovery scenarios and a custom profile. No secrets, signing or submission
are needed. The Jest cases are under tests/account-security.

## Reading a supplied account

Use the exported functions in src/account-security. Supply an approved policy
for the same network and account. The example profile and signer identities are
fixtures. Replace them with independently approved public configuration.

```ts
import { Networks } from '@stellar/stellar-sdk';
import { collect } from './src/account-security/collect';
import { assess, format } from './src/account-security/report';
import type { Profile } from './src/account-security/posture';
import type { RecoveryPolicy, Scenario } from './src/account-security/recovery';

async function review(profile: Profile, policy: RecoveryPolicy, scenarios: Scenario[]) {
  const { current, history } = await collect(
    policy.account, Networks.TESTNET, 'https://horizon-testnet.stellar.org',
    { pages: 5, size: 100, largeXlm: 1000 },
  );
  const report = assess(current, profile, policy, scenarios, history);
  return format(report, true);
}
```

Use a trusted HTTPS endpoint. The reader checks the network passphrase via the
Horizon root, reads the account and retrieves transactions and operations separately.
The account summary includes public keys, weights, thresholds, flags, balances,
sponsorship counts, home domain and data key names. Account data values, memos,
raw XDR, credentials and exception bodies are excluded. Protect exported reports
because relationships and balances can still be sensitive. Use only public
metadata in caller-supplied snapshots and policies.

## Internal posture (#677)

Each enabled check records observed and expected values, source, result,
remediation and awarded points. Override individual rules through settings,
for example `{ count: { weight: 30 }, metadata: { enabled: false } }`.
Checks cover active keys, minimum thresholds, master weight, approved identities,
maximum share of active weight, flags, trustline authorization, sponsorship
units, required metadata and quorum feasibility. Master weight is separate from
additional signers. Include an active master in the approved public key list.

A pass earns full weight. Warnings and failures earn zero. The score is the
floor of 100 times earned points divided by enabled weight. The default cutoffs
are 90 for STRONG, 75 for ACCEPTABLE and 50 for NEEDS_REVIEW, with WEAK below 50.
A High failure caps the result at NEEDS_REVIEW. A Critical failure overrides the
score. Missing evidence suppresses the score and gives INDETERMINATE unless a
known critical failure already exists. These are internal indicators only.
No assessment establishes regulatory compliance, safe key custody or absence of compromise.

## Recovery (#678)

The policy stores an account, network, version, master weight, additional signer
weights, approved primary and backup groups, thresholds and a minimum recovery
weight. The model supports Ed25519 public signers and at most 20 signatures per
envelope. Other signer types or unavailable master data make the relevant
analysis indeterminate. Scenarios assume the remaining approved keys are available.
Backup mode restricts the calculation to designated backups.

Recovery needs at least the maximum of one, the transaction source low threshold,
the current high threshold for signer changes and the policy minimum. Proposed
replacements contribute nothing to their own authorization. Check the proposed
weights against all three thresholds. Review reserve requirements separately.
Lost and compromised keys are excluded. Compromise additionally requires urgent
coordination because another party might still use that key. A blocked account
cannot simply remove a signer without satisfying existing authorization.
Refresh the snapshot, verify independent key access and require explicit human
approval before constructing any change. The planner never builds a transaction.

## Incident response (#679)

Examples of finding levels, abbreviated from the fixture rules

- Critical — an unapproved key can change account control alone.
- High — an approved key has sole control or a required threshold is too low.
- Medium — a recorded authorization change needs confirmation.
- Informational — no enabled rule triggered on available evidence.

Compare the observed keys, change tickets and custodian records. Check outstanding
signing requests and affected assets. Coordinate containment and any authorized
rotation with wallet operators. Recommendations are advisory. A signer discrepancy
does not prove compromise. The actionsPerformed list stays empty.

## Timeline (#680)

Optional from and to bounds filter ledger numbers inclusively after fetching.
The pages and size limits apply independently to both descending streams.
The report orders transactions by ledger and numeric paging token, then operations
by numeric ID. Failed transactions remain visible and are excluded from change
correlations. Verify references via /transactions/{hash} and /operations/{id}
on the same trusted network. Use format(report) for text or format(report, true)
for JSON.

Page caps, duplicate IDs, malformed records, absent parents, missing timestamps
and partial operations are reported as gaps. OBSERVED_WINDOW describes only
returned records. Retention, indexing lag and page boundaries can hide activity.
A change_trust operation alone may not distinguish creation from modification.
Operation amounts are not exact net balance changes. Effects, Soroban events,
internal contract calls and off-chain actions are outside this collector.
Correlations are investigation leads. To verify the timeline digest, remove
sha256 and hash JSON.stringify of the remaining payload in original field order
with SHA-256. Compare with a trusted digest retained separately. This checks
payload integrity after collection and cannot authenticate Horizon.
