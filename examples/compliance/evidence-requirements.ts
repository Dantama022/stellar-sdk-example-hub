export type EvidenceType =
  | 'transaction_record'
  | 'account_snapshot'
  | 'signer_configuration'
  | 'policy_decision'
  | 'approval_record'
  | 'audit_log'
  | 'external_attestation'
  | 'other';

export interface EvidenceRequirement {
  requirementId: string;
  findingId: string;
  description: string;
  requiredEvidenceTypes: EvidenceType[];
  optionalEvidenceTypes?: EvidenceType[];
  minEvidenceCount: number;
  freshnessWindowDays?: number;
  required: boolean;
}

export interface EvidenceRecord {
  evidenceId: string;
  evidenceType: EvidenceType;
  sourceReference: string;
  collectedAt: string;
  associatedTransactionHash?: string;
  associatedAccountId?: string;
  network?: string;
  verificationStatus: 'verified' | 'unverified' | 'invalid' | 'stale' | 'pending';
  metadata?: Record<string, unknown>;
}

export interface EvidenceRequirementConfig {
  requirements: EvidenceRequirement[];
}

export function validateRequirementConfig(config: EvidenceRequirementConfig): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const req of config.requirements) {
    if (!req.requirementId) errors.push('Requirement missing requirementId.');
    if (seen.has(req.requirementId)) errors.push(`Duplicate requirementId: ${req.requirementId}`);
    seen.add(req.requirementId);
    if (!req.findingId) errors.push(`Requirement ${req.requirementId} missing findingId.`);
    if (req.minEvidenceCount < 0) errors.push(`Requirement ${req.requirementId} has negative minEvidenceCount.`);
    if (req.required && req.minEvidenceCount === 0 && req.requiredEvidenceTypes.length > 0) {
      errors.push(`Requirement ${req.requirementId} is required but minEvidenceCount is 0.`);
    }
    if (req.freshnessWindowDays !== undefined && req.freshnessWindowDays <= 0) {
      errors.push(`Requirement ${req.requirementId} has invalid freshnessWindowDays.`);
    }
    const optional = new Set(req.optionalEvidenceTypes || []);
    for (const t of req.requiredEvidenceTypes) {
      if (optional.has(t)) errors.push(`Requirement ${req.requirementId} marks ${t} as both required and optional.`);
    }
  }
  return errors;
}
