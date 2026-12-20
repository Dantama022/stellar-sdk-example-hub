import { StrKey } from '@stellar/stellar-sdk';

export type SignerKeyType =
  'ed25519_public_key' | 'sha256_hash' | 'preauth_tx' | 'ed25519_signed_payload';

export interface AccountSignerEntry {
  key: string;
  weight: number;
  type: SignerKeyType;
  label?: string;
}

export interface AuthorizationThresholds {
  low: number;
  medium: number;
  high: number;
}

export interface AccountFlagsSnapshot {
  authRequired: boolean;
  authRevocable: boolean;
  authImmutable: boolean;
  authClawbackEnabled: boolean;
}

export interface AccountAuthorizationSnapshot {
  accountId: string;
  network: 'testnet' | 'public' | 'futurenet' | 'standalone' | 'custom';
  capturedAt: string;
  masterWeight: number;
  thresholds: AuthorizationThresholds;
  signers: AccountSignerEntry[];
  flags: AccountFlagsSnapshot;
}

export interface HorizonAccountLike {
  account_id?: string;
  id?: string;
  thresholds?: {
    low_threshold?: number;
    med_threshold?: number;
    high_threshold?: number;
  };
  flags?: {
    auth_required?: boolean;
    auth_revocable?: boolean;
    auth_immutable?: boolean;
    auth_clawback_enabled?: boolean;
  };
  signers?: Array<{
    key?: string;
    weight?: number;
    type?: string;
  }>;
}

export interface ProposedAuthorizationChanges {
  addSigners?: AccountSignerEntry[];
  updateSigners?: Array<{ key: string; weight: number }>;
  removeSigners?: string[];
  masterWeight?: number;
  thresholds?: Partial<AuthorizationThresholds>;
}

export interface AuthorizationSecurityPolicy {
  minHighThreshold: number;
  minMediumThreshold: number;
  maxThresholdRatioToTotalWeight: number;
  disallowSingleSignerHighThreshold: boolean;
  requireMasterKeyRetained: boolean;
  maxAdditionalSigners: number;
  minViableSignersAfterAnySingleLoss: boolean;
}

export const DEFAULT_SECURITY_POLICY: AuthorizationSecurityPolicy = {
  minHighThreshold: 2,
  minMediumThreshold: 2,
  maxThresholdRatioToTotalWeight: 0.9,
  disallowSingleSignerHighThreshold: true,
  requireMasterKeyRetained: false,
  maxAdditionalSigners: 20,
  minViableSignersAfterAnySingleLoss: true,
};

export interface SignerWeightChange {
  key: string;
  beforeWeight: number;
  afterWeight: number;
}

export interface AuthorizationDiff {
  addedSigners: AccountSignerEntry[];
  removedSigners: AccountSignerEntry[];
  modifiedSigners: SignerWeightChange[];
  masterWeightBefore: number;
  masterWeightAfter: number;
  masterKeyLostAuthority: boolean;
  thresholdsBefore: AuthorizationThresholds;
  thresholdsAfter: AuthorizationThresholds;
}

export interface ThresholdFeasibility {
  level: 'low' | 'medium' | 'high';
  requiredWeight: number;
  totalAvailableWeight: number;
  feasible: boolean;
  minimalCombinations: string[][];
  criticalSigners: string[];
  singleSignerCanAuthorize: string[];
}

export interface SignerLossScenario {
  removedSignerKey: string;
  remainingTotalWeight: number;
  lowFeasible: boolean;
  mediumFeasible: boolean;
  highFeasible: boolean;
  dependsOnExternalSignersForHigh: boolean;
}

export type RiskSeverity = 'INFO' | 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface AuthorizationRiskFinding {
  code: string;
  severity: RiskSeverity;
  message: string;
  remediation: string;
}

export type OverallAssessment =
  'SAFE_TO_REVIEW' | 'CAUTION_REQUIRED' | 'HIGH_RISK' | 'BLOCKED_LOCKOUT';

