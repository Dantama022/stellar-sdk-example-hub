import { AuditMetadata, MetadataValue } from './types';

const SENSITIVE_KEY =
  /(secret|seed|private|password|passwd|token|credential|apikey|api_key|mnemonic|signature|envelope|xdr)/i;
/** Stellar secret seeds: 'S' + 55 base32 chars. */
const SECRET_SEED = /\bS[A-Z2-7]{55}\b/;
const MAX_VALUE_LENGTH = 256;

export const REDACTED = '[REDACTED]';

/**
 * Redacts metadata BEFORE it is persisted. Sensitive keys and anything that
 * looks like a secret seed are replaced; non-primitive values are rejected so
 * that whole transaction objects cannot be logged by accident.
 */
export function redactMetadata(metadata: Record<string, unknown> = {}): AuditMetadata {
  const out: AuditMetadata = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (SENSITIVE_KEY.test(key)) {
      out[key] = REDACTED;
      continue;
    }
    out[key] = redactValue(key, value);
  }
  return out;
}

function redactValue(key: string, value: unknown): MetadataValue {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`Metadata "${key}" must be a finite number`);
    return value;
  }
  if (typeof value === 'string') {
    if (SECRET_SEED.test(value)) return REDACTED;
    return value.length > MAX_VALUE_LENGTH
      ? `${value.slice(0, MAX_VALUE_LENGTH)}…[truncated]`
      : value;
  }
  throw new Error(`Metadata "${key}" must be a primitive (string, number, boolean or null)`);
}
