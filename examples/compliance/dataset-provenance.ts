/**
 * ISSUE-544: Audit dataset lineage and transformation provenance tracker.
 * Application-level. Records provenance; does not prove external authenticity.
 */
import { createHash } from 'crypto';

export interface SourceDatasetManifest {
  datasetId: string;
  schemaVersion: string;
  createdAt: string;
  sourceSystem?: string;
  recordCount: number;
  metadata?: Record<string, string>;
}

export interface DatasetVersion {
  datasetId: string;
  version: string;
  parentDatasetIds: string[];
  createdAt: string;
  manifestDigest: string;
}

export interface RecordReference {
  datasetId: string;
  recordId: string;
  field?: string;
}

export interface TransformationDefinition {
  name: string;
  version: string;
}

export interface TransformationExecutionRecord {
  executionId: string;
  transformation: TransformationDefinition;
  inputDatasetIds: string[];
  outputDatasetId: string;
  executedAt: string;
  configurationDigest: string;
  toolVersion: string;
  status: 'succeeded' | 'failed';
  recordLineage: RecordLineageEntry[];
}

export interface RecordLineageEntry {
  outputRecordId: string;
  inputRecords: RecordReference[];
  operation: 'copied' | 'transformed' | 'filtered' | 'merged' | 'split';
  fieldOrigins?: Array<{ outputField: string; source: RecordReference }>;
  notes?: string;
}

export interface ParentChildRelationship {
  parentDatasetId: string;
  childDatasetId: string;
  executionId: string;
}

export interface ProvenanceVerificationFinding {
  ok: boolean;
  code: string;
  message: string;
  subjectId?: string;
}

export interface ProvenanceRegistryState {
  sources: SourceDatasetManifest[];
  datasets: DatasetVersion[];
  executions: TransformationExecutionRecord[];
  relationships: ParentChildRelationship[];
}

export function stableDigest(value: unknown): string {
  return createHash('sha256').update(stableStringify(value)).digest('hex');
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(obj[k])).join(',') + '}';
}

export function createEmptyRegistry(): ProvenanceRegistryState {
  return { sources: [], datasets: [], executions: [], relationships: [] };
}
