import { DecisionRevision, DownstreamRecord, ImplementationExecution } from './types';

/**
 * Storage is injected. Writes are individual: nothing here assumes that several
 * records, possibly in different systems, can be updated atomically.
 */
export interface ComplianceStore {
  listRevisions(decisionId: string): DecisionRevision[];
  /** Appends a revision. Re-appending an identical revision id is a no-op. */
  appendRevision(revision: DecisionRevision): void;
  listRecords(decisionId: string): DownstreamRecord[];
  putRecord(record: DownstreamRecord): void;
  getExecution(operationId: string): ImplementationExecution | undefined;
  listExecutions(decisionId: string): ImplementationExecution[];
  saveExecution(execution: ImplementationExecution): void;
}

export function sameRecord(a: DownstreamRecord, b: DownstreamRecord | undefined): boolean {
  const canonical = (r: DownstreamRecord) => JSON.stringify(r, Object.keys(r).sort());
  return !!b && canonical(a) === canonical(b);
}

export class InMemoryComplianceStore implements ComplianceStore {
  private readonly revisions: DecisionRevision[] = [];
  private readonly records = new Map<string, DownstreamRecord>();
  private readonly executions = new Map<string, ImplementationExecution>();

  listRevisions(decisionId: string): DecisionRevision[] {
    return structuredClone(this.revisions.filter((r) => r.decisionId === decisionId));
  }

  appendRevision(revision: DecisionRevision): void {
    const existing = this.revisions.find((r) => r.revisionId === revision.revisionId);
    if (!existing) {
      this.revisions.push(structuredClone(revision));
    } else if (existing.appealId !== revision.appealId || existing.state !== revision.state) {
      throw new Error(`Revision ${revision.revisionId} already exists with different content.`);
    }
  }

  listRecords(decisionId: string): DownstreamRecord[] {
    return structuredClone([...this.records.values()].filter((r) => r.decisionId === decisionId));
  }

  putRecord(record: DownstreamRecord): void {
    this.records.set(record.recordId, structuredClone(record));
  }

  getExecution(operationId: string): ImplementationExecution | undefined {
    return structuredClone(this.executions.get(operationId));
  }

  listExecutions(decisionId: string): ImplementationExecution[] {
    return structuredClone(
      [...this.executions.values()].filter((e) => e.decisionId === decisionId),
    );
  }

  saveExecution(execution: ImplementationExecution): void {
    this.executions.set(execution.operationId, structuredClone(execution));
  }
}
