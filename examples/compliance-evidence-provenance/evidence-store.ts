import { computeEvidenceDigest } from './evidence-fingerprint';
import { EvidenceRecord } from './types';

/**
 * In-memory evidence store supporting versioning and O(1) lookup by evidenceId.
 */
export class EvidenceStore {
  private readonly records = new Map<string, EvidenceRecord>();
  private readonly byDecision = new Map<string, string[]>();

  save(record: EvidenceRecord): void {
    this.records.set(record.evidenceId, record);
    const list = this.byDecision.get(record.associatedDecisionId) ?? [];
    if (!list.includes(record.evidenceId)) {
      list.push(record.evidenceId);
      this.byDecision.set(record.associatedDecisionId, list);
    }
  }

  get(evidenceId: string): EvidenceRecord | undefined {
    return this.records.get(evidenceId);
  }

  getForDecision(decisionId: string): readonly EvidenceRecord[] {
    const ids = this.byDecision.get(decisionId) ?? [];
    return ids
      .map((id) => this.records.get(id))
      .filter((r): r is EvidenceRecord => r !== undefined);
  }

  /**
   * Simulates tampering in tests/demos by mutating payload without updating digest.
   */
  simulateTamper(evidenceId: string, mutatedPayload: Record<string, unknown>): void {
    const existing = this.records.get(evidenceId);
    if (!existing) return;
    this.records.set(evidenceId, {
      ...existing,
      payload: mutatedPayload,
    });
  }
}

export function createEvidenceRecord(
  params: Omit<EvidenceRecord, 'contentDigest' | 'digestAlgorithm'>
): EvidenceRecord {
  return {
    ...params,
    digestAlgorithm: 'SHA-256',
    contentDigest: computeEvidenceDigest(params.payload, 'SHA-256'),
  };
}
