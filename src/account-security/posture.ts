import {
  Snapshot,
  Thresholds,
  Flags,
  keys,
  byte,
  levels,
  validThresholds,
  publicKey,
  flagNames,
  weight,
} from './model';

type Severity = 'Critical' | 'High' | 'Medium' | 'Informational';
type Rule =
  | 'count'
  | 'thresholds'
  | 'master'
  | 'approved'
  | 'distribution'
  | 'flags'
  | 'trustlines'
  | 'sponsorship'
  | 'metadata'
  | 'feasible';
export interface Profile {
  minSigners: number;
  minimum: Thresholds;
  maxMaster: number;
  approved: string[];
  maxShare: number;
  flags: Partial<Flags>;
  maxSponsorship: number;
  requiredData: string[];
  requireDomain: boolean;
  settings?: Partial<Record<Rule, { enabled?: boolean; weight?: number; severity?: Severity }>>;
  bands?: { strong: number; acceptable: number; review: number };
}
export interface Check {
  id: Rule;
  description: string;
  observed: unknown;
  expected: unknown;
  result: 'PASS' | 'WARNING' | 'FAIL' | 'UNKNOWN';
  severity: Severity;
  source: string;
  remediation: string;
  weight: number;
  earned: number;
}

export function checks(s: Snapshot, p: Profile) {
  if (
    !Number.isInteger(p.minSigners) ||
    p.minSigners < 1 ||
    p.minSigners > 21 ||
    !validThresholds(p.minimum) ||
    !byte(p.maxMaster) ||
    !Array.isArray(p.approved) ||
    !p.approved.every(publicKey) ||
    new Set(p.approved).size !== p.approved.length ||
    !(p.maxShare > 0 && p.maxShare <= 1) ||
    !Number.isSafeInteger(p.maxSponsorship) ||
    p.maxSponsorship < 0 ||
    !Array.isArray(p.requiredData) ||
    p.requiredData.some((k) => typeof k !== 'string' || !k.trim()) ||
    typeof p.requireDomain !== 'boolean' ||
    !p.flags ||
    Object.keys(p.flags).some(
      (k) =>
        !flagNames.includes(k as keyof Flags) || typeof p.flags[k as keyof Flags] !== 'boolean',
    )
  )
    throw Error('Invalid security profile');
  const evidence: Check[] = [];
  const configured = new Set<string>();
  function add(
    id: Rule,
    description: string,
    observed: unknown,
    expected: unknown,
    pass: boolean | undefined,
    severity: Severity,
    remediation: string,
  ) {
    configured.add(id);
    const rule = p.settings?.[id];
    if (rule?.enabled === false) return;
    const points = rule?.weight ?? 10;
    const risk = rule?.severity ?? severity;
    if (
      !Number.isInteger(points) ||
      points < 1 ||
      points > 10000 ||
      !['Critical', 'High', 'Medium', 'Informational'].includes(risk)
    )
      throw Error('Invalid rule settings');
    const result =
      pass === undefined
        ? 'UNKNOWN'
        : pass
          ? 'PASS'
          : risk === 'Critical' || risk === 'High'
            ? 'FAIL'
            : 'WARNING';
    evidence.push({
      id,
      description,
      observed: observed ?? null,
      expected,
      result,
      severity: risk,
      source: s.source,
      remediation,
      weight: points,
      earned: pass ? points : 0,
    });
  }
  const active = keys(s);
  const t = validThresholds(s.thresholds) ? s.thresholds : undefined;
  const total = active?.reduce((sum, k) => sum + k.weight, 0);
  const share = active && total ? Math.max(...active.map((k) => k.weight)) / total : undefined;
  add(
    'count',
    'Active keys',
    active?.length,
    p.minSigners,
    active && active.length >= p.minSigners,
    'High',
    'Review independent signer coverage',
  );
  add(
    'thresholds',
    'Minimum thresholds',
    t,
    p.minimum,
    t && levels.every((l) => t[l] >= p.minimum[l]),
    'High',
    'Check the approved quorum',
  );
  add(
    'master',
    'Maximum master weight',
    s.master,
    p.maxMaster,
    byte(s.master) ? s.master <= p.maxMaster : undefined,
    'High',
    'Review master authority',
  );
  add(
    'approved',
    'Active public keys',
    active?.map((k) => k.key),
    p.approved,
    active && active.every((k) => p.approved.includes(k.key)),
    'High',
    'Verify each unexpected key against change records',
  );
  add(
    'distribution',
    'Largest share of active weight',
    share,
    p.maxShare,
    share === undefined ? undefined : share <= p.maxShare,
    'Medium',
    'Consider splitting authority between independent operators',
  );
  const flags = flagNames.filter((f) => p.flags[f] !== undefined);
  add(
    'flags',
    'Account authorization flags',
    s.flags,
    p.flags,
    flags.every((f) => typeof s.flags?.[f] === 'boolean')
      ? flags.every((f) => s.flags?.[f] === p.flags[f])
      : undefined,
    'Medium',
    'Check issuer controls against policy',
  );
  const lines = s.balances?.filter((b) => b.asset !== 'native');
  add(
    'trustlines',
    'Authorized non-native balances',
    lines?.map((b) => ({ asset: b.asset, authorized: b.authorized })),
    true,
    lines?.every((b) => typeof b.authorized === 'boolean')
      ? lines.every((b) => b.authorized)
      : undefined,
    'Medium',
    'Confirm asset permissions with issuers',
  );
  const exposure = s.sponsorship && s.sponsorship.sponsoring + s.sponsorship.sponsored;
  add(
    'sponsorship',
    'Combined reserve units',
    exposure,
    p.maxSponsorship,
    exposure === undefined ? undefined : exposure <= p.maxSponsorship,
    'Medium',
    'Verify sponsorship commitments and reserves',
  );
  add(
    'metadata',
    'Required domain and data keys',
    { homeDomain: s.homeDomain, dataKeys: s.dataKeys },
    { domain: p.requireDomain, keys: p.requiredData },
    (p.requireDomain && s.homeDomain === undefined) || (p.requiredData.length && !s.dataKeys)
      ? undefined
      : (!p.requireDomain || !!s.homeDomain) &&
          p.requiredData.every((k) => s.dataKeys?.includes(k)),
    'Informational',
    'Confirm required account metadata',
  );
  add(
    'feasible',
    'Highest required weight',
    active && weight(active),
    t && Math.max(1, ...levels.map((l) => t[l])),
    active && t && levels.every((l) => weight(active) >= Math.max(1, t[l])),
    'Critical',
    'Verify recovery authorization before any changes',
  );
  if (!evidence.length || Object.keys(p.settings ?? {}).some((id) => !configured.has(id)))
    throw Error('Empty or unknown rule selection');
  return evidence;
}

export function score(evidence: Check[], bands = { strong: 90, acceptable: 75, review: 50 }) {
  const { strong, acceptable, review } = bands;
  if (
    !evidence.length ||
    !(100 >= strong && strong > acceptable && acceptable > review && review >= 0)
  )
    throw Error('Invalid score bands');
  const earned = evidence.reduce((n, c) => n + c.earned, 0);
  const possible = evidence.reduce((n, c) => n + c.weight, 0);
  const points = Math.floor((100 * earned) / possible);
  const critical = evidence.some((c) => c.result === 'FAIL' && c.severity === 'Critical');
  const unknown = evidence.some((c) => c.result === 'UNKNOWN');
  const classification = critical
    ? 'CRITICAL'
    : unknown
      ? 'INDETERMINATE'
      : points < review
        ? 'WEAK'
        : points < acceptable || evidence.some((c) => c.result === 'FAIL')
          ? 'NEEDS_REVIEW'
          : points < strong
            ? 'ACCEPTABLE'
            : 'STRONG';
  return { classification, score: unknown ? null : points, earned, possible, critical, evidence };
}

export function posture(s: Snapshot, p: Profile) {
  return { account: s.account, network: s.network, at: s.at, ...score(checks(s, p), p.bands) };
}
