import { HistoricalDecisionRecord } from './types';

/**
 * Immutable in-memory store for historical compliance decisions.
 * Lookup by decisionId is O(1).
 */
export class HistoricalDecisionStore {
  private readonly records = new Map<string, HistoricalDecisionRecord>();

  constructor(initialRecords: readonly HistoricalDecisionRecord[]) {
    for (const rec of initialRecords) {
      this.records.set(rec.decisionId, Object.freeze({ ...rec }));
    }
  }

  getById(decisionId: string): HistoricalDecisionRecord | undefined {
    return this.records.get(decisionId);
  }

  listAll(): readonly HistoricalDecisionRecord[] {
    return Array.from(this.records.values());
  }
}
