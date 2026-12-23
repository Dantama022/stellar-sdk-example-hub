import { createHash } from 'crypto';
import { TransactionPolicy } from '../transaction-policy-engine/types';
import { RegisteredPolicy } from './types';

export class PolicyRegistryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PolicyRegistryError';
  }
}

export class DuplicatePolicyVersionError extends PolicyRegistryError {
  constructor(policyId: string, version: string) {
    super(`Policy "${policyId}" version "${version}" is already registered.`);
    this.name = 'DuplicatePolicyVersionError';
  }
}

export class UnknownPolicyError extends PolicyRegistryError {
  constructor(policyId: string, version: string) {
    super(`Policy "${policyId}" version "${version}" is not registered.`);
    this.name = 'UnknownPolicyError';
  }
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => canonicalize(entry));
  }
  if (value !== null && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      result[key] = canonicalize((value as Record<string, unknown>)[key]);
    }
    return result;
  }
  return value;
}

export function canonicalPolicyJson(policy: TransactionPolicy): string {
  return JSON.stringify(canonicalize(policy));
}

export function computePolicyFingerprint(policy: TransactionPolicy): string {
  return createHash('sha256').update(canonicalPolicyJson(policy)).digest('hex');
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

export interface RegisterPolicyInput {
  policyId: string;
  policy: TransactionPolicy;
  author: string;
  source?: string;
}

export interface PolicyRegistryOptions {
  clock?: () => string;
}

export class PolicyRegistry {
  private readonly records = new Map<string, RegisteredPolicy>();
  private readonly clock: () => string;

  constructor(options: PolicyRegistryOptions = {}) {
    this.clock = options.clock ?? (() => new Date().toISOString());
  }

  private key(policyId: string, version: string): string {
    return `${policyId}@${version}`;
  }

  registerPolicy(input: RegisterPolicyInput): RegisteredPolicy {
    if (!input || typeof input.policyId !== 'string' || !input.policyId.trim()) {
      throw new PolicyRegistryError('policyId must be a non-empty string.');
    }
    if (!input.policy || typeof input.policy !== 'object') {
      throw new PolicyRegistryError('policy must be a non-null object.');
    }
    if (typeof input.author !== 'string' || !input.author.trim()) {
      throw new PolicyRegistryError('author must be a non-empty string.');
    }
    const version = (input.policy as Partial<TransactionPolicy>).version;
    if (typeof version !== 'string' || !version.trim()) {
      throw new PolicyRegistryError('policy.version must be a non-empty string.');
    }

    const key = this.key(input.policyId, version);
    if (this.records.has(key)) {
      throw new DuplicatePolicyVersionError(input.policyId, version);
    }

    const clonedPolicy = cloneJson(input.policy);
    const record: RegisteredPolicy = {
      policyId: input.policyId,
      version,
      policy: clonedPolicy,
      author: input.author,
      ...(input.source ? { source: input.source } : {}),
      registeredAt: this.clock(),
      fingerprint: computePolicyFingerprint(clonedPolicy),
    };
    const frozen = deepFreeze(record);
    this.records.set(key, frozen);
    return frozen;
  }

  getPolicy(policyId: string, version: string): RegisteredPolicy {
    const record = this.records.get(this.key(policyId, version));
    if (!record) {
      throw new UnknownPolicyError(policyId, version);
    }
    return record;
  }

  tryGetPolicy(policyId: string, version: string): RegisteredPolicy | null {
    return this.records.get(this.key(policyId, version)) ?? null;
  }

  hasPolicy(policyId: string, version: string): boolean {
    return this.records.has(this.key(policyId, version));
  }

  listVersions(policyId: string): string[] {
    return Array.from(this.records.values())
      .filter((record) => record.policyId === policyId)
      .map((record) => record.version)
      .sort();
  }

  listPolicies(): RegisteredPolicy[] {
    return Array.from(this.records.values()).sort((a, b) =>
      this.key(a.policyId, a.version).localeCompare(this.key(b.policyId, b.version)),
    );
  }
}
