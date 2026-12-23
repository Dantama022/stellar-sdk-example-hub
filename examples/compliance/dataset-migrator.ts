import type { MigrationExecutionRecord, MigrationPlan, VersionedAuditDataset } from './audit-schema-versioning';
import { cloneDataset } from './audit-schema-versioning';

export interface MigrationResult {
  source: VersionedAuditDataset;
  migrated?: VersionedAuditDataset;
  executed: MigrationExecutionRecord[];
  status: 'succeeded' | 'failed';
  failure?: string;
}

export function migrateDataset(source: VersionedAuditDataset, plan: MigrationPlan, now = () => '1970-01-01T00:00:00.000Z'): MigrationResult {
  const original = cloneDataset(source);
  const executed: MigrationExecutionRecord[] = [];

  if (!plan.canExecute) {
    return { source: original, executed, status: 'failed', failure: 'Migration plan is not executable.' };
  }

  let current = cloneDataset(source);
  for (const step of plan.steps) {
    const record: MigrationExecutionRecord = {
      migrationId: step.id,
      fromVersion: step.fromVersion,
      toVersion: step.toVersion,
      startedAt: now(),
      status: 'planned',
      recordsProcessed: current.records.length,
    };
    try {
      const next = step.transform(cloneDataset(current));
      // validate after
      if (step.validate) {
        const after = step.validate(next);
        if (!after.ok) throw new Error(`post-validation failed: ${after.errors.join('; ')}`);
      }
      // basic integrity: record count must not drop silently
      if (next.records.length !== current.records.length) {
        throw new Error(`record count changed from ${current.records.length} to ${next.records.length}`);
      }
      current = next;
      record.status = 'succeeded';
      record.completedAt = now();
      executed.push(record);
    } catch (err) {
      record.status = 'failed';
      record.error = err instanceof Error ? err.message : String(err);
      record.completedAt = now();
      executed.push(record);
      return {
        source: original,
        executed,
        status: 'failed',
        failure: `Migration ${step.id} failed: ${record.error}`,
      };
    }
  }

  return { source: original, migrated: current, executed, status: 'succeeded' };
}