export interface AuthorizationImpactReport {
  accountId: string;
  network: AccountAuthorizationSnapshot['network'];
  snapshotCapturedAt: string;
  existing: AccountAuthorizationSnapshot;
  proposed: AccountAuthorizationSnapshot;
  diff: AuthorizationDiff;
  thresholdAnalysis: {
    low: ThresholdFeasibility;
    medium: ThresholdFeasibility;
    high: ThresholdFeasibility;
  };
  singleSignerLossScenarios: SignerLossScenario[];
  risks: AuthorizationRiskFinding[];
  overallAssessment: OverallAssessment;
  recommendedActions: string[];
  disclaimer: string;
}

const MAX_STELLAR_ADDITIONAL_SIGNERS = 20;

export function isValidSignerKey(key: string, type: SignerKeyType): boolean {
  if (!key || key.trim().length === 0) {
    return false;
  }
  const trimmed = key.trim();
  if (type === 'ed25519_public_key') {
    return StrKey.isValidEd25519PublicKey(trimmed);
  }
  if (type === 'ed25519_signed_payload') {
    return StrKey.isValidSignedPayload(trimmed);
  }
  if (type === 'sha256_hash') {
    return /^X[A-Z2-7]{55}$/.test(trimmed);
  }
  if (type === 'preauth_tx') {
    return /^T[A-Z2-7]{55}$/.test(trimmed);
  }
  return false;
}

function validateWeight(value: number, fieldName: string): void {
  if (!Number.isInteger(value) || value < 0 || value > 255) {
    throw new Error(
      `${fieldName} must be an integer between 0 and 255 (received ${String(value)}).`,
    );
  }
}

export function validateAuthorizationSnapshot(snapshot: AccountAuthorizationSnapshot): void {
  if (!StrKey.isValidEd25519PublicKey(snapshot.accountId)) {
    throw new Error(`Invalid Stellar accountId: '${snapshot.accountId}'.`);
  }
  validateWeight(snapshot.masterWeight, 'masterWeight');
  validateWeight(snapshot.thresholds.low, 'thresholds.low');
  validateWeight(snapshot.thresholds.medium, 'thresholds.medium');
  validateWeight(snapshot.thresholds.high, 'thresholds.high');

  const seen = new Set<string>();
  for (const signer of snapshot.signers) {
    if (signer.key === snapshot.accountId) {
      throw new Error(
        'Master key must be represented via `masterWeight` rather than duplicated in `signers`.',
      );
    }
    if (!isValidSignerKey(signer.key, signer.type)) {
      throw new Error(`Malformed signer key '${signer.key}' for type '${signer.type}'.`);
    }
    validateWeight(signer.weight, `signer(${signer.key}).weight`);
    if (seen.has(signer.key)) {
      throw new Error(`Duplicate signer key detected in snapshot: '${signer.key}'.`);
    }
    seen.add(signer.key);
  }

  if (snapshot.signers.length > MAX_STELLAR_ADDITIONAL_SIGNERS) {
    throw new Error(
      `Stellar protocol allows at most ${MAX_STELLAR_ADDITIONAL_SIGNERS} additional signers (received ${snapshot.signers.length}).`,
    );
  }
}

/**
 * Normalize a Horizon-shaped account record into an AccountAuthorizationSnapshot,
 * cleanly separating the account's master key weight from additional signers.
 */
export function extractSnapshotFromHorizonAccount(
  record: HorizonAccountLike,
  network: AccountAuthorizationSnapshot['network'],
  capturedAt = new Date().toISOString(),
): AccountAuthorizationSnapshot {
  const accountId = record.account_id ?? record.id;
  if (!accountId || !StrKey.isValidEd25519PublicKey(accountId)) {
    throw new Error('Horizon account record is missing a valid account_id.');
  }
  if (!record.thresholds || !record.signers) {
    throw new Error('Horizon account record is incomplete: thresholds and signers are required.');
  }

  let masterWeight = 0;
  const additionalSigners: AccountSignerEntry[] = [];

  for (const s of record.signers) {
    if (!s.key || typeof s.weight !== 'number') {
      throw new Error('Horizon signer entry is missing key or numeric weight.');
    }
    if (s.key === accountId) {
      masterWeight = s.weight;
      continue;
    }
    const signerType = (s.type ?? 'ed25519_public_key') as SignerKeyType;
    additionalSigners.push({
      key: s.key,
      weight: s.weight,
      type: signerType,
    });
  }

  const snapshot: AccountAuthorizationSnapshot = {
    accountId,
    network,
    capturedAt,
    masterWeight,
    thresholds: {
      low: record.thresholds.low_threshold ?? 0,
      medium: record.thresholds.med_threshold ?? 0,
      high: record.thresholds.high_threshold ?? 0,
    },
    signers: additionalSigners,
    flags: {
      authRequired: Boolean(record.flags?.auth_required),
      authRevocable: Boolean(record.flags?.auth_revocable),
      authImmutable: Boolean(record.flags?.auth_immutable),
      authClawbackEnabled: Boolean(record.flags?.auth_clawback_enabled),
    },
  };

  validateAuthorizationSnapshot(snapshot);
  return snapshot;
}

