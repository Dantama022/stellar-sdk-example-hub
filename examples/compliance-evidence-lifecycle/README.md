# Compliance Evidence Lifecycle & Retention Policy Enforcement (ISSUE-497)

This example demonstrates an application-level manager for transaction workflow
evidence. It supports configurable category policies, evidence classifications,
automatic archival eligibility, SHA-256 integrity verification before and after
archival/restoration, authorized retrieval, retention expiration monitoring,
preservation holds, and auditable disposal.

The implementation uses in-memory stores and mock identities/destinations so
the lifecycle is runnable without external services. Production systems should
replace them with durable storage, authenticated authorization, and tamper
resistant audit storage. A SHA-256 digest detects content changes; it does not
encrypt evidence or prove who created it.

```ts
import { EvidenceLifecycleManager } from './evidence-lifecycle-manager';

const manager = new EvidenceLifecycleManager([retentionPolicy]);
manager.register({ record, payload: evidencePayload });
manager.evaluateArchivalEligibility(now);
manager.archiveEvidence(id, actor, 'admin', 'cold-store', now);
manager.retrieveEvidence(id, auditor, 'auditor', now);
```

Disposal applies only to evidence held by the application. Deleting an
application's copy does **not** delete or alter corresponding transaction data,
history, or other information available from the Stellar ledger or archival
ledger providers. Ledger-history availability is governed independently by the
network and the data providers an application uses.
