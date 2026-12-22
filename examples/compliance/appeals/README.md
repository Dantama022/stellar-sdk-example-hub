# Compliance Review Decision Appeals and Reconsideration (ISSUE-537)

An application-level governance workflow for appealing completed review decisions. It is not a Stellar protocol feature, needs no network, identity or case-management service, and never overwrites the original decision.

## Run

```bash
npx ts-node examples/compliance/appeals/index.ts          # terminal summary
npx ts-node examples/compliance/appeals/index.ts --json   # JSON reports
npx jest tests/compliance-appeal --coverage=false
```

The demo covers an eligible, ineligible (late), additional-evidence, overturned, modified, withdrawn and overdue appeal, using the synthetic data in `fixtures.ts`.

Sample output (abridged):

```text
Appeal apl-… [modified]
Final outcome: modified
Effective decision: approved (changed)
Revalidation required: ver-destination
```

## Configuration (`AppealConfig`)

| Setting | Meaning |
| --- | --- |
| `appealableOutcomes`, `permittedGrounds` | Which decisions and grounds may be appealed |
| `submissionWindowDays`, `reviewPeriodDays` | Submission deadline and review due date. No legal period is assumed |
| `groundsRequiringEvidence` | Grounds that need evidence |
| `submitterRoles` | Who may submit besides the decision subject |
| `allowDuplicateActiveAppeals` | Permit a second active appeal on overlapping grounds |
| `allowReappealWithNewEvidence` | Permit re-appeal of resolved grounds when new evidence is supplied |
| `lateExceptionRoles` | Who may approve a late submission (never the submitter) |
| `reviewerRole`, `qualificationsByCategory` | Reviewer eligibility |
| `prohibitOriginalReviewer`, `overridableRules`, `overrideRoles` | Independence rules and permitted exceptions |
| `assignerRoles`, `closerRoles` | Who may assign reviewers and close appeals |

## Lifecycle

| From | To |
| --- | --- |
| `submitted` | `eligibility_check`, `withdrawn` |
| `eligibility_check` | `accepted`, `rejected_as_ineligible`, `withdrawn` |
| `accepted` | `under_review`, `withdrawn` |
| `under_review` | `additional_evidence_requested`, `upheld`, `overturned`, `modified`, `returned_for_verification`, `withdrawn` |
| `additional_evidence_requested` | `under_review`, `withdrawn` |
| `rejected_as_ineligible`, `upheld`, `overturned`, `modified`, `returned_for_verification`, `withdrawn` | `closed` |
| `closed` | none |

`returned_for_verification` is added to the statuses listed in the issue so that "return the case for renewed verification" is distinguishable from the other outcomes.

## Reviewer independence

The submitter and the decision subject can never review the appeal. The original reviewer, declared conflicts of interest, role and qualification are separate rules. A rule can be bypassed only if it is listed in `overridableRules`, the assigner holds an `overrideRoles` role, and a reason is given; the bypass is stored on the assignment. Reassignment requires a reason and keeps history.

## Impact and limitations

- Overturned, modified and returned appeals create open downstream tasks. Executing them is out of scope.
- `technicalVerification` is always `not_established_by_appeal`: an outcome never proves a verification succeeded.
- Storage is in memory. Actor roles are trusted as supplied by the caller; authenticate callers before using this pattern.
- `ReviewDecision` is a minimal local model of a completed review. The ISSUE-536 coordinator is not in this repository yet, so map its records onto this interface when it lands.
- Keep personal or sensitive information out of explanations and reasons; reports include them verbatim.