/**
 * Apply proposed authorization changes to a snapshot without mutating the input or submitting to Stellar.
 */
export function applyProposedAuthorizationChanges(
  existing: AccountAuthorizationSnapshot,
  changes: ProposedAuthorizationChanges,
  policy: AuthorizationSecurityPolicy = DEFAULT_SECURITY_POLICY,
): { proposed: AccountAuthorizationSnapshot; diff: AuthorizationDiff } {
  validateAuthorizationSnapshot(existing);

  const signerMap = new Map<string, AccountSignerEntry>();
  for (const s of existing.signers) {
    signerMap.set(s.key, { ...s });
  }

  const addedSigners: AccountSignerEntry[] = [];
  const removedSigners: AccountSignerEntry[] = [];
  const modifiedSigners: SignerWeightChange[] = [];

  const removeSet = new Set<string>();
  for (const key of changes.removeSigners ?? []) {
    if (key === existing.accountId) {
      throw new Error('Cannot remove master key via removeSigners; set masterWeight: 0 instead.');
    }
    if (removeSet.has(key)) {
      throw new Error(`Duplicate signer key in removeSigners: '${key}'.`);
    }
    removeSet.add(key);
    const current = signerMap.get(key);
    if (!current) {
      throw new Error(`Cannot remove signer '${key}' because it does not exist on the account.`);
    }
    removedSigners.push(current);
    signerMap.delete(key);
  }

  const addSet = new Set<string>();
  for (const candidate of changes.addSigners ?? []) {
    if (candidate.key === existing.accountId) {
      throw new Error('Cannot add master key in addSigners; use masterWeight instead.');
    }
    if (!isValidSignerKey(candidate.key, candidate.type)) {
      throw new Error(
        `Malformed proposed signer key '${candidate.key}' for type '${candidate.type}'.`,
      );
    }
    validateWeight(candidate.weight, `addSigners(${candidate.key}).weight`);
    if (candidate.weight === 0) {
      throw new Error(`Proposed added signer '${candidate.key}' must have weight > 0.`);
    }
    if (addSet.has(candidate.key) || signerMap.has(candidate.key)) {
      throw new Error(`Duplicate signer key in addSigners: '${candidate.key}'.`);
    }
    addSet.add(candidate.key);
    const copy = { ...candidate };
    signerMap.set(copy.key, copy);
    addedSigners.push(copy);
  }

  const updateSet = new Set<string>();
  for (const upd of changes.updateSigners ?? []) {
    if (upd.key === existing.accountId) {
      throw new Error('Update master key via `masterWeight`, not `updateSigners`.');
    }
    if (updateSet.has(upd.key)) {
      throw new Error(`Duplicate signer key in updateSigners: '${upd.key}'.`);
    }
    updateSet.add(upd.key);
    validateWeight(upd.weight, `updateSigners(${upd.key}).weight`);
    const current = signerMap.get(upd.key);
    if (!current) {
      throw new Error(`Cannot update signer '${upd.key}' because it does not exist.`);
    }
    if (upd.weight === 0) {
      // On Stellar, setting signer weight to 0 removes the signer.
      removedSigners.push(current);
      signerMap.delete(upd.key);
    } else if (current.weight !== upd.weight) {
      modifiedSigners.push({
        key: upd.key,
        beforeWeight: current.weight,
        afterWeight: upd.weight,
      });
      signerMap.set(upd.key, { ...current, weight: upd.weight });
    }
  }

  const masterWeightAfter =
    changes.masterWeight !== undefined ? changes.masterWeight : existing.masterWeight;
  validateWeight(masterWeightAfter, 'proposed.masterWeight');

  const thresholdsAfter: AuthorizationThresholds = {
    low: changes.thresholds?.low ?? existing.thresholds.low,
    medium: changes.thresholds?.medium ?? existing.thresholds.medium,
    high: changes.thresholds?.high ?? existing.thresholds.high,
  };
  validateWeight(thresholdsAfter.low, 'proposed.thresholds.low');
  validateWeight(thresholdsAfter.medium, 'proposed.thresholds.medium');
  validateWeight(thresholdsAfter.high, 'proposed.thresholds.high');

  const maxAllowedSigners = Math.min(MAX_STELLAR_ADDITIONAL_SIGNERS, policy.maxAdditionalSigners);
  if (signerMap.size > maxAllowedSigners) {
    throw new Error(
      `Proposed signer count (${signerMap.size}) exceeds maximum allowed signers (${maxAllowedSigners}).`,
    );
  }

  const proposed: AccountAuthorizationSnapshot = {
    accountId: existing.accountId,
    network: existing.network,
    capturedAt: existing.capturedAt,
    masterWeight: masterWeightAfter,
    thresholds: thresholdsAfter,
    signers: Array.from(signerMap.values()).sort((a, b) => a.key.localeCompare(b.key)),
    flags: { ...existing.flags },
  };

  validateAuthorizationSnapshot(proposed);

  const diff: AuthorizationDiff = {
    addedSigners,
    removedSigners,
    modifiedSigners,
    masterWeightBefore: existing.masterWeight,
    masterWeightAfter,
    masterKeyLostAuthority: existing.masterWeight > 0 && masterWeightAfter === 0,
    thresholdsBefore: { ...existing.thresholds },
    thresholdsAfter: { ...thresholdsAfter },
  };

  return { proposed, diff };
}

