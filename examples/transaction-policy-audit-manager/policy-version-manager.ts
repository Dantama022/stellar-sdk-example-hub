import { loadPolicyFromObject } from '../transaction-policy-engine/policy-loader';
import { TransactionPolicy } from '../transaction-policy-engine/types';
import { computePolicyHash } from './integrity-verifier';
import { PolicyStoreAdapter } from './policy-store';
import { PolicyVersionRecord } from './types';

export interface RegisterVersionOptions {
  versionId?: string;
  description?: string;
  createdAt?: string;
  setActive?: boolean;
}

export class PolicyVersionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PolicyVersionError';
  }
}

export class PolicyVersionManager {
  constructor(private readonly store: PolicyStoreAdapter) {}

  registerVersion(policyInput: unknown, options: RegisterVersionOptions = {}): PolicyVersionRecord {
    const policy = loadPolicyFromObject(policyInput);
    const versionId = (options.versionId ?? policy.version).trim();
    if (!versionId) {
      throw new PolicyVersionError('A non-empty versionId is required.');
    }

    const state = this.store.load();
    if (state.versions[versionId]) {
      throw new PolicyVersionError(
        `Policy version "${versionId}" already exists and cannot be overwritten.`,
      );
    }

    const record: PolicyVersionRecord = {
      versionId,
      policy: JSON.parse(JSON.stringify(policy)) as TransactionPolicy,
      contentHash: computePolicyHash(policy),
      createdAt: options.createdAt ?? new Date().toISOString(),
      ...(options.description ? { description: options.description } : {}),
    };

    state.versions[versionId] = record;
    if (options.setActive || state.activeVersionId === null) {
      state.activeVersionId = versionId;
    }

    this.store.save(state);
    return record;
  }

  getVersion(versionId: string): PolicyVersionRecord | null {
    const state = this.store.load();
    return state.versions[versionId] ?? null;
  }

  getActiveVersion(): PolicyVersionRecord | null {
    const state = this.store.load();
    if (!state.activeVersionId) {
      return null;
    }
    return state.versions[state.activeVersionId] ?? null;
  }

  listVersions(): PolicyVersionRecord[] {
    const state = this.store.load();
    return Object.values(state.versions).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
}
