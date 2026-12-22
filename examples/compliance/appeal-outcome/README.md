# Appeal Outcome Implementation and Decision State Synchronization (ISSUE-539)

Applies a finalized appeal outcome from [`../appeals`](../appeals/README.md) to application compliance records, keeping every earlier decision. It does **not** submit, reverse or modify any Stellar transaction.

## Run

```bash
npx ts-node examples/compliance/appeal-outcome/index.ts          # terminal summary
npx ts-node examples/compliance/appeal-outcome/index.ts --json   # JSON reports
npx jest tests/compliance-appeal-outcome --coverage=false
```

The demo covers upheld, overturned, modified, duplicate, interrupted, recovered and inconsistent cases.

Sample output (abridged):

```text
Implementation op-… [partial]
Original: decision-overturned:r0 (rejected)
Revised:  decision-overturned:r1 (pending_revalidation)
Consistent: no
Recovery actions:
  - Resume: repeat the same implementation request.
```

## Configuration (`ImplementationConfig`)

| Setting | Meaning |
| --- | --- |
| `implementerRoles` | Who may implement. The appeal submitter never may |
| `recoveryRoles` | Who may authorize compensation |
| `stateMapping` | Per outcome: `unchanged`, `effective_outcome` or `pending_revalidation` |
| `permittedTransitions` | Allowed decision state changes |

## Synchronization

| Record linked to the decision | When affected |
| --- | --- |
| Verification requirement | `revalidation_required`, plus one revalidation task per affected verification |
| Finding, remediation action, other verification-linked records | `needs_review` |
| Evidence reference cited by the reconsideration | Moved to the new revision |
| Decision report | Old one `superseded` (still pointing at its revision); a new one `pending_generation` |
| Unaffected records | Not written |

An upheld appeal creates no revision and writes no records.

## Idempotency and recovery

- The operation id is derived from the appeal and its final decision, so a repeat returns the earlier execution.
- Steps are saved one by one. After a failure the operation is `partial` or `failed`; repeating the request resumes it. No other operation on that decision can start until it is resumed or compensated. Resume fails a step rather than overwrite a record that changed since planning.
- `compensate` restores updated records, voids created ones and appends a revision restoring the previous state. Nothing is deleted. Records changed by someone else are skipped and reported.

## Limitations

- Writes are not atomic. Readers can observe a partially synchronized state.
- A compensated operation cannot be re-run; handle that appeal manually.
- There is no cross-process lock. With shared storage, `ComplianceStore` must enforce unique revision numbers and operation ids.
- Consistency checks cover only records the store returns for the decision.
- Reports show a decision record's ids and states, never evidence contents.
