import {
  DeletionEligibilityRequirements,
  EvidenceCategory,
  RetentionDurationUnit,
  RetentionPolicy,
} from './types';

export const APPLICATION_ONLY_DISCLAIMER =
  'Retention schedules, legal holds, and deletion authorizations are application-level compliance ' +
  'controls. They are not Stellar ledger features and do not alter on-chain ledger data.';

export class RetentionPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RetentionPolicyError';
  }
}

export const DEFAULT_DELETION_REQUIREMENTS: DeletionEligibilityRequirements = {
  requiresExpiration: true,
  requiresNoActiveLegalHold: true,
  requiresAuthorization: true,
  authorizedRoles: ['compliance_officer', 'records_manager'],
};

export const DEFAULT_RETENTION_POLICIES: RetentionPolicy[] = [
  {
    policyId: 'pol-tx-records-v1',
    policyName: 'Transaction evidence seven-year retention',
    description: 'Retain transaction and operation evidence for seven years from record creation.',
    evidenceCategory: 'transaction_record',
    retentionDuration: 7,
    retentionDurationUnit: 'years',
    policyEffectiveDate: '2025-01-01T00:00:00.000Z',
    policyVersion: '1.0.0',
    policyStatus: 'active',
    deletionEligibilityRequirements: { ...DEFAULT_DELETION_REQUIREMENTS },
  },
  {
    policyId: 'pol-operation-results-v1',
    policyName: 'Operation result evidence five-year retention',
    description: 'Retain operation result evidence for five years.',
    evidenceCategory: 'transaction_operation_result',
    retentionDuration: 5,
    retentionDurationUnit: 'years',
    policyEffectiveDate: '2025-01-01T00:00:00.000Z',
    policyVersion: '1.0.0',
    policyStatus: 'active',
    deletionEligibilityRequirements: { ...DEFAULT_DELETION_REQUIREMENTS },
  },
  {
    policyId: 'pol-account-snapshots-v1',
    policyName: 'Account snapshot three-year retention',
    description: 'Retain application account snapshots for three years.',
    evidenceCategory: 'account_balance',
    retentionDuration: 3,
    retentionDurationUnit: 'years',
    policyEffectiveDate: '2025-01-01T00:00:00.000Z',
    policyVersion: '1.0.0',
    policyStatus: 'active',
    deletionEligibilityRequirements: { ...DEFAULT_DELETION_REQUIREMENTS },
  },
  {
    policyId: 'pol-compliance-evaluations-v2',
    policyName: 'Compliance evaluation retention (updated)',
    description: 'Retain compliance evaluation records for four years after policy version 2.',
    evidenceCategory: 'compliance_evaluation_record',
    retentionDuration: 4,
    retentionDurationUnit: 'years',
    policyEffectiveDate: '2026-06-01T00:00:00.000Z',
    policyVersion: '2.0.0',
    policyStatus: 'active',
    deletionEligibilityRequirements: { ...DEFAULT_DELETION_REQUIREMENTS },
  },
];

export function validateRetentionPolicy(policy: RetentionPolicy): void {
  if (!policy.policyId || !policy.policyName || !policy.description) {
    throw new RetentionPolicyError('Retention policy requires policyId, policyName, and description');
  }
  if (!policy.policyVersion || !Number.isFinite(Date.parse(policy.policyEffectiveDate))) {
    throw new RetentionPolicyError(`Policy ${policy.policyId} requires version and effective date`);
  }
  if (!Number.isInteger(policy.retentionDuration) || policy.retentionDuration <= 0) {
    throw new RetentionPolicyError(`Policy ${policy.policyId} requires a positive integer duration`);
  }
  const units: RetentionDurationUnit[] = ['hours', 'days', 'months', 'years'];
  if (!units.includes(policy.retentionDurationUnit)) {
    throw new RetentionPolicyError(`Policy ${policy.policyId} has an invalid duration unit`);
  }
  const statuses: RetentionPolicy['policyStatus'][] = ['draft', 'active', 'superseded'];
  if (!statuses.includes(policy.policyStatus)) {
    throw new RetentionPolicyError(`Policy ${policy.policyId} has an invalid status`);
  }
  const req = policy.deletionEligibilityRequirements;
  if (!req || !Array.isArray(req.authorizedRoles)) {
    throw new RetentionPolicyError(`Policy ${policy.policyId} requires deletion eligibility rules`);
  }
}

export class RetentionPolicyRegistry {
  private readonly policies: RetentionPolicy[];

  constructor(policies: RetentionPolicy[] = DEFAULT_RETENTION_POLICIES) {
    this.policies = [];
    for (const policy of policies) {
      this.addPolicy(policy);
    }
  }

  addPolicy(policy: RetentionPolicy): RetentionPolicy {
    validateRetentionPolicy(policy);
    if (this.policies.some((p) => p.policyId === policy.policyId)) {
      throw new RetentionPolicyError(`Policy already exists: ${policy.policyId}`);
    }
    const copy: RetentionPolicy = {
      ...policy,
      deletionEligibilityRequirements: {
        ...policy.deletionEligibilityRequirements,
        authorizedRoles: [...policy.deletionEligibilityRequirements.authorizedRoles],
      },
    };
    this.policies.push(copy);
    return JSON.parse(JSON.stringify(copy)) as RetentionPolicy;
  }

  supersedePolicy(policyId: string, replacement: RetentionPolicy): RetentionPolicy {
    const existing = this.policies.find((p) => p.policyId === policyId);
    if (!existing) {
      throw new RetentionPolicyError(`Unknown policy: ${policyId}`);
    }
    if (existing.policyStatus !== 'active') {
      throw new RetentionPolicyError(`Only active policies can be superseded: ${policyId}`);
    }
    const added = this.addPolicy(replacement);
    existing.policyStatus = 'superseded';
    return added;
  }

  getActivePolicy(category: EvidenceCategory): RetentionPolicy | undefined {
    return this.policies.find((p) => p.evidenceCategory === category && p.policyStatus === 'active');
  }

  getPolicy(policyId: string): RetentionPolicy | undefined {
    const found = this.policies.find((p) => p.policyId === policyId);
    return found ? (JSON.parse(JSON.stringify(found)) as RetentionPolicy) : undefined;
  }

  listPolicies(): RetentionPolicy[] {
    return JSON.parse(JSON.stringify(this.policies)) as RetentionPolicy[];
  }
}
