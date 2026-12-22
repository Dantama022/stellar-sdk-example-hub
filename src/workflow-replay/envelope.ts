import { FeeBumpTransaction, Transaction, TransactionBuilder, xdr } from '@stellar/stellar-sdk';

type Envelope = Transaction | FeeBumpTransaction;
const supported = ['envelopeTypeTx', 'envelopeTypeTxFeeBump'];

export function serialize(tx: Envelope) {
  if (!(tx instanceof Transaction || tx instanceof FeeBumpTransaction))
    throw Error('Provide a Stellar transaction or fee bump');
  try {
    if (supported.includes(tx.toEnvelope().switch().name)) return tx.toXDR();
  } catch {
    throw Error('Serialization failed. Check the transaction structure');
  }
  throw Error('Unsupported envelope. Use V1 or fee bump');
}

function validate(input: unknown, maxBytes: number) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw Error('Invalid byte limit');
  if (typeof input !== 'string' || !input.length) throw Error('Supply a nonempty Base64 string');
  if (input.length > 4 * Math.ceil(maxBytes / 3)) throw Error('Envelope exceeds byte limit');
  const bytes = Buffer.from(input, 'base64');
  if (bytes.length > maxBytes) throw Error('Envelope exceeds byte limit');
  if (input !== bytes.toString('base64'))
    throw Error('Use canonical padded Base64 without whitespace');
  return bytes;
}

function inspect(envelope: Envelope) {
  const bump = envelope instanceof FeeBumpTransaction ? envelope : undefined;
  const tx = envelope instanceof FeeBumpTransaction ? envelope.innerTransaction : envelope;
  return {
    type: envelope.toEnvelope().switch().name,
    source: tx.source,
    sequence: tx.sequence,
    operationCount: tx.operations.length,
    memoType: tx.memo?.type ?? 'none',
    bounds: tx.timeBounds ?? null,
    fee: tx.fee,
    signatureCount: tx.signatures.length,
    feeBump: bump
      ? { payer: bump.feeSource, fee: bump.fee, signatureCount: bump.signatures.length }
      : null,
  };
}

export function deserialize(input: unknown, network: string, maxBytes = 65536) {
  const bytes = validate(input, maxBytes);
  return parse(bytes, network);
}

function parse(bytes: Buffer, network: string) {
  if (!network?.trim()) throw Error('Supply the trusted network passphrase');
  if (bytes.length < 4) throw Error('Truncated XDR header');
  const tag = bytes.readInt32BE();
  if (
    tag !== xdr.EnvelopeType.envelopeTypeTx().value &&
    tag !== xdr.EnvelopeType.envelopeTypeTxFeeBump().value
  )
    throw Error('Unsupported envelope type. Use V1 or fee bump');
  try {
    const envelope = xdr.TransactionEnvelope.fromXDR(bytes);
    const tx = TransactionBuilder.fromXDR(envelope.toXDR('base64'), network);
    const count = tx.operations.length;
    if (count > 0 && count <= 100) return tx;
  } catch {
    throw Error('Malformed or incomplete XDR. Obtain the original bytes');
  }
  throw Error('Invalid operation count');
}

export function audit(
  input: unknown,
  network: string,
  options: { maxBytes?: number; expected?: string } = {},
) {
  let inputValid = false;
  let decoded = false;
  let summary: ReturnType<typeof inspect> | undefined;
  let roundTrip: boolean | null = null;
  let matchesExpected: boolean | null = null;
  const issues: string[] = [];
  const unsupported: string[] = [];
  try {
    const bytes = validate(input, options.maxBytes ?? 65536);
    inputValid = true;
    const envelope = parse(bytes, network);
    decoded = true;
    summary = inspect(envelope);
    roundTrip = serialize(envelope) === input;
    if (!roundTrip) issues.push('Canonical XDR changed during decoding');
    if (options.expected !== undefined) {
      matchesExpected = input === options.expected;
      if (!matchesExpected) issues.push('Envelope differs from the trusted original');
    }
  } catch (error) {
    const message = (error as Error).message;
    if (message.startsWith('Unsupported')) unsupported.push(message);
    issues.push(message);
  }
  return {
    inputValid,
    decoded,
    summary,
    roundTrip,
    matchesExpected,
    issues,
    unsupported,
    next: issues.length
      ? 'Stop and check the original envelope'
      : 'Verify signatures, authorization and ledger conditions separately',
  };
}
