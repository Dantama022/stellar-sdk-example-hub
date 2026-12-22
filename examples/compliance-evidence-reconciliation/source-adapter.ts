import { buildSourceInventory } from './evidence-model';
import {
  AdapterContext,
  AdapterResult,
  EvidenceSourceAdapter,
  RawEvidenceRecord,
  SourceInventoryEntry,
  SourceKind,
  SourceSystemId,
} from './types';

export interface CollectionResult {
  results: AdapterResult[];
  rawRecords: Array<{ sourceSystem: SourceSystemId; sourceKind: SourceKind; record: RawEvidenceRecord }>;
  inventory: SourceInventoryEntry[];
  unavailableSources: SourceInventoryEntry[];
}

export function normalizeSourceIdentifier(value: string): SourceSystemId {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.:-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export async function collectFromAdapters(
  adapters: EvidenceSourceAdapter[],
  context: AdapterContext,
): Promise<CollectionResult> {
  const seen = new Set<SourceSystemId>();
  for (const adapter of adapters) {
    const sourceId = normalizeSourceIdentifier(adapter.sourceId);
    if (seen.has(sourceId)) {
      throw new Error(`Duplicate evidence source adapter: ${sourceId}`);
    }
    seen.add(sourceId);
  }

  const results = await Promise.all(
    adapters.map(async (adapter): Promise<AdapterResult> => {
      try {
        const records = await adapter.fetchEvidence(context);
        if (!Array.isArray(records)) {
          throw new Error('Adapter returned a non-array result');
        }
        return {
          sourceId: normalizeSourceIdentifier(adapter.sourceId),
          sourceKind: adapter.sourceKind,
          ok: true,
          records,
          retrievedAt: context.asOf,
        };
      } catch (error) {
        return {
          sourceId: normalizeSourceIdentifier(adapter.sourceId),
          sourceKind: adapter.sourceKind,
          ok: false,
          records: [],
          retrievedAt: context.asOf,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }),
  );

  const rawRecords: CollectionResult['rawRecords'] = [];
  for (const result of results) {
    for (const record of result.records) {
      rawRecords.push({
        sourceSystem: result.sourceId,
        sourceKind: result.sourceKind,
        record,
      });
    }
  }

  const inventory = buildSourceInventory(results);
  return {
    results,
    rawRecords,
    inventory,
    unavailableSources: inventory.filter((entry) => entry.status === 'unavailable'),
  };
}

export class DeterministicArrayAdapter implements EvidenceSourceAdapter {
  constructor(
    public readonly sourceId: SourceSystemId,
    public readonly sourceKind: SourceKind,
    private readonly records: RawEvidenceRecord[],
    private readonly failureMessage?: string,
  ) {}

  async fetchEvidence(_context: AdapterContext): Promise<RawEvidenceRecord[]> {
    if (this.failureMessage) {
      throw new Error(this.failureMessage);
    }
    return this.records.map((record) => JSON.parse(JSON.stringify(record)) as RawEvidenceRecord);
  }
}

export class UnavailableSourceAdapter implements EvidenceSourceAdapter {
  constructor(
    public readonly sourceId: SourceSystemId,
    public readonly sourceKind: SourceKind,
    private readonly reason = 'Source endpoint unavailable (HTTP 503)',
    private readonly lastSuccessfulRetrievalAt?: string,
  ) {}

  async fetchEvidence(_context: AdapterContext): Promise<RawEvidenceRecord[]> {
    throw new Error(this.reason);
  }

  getLastSuccessfulRetrievalAt(): string | undefined {
    return this.lastSuccessfulRetrievalAt;
  }
}
