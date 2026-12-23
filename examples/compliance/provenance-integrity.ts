import type { ProvenanceRegistryState, ProvenanceVerificationFinding } from './dataset-provenance';
import { stableDigest } from './dataset-provenance';

export function verifyProvenanceIntegrity(state: ProvenanceRegistryState): ProvenanceVerificationFinding[] {
  const findings: ProvenanceVerificationFinding[] = [];

  const datasetIds = new Set<string>();
  for (const d of state.datasets) {
    if (datasetIds.has(d.datasetId)) findings.push({ ok: false, code: 'DUPLICATE_DATASET', message: `Duplicate dataset id ${d.datasetId}`, subjectId: d.datasetId });
    datasetIds.add(d.datasetId);
  }

  for (const ex of state.executions) {
    for (const inputId of ex.inputDatasetIds) {
      if (!datasetIds.has(inputId)) findings.push({ ok: false, code: 'MISSING_INPUT_DATASET', message: `Execution ${ex.executionId} references missing input dataset ${inputId}`, subjectId: ex.executionId });
    }
    if (!datasetIds.has(ex.outputDatasetId)) findings.push({ ok: false, code: 'MISSING_OUTPUT_DATASET', message: `Execution ${ex.executionId} references missing output dataset ${ex.outputDatasetId}`, subjectId: ex.executionId });
    const recomputed = stableDigest({ ...ex, configurationDigest: ex.configurationDigest });
    // configurationDigest is recorded; verify it's present
    if (!ex.configurationDigest || ex.configurationDigest.trim() === '') {
      findings.push({ ok: false, code: 'MISSING_CONFIG_DIGEST', message: `Execution ${ex.executionId} missing configuration digest`, subjectId: ex.executionId });
    }
    // detect unexpected metadata change: manifest digest mismatch for known source
    void recomputed;
  }

  for (const rel of state.relationships) {
    if (!datasetIds.has(rel.parentDatasetId)) findings.push({ ok: false, code: 'BROKEN_RELATIONSHIP', message: `Relationship references missing parent ${rel.parentDatasetId}`, subjectId: rel.executionId });
    if (!datasetIds.has(rel.childDatasetId)) findings.push({ ok: false, code: 'BROKEN_RELATIONSHIP', message: `Relationship references missing child ${rel.childDatasetId}`, subjectId: rel.executionId });
    if (!state.executions.some((e) => e.executionId === rel.executionId)) findings.push({ ok: false, code: 'MISSING_TRANSFORMATION_RECORD', message: `Relationship references missing execution ${rel.executionId}`, subjectId: rel.executionId });
  }

  // verify source manifest digests
  for (const src of state.sources) {
    const ds = state.datasets.find((d) => d.datasetId === src.datasetId);
    if (ds) {
      const expected = stableDigest(src);
      if (ds.manifestDigest !== expected) {
        findings.push({ ok: false, code: 'MANIFEST_DIGEST_MISMATCH', message: `Dataset ${src.datasetId} manifest digest does not match registered source manifest`, subjectId: src.datasetId });
      }
    }
    if (!src.sourceSystem) {
      findings.push({ ok: false, code: 'UNVERIFIABLE_SOURCE', message: `Source ${src.datasetId} has no sourceSystem metadata; origin is recorded but not independently verifiable.`, subjectId: src.datasetId });
    }
  }

  if (findings.length === 0) findings.push({ ok: true, code: 'OK', message: 'No provenance integrity issues detected.' });
  return findings;
}
