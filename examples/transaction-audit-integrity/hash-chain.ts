import { createHash } from 'crypto';
import { serializeForHash } from './event-serializer';
import { AuditEvent } from './types';

/** Fixed, documented genesis value: SHA-256 of a label, so it is not "all zeros by accident". */
export const GENESIS_HASH = createHash('sha256')
  .update('stellar-audit-chain:genesis:v1')
  .digest('hex');

export function sha256Hex(data: string): string {
  return createHash('sha256').update(data, 'utf8').digest('hex');
}

/** Hash of an event given its predecessor's hash (already inside `event.prevHash`). */
export function computeEventHash(event: Omit<AuditEvent, 'hash'>): string {
  return sha256Hex(serializeForHash(event));
}

export function expectedPrevHash(previous: AuditEvent | undefined): string {
  return previous ? previous.hash : GENESIS_HASH;
}
