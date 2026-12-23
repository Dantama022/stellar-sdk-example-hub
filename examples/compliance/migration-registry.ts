import type { MigrationDefinition, VersionedAuditDataset } from './audit-schema-versioning';

export class MigrationRegistry {
  private migrations: MigrationDefinition[] = [];

  register(migration: MigrationDefinition): void {
    this.migrations.push(migration);
  }

  list(): MigrationDefinition[] {
    return [...this.migrations].sort((a, b) => (a.fromVersion + a.toVersion + a.id).localeCompare(b.fromVersion + b.toVersion + b.id));
  }

  get(fromVersion: string, toVersion: string): MigrationDefinition[] {
    return this.migrations.filter((m) => m.fromVersion === fromVersion && m.toVersion === toVersion);
  }

  findConflicts(): string[] {
    const seen = new Map<string, number>();
    for (const m of this.migrations) {
      const key = `${m.fromVersion}->${m.toVersion}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    return [...seen.entries()].filter(([, n]) => n > 1).map(([k]) => `Conflicting migration definitions for ${k}`);
  }
}

export function createDefaultRegistry(): MigrationRegistry {
  const reg = new MigrationRegistry();
  reg.register({
    id: 'migrate-1.0.0-to-1.1.0',
    fromVersion: '1.0.0',
    toVersion: '1.1.0',
    description: 'Add schemaVersion metadata to records and normalize outcome field.',
    reversible: true,
    transform: (dataset) => {
      const next = JSON.parse(JSON.stringify(dataset)) as VersionedAuditDataset;
      next.manifest.schemaVersion = '1.1.0';
      next.records = next.records.map((r) => ({ ...r, outcome: (r.outcome as string) ?? 'unknown', schemaVersion: '1.1.0' }));
      next.manifest.recordCounts = { ...(next.manifest.recordCounts ?? {}), records: next.records.length };
      return next;
    },
    validate: (dataset) => {
      const errors = dataset.records.filter((r) => !r['schemaVersion']).map((_, i) => `record ${i} missing schemaVersion`);
      return { ok: errors.length === 0, errors };
    },
  });
  reg.register({
    id: 'migrate-1.1.0-to-2.0.0',
    fromVersion: '1.1.0',
    toVersion: '2.0.0',
    description: 'Wrap transaction reference into transactionRef object and add lifecycle array.',
    reversible: false,
    transform: (dataset) => {
      const next = JSON.parse(JSON.stringify(dataset)) as VersionedAuditDataset;
      next.manifest.schemaVersion = '2.0.0';
      next.records = next.records.map((r) => {
        const txHash = r['transactionHash'] as string | undefined;
        const { transactionHash: _omit, ...rest } = r as Record<string, unknown>;
        return {
          ...rest,
          schemaVersion: '2.0.0',
          transactionRef: txHash ? { network: (r['network'] as string) ?? 'unknown', transactionHash: txHash } : r['transactionRef'] ?? null,
          lifecycle: Array.isArray(r['lifecycle']) ? r['lifecycle'] : [],
        };
      });
      next.manifest.recordCounts = { ...(next.manifest.recordCounts ?? {}), records: next.records.length };
      return next;
    },
    validate: (dataset) => {
      const errors = dataset.records.filter((r) => !Array.isArray(r['lifecycle'])).map((_, i) => `record ${i} missing lifecycle`);
      return { ok: errors.length === 0, errors };
    },
  });
  return reg;
}
