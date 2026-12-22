import * as crypto from 'crypto';
import { DigestAlgorithm } from './types';

/**
 * Deterministic canonical JSON serialization: sorts object keys recursively.
 */
export function canonicalSerialize(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalSerialize).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const entries = keys.map((k) => `${JSON.stringify(k)}:${canonicalSerialize(obj[k])}`);
  return `{${entries.join(',')}}`;
}

export function computeEvidenceDigest(
  payload: Record<string, unknown>,
  algorithm: DigestAlgorithm = 'SHA-256'
): string {
  if (algorithm !== 'SHA-256') {
    throw new Error(`Unsupported digest algorithm: ${algorithm}`);
  }
  const canonical = canonicalSerialize(payload);
  return crypto.createHash('sha256').update(canonical).digest('hex');
}
