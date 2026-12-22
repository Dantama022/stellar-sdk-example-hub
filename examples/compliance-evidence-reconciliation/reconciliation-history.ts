import { APPLICATION_ONLY_DISCLAIMER, RECONCILIATION_RULE_VERSION } from './evidence-model';
import {
  ConflictRecord,
  ConsistencyFinding,
  EvidenceRecord,
  FreshnessResult,
  MatchResult,
  ReconciliationExecution,
  SourceInventoryEntry,
} from './types';

export class ReconciliationHistory {
  private readonly executions: ReconciliationExecution[] = [];

  constructor(private readonly ruleVersion: string = RECONCILIATION_RULE_VERSION) {}

  recordExecution(input: {
    executionId: string;
    executedAt: string;
    asOf: string;
    sourceInventory: SourceInventoryEntry[];
    evidenceRecords: EvidenceRecord[];
    matches: MatchResult;
    freshness: FreshnessResult;
    findings: ConsistencyFinding[];
    conflicts: ConflictRecord[];
    recommendedActions: string[];
  }): ReconciliationExecution {
    if (this.executions.some((e) => e.executionId === input.executionId)) {
      throw new Error(`Reconciliation execution already exists: ${input.executionId}`);
    }
    const previous = this.executions[this.executions.length - 1];
    const execution: ReconciliationExecution = {
      ...input,
      previousExecutionId: previous?.executionId,
      ruleVersion: this.ruleVersion,
      evidenceRecords: JSON.parse(JSON.stringify(input.evidenceRecords)) as EvidenceRecord[],
      matches: JSON.parse(JSON.stringify(input.matches)) as MatchResult,
      freshness: JSON.parse(JSON.stringify(input.freshness)) as FreshnessResult,
      findings: JSON.parse(JSON.stringify(input.findings)) as ConsistencyFinding[],
      conflicts: JSON.parse(JSON.stringify(input.conflicts)) as ConflictRecord[],
      sourceInventory: JSON.parse(JSON.stringify(input.sourceInventory)) as SourceInventoryEntry[],
      resolvedConflictIds: input.conflicts.filter((c) => c.status === 'resolved').map((c) => c.conflictId),
      unresolvedConflictIds: input.conflicts.filter((c) => c.status === 'open').map((c) => c.conflictId),
      applicationOnlyDisclaimer: APPLICATION_ONLY_DISCLAIMER,
    };
    this.executions.push(execution);
    return JSON.parse(JSON.stringify(execution)) as ReconciliationExecution;
  }

  getExecution(executionId: string): ReconciliationExecution | undefined {
    const found = this.executions.find((e) => e.executionId === executionId);
    return found ? (JSON.parse(JSON.stringify(found)) as ReconciliationExecution) : undefined;
  }

  listExecutions(): ReconciliationExecution[] {
    return JSON.parse(JSON.stringify(this.executions)) as ReconciliationExecution[];
  }

  compareWithPrevious(executionId: string): {
    previousExecutionId?: string;
    newConflictIds: string[];
    resolvedSincePrevious: string[];
    newStaleEvidenceIds: string[];
  } | undefined {
    const index = this.executions.findIndex((e) => e.executionId === executionId);
    if (index < 0) {
      return undefined;
    }
    const current = this.executions[index];
    const previous = index > 0 ? this.executions[index - 1] : undefined;
    const previousOpen = new Set(previous?.unresolvedConflictIds ?? []);
    const previousStale = new Set(previous?.freshness.staleEvidenceIds ?? []);
    return {
      previousExecutionId: previous?.executionId,
      newConflictIds: current.unresolvedConflictIds.filter((id) => !previousOpen.has(id)),
      resolvedSincePrevious: (previous?.unresolvedConflictIds ?? []).filter(
        (id) => !current.unresolvedConflictIds.includes(id),
      ),
      newStaleEvidenceIds: current.freshness.staleEvidenceIds.filter(
        (id) => !previousStale.has(id),
      ),
    };
  }
}
