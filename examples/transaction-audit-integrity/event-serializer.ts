import { AuditEvent } from './types';

/**
 * Canonical serialization. `JSON.stringify` is NOT canonical: key order follows
 * object construction. We emit keys in sorted order at every level, which makes
 * the bytes independent of how the object was built.
 */
export function canonicalize(value: unknown): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(value)) throw new Error('Non-finite numbers cannot be canonicalized');
      return JSON.stringify(value);
    case 'object': {
      if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
      const obj = value as Record<string, unknown>;
      const keys = Object.keys(obj)
        .filter((k) => obj[k] !== undefined)
        .sort();
      return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(',')}}`;
    }
    default:
      throw new Error(`Cannot canonicalize value of type ${typeof value}`);
  }
}

/** The exact bytes that are hashed for an event: everything except `hash` itself. */
export function serializeForHash(event: Omit<AuditEvent, 'hash'>): string {
  return `audit-event:v1\n${canonicalize(event)}`;
}
