import { appendTimeline } from './incident-model';
import {
  CorrelatedEvidenceItem,
  EvidenceCorrelationResult,
  Incident,
  StoredEvidenceRecord,
} from './types';

export interface EvidenceLookupAdapter {
  getEvidence(evidenceId: string, actorRole: string): StoredEvidenceRecord | 'missing' | 'inaccessible';
}

export class InMemoryEvidenceStore implements EvidenceLookupAdapter {
  private readonly records = new Map<string, StoredEvidenceRecord>();

  put(record: StoredEvidenceRecord): void {
    // Store immutable copy
    this.records.set(record.evidenceId, { ...record });
  }

  getEvidence(
    evidenceId: string,
    actorRole: string,
  ): StoredEvidenceRecord | 'missing' | 'inaccessible' {
    const rec = this.records.get(evidenceId);
    if (!rec) return 'missing';
    if (
      rec.restrictedToRoles &&
      rec.restrictedToRoles.length > 0 &&
      !rec.restrictedToRoles.includes(actorRole)
    ) {
      return 'inaccessible';
    }
    return { ...rec };
  }
}

function addToIndex(index: Record<string, string[]>, key: string | undefined, evidenceId: string): void {
  if (!key) return;
  if (!index[key]) {
    index[key] = [evidenceId];
  } else if (!index[key].includes(evidenceId)) {
    index[key].push(evidenceId);
  }
}

/**
 * Collects and correlates original alert evidence and investigator findings
 * without modifying original evidence records.
 */
export function correlateIncidentEvidence(
  incident: Incident,
  store: EvidenceLookupAdapter,
  actorId: string,
  actorRole: string,
  now: string,
): EvidenceCorrelationResult {
  const originalRefs = new Set<string>(incident.sourceAlerts.flatMap((a) => a.evidenceRefs));
  const findingRefs = new Set<string>(incident.tasks.flatMap((t) => t.findingEvidenceRefs));
  const allRefs = Array.from(new Set([...originalRefs, ...findingRefs]));

  const correlatedByWorkflow: Record<string, string[]> = {};
  const correlatedByPolicy: Record<string, string[]> = {};
  const correlatedByTransaction: Record<string, string[]> = {};
  const correlatedByAccount: Record<string, string[]> = {};
  const items: CorrelatedEvidenceItem[] = [];
  const missingOrInaccessibleIds: string[] = [];

  for (const evidenceId of allRefs) {
    const provenance = originalRefs.has(evidenceId)
      ? 'original_alert_evidence'
      : 'investigator_finding';

    const lookup = store.getEvidence(evidenceId, actorRole);
    if (lookup === 'missing' || lookup === 'inaccessible') {
      missingOrInaccessibleIds.push(evidenceId);
      items.push({
        evidenceId,
        provenance,
        accessible: false,
        integrityState: lookup,
        note:
          lookup === 'missing'
            ? 'Evidence record not found in store'
            : `Evidence record restricted for role "${actorRole}"`,
      });
      continue;
    }

    items.push({
      evidenceId,
      provenance,
      accessible: true,
      integrityState: lookup.integrityStatus,
      workflowId: lookup.workflowId,
      policyId: lookup.policyId,
      txHash: lookup.txHash,
      accountId: lookup.accountId,
      immutableSnapshotHash: lookup.payloadHash,
    });

    addToIndex(correlatedByWorkflow, lookup.workflowId, evidenceId);
    addToIndex(correlatedByPolicy, lookup.policyId, evidenceId);
    addToIndex(correlatedByTransaction, lookup.txHash, evidenceId);
    addToIndex(correlatedByAccount, lookup.accountId, evidenceId);
  }

  const result: EvidenceCorrelationResult = {
    incidentId: incident.incidentId,
    correlatedAt: now,
    correlatedByWorkflow,
    correlatedByPolicy,
    correlatedByTransaction,
    correlatedByAccount,
    items,
    missingOrInaccessibleIds,
  };

  incident.correlatedEvidence = result;
  appendTimeline(
    incident,
    actorId,
    'evidence_correlated',
    `Correlated ${items.length} evidence item(s); missing/inaccessible=${missingOrInaccessibleIds.length}`,
    now,
    incident.status,
    incident.status,
  );

  return result;
}
