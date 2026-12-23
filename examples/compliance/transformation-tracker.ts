import type { ProvenanceRegistryState, TransformationExecutionRecord, DatasetVersion } from './dataset-provenance';
import { stableDigest } from './dataset-provenance';

export function recordTransformation(
  state: ProvenanceRegistryState,
  execution: TransformationExecutionRecord,
  outputManifest: { datasetId: string; schemaVersion: string; createdAt: string; recordCount: number },
): ProvenanceRegistryState {
  if (state.executions.some((e) => e.executionId === execution.executionId)) {
    throw new Error(`Duplicate transformation execution: ${execution.executionId}`);
  }
  for (const inputId of execution.inputDatasetIds) {
    if (!state.datasets.some((d) => d.datasetId === inputId)) {
      throw new Error(`Missing input dataset reference: ${inputId}`);
    }
  }
  if (state.datasets.some((d) => d.datasetId === outputManifest.datasetId)) {
    throw new Error(`Output dataset already registered: ${outputManifest.datasetId}`);
  }
  const dataset: DatasetVersion = {
    datasetId: outputManifest.datasetId,
    version: outputManifest.schemaVersion,
    parentDatasetIds: [...execution.inputDatasetIds].sort(),
    createdAt: outputManifest.createdAt,
    manifestDigest: stableDigest(outputManifest),
  };
  return {
    ...state,
    datasets: [...state.datasets, dataset],
    executions: [...state.executions, execution],
    relationships: [
      ...state.relationships,
      ...execution.inputDatasetIds.map((parentDatasetId) => ({ parentDatasetId, childDatasetId: outputManifest.datasetId, executionId: execution.executionId })),
    ],
  };
}
