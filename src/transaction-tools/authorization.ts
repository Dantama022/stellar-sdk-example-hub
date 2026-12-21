import { Keypair, Operation, StrKey, Transaction } from '@stellar/stellar-sdk';

type Level = 'low' | 'medium' | 'high';
export type Signer = { key: string; weight: number };
export interface Configuration {
  thresholds: Record<Level, number>;
  signers: Signer[]; // include the master public key and its actual weight
}

export function levelFor(op: Operation): Level | undefined {
  switch (op.type) {
    case 'allowTrust':
    case 'setTrustLineFlags':
    case 'bumpSequence':
    case 'inflation':
      return 'low';
    case 'accountMerge':
      return 'high';
    case 'setOptions':
      return [op.signer, op.masterWeight, op.lowThreshold, op.medThreshold, op.highThreshold].some(
        (field) => field !== undefined,
      )
        ? 'high'
        : 'medium';
    case 'payment':
    case 'createAccount':
    case 'changeTrust':
    case 'manageData':
    case 'pathPaymentStrictReceive':
    case 'pathPaymentStrictSend':
    case 'liquidityPoolDeposit':
    case 'liquidityPoolWithdraw':
    case 'clawback':
    case 'clawbackClaimableBalance':
      return 'medium';
    default:
      return undefined;
  }
}

const byte = (n: number) => Number.isInteger(n) && n >= 0 && n <= 255;

function valid(id: string, config?: Configuration): config is Configuration {
  return (
    !!config?.thresholds &&
    Array.isArray(config.signers) &&
    [config.thresholds.low, config.thresholds.medium, config.thresholds.high].every(byte) &&
    config.signers.length <= 21 &&
    config.signers.every((s) => s && byte(s.weight) && StrKey.isValidEd25519PublicKey(s.key)) &&
    new Set(config.signers.map((s) => s.key)).size === config.signers.length &&
    config.signers.some((s) => s.key === id)
  );
}

// A hint only narrows candidates. Weight is awarded after Ed25519 verification.
function verify(tx: Transaction, keys: Set<string>) {
  const digest = tx.hash();
  const verified = new Set<string>();
  const signatures = tx.signatures.map((sig) => {
    const matches = [...keys].filter((key) =>
      Keypair.fromPublicKey(key).signatureHint().equals(sig.hint()),
    );
    if (!matches.length) return 'UNKNOWN';
    const owner = matches.find((key) => {
      try {
        return Keypair.fromPublicKey(key).verify(digest, sig.signature());
      } catch {
        return false;
      }
    });
    if (!owner) return 'INVALID';
    if (verified.has(owner)) return 'DUPLICATE';
    verified.add(owner);
    return 'VERIFIED';
  });
  return { verified, signatures };
}

export function coordinate(
  signers: Signer[],
  verified: ReadonlySet<string>,
  required: number,
  strategy: 'heaviest' | 'listed' = 'heaviest',
) {
  const available = signers.reduce((n, s) => n + (verified.has(s.key) ? s.weight : 0), 0);
  const remaining = Math.max(0, required - available);
  const missing = signers.filter((s) => s.weight > 0 && !verified.has(s.key));
  if (strategy === 'heaviest') missing.sort((a, b) => b.weight - a.weight);
  const collect: string[] = [];
  let deficit = remaining;
  for (const signer of missing) {
    if (deficit <= 0) break;
    collect.push(signer.key);
    deficit -= signer.weight;
  }
  return { available, required, remaining, collect, achievable: deficit <= 0 };
}

export function readiness(
  tx: Transaction,
  configs: Record<string, Configuration>,
  strategy: 'heaviest' | 'listed' = 'heaviest',
) {
  const requirements = [
    { source: tx.source, operation: 'transaction', level: 'low' as Level },
    ...tx.operations.map((op) => ({
      source: op.source ?? tx.source,
      operation: op.type,
      level: levelFor(op),
    })),
  ];
  const unknown: string[] = [];
  if (!tx.operations.length || tx.extraSigners?.length)
    unknown.push('Empty or extra-signer envelope');
  const keys = new Set<string>();
  const sources = [...new Set(requirements.map((row) => row.source))];
  for (const id of sources) {
    const config = configs[id];
    if (!valid(id, config)) unknown.push('Incomplete or unsupported account ' + id);
    else for (const s of config.signers) if (s.weight) keys.add(s.key);
  }
  const { verified, signatures } = verify(tx, keys);
  if (signatures.includes('UNKNOWN')) unknown.push('Unmatched signature');
  const accounts = sources.map((source) => {
    const config = configs[source];
    const rows = requirements.filter((r) => r.source === source);
    if (!valid(source, config)) return { source, requirements: rows, status: 'INDETERMINATE' };
    let required = 1;
    const details = rows.map(({ operation, level }) => {
      if (!level) unknown.push('Unsupported operation ' + operation);
      const weight = level ? Math.max(1, config.thresholds[level]) : undefined;
      required = Math.max(required, weight ?? 1);
      return { operation, level, weight };
    });
    const weights = coordinate(config.signers, verified, required, strategy);
    const status = rows.some((r) => !r.level)
      ? 'INDETERMINATE'
      : weights.remaining
        ? 'MISSING'
        : 'MET';
    return { source, configuration: config, requirements: details, status, ...weights };
  });
  // Stellar can reject unused signatures even if each is individually valid.
  for (const key of verified) {
    const necessary = accounts.some((a) => {
      const signer = a.configuration?.signers.find((s) => s.key === key);
      return (
        signer &&
        a.available !== undefined &&
        a.required !== undefined &&
        a.available - signer.weight < a.required
      );
    });
    if (!necessary) unknown.push('Potential extra signature ' + key);
  }
  const status = unknown.length
    ? 'INDETERMINATE'
    : signatures.some((s) => s !== 'VERIFIED') || accounts.some((a) => a.status !== 'MET')
      ? 'NOT_READY'
      : 'READY';
  return {
    hash: tx.hash().toString('hex'),
    source: tx.source,
    accounts,
    signatures,
    unknown,
    status,
  };
}
