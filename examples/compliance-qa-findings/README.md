# Compliance Evidence QA Findings Classification & Remediation Tracking Engine (ISSUE-527)

Classifies, prioritizes, assigns and tracks QA findings discovered during independent reviews of
Stellar transaction compliance evidence, through remediation and independent verification to
closure (or reopening). Each finding stays linked to its sampling run, QA review, evidence record,
transaction reference and policy version.

> Application-level compliance operations only. Findings are not Stellar ledger events, and the
> transaction hashes are references. All data in the examples is synthetic.

## Run

```bash
npx ts-node examples/compliance-qa-findings/index.ts
npx jest tests/compliance-qa-findings.test.ts tests/compliance-finding-remediation.test.ts --coverage=false
```

## Files

| File                          | Responsibility                                                                                               |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `types.ts`                    | Finding, classification, action, dependency, verification, audit, priority and recurrence models             |
| `qa-findings.ts`              | `FindingsRegistry` (creation, duplicate detection, transition table, role checks, audit), `verifyAuditTrail` |
| `finding-classification.ts`   | Rule-based and manual classification with history and isolated/recurring pattern                             |
| `finding-prioritization.ts`   | Explainable additive priority                                                                                |
| `finding-remediation.ts`      | Owner (re)assignment, target dates, dependencies, actions, overdue escalation, recurrence analysis           |
| `remediation-verification.ts` | Independent verification, closure and reopening                                                              |
| `qa-findings-report.ts`       | JSON lifecycle report                                                                                        |

## Lifecycle

```
detected -> classified -> assigned -> investigating -> remediation_proposed
  -> remediation_approved -> remediation_implemented -> verified -> closed
                                   |                      |          |
                                   +---- (failed) --------+--> reopened
```

`reopened` can go back to `classified`, `assigned` or `investigating`; `remediation_proposed`
can return to `investigating`. Anything else is `invalid_transition`. Every status change
and every other change (reclassification, reassignment, target date, dependency, action, escalation)
is a separate audit event. `verifyAuditTrail` checks that events are contiguous, start at
detection and replay to the current status.

## Roles (`FindingsConfig.transitionRoles`)

| Target status                                                | Default roles                                        |
| ------------------------------------------------------------ | ---------------------------------------------------- |
| detected, classified                                         | `qa_reviewer` (classified also `compliance_manager`) |
| assigned, remediation_approved, closed                       | `compliance_manager`                                 |
| investigating, remediation_proposed, remediation_implemented | `remediation_owner`, and only the assigned owner     |
| verified                                                     | `verifier`                                           |
| reopened                                                     | `compliance_manager`, `verifier`                     |

The owner cannot approve their own plan. Verifiers must be independent of the owner and of
everyone who implemented an action.

## Classification and priority

- Rules match on `signals` (first full match wins). Unknown categories or severities are
  `invalid_classification`, and every classification needs a rationale.
- Reclassification appends to `classificationHistory` and keeps the current workflow status.
- A classification is `recurring` when at least `recurrenceThreshold` findings share the category
  and policy version.
- Priority adds points for severity, evidence sensitivity, compliance impact, affected records,
  repeat occurrence and deadline. The level is P1 at 10 or more points, P2 at 7, P3 at 4, else P4,
  and critical severity is never below P2.
- The result lists every factor and its points.

## Closure rules

- `markImplemented` needs at least one completed action and no outstanding dependencies. It does
  not close the finding.
- `verifyRemediation` requires evidence refs and compares expected and actual outcomes. Any action
  that is not completed, or has no evidence, counts as a failure.
- A failed verification reopens the finding. All verification records are kept.
- `closeFinding` needs `requiredVerifications` passed verifications in the current cycle (since the
  last reopen). Closing twice is `duplicate_closure`.

## Recurrence

`analyzeRecurrence` groups findings by category and policy version, with a frequency and
per-workflow counts. `possibleSystemicWeakness` marks recurring groups across several evidence
records where one workflow also recurs. That is a prompt to examine controls, not evidence of
misconduct.

## Limitations

In-memory storage only. Keep evidence contents out of `impactDescription`, because reports export
it as written.
