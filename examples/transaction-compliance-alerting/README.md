# Stellar Transaction Workflow Compliance Alerting & Incident Escalation Engine (ISSUE-501)

Application-level alerting, deduplication, severity classification, escalation, notification delivery, and incident lifecycle management for Stellar transaction workflow compliance events.

## Run

```bash
npx ts-node examples/transaction-compliance-alerting/index.ts
npx jest tests/transaction-compliance-alerting.test.ts --coverage=false
```

## Architecture

| File | Responsibility |
| --- | --- |
| `types.ts` | Typed models for workflow events, alert rules, alerts, escalations, notifications, and history |
| `alert-model.ts` | Untrusted event validation, escalation policy validation, and notification text sanitization |
| `alert-rules.ts` | `AlertRuleRegistry` with validation for `event_match` and `threshold` rules |
| `severity-classifier.ts` | Rule + context severity classification and audited severity overrides |
| `alert-deduplicator.ts` | Stable SHA-256 alert fingerprints, suppression windows, and occurrence merging |
| `event-evaluator.ts` | Idempotent `EventEvaluationEngine` with sliding-window threshold detection and out-of-order support |
| `escalation-engine.ts` | Multi-stage delayed escalation, manual escalation, and pause/cancel controls |
| `notification-adapter.ts` | Provider-independent adapters (`console`, `email`, `webhook`), safe minimal payloads, and bounded retry dispatcher |
| `incident-manager.ts` | Acknowledgment, responder assignment, resolution (with required explanation), and reopening |
| `alert-history.ts` | Append-only, SHA-256 hash-chained `AlertHistoryLog` with integrity verification |
| `index.ts` | Public exports and runnable demonstration |

## Security & Operational Limitations

- **Application Alerts ≠ Stellar Network Notifications**: Alerts represent application-level compliance governance events and never sign or submit Stellar transactions.
- **Controlled Escalation Scheduling**: Escalation evaluation in this example uses explicit `now` timestamps (controlled clocks) rather than background OS timers.
- **Minimal Notification Payloads**: `restrictedPayload` and secret-seed patterns are excluded from `NotificationPayload`; responders are directed to authorized evidence stores.
- **Delivery Semantics**: Calling a notification adapter does not assume delivery; `NotificationDispatcher` records every attempt and marks unrecovered failures as `exhausted`.
