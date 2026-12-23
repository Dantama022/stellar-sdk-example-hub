# Stellar Transaction Policy Regression Testing and Verification Framework

**Issue:** ISSUE-492

A reusable, offline framework for testing application-level Stellar transaction policies, running regression fixtures, and comparing evaluation decisions across policy versions.

> This example tests application policy rules against inspected transaction data. It does not validate Stellar protocol rules, verify cryptographic signatures, or sign/submit transactions to the network. Every report records `transactionsSubmitted: 0`.

## Features

- Typed, validated policy test cases and fixtures (`types.ts`, `test-case-schema.ts`)
- Deterministic evaluation using fixed accounts, fixture data, and controlled timestamps
- Reusable workflow fixtures for native/USDC transfers, account creation, Soroban invocation scenarios, authorization evidence, destinations, and assets (`fixtures.ts`)
- Test runner returning passed, failed, skipped, and indeterminate results (`test-runner.ts`)
- Structured policy comparison across versions (`regression-comparator.ts`)
- Explicit acknowledgement of intentional decision changes, with unexpected changes producing exit code `1`
- JSON and human-readable console reports (`report-generator.ts`)
- CI-friendly CLI flags (`--json`, `--ci`)

## Architecture

| Module | Responsibility |
| --- | --- |
| `types.ts` | Test case, runner, comparison, and acknowledgement models |
| `test-case-schema.ts` | Validates policy definitions, test cases, and envelope fixtures before execution |
| `fixtures.ts` | Deterministic reusable transaction workflow fixtures |
| `policies.ts` | Baseline policy v1, intended policy v2, and deliberately faulty regression policy |
| `test-cases.ts` | Positive, negative, boundary, and regression test cases with expected outcomes |
| `test-runner.ts` | Runs test cases using `transaction-policy-engine` without network access |
| `regression-comparator.ts` | Compares decisions, rule outcomes, explanations, and manual-review status across versions |
| `report-generator.ts` | Structured JSON and terminal summaries |
| `index.ts` | Complete demonstration and CI validation scenario |

## Usage

Run the complete demonstration (baseline pass, regression detection, corrected policy pass):

```bash
npx ts-node examples/transaction-policy-regression-testing/index.ts
```

Machine-readable JSON output:

```bash
npx ts-node examples/transaction-policy-regression-testing/index.ts --json
```

CI mode sets a non-zero process exit code when required validation fails or the intentional regression is not detected:

```bash
npx ts-node examples/transaction-policy-regression-testing/index.ts --ci
```

## Test Case Model

Each `PolicyTestCase` includes:

- Stable test case identifier, description, and category (`positive`, `negative`, `boundary`, `regression`)
- Policy identifier and policy version
- Inspected transaction envelope input
- Expected overall decision (`allow`, `deny`, `manual_review`)
- Expected per-rule outcomes
- Expected explanation text conditions
- Optional manual-review expectation and skip reason

Malformed fixtures, missing policies, invalid policy definitions, and evaluation errors are reported as `indeterminate` rather than silently passing.

## Fixtures Covered

- Valid native payment
- Valid USDC payment
- Account creation operation
- Amount one stroop below, equal to, and one stroop above the 100 XLM limit
- Unapproved destination
- Restricted asset (EURC)
- Unsupported `manageData` operation
- Soroban `invokeHostFunction` scenario
- Insufficient authorization evidence (no attached signature)

Validation tests also cover malformed fixtures including missing source metadata, empty operation lists, and invalid canonical asset identifiers.

## Regression Comparison

`comparePolicyVersions()` evaluates the same fixtures against two policy versions and reports:

- Overall decision changes
- Newly rejected and newly approved workflows
- Individual rule outcome/status/reason changes
- Explanation changes
- Manual-review requirement changes

Decision changes are unexpected unless paired with an explicit acknowledgement containing the fixture ID, baseline decision, candidate decision, reason, and approver. All comparisons are deterministic and perform no Stellar transactions.

## CI Integration

Use the runner exit code in existing CI pipelines:

```ts
import { PolicyTestRunner, createBaselinePolicies, createBaselineTestCases } from './examples/transaction-policy-regression-testing';

const runner = new PolicyTestRunner(createBaselinePolicies());
const report = runner.runSuite(createBaselineTestCases());
process.exitCode = report.exitCode;
```

Or invoke the included CI scenario:

```bash
npx ts-node examples/transaction-policy-regression-testing/index.ts --ci
```

The exit code is `0` only when the baseline suite passes, the corrected policy suite passes, acknowledged changes are valid, and no unexpected decision changes remain. Failed or indeterminate required tests return `1`.

## Limitations

- Fixtures use deterministic local accounts and unsigned/mock or deterministically signed envelopes; no network state is queried.
- The policy engine does not cryptographically verify attached signatures; `required_auth_threshold` only measures attached signature count.
- A policy test pass does not prove a transaction is valid on Stellar or that it was authorized/executed on-chain.
- Monetary comparisons are delegated to the decimal-safe BigInt stroop parsing in `transaction-policy-engine`.
