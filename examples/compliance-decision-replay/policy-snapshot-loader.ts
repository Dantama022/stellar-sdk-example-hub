import { computePolicyChecksum } from './replay-model';
import { PolicySnapshot } from './types';

export interface PolicyLoadResult {
  readonly snapshot: PolicySnapshot | null;
  readonly error: string | null;
}

/**
 * Loads immutable historical policy snapshots by (policyId, version) in O(1) time.
 */
export class PolicySnapshotLoader {
  private readonly snapshots = new Map<string, PolicySnapshot>();

  constructor(initialSnapshots: readonly PolicySnapshot[]) {
    for (const snap of initialSnapshots) {
      this.snapshots.set(`${snap.policyId}@${snap.version}`, snap);
    }
  }

  load(policyId: string, version: string): PolicyLoadResult {
    const snap = this.snapshots.get(`${policyId}@${version}`);
    if (!snap) {
      return {
        snapshot: null,
        error: `Policy snapshot ${policyId}@${version} not found.`,
      };
    }

    const { checksum, ...rest } = snap;
    const expected = computePolicyChecksum(rest);
    if (checksum !== expected) {
      return {
        snapshot: null,
        error: `Policy snapshot ${policyId}@${version} failed checksum integrity verification.`,
      };
    }

    return { snapshot: snap, error: null };
  }
}