interface EffectiveSigner {
  key: string;
  weight: number;
  isMaster: boolean;
}

function getEffectiveSigners(snapshot: AccountAuthorizationSnapshot): EffectiveSigner[] {
  const list: EffectiveSigner[] = [];
  if (snapshot.masterWeight > 0) {
    list.push({ key: snapshot.accountId, weight: snapshot.masterWeight, isMaster: true });
  }
  for (const s of snapshot.signers) {
    if (s.weight > 0) {
      list.push({ key: s.key, weight: s.weight, isMaster: false });
    }
  }
  return list;
}

/**
 * Evaluate whether an explicit set of signer keys satisfies the required threshold.
 */
export function evaluateSignerCombination(
  snapshot: AccountAuthorizationSnapshot,
  participatingKeys: string[],
  level: 'low' | 'medium' | 'high',
): { combinedWeight: number; requiredWeight: number; authorized: boolean; unknownKeys: string[] } {
  const effective = new Map<string, number>();
  for (const s of getEffectiveSigners(snapshot)) {
    effective.set(s.key, s.weight);
  }

  const uniqueKeys = Array.from(new Set(participatingKeys));
  let combinedWeight = 0;
  const unknownKeys: string[] = [];

  for (const key of uniqueKeys) {
    const w = effective.get(key);
    if (w === undefined) {
      unknownKeys.push(key);
    } else {
      combinedWeight += w;
    }
  }

  const requiredWeight = snapshot.thresholds[level];
  // On Stellar, threshold 0 is satisfied by any valid account signature (even weight 0),
  // whereas positive thresholds require combinedWeight >= requiredWeight.
  const authorized = requiredWeight === 0 ? true : combinedWeight >= requiredWeight;
  return { combinedWeight, requiredWeight, authorized, unknownKeys };
}

function findMinimalCombinations(
  signers: EffectiveSigner[],
  requiredWeight: number,
  maxResults = 32,
): string[][] {
  if (requiredWeight === 0) {
    return [[]];
  }
  const results: string[][] = [];
  const sorted = [...signers].sort((a, b) => b.weight - a.weight || a.key.localeCompare(b.key));

  function backtrack(startIdx: number, chosen: EffectiveSigner[], sum: number): void {
    if (results.length >= maxResults) {
      return;
    }
    if (sum >= requiredWeight) {
      // Minimal check: removing any element must drop below requiredWeight
      const isMinimal = chosen.every((c) => sum - c.weight < requiredWeight);
      if (isMinimal) {
        results.push(chosen.map((c) => c.key));
      }
      return;
    }
    for (let i = startIdx; i < sorted.length; i += 1) {
      chosen.push(sorted[i]);
      backtrack(i + 1, chosen, sum + sorted[i].weight);
      chosen.pop();
    }
  }

  backtrack(0, [], 0);
  return results;
}

