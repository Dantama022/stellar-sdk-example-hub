import { StrKey } from '@stellar/stellar-sdk';

export const levels = ['low', 'medium', 'high'] as const;
export const flagNames = [
  'auth_required',
  'auth_revocable',
  'auth_immutable',
  'auth_clawback_enabled',
] as const;
type Level = (typeof levels)[number];
type Thresholds = Record<Level, number>;
export interface Signer {
  key: string;
  weight: number;
}
export interface Snapshot {
  account: string;
  master: number;
  signers: Signer[];
  thresholds: Thresholds;
  flags: Record<(typeof flagNames)[number], boolean>;
}

function byte(n: number) {
  return Number.isInteger(n) && n >= 0 && n <= 255;
}

export function normalize(s: Snapshot): Snapshot {
  if (
    !s ||
    !StrKey.isValidEd25519PublicKey(s.account) ||
    !byte(s.master) ||
    !Array.isArray(s.signers) ||
    s.signers.length > 20 ||
    !levels.every((level) => byte(s.thresholds?.[level])) ||
    !flagNames.every((flag) => typeof s.flags?.[flag] === 'boolean')
  )
    throw Error('Incomplete authorization snapshot');
  const seen = new Set([s.account]);
  const signers = s.signers
    .map(({ key, weight }) => {
      if (!StrKey.isValidEd25519PublicKey(key) || !byte(weight) || !weight || seen.has(key))
        throw Error('Duplicate, invalid or disabled additional signer');
      seen.add(key);
      return { key, weight };
    })
    .sort((a, b) => (a.key < b.key ? -1 : 1));
  const { low, medium, high } = s.thresholds;
  const { auth_required, auth_revocable, auth_immutable, auth_clawback_enabled } = s.flags;
  return {
    account: s.account,
    master: s.master,
    signers,
    thresholds: { low, medium, high },
    flags: { auth_required, auth_revocable, auth_immutable, auth_clawback_enabled },
  };
}

export interface Change {
  add?: Signer[];
  update?: Signer[];
  remove?: string[];
  master?: number;
  thresholds?: Partial<Thresholds>;
}

export function propose(snapshot: Snapshot, change: Change) {
  const before = normalize(snapshot);
  const signers = new Map(before.signers.map((s) => [s.key, s]));
  const touched = new Set<string>();
  function check(key: string, exists: boolean) {
    if (touched.has(key) || signers.has(key) !== exists)
      throw Error('Duplicate or conflicting signer change');
    touched.add(key);
  }
  for (const key of change.remove ?? []) {
    check(key, true);
    signers.delete(key);
  }
  for (const signer of change.add ?? []) {
    check(signer.key, false);
    signers.set(signer.key, signer);
  }
  for (const signer of change.update ?? []) {
    check(signer.key, true);
    signers.set(signer.key, signer);
  }
  return normalize({
    ...before,
    signers: [...signers.values()],
    master: change.master ?? before.master,
    thresholds: { ...before.thresholds, ...change.thresholds },
  });
}

export function differences(before: Snapshot, after: Snapshot) {
  const old = new Map(before.signers.map((s) => [s.key, s.weight]));
  const current = new Map(after.signers.map((s) => [s.key, s.weight]));
  return {
    added: after.signers.filter((s) => !old.has(s.key)),
    removed: before.signers.filter((s) => !current.has(s.key)),
    modified: after.signers
      .filter((s) => old.has(s.key) && old.get(s.key) !== s.weight)
      .map((s) => ({ key: s.key, before: old.get(s.key)!, after: s.weight })),
    master:
      before.master === after.master ? undefined : { before: before.master, after: after.master },
    thresholds: levels
      .filter((l) => before.thresholds[l] !== after.thresholds[l])
      .map((level) => ({
        level,
        before: before.thresholds[level],
        after: after.thresholds[level],
      })),
    flags: flagNames
      .filter((f) => before.flags[f] !== after.flags[f])
      .map((flag) => ({ flag, before: before.flags[flag], after: after.flags[flag] })),
  };
}

