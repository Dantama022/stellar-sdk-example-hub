import { EvidenceCategory, EvidenceQualityInput, QualityDimension } from './types';

export const QUALITY_RULE_VERSION = '1.0.0';

export const APPLICATION_ONLY_DISCLAIMER =
  'Evidence quality scores are application-level reliability assessments. ' +
  'They do not establish Stellar ledger authenticity and must not be treated as on-chain attestations.';

export const QUALITY_DIMENSIONS: readonly QualityDimension[] = [
  'completeness',
  'freshness',
  'source_provenance',
  'integrity',
  'consistency',
  'relevance',
  'traceability',
];

export const REQUIRED_METADATA_BY_CATEGORY: Record<EvidenceCategory, string[]> = {
  account_balance: ['account', 'asset', 'balance', 'ledger'],
  account_configuration: ['account', 'thresholds', 'signers', 'ledger'],
  transaction_record: ['hash', 'ledger', 'successful', 'fee_charged'],
  transaction_operation_result: ['transaction_hash', 'operation_results', 'successful'],
  asset_metadata: ['asset', 'issuer', 'precision'],
  trustline_authorization: ['account', 'asset', 'authorized', 'ledger'],
  soroban_contract_state: ['contract_id', 'ledger', 'key', 'value'],
  contract_invocation_result: ['transaction_hash', 'contract_id', 'status'],
  compliance_evaluation_record: ['policy_id', 'decision', 'evaluated_by'],
};

export class QualityModelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QualityModelError';
  }
}

export function validateEvidenceQualityInput(input: EvidenceQualityInput): void {
  if (!input.evidenceId || typeof input.evidenceId !== 'string') {
    throw new QualityModelError('Evidence quality input requires evidenceId');
  }
  if (!input.source || typeof input.source !== 'string') {
    throw new QualityModelError(`Evidence ${input.evidenceId} requires source`);
  }
  for (const field of ['createdAt', 'observedAt', 'retrievedAt'] as const) {
    const value: unknown = input[field];
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) {
      throw new QualityModelError(`Evidence ${input.evidenceId} has invalid ${field}`);
    }
  }
  if (!Array.isArray(input.requiredMetadataFields)) {
    throw new QualityModelError(`Evidence ${input.evidenceId} requires requiredMetadataFields array`);
  }
  if (!input.metadata || typeof input.metadata !== 'object' || Array.isArray(input.metadata)) {
    throw new QualityModelError(`Evidence ${input.evidenceId} requires an object metadata payload`);
  }
  if (!input.integrity || typeof input.integrity.result !== 'string') {
    throw new QualityModelError(`Evidence ${input.evidenceId} requires integrity verification result`);
  }
}

export function recommendedRequiredFields(category: EvidenceCategory): string[] {
  return [...REQUIRED_METADATA_BY_CATEGORY[category]];
}

export function isEvidenceCategory(value: string): value is EvidenceCategory {
  return Object.prototype.hasOwnProperty.call(REQUIRED_METADATA_BY_CATEGORY, value);
}
