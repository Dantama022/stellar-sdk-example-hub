import { StrKey } from '@stellar/stellar-sdk';
import { PolicyRule, PolicyValidationResult, TransactionPolicy } from './types';

const STELLAR_DECIMAL_REGEX = /^\d+(\.\d{1,7})?$/;
const INTEGER_STRING_REGEX = /^\d+$/;
const ASSET_CANONICAL_REGEX = /^(native|[A-Za-z0-9]{1,12}:G[A-Z2-7]{55})$/;

const VALID_RULE_TYPES = new Set<PolicyRule['type']>([
  'allowed_source_accounts',
  'approved_destinations',
  'allowed_assets',
  'max_payment_amount',
  'permitted_operations',
  'max_fee',
  'required_auth_threshold',
  'network_restriction',
]);

export function isValidAccountId(value: string): boolean {
  return StrKey.isValidEd25519PublicKey(value) || StrKey.isValidMuxedAddress(value);
}

export function isValidAssetCanonical(value: string): boolean {
  if (value === 'native') {
    return true;
  }
  if (!ASSET_CANONICAL_REGEX.test(value)) {
    return false;
  }
  const [, issuer] = value.split(':');
  return StrKey.isValidEd25519PublicKey(issuer);
}

export function isValidDecimalAmount(value: string): boolean {
  return STELLAR_DECIMAL_REGEX.test(value);
}

function validateRule(rule: unknown, index: number, errors: string[]): void {
  const prefix = `rules[${index}]`;
  if (!rule || typeof rule !== 'object') {
    errors.push(`${prefix}: rule must be a non-null object`);
    return;
  }

  const candidate = rule as Partial<PolicyRule>;
  if (!candidate.id || typeof candidate.id !== 'string' || !candidate.id.trim()) {
    errors.push(`${prefix}.id: non-empty string is required`);
  }

  if (!candidate.type || !VALID_RULE_TYPES.has(candidate.type)) {
    errors.push(`${prefix}.type: unsupported rule type "${String(candidate.type)}"`);
    return;
  }

  if (candidate.severity !== undefined && !['enforce', 'warn'].includes(candidate.severity)) {
    errors.push(`${prefix}.severity: must be "enforce" or "warn"`);
  }

  if (
    candidate.onViolation !== undefined &&
    !['deny', 'manual_review'].includes(candidate.onViolation)
  ) {
    errors.push(`${prefix}.onViolation: must be "deny" or "manual_review"`);
  }

  switch (candidate.type) {
    case 'allowed_source_accounts':
    case 'approved_destinations': {
      if (!Array.isArray(candidate.accounts) || candidate.accounts.length === 0) {
        errors.push(`${prefix}.accounts: must be a non-empty array of Stellar account IDs`);
      } else {
        candidate.accounts.forEach((acc, accIdx) => {
          if (typeof acc !== 'string' || !isValidAccountId(acc)) {
            errors.push(`${prefix}.accounts[${accIdx}]: invalid Stellar account ID "${String(acc)}"`);
          }
        });
      }
      break;
    }
    case 'allowed_assets': {
      if (!Array.isArray(candidate.assets) || candidate.assets.length === 0) {
        errors.push(`${prefix}.assets: must be a non-empty array of canonical asset IDs`);
      } else {
        candidate.assets.forEach((asset, assetIdx) => {
          if (typeof asset !== 'string' || !isValidAssetCanonical(asset)) {
            errors.push(
              `${prefix}.assets[${assetIdx}]: invalid canonical asset ID "${String(asset)}" (expected "native" or "CODE:ISSUER")`,
            );
          }
        });
      }
      break;
    }
    case 'max_payment_amount': {
      if (typeof candidate.asset !== 'string' || !isValidAssetCanonical(candidate.asset)) {
        errors.push(`${prefix}.asset: must be "native" or "CODE:ISSUER"`);
      }
      if (typeof candidate.maxAmount !== 'string' || !isValidDecimalAmount(candidate.maxAmount)) {
        errors.push(`${prefix}.maxAmount: must be a non-negative decimal string with up to 7 decimals`);
      }
      if (candidate.destination !== undefined && !isValidAccountId(candidate.destination)) {
        errors.push(`${prefix}.destination: invalid Stellar account ID "${candidate.destination}"`);
      }
      break;
    }
    case 'permitted_operations': {
      if (
        !Array.isArray(candidate.operations) ||
        candidate.operations.length === 0 ||
        candidate.operations.some((op) => typeof op !== 'string' || !op.trim())
      ) {
        errors.push(`${prefix}.operations: must be a non-empty array of operation type names`);
      }
      break;
    }
    case 'max_fee': {
      if (
        typeof candidate.maxFeeStroops !== 'string' ||
        !INTEGER_STRING_REGEX.test(candidate.maxFeeStroops)
      ) {
        errors.push(`${prefix}.maxFeeStroops: must be a non-negative integer string`);
      }
      break;
    }
    case 'required_auth_threshold': {
      if (
        typeof candidate.minSignatures !== 'number' ||
        !Number.isInteger(candidate.minSignatures) ||
        candidate.minSignatures < 0
      ) {
        errors.push(`${prefix}.minSignatures: must be a non-negative integer`);
      }
      break;
    }
    case 'network_restriction': {
      if (
        !Array.isArray(candidate.allowedNetworks) ||
        candidate.allowedNetworks.length === 0 ||
        candidate.allowedNetworks.some((n) => typeof n !== 'string' || !n.trim())
      ) {
        errors.push(`${prefix}.allowedNetworks: must be a non-empty array of network IDs`);
      }
      break;
    }
  }
}

export function validatePolicy(input: unknown): PolicyValidationResult {
  const errors: string[] = [];

  if (!input || typeof input !== 'object') {
    return { valid: false, errors: ['Policy must be a non-null JSON object'] };
  }

  const policy = input as Partial<TransactionPolicy>;

  if (typeof policy.version !== 'string' || !policy.version.trim()) {
    errors.push('version: non-empty string is required');
  }

  if (typeof policy.name !== 'string' || !policy.name.trim()) {
    errors.push('name: non-empty string is required');
  }

  if (!Array.isArray(policy.rules)) {
    errors.push('rules: must be an array');
    return { valid: false, errors };
  }

  const seenIds = new Set<string>();
  policy.rules.forEach((rule, index) => {
    validateRule(rule, index, errors);
    if (rule && typeof rule === 'object' && typeof (rule as PolicyRule).id === 'string') {
      const id = (rule as PolicyRule).id;
      if (seenIds.has(id)) {
        errors.push(`rules[${index}].id: duplicate rule id "${id}"`);
      }
      seenIds.add(id);
    }
  });

  return {
    valid: errors.length === 0,
    errors,
  };
}