export interface Controls {
  minimum?: Partial<Thresholds>;
  maximum?: Partial<Thresholds>;
  requireSharedHigh?: boolean;
}

export function analyze(
  initial: Snapshot,
  proposed: Snapshot,
  groups: string[][] = [],
  controls: Controls = {},
) {
  const before = normalize(initial);
  const after = normalize(proposed);
  if (before.account !== after.account) throw Error('Different accounts');
  const changes = differences(before, after);
  const risks: string[] = [];
  const all = [{ key: after.account, weight: after.master }, ...after.signers]
    .filter((s) => s.weight)
    .sort((a, b) => b.weight - a.weight);
  // At most 20 decorated signatures fit in a classic envelope.
  const strongest = all.slice(0, 20);
  const total = (list: Signer[]) => list.reduce((sum, s) => sum + s.weight, 0);
  const retained = all.filter(
    (s) => s.key === before.account || before.signers.some((p) => p.key === s.key),
  );
  const thresholds = levels.map((level) => {
    const value = after.thresholds[level];
    const required = Math.max(1, value);
    const viable = total(strongest) >= required;
    const retainedEnough = total(retained.slice(0, 20)) >= required;
    const combination: Signer[] = [];
    for (const signer of strongest) {
      if (total(combination) >= required) break;
      combination.push(signer);
    }
    if (!viable) risks.push(level + ' threshold unreachable: potential lockout');
    if (viable && !retainedEnough) risks.push(level + ' now depends on new signers');
    if (value < before.thresholds[level] || value < (controls.minimum?.[level] ?? 0))
      risks.push(level + ' protection reduced or below policy');
    if (value > (controls.maximum?.[level] ?? 255)) risks.push(level + ' exceeds policy maximum');
    if (before.master >= Math.max(1, before.thresholds[level]) && after.master < required)
      risks.push('Master can no longer authorize ' + level + ' alone');
    if (
      level === 'high' &&
      combination.length === 1 &&
      viable &&
      (controls.requireSharedHigh ||
        before.thresholds.high > combination[0].weight ||
        changes.added.some((s) => s.weight >= required) ||
        changes.modified.some((s) => s.before < required && s.after >= required))
    )
      risks.push('One key can authorize high-threshold changes');
    return {
      level,
      required,
      viable,
      retainedEnough,
      externalRequired: after.master < required,
      example: viable ? combination.map((s) => s.key) : [],
    };
  });
  if (changes.added.some((s) => s.weight >= Math.max(1, after.thresholds.medium)))
    risks.push('A new signer can authorize medium operations alone');
  if (changes.removed.length) risks.push('Review recovery contacts after signer removal');
  if (after.master < before.master) risks.push('Master weight reduced');
  if (after.master > before.master || changes.modified.some((s) => s.after > s.before))
    risks.push('Existing signing authority increased');
  const scenarios = [...groups, [after.account], ...after.signers.map((s) => [s.key])].map(
    (keys) => {
      if (
        new Set(keys).size !== keys.length ||
        keys.length > 20 ||
        keys.some((key) => !StrKey.isValidEd25519PublicKey(key))
      )
        throw Error('Invalid signer combination');
      const weight = total(all.filter((s) => keys.includes(s.key)));
      return {
        keys,
        weight,
        meets: thresholds.filter((t) => weight >= t.required).map((t) => t.level),
      };
    },
  );
  const assessment = thresholds.some((t) => !t.viable)
    ? 'BLOCKED'
    : risks.length
      ? 'REVIEW'
      : 'FEASIBLE';
  return {
    before,
    after,
    changes,
    thresholds,
    risks,
    scenarios,
    assessment,
    next:
      assessment === 'BLOCKED'
        ? 'Restore viable signer weights before applying changes'
        : 'Verify control of each recovery key and review the proposed quorum',
  };
}

export function simulate(
  snapshot: Snapshot,
  change: Change,
  groups?: string[][],
  controls?: Controls,
) {
  return analyze(snapshot, propose(snapshot, change), groups, controls);
}