export function analyzeThresholdFeasibility(
  snapshot: AccountAuthorizationSnapshot,
  level: 'low' | 'medium' | 'high',
): ThresholdFeasibility {
  const effective = getEffectiveSigners(snapshot);
  const totalAvailableWeight = effective.reduce((acc, s) => acc + s.weight, 0);
  const requiredWeight = snapshot.thresholds[level];
  const feasible = requiredWeight === 0 || totalAvailableWeight >= requiredWeight;

  const minimalCombinations = feasible ? findMinimalCombinations(effective, requiredWeight) : [];

  // Critical signers: removing this single signer makes the threshold impossible to satisfy.
  const criticalSigners: string[] = [];
  if (feasible && requiredWeight > 0) {
    for (const signer of effective) {
      if (totalAvailableWeight - signer.weight < requiredWeight) {
        criticalSigners.push(signer.key);
      }
    }
  }

  const singleSignerCanAuthorize =
    requiredWeight === 0
      ? effective.map((s) => s.key)
      : effective.filter((s) => s.weight >= requiredWeight).map((s) => s.key);

  return {
    level,
    requiredWeight,
    totalAvailableWeight,
    feasible,
    minimalCombinations,
    criticalSigners,
    singleSignerCanAuthorize,
  };
}

export function simulateSingleSignerLossScenarios(
  snapshot: AccountAuthorizationSnapshot,
): SignerLossScenario[] {
  const effective = getEffectiveSigners(snapshot);
  const totalWeight = effective.reduce((acc, s) => acc + s.weight, 0);

  return effective.map((removed) => {
    const remainingTotalWeight = totalWeight - removed.weight;
    const externalWeight = effective
      .filter((s) => !s.isMaster && s.key !== removed.key)
      .reduce((acc, s) => acc + s.weight, 0);
    const masterRemainingWeight = removed.isMaster ? 0 : snapshot.masterWeight;

    const highFeasible =
      snapshot.thresholds.high === 0 || remainingTotalWeight >= snapshot.thresholds.high;

    return {
      removedSignerKey: removed.key,
      remainingTotalWeight,
      lowFeasible: snapshot.thresholds.low === 0 || remainingTotalWeight >= snapshot.thresholds.low,
      mediumFeasible:
        snapshot.thresholds.medium === 0 || remainingTotalWeight >= snapshot.thresholds.medium,
      highFeasible,
      dependsOnExternalSignersForHigh:
        highFeasible &&
        snapshot.thresholds.high > 0 &&
        masterRemainingWeight < snapshot.thresholds.high &&
        externalWeight > 0,
    };
  });
}

