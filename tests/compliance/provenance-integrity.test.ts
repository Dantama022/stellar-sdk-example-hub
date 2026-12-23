import { createEmptyRegistry, stableDigest } from '../../examples/compliance/dataset-provenance';
import { registerSourceDataset } from '../../examples/compliance/source-registry';
import { recordTransformation } from '../../examples/compliance/transformation-tracker';
import { verifyProvenanceIntegrity } from '../../examples/compliance/provenance-integrity';
import { generateProvenanceReport } from '../../examples/compliance/provenance-report';

describe('ISSUE-544 provenance integrity/report', () => {
  test('verifies healthy provenance and generates report', () => {
    let state = registerSourceDataset(createEmptyRegistry(), { datasetId: 'src-1', schemaVersion: '1.0.0', createdAt: '2026-01-01T00:00:00Z', recordCount: 1, sourceSystem: 'manual' });
    state = recordTransformation(state, { executionId: 'tx-1', transformation: { name: 'normalize', version: '1' }, inputDatasetIds: ['src-1'], outputDatasetId: 'ds-2', executedAt: '2026-01-02T00:00:00Z', configurationDigest: stableDigest({ a: 1 }), toolVersion: 't', status: 'succeeded', recordLineage: [{ outputRecordId: 'r1', inputRecords: [{ datasetId: 'src-1', recordId: 'r1' }], operation: 'copied' }] }, { datasetId: 'ds-2', schemaVersion: '1.0.0', createdAt: '2026-01-02T00:00:00Z', recordCount: 1 });
    const findings = verifyProvenanceIntegrity(state);
    expect(findings.some((f) => f.code === 'OK')).toBe(true);
    const report = generateProvenanceReport(state, 'ds-2', '2026-01-03T00:00:00Z');
    expect(report.upstreamDependencies).toEqual(['src-1']);
    expect(report.reproductionLimitations.length).toBeGreaterThan(0);
  });

  test('detects broken references and missing config digest', () => {
    let state = registerSourceDataset(createEmptyRegistry(), { datasetId: 'src-1', schemaVersion: '1.0.0', createdAt: '2026-01-01T00:00:00Z', recordCount: 1, sourceSystem: 'manual' });
    state = recordTransformation(state, { executionId: 'tx-1', transformation: { name: 'normalize', version: '1' }, inputDatasetIds: ['src-1'], outputDatasetId: 'ds-2', executedAt: '2026-01-02T00:00:00Z', configurationDigest: '', toolVersion: 't', status: 'succeeded', recordLineage: [] }, { datasetId: 'ds-2', schemaVersion: '1.0.0', createdAt: '2026-01-02T00:00:00Z', recordCount: 1 });
    // inject broken relationship
    state.relationships.push({ parentDatasetId: 'missing', childDatasetId: 'ds-2', executionId: 'ghost' } as any);
    const findings = verifyProvenanceIntegrity(state);
    expect(findings.some((f) => f.code === 'MISSING_CONFIG_DIGEST')).toBe(true);
    expect(findings.some((f) => f.code === 'BROKEN_RELATIONSHIP')).toBe(true);
  });
});
