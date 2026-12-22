# Stellar Multi-Signature Approval Workflow and Transaction Authorization Coordinator

Coordinates application-level multi-party approval workflows alongside Stellar protocol-level Ed25519 signature verification before submission.

## Key Principle

Application approvals and Stellar protocol signatures are strictly separate:
- An application approval never counts as a valid Stellar signature.
- Valid Stellar signatures alone never bypass required application approvals.
- Rejected, expired, or tampered requests can never become `ready_for_submission`.

## Usage

```bash
npx ts-node examples/multisig-approval-coordinator/index.ts
```

## Readiness States

- `pending_approval`
- `rejected`
- `approval_complete`
- `awaiting_signatures`
- `ready_for_submission`
- `expired`
- `invalid`

## Limitations

- No private signing keys are requested, stored, or logged.
- Transactions are never submitted automatically.
- Local in-memory workflow state requires durable external storage in production.