export function detectAuthorizationRisks(
  existing: AccountAuthorizationSnapshot,
  proposed: AccountAuthorizationSnapshot,
  diff: AuthorizationDiff,
  thresholds: {
    low: ThresholdFeasibility;
    medium: ThresholdFeasibility;
    high: ThresholdFeasibility;
  },
  lossScenarios: SignerLossScenario[],
  policy: AuthorizationSecurityPolicy = DEFAULT_SECURITY_POLICY,
): AuthorizationRiskFinding[] {
  const risks: AuthorizationRiskFinding[] = [];

  if (!thresholds.high.feasible) {
    risks.push({
      code: 'HIGH_THRESHOLD_LOCKOUT',
      severity: 'CRITICAL',
      message: `High threshold (${thresholds.high.requiredWeight}) exceeds total available signer weight (${thresholds.high.totalAvailableWeight}); future SetOptions/AccountMerge changes would be permanently locked out.`,
      remediation:
        'Reduce the proposed high threshold or increase combined signer weights before submitting SetOptions.',
    });
  }

  if (!thresholds.medium.feasible) {
    risks.push({
      code: 'MEDIUM_THRESHOLD_LOCKOUT',
      severity: 'CRITICAL',
      message: `Medium threshold (${thresholds.medium.requiredWeight}) exceeds total available signer weight (${thresholds.medium.totalAvailableWeight}); standard transactions (payments, trustlines) cannot be authorized.`,
      remediation:
        'Lower the medium threshold or ensure active signers provide at least the required medium threshold weight.',
    });
  }

  if (!thresholds.low.feasible) {
    risks.push({
      code: 'LOW_THRESHOLD_LOCKOUT',
      severity: 'CRITICAL',
      message: `Low threshold (${thresholds.low.requiredWeight}) exceeds total available signer weight (${thresholds.low.totalAvailableWeight}).`,
      remediation: 'Lower the low threshold or increase active signer weights.',
    });
  }

  if (diff.masterKeyLostAuthority) {
    risks.push({
      code: 'MASTER_KEY_AUTHORITY_REMOVED',
      severity: policy.requireMasterKeyRetained ? 'HIGH' : 'MEDIUM',
      message: `Master key weight is reduced from ${diff.masterWeightBefore} to 0; account control depends exclusively on external signers.`,
      remediation:
        'Confirm external backup signers are verified and recoverable before zeroing masterWeight.',
    });
  } else if (diff.masterWeightAfter < diff.masterWeightBefore && diff.masterWeightAfter > 0) {
    const masterLostSoloHigh =
      diff.masterWeightBefore >= existing.thresholds.high &&
      diff.masterWeightAfter < proposed.thresholds.high;
    if (masterLostSoloHigh) {
      risks.push({
        code: 'MASTER_KEY_NO_LONGER_UNILATERAL',
        severity: 'INFO',
        message: `Master key weight decreased from ${diff.masterWeightBefore} to ${diff.masterWeightAfter}; master key now requires co-signers for high-threshold operations.`,
        remediation: 'Verify co-signers are ready and tested before applying this reduction.',
      });
    }
  }

  if (proposed.thresholds.high < policy.minHighThreshold) {
    risks.push({
      code: 'EXCESSIVELY_LOW_HIGH_THRESHOLD',
      severity: 'HIGH',
      message: `Proposed high threshold (${proposed.thresholds.high}) is below policy minimum (${policy.minHighThreshold}).`,
      remediation: `Raise high threshold to at least ${policy.minHighThreshold} or update the security policy explicitly.`,
    });
  }

  if (proposed.thresholds.medium < policy.minMediumThreshold) {
    risks.push({
      code: 'EXCESSIVELY_LOW_MEDIUM_THRESHOLD',
      severity: 'MEDIUM',
      message: `Proposed medium threshold (${proposed.thresholds.medium}) is below policy minimum (${policy.minMediumThreshold}).`,
      remediation: `Raise medium threshold to at least ${policy.minMediumThreshold}.`,
    });
  }

  if (
    thresholds.high.feasible &&
    thresholds.high.totalAvailableWeight > 0 &&
    thresholds.high.requiredWeight / thresholds.high.totalAvailableWeight >
      policy.maxThresholdRatioToTotalWeight
  ) {
    risks.push({
      code: 'EXCESSIVELY_HIGH_THRESHOLD_RATIO',
      severity: 'HIGH',
      message: `High threshold (${thresholds.high.requiredWeight}) consumes ${Math.round(
        (thresholds.high.requiredWeight / thresholds.high.totalAvailableWeight) * 100,
      )}% of total weight (${thresholds.high.totalAvailableWeight}), leaving little or no fault tolerance.`,
      remediation:
        'Add redundant backup signers or lower the threshold ratio so single-signer loss does not lock the account.',
    });
  }

  if (
    policy.disallowSingleSignerHighThreshold &&
    thresholds.high.singleSignerCanAuthorize.length > 0
  ) {
    risks.push({
      code: 'SIGNING_POWER_CONCENTRATION',
      severity: 'HIGH',
      message: `${thresholds.high.singleSignerCanAuthorize.length} individual signer(s) can unilaterally satisfy the high threshold (${thresholds.high.requiredWeight}).`,
      remediation:
        'Reduce individual signer weights below the high threshold or increase high threshold to enforce multisignature quorum.',
    });
  }

  if (policy.minViableSignersAfterAnySingleLoss && thresholds.high.feasible) {
    const lockoutOnSingleLoss = lossScenarios.filter((s) => !s.highFeasible);
    if (lockoutOnSingleLoss.length > 0) {
      risks.push({
        code: 'SINGLE_SIGNER_FAILURE_LOCKOUT',
        severity: 'HIGH',
        message: `Loss of any of ${lockoutOnSingleLoss.length} critical signer(s) would make high-threshold recovery impossible.`,
        remediation:
          'Add an additional backup signer or rebalance weights so the account survives the loss of any single key.',
      });
    }
  }

  if (diff.removedSigners.length > 0 && thresholds.high.criticalSigners.length > 0) {
    risks.push({
      code: 'REMOVAL_INCREASED_CRITICAL_DEPENDENCY',
      severity: 'MEDIUM',
      message: `Removing ${diff.removedSigners.length} signer(s) leaves ${thresholds.high.criticalSigners.length} critical signer dependency(ies) for high-threshold operations.`,
      remediation: 'Verify backup key custody before removing existing signers.',
    });
  }

  const existingHighSingle = analyzeThresholdFeasibility(existing, 'high').singleSignerCanAuthorize
    .length;
  if (thresholds.high.singleSignerCanAuthorize.length > existingHighSingle) {
    risks.push({
      code: 'BROADENED_UNILATERAL_AUTHORITY',
      severity: 'HIGH',
      message: `Proposed change expands unilateral high-threshold signing authority from ${existingHighSingle} to ${thresholds.high.singleSignerCanAuthorize.length} signer(s).`,
      remediation:
        'Review whether newly granted weights or lowered thresholds unintentionally weakened multisig protection.',
    });
  }

  return risks;
}

