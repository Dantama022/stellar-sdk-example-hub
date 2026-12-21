import { analyze, normalize, Snapshot } from './impact';
import { connect, Network } from './horizon';

export interface Observation {
  network: string;
  observedAt: string;
  snapshot?: Snapshot;
}

export async function observe(
  account: string,
  network: Network,
  open = connect,
  clock = () => new Date().toISOString(),
): Promise<Observation> {
  try {
    const server = await open(network);
    const row = await server.loadAccount(account);
    const master = row.signers.filter((s) => s.key === account);
    if (
      row.account_id !== account ||
      master.length !== 1 ||
      row.signers.some((s) => s.type !== 'ed25519_public_key')
    )
      throw Error('Unsupported or incomplete account');
    const snapshot = normalize({
      account,
      master: master[0].weight,
      signers: row.signers.filter((s) => s.key !== account),
      flags: row.flags,
      thresholds: {
        low: row.thresholds.low_threshold,
        medium: row.thresholds.med_threshold,
        high: row.thresholds.high_threshold,
      },
    });
    return { network: network.passphrase, observedAt: clock(), snapshot };
  } catch {
    return { network: network.passphrase, observedAt: clock() };
  }
}

export interface Baseline {
  version: number;
  network: string;
  createdAt: string;
  reason: string;
  snapshot: Snapshot;
}

function timestamp(value: string) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}
export function validate(baseline: Baseline): Baseline {
  if (
    !baseline ||
    !Number.isSafeInteger(baseline.version) ||
    baseline.version < 1 ||
    !baseline.network?.trim() ||
    !timestamp(baseline.createdAt) ||
    !baseline.reason?.trim()
  )
    throw Error('Invalid baseline metadata');
  const { version, network, createdAt, reason } = baseline;
  return { version, network, createdAt, reason, snapshot: normalize(baseline.snapshot) };
}

function current(base: Baseline, observation: Observation) {
  if (
    !observation?.snapshot ||
    !timestamp(observation.observedAt) ||
    observation.network !== base.network ||
    observation.snapshot.account !== base.snapshot.account
  )
    throw Error('Incomplete or mismatched observation');
  return normalize(observation.snapshot);
}

export function draft(base: Baseline, observation: Observation, reason: string, createdAt: string) {
  const valid = validate(base);
  return validate({
    network: valid.network,
    version: valid.version + 1,
    snapshot: current(valid, observation),
    reason,
    createdAt,
  });
}

// Pure append. The application owns durable storage, approval authority and atomic writes.
export function approve(history: readonly Baseline[], candidate: Baseline, approved: boolean) {
  if (approved !== true || !history.length)
    throw Error('Explicit approval and prior baseline required');
  const versions = [...history, candidate].map(validate);
  for (let i = 1; i < versions.length; i++) {
    const previous = versions[i - 1];
    const next = versions[i];
    if (
      next.version !== previous.version + 1 ||
      next.network !== previous.network ||
      next.snapshot.account !== previous.snapshot.account ||
      Date.parse(next.createdAt) < Date.parse(previous.createdAt)
    )
      throw Error('Stale or unrelated baseline');
  }
  return versions;
}

const severity = ['LOW_RISK', 'MEDIUM_RISK', 'HIGH_RISK', 'CRITICAL_RISK'] as const;
type Risk = (typeof severity)[number];
const defaults = {
  added: 'HIGH_RISK',
  removed: 'HIGH_RISK',
  weight: 'MEDIUM_RISK',
  increased: 'HIGH_RISK',
  master: 'HIGH_RISK',
  reduced: 'HIGH_RISK',
  threshold: 'MEDIUM_RISK',
  flag: 'LOW_RISK',
  lockout: 'CRITICAL_RISK',
} satisfies Record<string, Risk>;
export type Ratings = Partial<Record<keyof typeof defaults, Risk>>;

export function auditDrift(baseline: Baseline, observation: Observation, policy: Ratings = {}) {
  const base = validate(baseline);
  const meta = {
    account: base.snapshot.account,
    network: base.network,
    version: base.version,
    observedAt: observation?.observedAt,
    update: 'UNCHANGED',
  };
  try {
    const impact = analyze(base.snapshot, current(base, observation));
    const changes = impact.changes;
    const ratings: Risk[] = [];
    function add(key: keyof typeof defaults) {
      const rating = policy[key] ?? defaults[key];
      if (!severity.includes(rating)) throw Error('Invalid drift rating');
      ratings.push(rating);
    }
    if (changes.added.length) add('added');
    if (changes.removed.length) add('removed');
    if (changes.master) add('master');
    if (changes.flags.length) add('flag');
    for (const s of changes.modified) add(s.after > s.before ? 'increased' : 'weight');
    for (const t of changes.thresholds) add(t.after < t.before ? 'reduced' : 'threshold');
    if (ratings.length && impact.assessment === 'BLOCKED') add('lockout');
    const classification = ratings.length
      ? severity[Math.max(...ratings.map((r) => severity.indexOf(r)))]
      : 'NO_DRIFT';
    return {
      ...meta,
      classification,
      impact,
      next: ratings.length
        ? 'Compare with approved change records and verify recovery access before proposing any baseline update'
        : 'Review feasibility independently and retain the approved baseline',
    };
  } catch {
    return {
      ...meta,
      classification: 'INDETERMINATE',
      next: 'Check account, network, signer types and completeness. Fetch a fresh snapshot',
    };
  }
}
