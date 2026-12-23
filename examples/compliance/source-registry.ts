import type { ProvenanceRegistryState, SourceDatasetManifest, DatasetVersion } from './dataset-provenance';
import { stableDigest } from './dataset-provenance';

export function registerSourceDataset(
  state: ProvenanceRegistryState,
  manifest: SourceDatasetManifest,
): ProvenanceRegistryState {
  if (state.sources.some((s) => s.datasetId === manifest.datasetId)) {
    throw new Error(`Duplicate source dataset registration: ${manifest.datasetId}`);
  }
  const dataset: DatasetVersion = {
    datasetId: manifest.datasetId,
    version: manifest.schemaVersion,
    parentDatasetIds: [],
    createdAt: manifest.createdAt,
    manifestDigest: stableDigest(manifest),
  };
  return {
    ...state,
    sources: [...state.sources, manifest],
    datasets: [...state.datasets, dataset],
  };
}

export function getDataset(state: ProvenanceRegistryState, datasetId: string): DatasetVersion | undefined {
  return state.datasets.find((d) => d.datasetId === datasetId);
}
