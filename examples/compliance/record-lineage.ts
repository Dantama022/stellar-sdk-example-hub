import type { ProvenanceRegistryState, RecordLineageEntry, RecordReference } from './dataset-provenance';

export interface RecordLineageResult {
  datasetId: string;
  recordId: string;
  found: boolean;
  upstream: RecordReference[];
  operations: string[];
  incomplete: boolean;
  notes: string[];
}

export function traceRecordLineage(state: ProvenanceRegistryState, datasetId: string, recordId: string): RecordLineageResult {
  const notes: string[] = [];
  const upstream: RecordReference[] = [];
  const operations: string[] = [];
  let found = false;

  // find execution producing this dataset
  const execution = state.executions.find((e) => e.outputDatasetId === datasetId);
  if (!execution) {
    notes.push('No transformation execution recorded for dataset; record may be an original source or lineage is missing.');
    return { datasetId, recordId, found: false, upstream, operations, incomplete: true, notes };
  }
  const entry = execution.recordLineage.find((l) => l.outputRecordId === recordId);
  if (!entry) {
    notes.push('No record-level lineage entry found for output record.');
    return { datasetId, recordId, found: false, upstream, operations, incomplete: true, notes };
  }
  found = true;
  operations.push(entry.operation);
  for (const input of entry.inputRecords) {
    upstream.push(input);
    // recursively trace upstream
    const parent = traceRecordLineage(state, input.datasetId, input.recordId);
    for (const u of parent.upstream) upstream.push(u);
    notes.push(...parent.notes.map((n) => `[${input.datasetId}:${input.recordId}] ${n}`));
  }
  if (entry.operation === 'filtered') notes.push('Record was marked filtered/excluded from downstream output.');
  const incomplete = notes.some((n) => n.toLowerCase().includes('missing') || n.toLowerCase().includes('incomplete'));
  return { datasetId, recordId, found, upstream: dedupeRefs(upstream), operations, incomplete, notes };
}

export function listRecordLineage(state: ProvenanceRegistryState, datasetId: string): RecordLineageEntry[] {
  const execution = state.executions.find((e) => e.outputDatasetId === datasetId);
  return execution?.recordLineage ?? [];
}

function dedupeRefs(refs: RecordReference[]): RecordReference[] {
  const seen = new Set<string>();
  const out: RecordReference[] = [];
  for (const r of refs) {
    const k = `${r.datasetId}|${r.recordId}|${r.field ?? ''}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
  }
  return out;
}
