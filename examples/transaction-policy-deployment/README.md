# Stellar Transaction Policy Deployment and Rollback Manager

**Issue:** ISSUE-493

Demonstrates a controlled, auditable application-level lifecycle for deploying versioned transaction policies across development, staging, and production environments, including pre-deployment validation, approval controls, immutable audit history, atomic activation, and confirmed rollback.

> Policy deployment and rollback are application configuration operations. They do not modify Stellar ledger state, authorize transactions, or reverse transactions already submitted or confirmed on Stellar.

## Features

- Immutable, fingerprint-versioned policy registry with duplicate-version protection (`policy-registry.ts`)
- Environment-specific configuration for development, staging, and production (`environment-config.ts`)
- Pre-deployment validation for policy schema, supported schema versions, required rule IDs, environment configuration, embedded-secret detection, and the ISSUE-492 regression test suite (`deployment-validator.ts`)
- Configurable approval requirements, eligible approvers, rejection reasons, and separation of duties (`approval-manager.ts`)
- Atomic active-policy configuration replacement with verification and failure preservation (`deployment-manager.ts`, `environment-config.ts`)
- Idempotent deployment requests, concurrent deployment protection, and stale-deployment detection
- Authorized, validated, explicitly confirmed rollback to previously active policy versions (`rollback-manager.ts`)
- Append-only deployment and rollback audit log (`deployment-audit.ts`)
- Deterministic offline demonstration (`index.ts`)

## Architecture

| Module | Responsibility |
| --- | --- |
| `types.ts` | Deployment, validation, approval, rollback, and audit models |
| `policy-registry.ts` | Immutable policy versions, canonical JSON, SHA-256 fingerprints, duplicate detection |
| `environment-config.ts` | Environment requirements and atomic active-configuration store |
| `deployment-validator.ts` | Validation checks and integration with ISSUE-492 regression tests |
| `approval-manager.ts` | Approval state, authorized approvers, rejection reasons, separation of duties |
| `deployment-manager.ts` | Deployment coordinator, idempotency, concurrency, activation, history |
| `rollback-manager.ts` | Rollback authorization, confirmation, target eligibility, validation |
| `deployment-audit.ts` | Append-only immutable audit events |

## Usage

Run the demonstration:

```bash
npx ts-node examples/transaction-policy-deployment/index.ts
```

Machine-readable output:

```bash
npx ts-node examples/transaction-policy-deployment/index.ts --json
```

## Environments

| Environment | Approvals | Separation of duties | Regression tests | Rollback confirmation |
| --- | --- | --- | --- | --- |
| `development` | Not required | No | Required | Not required |
| `staging` | 1 eligible approval | Yes | Required | Required |
| `production` | 2 eligible approvals | Yes | Required | Required |

Environment configuration also constrains authorized deployers, authorized rollback operators, supported policy schema versions, and required rule identifiers.

## Deployment Lifecycle

Statuses: `DRAFT -> VALIDATING -> READY -> APPROVED -> DEPLOYING -> ACTIVE`, with terminal `FAILED` and `ROLLED_BACK` states.

1. `requestDeployment()` checks actor authorization, idempotency, concurrency, expected active version, and duplicate active target.
2. `validateDeployment()` runs pre-deployment validation and the policy regression suite. Invalid policies or failed regression tests transition to `FAILED`.
3. `approveDeployment()` records authorized approval or rejection decisions in the separate approval manager.
4. `activateDeployment()` requires satisfied approvals where configured, verifies the prior active version has not changed, atomically commits the immutable active configuration, and verifies the active version.
5. A simulated activation failure leaves the previously active policy unchanged.

## Approval and Separation-of-Duties Rules

- Only configured eligible approvers may record decisions.
- Rejections require a recorded reason.
- When separation of duties is enabled, the policy author cannot approve their own deployment.
- Duplicate approver decisions are rejected.
- Approval state is stored separately from deployment state.

## Rollback

`PolicyDeploymentManager.rollback()` accepts a policy ID, environment, target version, authorized actor, reason, and explicit confirmation.

Rollback is rejected when:

- The actor is not an authorized rollback operator.
- Explicit confirmation is required but missing.
- The target is the currently active version.
- The target was never previously active in that environment.
- The target policy is unknown, invalid, incompatible, or fails its regression suite.
- A concurrent deployment is in progress.

The previous active deployment record is marked `ROLLED_BACK`, the restored configuration is verified, and a new rollback deployment record plus audit events are preserved. Rollback does not reverse any Stellar transactions.

## Audit and History

`DeploymentAuditLog` stores immutable events for deployment requests, validation, approvals, deployment starts, activation, failures, and rollback transitions. `getDeploymentHistory()` returns historical deployment records without overwriting earlier events.

The demonstration covers:

- Development deployment without approvals
- Staging deployment with approval gate and approval requirement enforcement
- Production deployment with two approvals
- Idempotent replay and concurrent deployment rejection
- Invalid policy validation failure
- Simulated activation failure preserving the previous active policy
- Confirmed rollback to a previously valid version
- Final active versions and complete deployment/audit history

## Limitations

- The registry and active configuration store are in-memory for local demonstration.
- Audit records intentionally contain no secrets or credentials, and policy metadata is scanned for sensitive key names.
- Approval identities are demonstration actor strings; production systems must integrate real authentication and authorization.
- Policy deployment is independent of Stellar transaction signing, submission, and ledger consensus.
