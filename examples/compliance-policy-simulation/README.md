# Compliance Policy Simulation & What-If Impact Analysis Engine (ISSUE-508)

Demonstrates deterministic what-if simulation of proposed compliance policy changes against sanitized historical and synthetic Stellar transaction workflow scenarios without modifying active policies or submitting real Stellar transactions.

## Modules
- `types.ts`: Strongly typed simulation, scenario, decision, impact, and report models.
- `simulation-model.ts`: Deterministic rule evaluator ($O(R \log R + R \cdot E)$).
- `scenario-validator.ts` & `scenario-manager.ts`: Validates scenario datasets and guards against secret seed exposure.
- `baseline-evaluator.ts` & `proposed-policy-simulator.ts`: Isolates baseline evaluation from proposed parameter overrides.
- `decision-comparator.ts` & `impact-analyzer.ts`: $O(N)$ before-and-after comparison and workload/denial-rate impact metrics.
- `regression-checker.ts`, `reproducibility.ts`, `report-generator.ts`: Safety checks, SHA-256 input/output fingerprinting, and JSON/Markdown reporting.
