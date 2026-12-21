import { ErrorCategory, WorkflowStage } from './types';

const SECRET_SEED = /\bS[A-Z2-7]{55}\b/g;
const LONG_B64 = /[A-Za-z0-9+/]{80,}={0,2}/g;
const HEX64 = /\b[0-9a-fA-F]{64}\b/g;
const MAX_REF = 160;

/** Original reference, redacted: seeds, long base64 (XDR) and tx hashes are removed. */
export function safeErrorRef(code?: string, message?: string): string | undefined {
  const raw = (code && code.trim()) || (message && message.trim());
  if (!raw) return undefined;
  const clean = raw
    .replace(SECRET_SEED, '[seed]')
    .replace(LONG_B64, '[xdr]')
    .replace(HEX64, '[hash]');
  return clean.length > MAX_REF ? `${clean.slice(0, MAX_REF)}…` : clean;
}

const RULES: Array<[RegExp, ErrorCategory]> = [
  [/(persist|checkpoint|recover|resum|storage|database|disk)/i, 'persistence_recovery'],
  [
    /(tx_bad_auth|bad_auth|signature|unauthori[sz]ed|auth|forbidden|threshold|signer)/i,
    'authorization',
  ],
  [/(simulat|preflight|restore|footprint|resource limit)/i, 'simulation'],
  [
    /(timeout|timed out|etimedout|econn|enotfound|socket|network|unreachable|dns|503|502|504|rate.?limit|429)/i,
    'network',
  ],
  [
    /(tx_bad_seq|tx_insufficient|tx_failed|tx_too_late|tx_too_early|try_again_later|submit|duplicate|tx_insufficient_fee)/i,
    'submission',
  ],
  [/(invalid|malformed|validation|missing|required|bad_)/i, 'validation'],
];

/** Consistent grouping: message/code patterns first, then the stage as fallback. */
export function classifyError(
  stage: WorkflowStage,
  code?: string,
  message?: string,
): ErrorCategory {
  const text = `${code ?? ''} ${message ?? ''}`;
  if (stage === 'confirmation' && /(not.?found|lookup|poll|getTransaction|pending)/i.test(text))
    return 'confirmation_lookup';
  for (const [re, category] of RULES) if (re.test(text)) return category;
  switch (stage) {
    case 'validation':
      return 'validation';
    case 'simulation':
      return 'simulation';
    case 'approval':
    case 'signing':
      return 'authorization';
    case 'submission':
      return 'submission';
    case 'confirmation':
      return 'confirmation_lookup';
    default:
      return 'unknown';
  }
}
