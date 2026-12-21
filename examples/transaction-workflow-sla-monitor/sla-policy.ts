import { validatePolicy } from './policy-validator';
import { SlaPolicy } from './types';

export class PolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PolicyError';
  }
}

/** Example policies. Thresholds are illustrative, not production recommendations. */
export const EXAMPLE_POLICIES: SlaPolicy[] = [
  {
    policyId: 'payment-default',
    version: 1,
    workflowType: 'payment',
    enabled: true,
    measure: 'wall_clock',
    stages: {
      preparation: { maxDurationMs: 5_000 },
      approval: { maxDurationMs: 4 * 3600_000, warnAtRatio: 0.75 },
      submission: { maxDurationMs: 10_000 },
      confirmation: { maxDurationMs: 60_000, warnAtRatio: 0.5 },
    },
  },
  {
    policyId: 'contract-call-default',
    version: 1,
    workflowType: 'contract_call',
    enabled: true,
    measure: 'wall_clock',
    stages: {
      simulation: { maxDurationMs: 15_000 },
      submission: { maxDurationMs: 20_000 },
      confirmation: { maxDurationMs: 90_000 },
    },
  },
];

/**
 * Immutable, versioned policy store. A (policyId, version) pair can be registered
 * once; changing a policy means registering version + 1, so historical
 * evaluations that cite a version always refer to the exact rules used.
 */
export class PolicyRegistry {
  private readonly policies = new Map<string, SlaPolicy>();

  register(policy: SlaPolicy): void {
    const problems = validatePolicy(policy);
    if (problems.length) throw new PolicyError(`Invalid policy: ${problems.join('; ')}`);
    const key = `${policy.policyId}@${policy.version}`;
    if (this.policies.has(key))
      throw new PolicyError(
        `${key} is already registered; policies are immutable, register a new version`,
      );
    this.policies.set(key, structuredClone(policy));
  }

  get(policyId: string, version: number): SlaPolicy | undefined {
    const p = this.policies.get(`${policyId}@${version}`);
    return p && structuredClone(p);
  }

  /** Highest-version enabled policy for the workflow type. */
  latestActive(workflowType: string): SlaPolicy | undefined {
    let best: SlaPolicy | undefined;
    for (const p of this.policies.values()) {
      if (p.workflowType === workflowType && p.enabled && (!best || p.version > best.version))
        best = p;
    }
    return best && structuredClone(best);
  }
}