export function simulateAuthorizationChangeImpact(
  existing: AccountAuthorizationSnapshot,
  changes: ProposedAuthorizationChanges,
  policy: AuthorizationSecurityPolicy = DEFAULT_SECURITY_POLICY,
): AuthorizationImpactReport {
  const { proposed, diff } = applyProposedAuthorizationChanges(existing, changes, policy);
  const thresholdAnalysis = {
    low: analyzeThresholdFeasibility(proposed, 'low'),
    medium: analyzeThresholdFeasibility(proposed, 'medium'),
    high: analyzeThresholdFeasibility(proposed, 'high'),
  };
  const singleSignerLossScenarios = simulateSingleSignerLossScenarios(proposed);
  const risks = detectAuthorizationRisks(
    existing,
    proposed,
    diff,
    thresholdAnalysis,
    singleSignerLossScenarios,
    policy,
  );

  let overallAssessment: OverallAssessment = 'SAFE_TO_REVIEW';
  if (risks.some((r) => r.severity === 'CRITICAL')) {
    overallAssessment = 'BLOCKED_LOCKOUT';
  } else if (risks.some((r) => r.severity === 'HIGH')) {
    overallAssessment = 'HIGH_RISK';
  } else if (risks.some((r) => r.severity === 'MEDIUM')) {
    overallAssessment = 'CAUTION_REQUIRED';
  }

  const recommendedActions =
    risks.length > 0
      ? Array.from(new Set(risks.map((r) => r.remediation)))
      : [
          'Proposed authorization change satisfies configured policy thresholds and survives single-signer loss; proceed to human review before building SetOptions.',
        ];

  return {
    accountId: existing.accountId,
    network: existing.network,
    snapshotCapturedAt: existing.capturedAt,
    existing,
    proposed,
    diff,
    thresholdAnalysis,
    singleSignerLossScenarios,
    risks,
    overallAssessment,
    recommendedActions,
    disclaimer:
      'Read-only mathematical threshold simulation based on a point-in-time snapshot; does not verify cryptographic signatures or submit transactions.',
  };
}

