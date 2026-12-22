# Stellar Transaction Workflow Compliance Incident Postmortem & Root Cause Analysis Engine (ISSUE-503)

Reconstructs completed compliance incidents from heterogeneous event sources, separates evidence-backed root causes from hypotheses, analyzes contributing factors and control failures, assesses impact, tracks corrective/preventive actions, detects recurrence, and generates Markdown and JSON postmortem reports.

## Run

```bash
npx ts-node examples/compliance-incident-postmortem/index.ts
npx jest tests/compliance-incident-postmortem.test.ts --coverage=false
```

## Architecture

| File | Responsibility |
| --- | --- |
| `types.ts` | Typed models for postmortems, timelines, root causes, contributing factors, controls, impact, actions, and recurrence |
| `postmortem-model.ts` | Validation, status transitions (`draft` -> `under_review` -> `approved` -> `published` -> `superseded`), and disclaimers |
| `timeline-reconstructor.ts` | Deduplication, UTC timestamp normalization, out-of-order handling, ingestion lag calculation, and gap detection |
| `root-cause-analyzer.ts` | Evidence-backed root cause classification; downgrades unsupported claims so hypotheses are never marked `verifiedFact` |
| `contributing-factor-analyzer.ts` | Separates contributing conditions (`isDirectCause: false`) from direct root causes |
| `control-analyzer.ts` | Evaluates application controls (`operated_correctly`, `failed`, `bypassed`, `unavailable`, `insufficient_evidence`) |
| `impact-assessor.ts` | Assesses impact across 7 dimensions with `confirmed` vs `estimated` vs `insufficient_evidence` certainty |
| `action-tracker.ts` | Corrective/preventive action lifecycle, independent verification, and overdue detection |
| `recurrence-analyzer.ts` | Structured comparison against published postmortems (categories, failed controls, workflow components) |
| `report-generator.ts` | JSON export and 13-section Markdown postmortem report |
| `index.ts` | Public exports and runnable demonstration |

## Methodology & Limitations

- **Verified Facts vs Hypotheses**: `createRootCauseCandidate` enforces that a candidate cannot be `confirmed` (`verifiedFact: true`) without supporting evidence references and resolved contradictions.
- **Correlation ≠ Causation**: `analyzeContributingFactors` explicitly marks policy version correlations and delayed detection as `isDirectCause: false`.
- **Application-Level Scope**: Findings evaluate internal application governance and controls and do **not** establish a Stellar network protocol failure or invent financial/ledger losses.
