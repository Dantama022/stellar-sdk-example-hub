import {
  Snapshot,
  Signer,
  Thresholds,
  validSigners,
  validThresholds,
  keys,
  levels,
  weight,
  byte,
  publicKey,
} from './model';

export interface RecoveryPolicy {
  account: string;
  network: string;
  version: string;
  master: number;
  signers: Signer[];
  thresholds: Thresholds;
  primary: string[];
  backups: string[];
  minimum: number;
}
export interface Scenario {
  kind: 'loss' | 'compromise' | 'removal' | 'backup' | 'master-loss' | 'replacement';
  affected: string[];
  replacement?: Signer;
}

export function recover(s: Snapshot, p: RecoveryPolicy, scenario: Scenario) {
  if (
    !['loss', 'compromise', 'removal', 'backup', 'master-loss', 'replacement'].includes(
      scenario.kind,
    )
  )
    throw Error('Unknown recovery scenario');
  const roles = [...p.primary, ...p.backups];
  if (
    !validSigners(p.account, p.signers) ||
    !byte(p.master) ||
    !validThresholds(p.thresholds) ||
    !p.version.trim() ||
    s.account !== p.account ||
    s.network !== p.network ||
    !p.network.trim() ||
    !byte(p.minimum) ||
    !p.minimum ||
    !p.primary.length ||
    !p.backups.length ||
    new Set(roles).size !== roles.length ||
    roles.some(
      (key) => !keys({ ...s, master: p.master, signers: p.signers })?.some((k) => k.key === key),
    )
  )
    throw Error('Invalid recovery policy, signer roles or network');
  const active = keys(s);
  const affected = scenario.kind === 'master-loss' ? [p.account] : scenario.affected;
  const candidate = scenario.replacement;
  if (
    new Set(affected).size !== affected.length ||
    !affected.every(publicKey) ||
    (scenario.kind !== 'backup' && !affected.length) ||
    (scenario.kind === 'replacement'
      ? !candidate || !validSigners(p.account, [candidate]) || affected.length !== 1
      : candidate !== undefined)
  )
    throw Error('Invalid recovery scenario');
  const meta = {
    account: p.account,
    network: s.network,
    at: s.at,
    version: p.version,
    scenario: { kind: scenario.kind, affected, replacement: candidate },
  };
  if (!active || !validThresholds(s.thresholds))
    return {
      ...meta,
      status: 'INDETERMINATE',
      reason: 'Refresh missing signer or threshold evidence',
    };
  const t = s.thresholds;
  const current = s.signers!;
  const missing = p.signers.filter((a) => !current.some((b) => a.key === b.key));
  const unexpected = current.filter((a) => !p.signers.some((b) => a.key === b.key));
  const changed = current.filter((a) =>
    p.signers.some((b) => a.key === b.key && a.weight !== b.weight),
  );
  const drift = !!(
    missing.length ||
    unexpected.length ||
    changed.length ||
    s.master !== p.master ||
    levels.some((l) => p.thresholds[l] !== t[l])
  );
  // A replacement cannot authorize its own addition. Exclude unapproved keys.
  const trusted = active.filter((a) =>
    a.key === p.account ? p.master > 0 : p.signers.some((b) => a.key === b.key),
  );
  const remaining = trusted.filter((a) => !affected.includes(a.key));
  const backup = remaining.filter((a) => p.backups.includes(a.key));
  const available = scenario.kind === 'backup' ? backup : remaining;
  const required = Math.max(1, t.low, t.high, p.minimum);
  const remainingWeight = weight(available);
  const backupWeight = weight(backup);
  const critical = available
    .filter(
      (k) =>
        weight(available) >= required &&
        weight(available.filter((a) => a.key !== k.key)) < required,
    )
    .map((k) => k.key);
  const feasible = remainingWeight >= required;
  const replacementFeasible = candidate
    ? feasible &&
      !current.some((k) => k.key === candidate.key) &&
      !affected.includes(candidate.key) &&
      validSigners(p.account, [...current.filter((k) => !affected.includes(k.key)), candidate]) &&
      weight([...remaining, candidate]) >= Math.max(required, t.medium)
    : undefined;
  const unknownLoss = affected.some((k) => k !== p.account && !current.some((a) => a.key === k));
  const status =
    !feasible || replacementFeasible === false
      ? 'RECOVERY_BLOCKED'
      : drift || unknownLoss || scenario.kind === 'compromise' || candidate
        ? 'RECOVERY_REVIEW_REQUIRED'
        : backupWeight < required || critical.length
          ? 'LIMITED_RECOVERY'
          : 'RECOVERY_READY';
  const reasons = {
    RECOVERY_BLOCKED:
      'Available approved signers cannot meet the current change requirements or proposed configuration',
    RECOVERY_REVIEW_REQUIRED:
      'Resolve signer discrepancies, compromise or replacement approval with the custodian',
    LIMITED_RECOVERY:
      'Recovery depends on specific signers or insufficient independent backup weight',
    RECOVERY_READY: 'Modeled signer groups meet the current recovery requirements',
  };
  return {
    ...meta,
    status,
    reason: reasons[status],
    current: { master: s.master, signers: current, thresholds: t },
    missing,
    unexpected,
    changed,
    drift,
    remainingWeight,
    required,
    backupWeight,
    critical,
    feasible,
    replacementFeasible,
    available: available.map((k) => k.key),
    actions: [
      scenario.kind === 'compromise'
        ? 'Pause affected signing processes and coordinate urgent key rotation'
        : 'Confirm affected keys and backup access',
      'Refresh thresholds and independently verify control of each remaining key',
      feasible
        ? 'Review removal and replacement weights with authorized custodians'
        : 'Stop and escalate. A missing quorum cannot authorize removal',
      'Recheck all proposed thresholds and require explicit approval before constructing any transaction',
    ],
  };
}
