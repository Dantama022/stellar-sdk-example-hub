import { detectSchemaVersion, ensureSupportedVersion } from '../../examples/compliance/schema-version-detector';
import type { VersionedAuditDataset } from '../../examples/compliance/audit-schema-versioning';

const base: VersionedAuditDataset = {
  manifest: { datasetId: 'ds-1', schemaVersion: '1.0.0', createdAt: '2026-01-01T00:00:00Z', recordCounts: { records: 1 }, serializationFormat: 'json' },
  records: [{ decisionId: 'dec-1', outcome: 'approved' }],
};

describe('ISSUE-543 schema version detector', () => {
  test('detects explicit schema version', () => {
    expect(detectSchemaVersion(base)).toEqual({ ok: true, schemaVersion: '1.0.0' });
  });
  test('rejects missing version metadata', () => {
    const bad = { ...base, manifest: { ...base.manifest, schemaVersion: '' } };
    const res = detectSchemaVersion(bad as any);
    expect(res.ok).toBe(false);
    expect(res.missingVersion).toBe(true);
  });
  test('rejects unsupported future versions', () => {
    const res = ensureSupportedVersion('9.0.0', ['1.0.0', '1.1.0', '2.0.0'], '2.0.0');
    expect(res.ok).toBe(false);
    expect(res.unsupportedFutureVersion).toBe(true);
  });
});