export function formatImpactReport(title: string, report: AuthorizationImpactReport): string {
  const lines: string[] = [
    `=== Authorization Change Impact Simulation: ${title} ===`,
    `Account          : ${report.accountId} (${report.network})`,
    `Overall Verdict  : ${report.overallAssessment}`,
    `Master Weight    : ${report.diff.masterWeightBefore} -> ${report.diff.masterWeightAfter}`,
    `Thresholds (L/M/H): ${report.diff.thresholdsBefore.low}/${report.diff.thresholdsBefore.medium}/${report.diff.thresholdsBefore.high} -> ${report.diff.thresholdsAfter.low}/${report.diff.thresholdsAfter.medium}/${report.diff.thresholdsAfter.high}`,
    `Signers Delta    : +${report.diff.addedSigners.length} added, -${report.diff.removedSigners.length} removed, ~${report.diff.modifiedSigners.length} modified`,
    `High Feasibility : feasible=${String(report.thresholdAnalysis.high.feasible)} (totalWeight=${report.thresholdAnalysis.high.totalAvailableWeight}, required=${report.thresholdAnalysis.high.requiredWeight}, minimalQuorums=${report.thresholdAnalysis.high.minimalCombinations.length})`,
  ];

  if (report.risks.length > 0) {
    lines.push('Detected Risks:');
    for (const r of report.risks) {
      lines.push(`  [${r.severity}] ${r.code}: ${r.message}`);
    }
  } else {
    lines.push('Detected Risks   : None');
  }

  lines.push('Recommended Actions:');
  for (const a of report.recommendedActions) {
    lines.push(`  - ${a}`);
  }
  return lines.join('\n');
}

export interface RunOptions {
  json?: boolean;
}

export async function run(
  options: RunOptions = {},
): Promise<Array<{ scenario: string; report: AuthorizationImpactReport }>> {
  const accountId = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
  const signerA = 'GB6NVEN5HSUBKMYCE5ZOWSK5K23TBWRUQLZY3KNMXUZ3AQ2ESC4MY4AQ';
  const signerB = 'GAIH3ULLFQ4DGSECF2AR555KZ4KNDGEKN4AFI4SU2M7B43MGK3QJZNSR';
  const signerC = 'GBDEVU63Y6NTHJQQZIKVTC23NWLQVP3WJ2RI2OTSJTNYOIGICST6DUXR';

  const baseSnapshot: AccountAuthorizationSnapshot = {
    accountId,
    network: 'testnet',
    capturedAt: '2026-12-20T08:30:00Z',
    masterWeight: 1,
    thresholds: { low: 1, medium: 2, high: 2 },
    signers: [
      { key: signerA, weight: 1, type: 'ed25519_public_key', label: 'ops-primary' },
      { key: signerB, weight: 1, type: 'ed25519_public_key', label: 'treasury-backup' },
    ],
    flags: {
      authRequired: false,
      authRevocable: true,
      authImmutable: false,
      authClawbackEnabled: false,
    },
  };

  const scenarios: Array<{ scenario: string; changes: ProposedAuthorizationChanges }> = [
    {
      scenario: '1. Adding a backup signer',
      changes: {
        addSigners: [{ key: signerC, weight: 1, type: 'ed25519_public_key', label: 'cold-vault' }],
      },
    },
    {
      scenario: '2. Removing an existing signer',
      changes: { removeSigners: [signerB] },
    },
    {
      scenario: '3. Raising medium threshold',
      changes: { thresholds: { medium: 3 } },
    },
    {
      scenario: '4. Reducing master-key weight to 0',
      changes: { masterWeight: 0 },
    },
    {
      scenario: '5. Deadlock / account lockout configuration',
      changes: {
        removeSigners: [signerA, signerB],
        thresholds: { medium: 3, high: 4 },
      },
    },
    {
      scenario: '6. Unintentionally weakening security (single-signer high threshold)',
      changes: {
        updateSigners: [{ key: signerA, weight: 3 }],
        thresholds: { medium: 1, high: 1 },
      },
    },
    {
      scenario: '7. Hardened 2-of-4 change preserving authorization readiness',
      changes: {
        addSigners: [{ key: signerC, weight: 1, type: 'ed25519_public_key', label: 'cold-vault' }],
        thresholds: { low: 1, medium: 2, high: 2 },
      },
    },
  ];

  const outputs = scenarios.map(({ scenario, changes }) => ({
    scenario,
    report: simulateAuthorizationChangeImpact(baseSnapshot, changes, DEFAULT_SECURITY_POLICY),
  }));

  if (options.json) {
    console.log(JSON.stringify(outputs, null, 2));
  } else {
    for (const out of outputs) {
      console.log(formatImpactReport(out.scenario, out.report));
      console.log('');
    }
  }

  return outputs;
}

if (require.main === module) {
  run().catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  });
}
