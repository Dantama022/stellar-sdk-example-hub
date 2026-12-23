/**
 * Deterministic request canonicalization, SHA-256 fingerprinting, and secret
 * redaction helpers (ISSUE-480).
 *
 * Participating fields:
 * - By default, every top-level key in `payload` EXCEPT keys matching the
 *   sensitive-field denylist (`secret`, `secretKey`, `signingKey`, `privateKey`,
 *   `seed`, `mnemonic`, `password`, `authorization`, `apiKey`, `token`, etc.)
 *   plus nested sensitive keys recursively.
 * - Callers may pass `fingerprintedFields` to explicitly allowlist top-level
 *   fields participating in fingerprint calculation.
 */
import { createHash } from 'crypto';
import { RequestFingerprintResult } from './types';

const SENSITIVE_KEY_NAMES = new Set<string>([
  'secret',
  'secretkey',
  'secretseed',
  'signingkey',
  'privatekey',
  'seed',
  'mnemonic',
  'passphrase',
  'password',
  'authorization',
  'apikey',
  'accesstoken',
  'refreshtoken',
  'token',
  'xdrsignature',
]);

const STELLAR_SECRET_VALUE_REGEX = /\bS[A-Z2-7]{55}\b/g;

export function isSensitiveFieldName(fieldName: string): boolean {
  const normalized = fieldName.toLowerCase().replace(/[^a-z0-9]/g, '');
  return SENSITIVE_KEY_NAMES.has(normalized) || normalized.endsWith('secretkey');
}

/** Replaces sensitive fields and Stellar secret-seed strings for safe logging. */
export function redactSensitiveText(text: string): string {
  return text.replace(STELLAR_SECRET_VALUE_REGEX, '[REDACTED_STELLAR_SECRET]');
}

export function redactSensitiveValue(value: unknown): unknown {
  if (typeof value === 'string') {
    return redactSensitiveText(value);
  }
  if (Array.isArray(value)) {
    return value.map(redactSensitiveValue);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      if (isSensitiveFieldName(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = redactSensitiveValue((value as Record<string, unknown>)[key]);
      }
    }
    return out;
  }
  return value;
}

function canonicalizeValue(
  value: unknown,
  excluded: Set<string>,
  path: string,
): unknown {
  if (value === null || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(`Non-finite number at "${path}" cannot be fingerprinted deterministically.`);
    }
    return Object.is(value, -0) ? 0 : value;
  }
  if (typeof value === 'string') {
    return value.trim();
  }
  if (Array.isArray(value)) {
    return value.map((item, idx) =>
      canonicalizeValue(item, excluded, `${path}[${idx}]`),
    );
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      if (record[key] === undefined) continue;
      if (isSensitiveFieldName(key)) {
        excluded.add(path ? `${path}.${key}` : key);
        continue;
      }
      const nextPath = path ? `${path}.${key}` : key;
      sorted[key] = canonicalizeValue(record[key], excluded, nextPath);
    }
    return sorted;
  }
  return String(value);
}

/**
 * Computes a deterministic SHA-256 fingerprint for a logical request.
 * Key insertion order and surrounding string whitespace do not alter the digest.
 */
export function computeRequestFingerprint(
  payload: Record<string, unknown>,
  options: {
    scope?: string;
    workflowId?: string;
    operationId?: string;
    fingerprintedFields?: readonly string[];
  } = {},
): RequestFingerprintResult {
  const excluded = new Set<string>();
  const subset: Record<string, unknown> = {};
  const includedFields: string[] = [];

  const candidateKeys = options.fingerprintedFields
    ? [...new Set(options.fingerprintedFields)].sort()
    : Object.keys(payload).sort();

  for (const key of candidateKeys) {
    if (isSensitiveFieldName(key)) {
      excluded.add(key);
      continue;
    }
    if (payload[key] === undefined) continue;
    subset[key] = canonicalizeValue(payload[key], excluded, key);
    includedFields.push(key);
  }

  const envelope = {
    operationId: options.operationId?.trim() ?? '',
    payload: subset,
    scope: options.scope?.trim() ?? '',
    workflowId: options.workflowId?.trim() ?? '',
  };

  const canonicalJson = JSON.stringify(envelope);
  const fingerprint = createHash('sha256').update(canonicalJson).digest('hex');

  return {
    fingerprint,
    algorithm: 'sha256',
    includedFields,
    excludedSensitiveFields: [...excluded].sort(),
    canonicalPreview: redactSensitiveText(canonicalJson).slice(0, 240),
  };
}   