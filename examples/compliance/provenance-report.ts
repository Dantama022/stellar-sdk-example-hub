import type { ProvenanceRegistryState } from './dataset-provenance';
import { traceRecordLineage } from './record-lineage';
import { traverseUpstream, traverseDownstream } from './lineage-graph';
import { verifyProvenanceIntegrity } from './provenance-integrity';

export interface ProvenanceReport {
  generatedAt: string;
  datasetId: string;
  schemaVersion?: string;
  sourceReferences: string[];
  transformationHistory: string[];
  inputOutputRelationships: Array<{ executionId: string; inputs: string[]; output: string }>;
  recordLineageSummaries: Array<{ recordId: string; found: boolean; upstreamCount: number; incomplete: boolean }>;
  upstreamDependencies: string[];
  downstreamConsumers: string[];
  integrityFindings: Array<{ ok: boolean; code: string; message: string; subjectId?: string }>;
  missingProvenance: string[];
  reproductionLimitations: string[];
}

export function generateProvenanceReport(state: ProvenanceRegistryState, datasetId: string, now = '1970-01-01T00:00:00.000Z'): ProvenanceReport {
  const dataset = state.datasets.find((d) => d.datasetId === datasetId);
  const source = state.sources.find((s) => s.datasetId === datasetId);
  const executions = state.executions.filter((e) => e.outputDatasetId === datasetId || e.inputDatasetIds.includes(datasetId));
  const integrityFindings = verifyProvenanceIntegrity(state);
  const missingProvenance: string[] = [];
  if (!dataset) missingProvenance.push(`Dataset ${datasetId} is not registered.`);
  if (!source && !state.executions.some((e) => e.outputDatasetId === datasetId)) missingProvenance.push(`Dataset ${datasetId} has no source registration or producing transformation.`);

  const producing = state.executions.find((e) => e.outputDatasetId === datasetId);
  const recordLineageSummaries = (producing?.recordLineage ?? []).map((entry) => {
    const trace = traceRecordLineage(state, datasetId, entry.outputRecordId);
    return { recordId: entry.outputRecordId, found: trace.found, upstreamCount: trace.upstream.length, incomplete: trace.incomplete };
  });

  return {
    generatedAt: now,
    datasetId,
    schemaVersion: dataset?.version,
    sourceReferences: source ? [source.sourceSystem ?? source.datasetId] : state.sources.map((s) => s.datasetId),
    transformationHistory: executions.map((e) => `${e.executionId}:${e.transformation.name}@${e.transformation.version}:${e.status}`),
    inputOutputRelationships: executions.map((e) => ({ executionId: e.executionId, inputs: e.inputDatasetIds, output: e.outputDatasetId })),
    recordLineageSummaries,
    upstreamDependencies: traverseUpstream(state, datasetId, 20),
    downstreamConsumers: traverseDownstream(state, datasetId, 20),
    integrityFindings,
    missingProvenance,
    reproductionLimitations: [
      'Provenance is recorded metadata and does not independently prove external source authenticity.',
      'Digests detect recorded metadata changes but do not provide tamper-proof storage.',
      'Reproduction requires access to the original source datasets and recorded transformation configurations.',
    ],
  };
}

export function renderProvenanceReportText(report: ProvenanceReport): string {
  return [
    '# Dataset Provenance Report',
    `Generated: ${report.generatedAt}`,
    `Dataset: ${report.datasetId} (schema ${report.schemaVersion ?? 'unknown'})`,
    `Upstream: ${report.upstreamDependencies.join(', ') || '(none)'}`,
    `Downstream: ${report.downstreamConsumers.join(', ') || '(none)'}`,
    `Integrity findings: ${report.integrityFindings.length}`,
    `Missing provenance: ${report.missingProvenance.join('; ') || 'none'}`,
  ].join('\n');
}
