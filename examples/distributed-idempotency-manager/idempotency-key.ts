/**
 * Stable idempotency key generation and validation (ISSUE-480).
 *
 * Keys are bound to scope + workflowId + operationId (+ optional qualifier)
 * to prevent accidental reuse across unrelated operations, and reject inputs
 * resembling secrets, signing seeds, or credentials.
 */
import { createHash } from 'crypto';
import {
  IdempotencyKeyInput,
  IdempotencyKeyValidationResult,
  IdempotencyScope,
} from './types';

export const MIN_IDEMPOTENCY_KEY_LENGTH = 8;
export const MAX_IDEMPOTENCY_KEY_LENGTH = 128;

const ALLOWED_KEY_REGEX = /^[A-Za-z0-9._:-]+$/;
const VALID_SCOPES = new Set<IdempotencyScope>([
  'workflow',
  'event',
  'transaction_submission',
]);

// Reject Stellar secret seeds (S + 55 base32 chars) and common secret markers.
const STELLAR_SECRET_REGEX = /\bS[A-Z2-7]{55}\b/;
const SECRET_MARKER_REGEX =
  /(secret|private[_-]?key|signing[_-]?key|mnemonic|seed|password|bearer|api[_-]?key)/i;

function sanitizeSegment(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return cleaned.slice(0, 24) || 'op';
}

export function containsSecretLikePattern(value: string): boolean {
  return STELLAR_SECRET_REGEX.test(value) || SECRET_MARKER_REGEX.test(value);
}

export function validateIdempotencyKey(key: string): IdempotencyKeyValidationResult {
  const errors: string[] = [];

  if (typeof key !== 'string' || !key.trim()) {
    return { valid: false, errors: ['Idempotency key must be a non-empty string.'] };
  }
  if (key !== key.trim() || /\s/.test(key)) {
    errors.push('Idempotency key must not contain leading, trailing, or internal whitespace.');
  }
  if (key.length < MIN_IDEMPOTENCY_KEY_LENGTH) {
    errors.push(`Idempotency key length must be at least ${MIN_IDEMPOTENCY_KEY_LENGTH} characters.`);
  }
  if (key.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    errors.push(`Idempotency key length must not exceed ${MAX_IDEMPOTENCY_KEY_LENGTH} characters.`);
  }
  if (!ALLOWED_KEY_REGEX.test(key)) {
    errors.push('Idempotency key may contain only A-Z, a-z, 0-9, ".", "_", ":", and "-".');
  }
  if (containsSecretLikePattern(key)) {
    errors.push('Idempotency key appears to contain secret or credential material.');
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Generates a deterministic, length-bounded idempotency key from documented
 * non-secret operation identifiers:
 * `idem:<scope>:<workflowSegment>:<opSegment>:<sha256-prefix-16>`
 */
export function generateIdempotencyKey(input: IdempotencyKeyInput): string {
  if (!VALID_SCOPES.has(input.scope)) {
    throw new Error(`Unsupported idempotency scope "${String(input.scope)}".`);
  }
  if (!input.workflowId?.trim() || !input.operationId?.trim()) {
    throw new Error('workflowId and operationId must be non-empty strings.');
  }

  const parts = [input.scope, input.workflowId.trim(), input.operationId.trim()];
  if (input.qualifier !== undefined && input.qualifier.trim() !== '') {
    parts.push(input.qualifier.trim());
  }

  for (const part of parts) {
    if (containsSecretLikePattern(part)) {
      throw new Error(
        'Refusing to generate idempotency key from an identifier containing secret-like content.',
      );
    }
  }

  const digest = createHash('sha256')
    .update(parts.join('\u0000'))
    .digest('hex')
    .slice(0, 16);

  const scopeTag =
    input.scope === 'transaction_submission' ? 'txsub' : input.scope;
  const wfTag = sanitizeSegment(input.workflowId);
  const opTag = sanitizeSegment(input.operationId);

  const key = `idem:${scopeTag}:${wfTag}:${opTag}:${digest}`;
  const validation = validateIdempotencyKey(key);
  if (!validation.valid) {
    throw new Error(`Generated key failed validation: ${validation.errors.join(' ')}`);
  }
  return key;
}