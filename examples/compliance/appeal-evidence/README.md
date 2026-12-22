# Appeal Evidence Assessment and Reviewer Decision Support (ISSUE-538)

Compares evidence submitted on appeal with the evidence behind the original decision, and lays the results out for an independent human reviewer. It builds on the models in [`../appeals`](../appeals/README.md). It is not a Stellar protocol feature.

## Run

```bash
npx ts-node examples/compliance/appeal-evidence/index.ts          # terminal summary
npx ts-node examples/compliance/appeal-evidence/index.ts --json   # JSON reports
npx jest tests/compliance-appeal-evidence --coverage=false
```

The demo and tests use a fixture observation source and need no network. For live, read-only lookups pass `horizonObservationSource({ testnet: new Horizon.Server(url) })` to `buildDecisionSupportReport`.

## Configuration (`AssessmentConfig`)

| Setting | Meaning |
| --- | --- |
| `criteria` | Which criteria run: `ground_relevance`, `completeness`, `source_traceability`, `network_consistency`, `freshness`, `disputed_finding`, `reviewer_concerns` |
| `requiredFields` | Fields needed for completeness |
| `maxAgeDays` | Freshness window, measured from the report timestamp |
| `trustedSourceSystems` | Sources whose references count as traceable |
| `sensitiveClaimFields` | Claim values masked in reports |

## Reading a report

- **Comparisons** label each appeal record `new`, `corrected`, `duplicate`, `contradictory` or `revision_conflict`, with the records and values involved.
- **Criteria** return `met`, `not_met` or `inconclusive` with an explanation. There is no overall score and no recommendation.
- **Verification** states whether observable claims (`source_account`, `successful`, `ledger`) agree with a transaction lookup. `matches_network_observation` says nothing about the other claims, which stay `externally_supplied`, or about who submitted the record.
- **Manual review required** is set by any flag, gap, unconfirmed record or unmet criterion.

## Human review and limitations

A reviewer makes the decision, through the ISSUE-537 workflow. This engine never changes an appeal or a decision.

- Matching is exact on normalised values; it does not interpret documents.
- A record that agrees with the network can still be irrelevant or misleading.
- Timestamps must carry a zone (`Z` or an offset). Muxed (`M...`) addresses are reported as malformed.
- `addressesGrounds` and `addressesConcernIds` are the submitter's own claims about relevance.
- Secret seeds found in claim values are masked, but do not submit sensitive data in evidence at all.
