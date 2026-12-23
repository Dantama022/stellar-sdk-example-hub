# Stellar Transaction Policy Drift Detection and Continuous Compliance Monitoring

**Issue:** ISSUE-495

Demonstrates application-level monitoring for transaction policy configuration drift,
unauthorized changes, and inconsistencies between approved policy definitions and
deployed configurations across environments and instances.

> Policy drift monitoring is an application-level configuration operation. It does
> not modify Stellar ledger state, authorize transactions, or imply that detecting
> policy drift proves a transaction was executed or authorized on-chain.

## Features

- **Approved policy baselines**: immutable references with fingerprints and metadata
- **Deterministic policy fingerprinting**: SHA-256 hash of normalized canonical JSON
- **Multi-environment monitoring**: development, staging, production instance comparison
- **Drift detection**: version changes, rule modifications, missing rules, unexpected
  values, incomplete deployments, unknown policies
- **Severity classification**: `INFO | LOW | MEDIUM | HIGH | CRITICAL` with configurable
  thresholds
- **Continuous monitoring**: configurable polling intervals, duplicate suppression,
  resolution tracking
- **Remediation recommendations**: authorized operator-approved actions such as
  restore, re-validate, reconcile, investigate
- **Drift audit log**: append-only immutable events for all detection and remediation
  activity
- **Compliance reports**: structured JSON/console reports with compliance rates,
  severity breakdowns, and finding summaries
- Deterministic offline demonstration (`index.ts`)

## Architecture

| Module | Responsibility |
|---|---|
| `types.ts` | Drift findings, baselines, configurations, severity, audit, and report models |
| `fingerprint.ts` | Deterministic SHA-256 policy fingerprinting with normalized JSON ordering |
| `drift-detector.ts` | Core drift detection engine comparing observed configs against approved baselines |
| `instance-monitor.ts` | Per-instance monitoring and aggregate compliance reporting |
| `severity-classifier.ts` | Severity display names, colors, and classification helpers |
| `remediation.ts` | Recommendation creation, operator authorization, execution tracking |
| `audit-log.ts` | Append-only immutable audit event logging |
| `report-generator.ts` | Console/JSON report formatting for findings, recommendations, and compliance |
| `index.ts` | Complete demonstration with console output and compliance summary |

## Usage

Run the demonstration:

```bash
npx ts-node examples/transaction-policy-drift-monitoring/index.ts
```

Machine-readable output:

```bash
npx ts-node examples/transaction-policy-drift-monitoring/index.ts --json
```

## Drift Detection

The system compares observed policy configurations against approved baselines and
classifies any discrepancies:

### Drift Types Detected

| Drift Type | Description | Typical Severity |
|---|---|---|
| `version_change` | Policy version changed from baseline | `CRITICAL` |
| `rule_modification` | Rule definitions changed (fingerprint mismatch) | `HIGH` |
| `missing_rule` | Mandatory rule removed from deployed policy | `HIGH` (or `CRITICAL` if affecting authorization) |  
| `unexpected_value` | Configuration value differs from expected | `MEDIUM` |
| `incomplete_deployment` | Policy not fully deployed across instances | `LOW` |
| `unknown_policy` | No approved baseline exists for observed policy | `CRITICAL` |

### Severity Classification

- **CRITICAL**: version changes, unknown policies, rule modifications affecting
  critical authorization
- **HIGH**: rule modifications, missing mandatory rules
- **MEDIUM**: unexpected configuration values
- **LOW**: incomplete deployments
- **INFO**: no drift detected (configuration matches baseline)

## Monitoring Workflow

1. **Create approved baselines**: register policy versions with fingerprints in
   development, staging, and production environments
2. **Deploy and observe**: application instances report their current policy
   configuration and fingerprint
3. **Detect drift**: engine compares observed fingerprints/versions against baselines
4. **Classify severity**: each drift finding receives a severity level
5. **Generate recommendations**: remediation actions require operator authorization
6. **Execute remediation**: authorized operators approve and execute restoration
7. **Track resolution**: findings and recommendations are tracked through resolution
8. **Generate reports**: compliance summaries for audit and operational visibility

## Audit and Observability

`DriftAuditLog` stores immutable events for:

- `BASELINE_CREATED`, `BASELINE_UPDATED`
- `DRIFT_DETECTED`, `DRIFT_RESOLVED`
- `MONITORING_STARTED`, `MONITORING_STOPPED`
- `REMEDIATION_INITIATED`, `REMEDIATION_COMPLETED`
- `OPERATOR_ACTION`

Each event includes event ID, type, timestamp, policy ID, environment,
instance ID, finding ID (if applicable), actor, and free-form details.

## Limitations

- The manager and collector are in-memory for local demonstration.
- Audit records intentionally contain no secrets or credentials.
- Fingerprinting uses deterministic canonical JSON normalization; different
  property orderings produce matching fingerprints.
- Drift detection is independent of Stellar transaction submission.
- Remediation requires explicit operator authorization; the system never
  automatically overwrites production configurations.
- The demonstration does not modify any Stellar ledger state.

## Testing

Test coverage includes:

- Baseline creation and fingerprint validation
- Deterministic fingerprint generation (equivalent normalizations match)
- Drift detection across version changes, rule modifications, missing rules,
  unexpected values, incomplete deployments, and unknown policies
- Severity classification with configurable thresholds
- Duplicate finding suppression within monitoring windows
- Remediation recommendation authorization flow
- Compliance report generation
- Resolution tracking and recovery after drift correction

Run tests:

```bash
npx jest tests/transaction-policy-drift-monitoring.test.ts
```