import { StrKey } from '@stellar/stellar-sdk';

export type RecoveryNetwork = 'testnet' | 'public' | 'futurenet' | 'standalone' | 'custom';

export type RecoverySignerRole = 'primary' | 'backup';

export interface PolicySignerSpec {
  key: string;
  weight: number;
  role: RecoverySignerRole;
  label?: string;
}

export interface RecoveryThresholds {
  low: number;
  medium: number;
  high: number;
}

export interface RecoveryPolicy {
  policyVersion: string;
  accountId: string;
  network: RecoveryNetwork;
  masterWeight: number;
  thresholds: RecoveryThresholds;
  signers: PolicySignerSpec[];
  minPrimarySigners: number;
  minBackupSigners: number;
  minRecoveryWeight: number;
}

export interface ObservedSigner {
  key: string;
  weight: number;
}

export interface CurrentAccountAuthState {
  accountId: string;
  network: RecoveryNetwork;
  capturedAt: string;
  available: boolean;
  masterWeight?: number;
  thresholds?: Partial<RecoveryThresholds>;
  signers?: ObservedSigner[];
  errorMessage?: string;
}

export interface PolicyAlignmentSummary {
  evaluable: boolean;
  missingPolicySigners: string[];
  unexpectedOnChainSigners: string[];
  masterWeightMatches: boolean;
  thresholdsMatch: boolean;
  notes: string[];
}

export type ScenarioType =
  | 'BASELINE_READINESS'
  | 'LOSS_OF_ONE_PRIMARY'
  | 'LOSS_OF_MULTIPLE_SIGNERS'
  | 'COMPROMISE_OF_PRIMARY'
  | 'REMOVAL_OF_UNAVAILABLE_SIGNER'
  | 'RECOVERY_USING_BACKUPS'
  | 'LOSS_OF_MASTER_KEY'
  | 'PROPOSED_SIGNER_REPLACEMENT';

export interface RecoveryScenarioInput {
  type: ScenarioType;
  description: string;
  lostSignerKeys?: string[];
  compromisedSignerKeys?: string[];
  masterKeyUnavailable?: boolean;
  masterKeyCompromised?: boolean;
  proposedReplacement?: {
    removeKey: string;
    addSigner: PolicySignerSpec;
  };
}

export type RecoveryReadinessClassification =
  | 'RECOVERY_READY'
  | 'LIMITED_RECOVERY'
  | 'RECOVERY_REVIEW_REQUIRED'
  | 'RECOVERY_BLOCKED'
  | 'INDETERMINATE';

export interface RecoveryActionStep {
  stepNumber: number;
  title: string;
  detail: string;
  requiresHumanReview: boolean;
}

export interface RecoveryReadinessReport {
  accountId: string;
  network: RecoveryNetwork;
  policyVersion: string;
  capturedAt: string;
  scenario: RecoveryScenarioInput;
  classification: RecoveryReadinessClassification;
  classificationExplanation: string;
  alignment: PolicyAlignmentSummary;
  remainingTrustedWeight?: number;
  remainingBackupWeight?: number;
  requiredThresholds?: RecoveryThresholds;
  requiredRecoveryAuthWeight?: number;
  canAuthorizeRecoveryTransaction: boolean;
  backupSignersSufficientAlone: boolean;
  requiresUnavailableSigner: boolean;
  replacementFeasible?: boolean;
  criticalDependencies: string[];
  actionPlan: RecoveryActionStep[];
  warnings: string[];
  disclaimer: string;
}

function assertWeight(val: number, label: string): void {
  if (!Number.isInteger(val) || val < 0 || val > 255) {
    throw new Error(`${label} must be an integer between 0 and 255.`);
  }
}

function assertValidPublicKey(key: string, label: string): void {
  if (!key || key.startsWith('S') || !StrKey.isValidEd25519PublicKey(key)) {
    throw new Error(`${label} must be a valid Stellar Ed25519 public key (never a secret seed).`);
  }
}

export function validateRecoveryPolicy(policy: RecoveryPolicy): void {
  if (!policy.policyVersion || policy.policyVersion.trim().length === 0) {
    throw new Error('RecoveryPolicy requires a non-empty policyVersion.');
  }
  assertValidPublicKey(policy.accountId, 'policy.accountId');
  assertWeight(policy.masterWeight, 'policy.masterWeight');
  assertWeight(policy.thresholds.low, 'policy.thresholds.low');
  assertWeight(policy.thresholds.medium, 'policy.thresholds.medium');
  assertWeight(policy.thresholds.high, 'policy.thresholds.high');

  if (!Number.isInteger(policy.minRecoveryWeight) || policy.minRecoveryWeight < 0) {
    throw new Error('policy.minRecoveryWeight must be a non-negative integer.');
  }

  const seen = new Set<string>();
  let primaryCount = 0;
  let backupCount = 0;

  for (const s of policy.signers) {
    if (s.key === policy.accountId) {
      throw new Error(
        'Master key must be specified via policy.masterWeight, not duplicated inside policy.signers.',
      );
    }
    assertValidPublicKey(s.key, `policy.signer(${s.key})`);
    assertWeight(s.weight, `policy.signer(${s.key}).weight`);
    if (seen.has(s.key)) {
      throw new Error(`Duplicate signer key in recovery policy: '${s.key}'.`);
    }
    seen.add(s.key);
    if (s.role === 'primary') primaryCount += 1;
    if (s.role === 'backup') backupCount += 1;
  }

  if (primaryCount < policy.minPrimarySigners) {
    throw new Error(
      `Recovery policy defines ${primaryCount} primary signer(s) but requires at least ${policy.minPrimarySigners}.`,
    );
  }
  if (backupCount < policy.minBackupSigners) {
    throw new Error(
      `Recovery policy defines ${backupCount} backup signer(s) but requires at least ${policy.minBackupSigners}.`,
    );
  }
}

function isStateComplete(state: CurrentAccountAuthState): boolean {
  return (
    state.available &&
    typeof state.masterWeight === 'number' &&
    Array.isArray(state.signers) &&
    typeof state.thresholds?.low === 'number' &&
    typeof state.thresholds?.medium === 'number' &&
    typeof state.thresholds?.high === 'number'
  );
}

export function inspectAuthorizationAgainstPolicy(
  policy: RecoveryPolicy,
  state: CurrentAccountAuthState,
): PolicyAlignmentSummary {
  validateRecoveryPolicy(policy);

  if (!isStateComplete(state)) {
    return {
      evaluable: false,
      missingPolicySigners: [],
      unexpectedOnChainSigners: [],
      masterWeightMatches: false,
      thresholdsMatch: false,
      notes: [
        state.errorMessage ??
          'Account authorization data is incomplete or unavailable; cannot verify alignment.',
      ],
    };
  }

  const policyMap = new Map(policy.signers.map((s) => [s.key, s]));
  const observedMap = new Map((state.signers ?? []).map((s) => [s.key, s]));

  const missingPolicySigners: string[] = [];
  const unexpectedOnChainSigners: string[] = [];
  const notes: string[] = [];

  for (const [key, spec] of policyMap.entries()) {
    const obs = observedMap.get(key);
    if (!obs || obs.weight === 0) {
      missingPolicySigners.push(key);
    } else if (obs.weight !== spec.weight) {
      notes.push(`Signer ${key} weight differs: policy=${spec.weight}, observed=${obs.weight}.`);
    }
  }

  for (const [key, obs] of observedMap.entries()) {
    if (obs.weight > 0 && !policyMap.has(key) && key !== policy.accountId) {
      unexpectedOnChainSigners.push(key);
    }
  }

  const masterWeightMatches = state.masterWeight === policy.masterWeight;
  if (!masterWeightMatches) {
    notes.push(
      `Master weight differs: policy=${policy.masterWeight}, observed=${String(state.masterWeight)}.`,
    );
  }

  const thresholdsMatch =
    state.thresholds?.low === policy.thresholds.low &&
    state.thresholds?.medium === policy.thresholds.medium &&
    state.thresholds?.high === policy.thresholds.high;
  if (!thresholdsMatch) {
    notes.push(
      `Thresholds differ: policy=${policy.thresholds.low}/${policy.thresholds.medium}/${policy.thresholds.high}, observed=${String(state.thresholds?.low)}/${String(state.thresholds?.medium)}/${String(state.thresholds?.high)}.`,
    );
  }

  return {
    evaluable: true,
    missingPolicySigners,
    unexpectedOnChainSigners,
    masterWeightMatches,
    thresholdsMatch,
    notes,
  };
}

function buildRecoveryActionPlan(
  scenario: RecoveryScenarioInput,
  canAuthorize: boolean,
  remainingWeight: number,
  requiredHighWeight: number,
  compromisedKeys: string[],
): RecoveryActionStep[] {
  const isCompromise = compromisedKeys.length > 0 || Boolean(scenario.masterKeyCompromised);
  const affectedSummary = [
    ...(scenario.lostSignerKeys ?? []).map((k) => `lost:${k}`),
    ...compromisedKeys.map((k) => `compromised:${k}`),
    ...(scenario.masterKeyUnavailable ? ['lost:MASTER_KEY'] : []),
    ...(scenario.masterKeyCompromised ? ['compromised:MASTER_KEY'] : []),
  ];

  return [
    {
      stepNumber: 1,
      title: 'Identify affected signer or authorization component',
      detail:
        affectedSummary.length > 0
          ? `Affected component(s): ${affectedSummary.join(', ')}. ${
              isCompromise
                ? 'Compromise detected: treat as urgent security incident distinct from key loss.'
                : 'Availability loss detected: follow controlled key-replacement runbook.'
            }`
          : 'No signers currently lost or compromised; baseline readiness check.',
      requiresHumanReview: false,
    },
    {
      stepNumber: 2,
      title: 'Verify remaining available trusted authorization',
      detail: `Remaining trusted weight is ${remainingWeight} against required Stellar high-threshold weight ${requiredHighWeight} (needed for SetOptions signer changes).`,
      requiresHumanReview: false,
    },
    {
      stepNumber: 3,
      title: 'Determine whether the account can authorize a recovery transaction',
      detail: canAuthorize
        ? `Recovery SetOptions transaction CAN be authorized by remaining trusted signers (${remainingWeight} >= ${requiredHighWeight}).`
        : `Recovery BLOCKED: remaining trusted signers (${remainingWeight}) cannot satisfy high threshold (${requiredHighWeight}); an unavailable/compromised signer would be required.`,
      requiresHumanReview: true,
    },
    {
      stepNumber: 4,
      title: 'Identify required signer and weight changes',
      detail: isCompromise
        ? 'Prepare SetOptions operations to immediately set compromised signer weight(s) to 0 (or zero masterWeight if master key is compromised) and enroll vetted replacement public key(s) generated offline on approved hardware.'
        : scenario.proposedReplacement
          ? `Replace signer ${scenario.proposedReplacement.removeKey} (weight -> 0) with approved replacement ${scenario.proposedReplacement.addSigner.key} (weight ${scenario.proposedReplacement.addSigner.weight}).`
          : 'Remove unavailable signer(s) (weight -> 0) and provision vetted backup/replacement public key(s) to restore quorum resilience.',
      requiresHumanReview: true,
    },
    {
      stepNumber: 5,
      title: 'Validate proposed post-recovery authorization configuration',
      detail:
        'Re-simulate thresholds, quorum combinations, and single-signer fault tolerance on the proposed post-recovery configuration before constructing any XDR.',
      requiresHumanReview: true,
    },
    {
      stepNumber: 6,
      title: 'Require explicit human review before any transaction construction',
      detail:
        'Obtain formal security/custody sign-off. This planner never generates secret keys, signs envelopes, or submits live SetOptions transactions automatically.',
      requiresHumanReview: true,
    },
  ];
}

export function simulateRecoveryReadiness(
  policy: RecoveryPolicy,
  state: CurrentAccountAuthState,
  scenario: RecoveryScenarioInput,
): RecoveryReadinessReport {
  validateRecoveryPolicy(policy);

  if (state.accountId !== policy.accountId) {
    throw new Error(
      `Account mismatch: policy is for '${policy.accountId}', state is for '${state.accountId}'.`,
    );
  }

  const alignment = inspectAuthorizationAgainstPolicy(policy, state);

  if (!isStateComplete(state)) {
    return {
      accountId: policy.accountId,
      network: policy.network,
      policyVersion: policy.policyVersion,
      capturedAt: state.capturedAt,
      scenario,
      classification: 'INDETERMINATE',
      classificationExplanation:
        'Current on-chain authorization data is missing or incomplete; recovery readiness cannot be reliably evaluated.',
      alignment,
      canAuthorizeRecoveryTransaction: false,
      backupSignersSufficientAlone: false,
      requiresUnavailableSigner: true,
      criticalDependencies: [],
      actionPlan: [
        {
          stepNumber: 1,
          title: 'Collect complete account authorization snapshot',
          detail:
            'Query Horizon for complete signers, masterWeight, and low/medium/high thresholds before running recovery planning.',
          requiresHumanReview: true,
        },
      ],
      warnings: [
        state.errorMessage ??
          'Incomplete account state returned; refusing to assume recovery is possible.',
      ],
      disclaimer:
        'Point-in-time read-only disaster recovery simulation. Does not generate keys, sign transactions, or modify live accounts.',
    };
  }

  const thresholds: RecoveryThresholds = {
    low: state.thresholds?.low ?? 0,
    medium: state.thresholds?.medium ?? 0,
    high: state.thresholds?.high ?? 0,
  };
  // On Stellar, modifying signers/thresholds via SetOptions is a HIGH-threshold operation.
  const requiredRecoveryAuthWeight = Math.max(thresholds.high, policy.minRecoveryWeight);

  const lostSet = new Set(scenario.lostSignerKeys ?? []);
  const compromisedSet = new Set(scenario.compromisedSignerKeys ?? []);
  const excludedSet = new Set([...lostSet, ...compromisedSet]);

  const roleMap = new Map(policy.signers.map((s) => [s.key, s.role]));

  interface ActiveTrusted {
    key: string;
    weight: number;
    role: 'master' | RecoverySignerRole | 'unclassified';
  }

  const remainingTrusted: ActiveTrusted[] = [];
  const masterWeight = state.masterWeight ?? 0;
  if (masterWeight > 0 && !scenario.masterKeyUnavailable && !scenario.masterKeyCompromised) {
    remainingTrusted.push({ key: policy.accountId, weight: masterWeight, role: 'master' });
  }

  for (const s of state.signers ?? []) {
    if (s.key === policy.accountId || s.weight <= 0) {
      continue;
    }
    if (!excludedSet.has(s.key)) {
      remainingTrusted.push({
        key: s.key,
        weight: s.weight,
        role: roleMap.get(s.key) ?? 'unclassified',
      });
    }
  }

  const remainingTrustedWeight = remainingTrusted.reduce((acc, s) => acc + s.weight, 0);
  const remainingBackupWeight = remainingTrusted
    .filter((s) => s.role === 'backup')
    .reduce((acc, s) => acc + s.weight, 0);

  const canAuthorizeSetOptions = thresholds.high === 0 || remainingTrustedWeight >= thresholds.high;
  const meetsPolicyRecoveryWeight = remainingTrustedWeight >= requiredRecoveryAuthWeight;
  const backupSignersSufficientAlone =
    thresholds.high === 0 || remainingBackupWeight >= thresholds.high;
  const requiresUnavailableSigner = !canAuthorizeSetOptions;

  // Critical dependencies among remaining trusted signers for executing recovery SetOptions
  const criticalDependencies: string[] = [];
  if (canAuthorizeSetOptions && thresholds.high > 0) {
    for (const s of remainingTrusted) {
      if (remainingTrustedWeight - s.weight < thresholds.high) {
        criticalDependencies.push(s.key);
      }
    }
  }

  const warnings: string[] = [...alignment.notes];
  if (alignment.missingPolicySigners.length > 0) {
    warnings.push(
      `On-chain account is missing ${alignment.missingPolicySigners.length} policy-approved signer(s).`,
    );
  }
  if (alignment.unexpectedOnChainSigners.length > 0) {
    warnings.push(
      `On-chain account contains ${alignment.unexpectedOnChainSigners.length} unexpected signer(s) outside the recovery policy.`,
    );
  }

  const hasCompromise = compromisedSet.size > 0 || Boolean(scenario.masterKeyCompromised);
  if (hasCompromise) {
    const compromisedWeight =
      (scenario.masterKeyCompromised ? masterWeight : 0) +
      (state.signers ?? [])
        .filter((s) => compromisedSet.has(s.key))
        .reduce((acc, s) => acc + s.weight, 0);
    warnings.push(
      `Compromised key weight is ${compromisedWeight}. Do not assume a compromised signer can be removed without valid high-threshold signatures from remaining trusted signers.`,
    );
    if (thresholds.medium > 0 && compromisedWeight >= thresholds.medium) {
      warnings.push(
        'Compromised key(s) alone meet or exceed the medium threshold — immediate containment and asset protection review required.',
      );
    }
  }

  let replacementFeasible: boolean | undefined;
  if (scenario.proposedReplacement) {
    const { removeKey, addSigner } = scenario.proposedReplacement;
    assertValidPublicKey(addSigner.key, 'proposedReplacement.addSigner.key');
    assertWeight(addSigner.weight, 'proposedReplacement.addSigner.weight');

    const alreadyPresent = (state.signers ?? []).some(
      (s) => s.key === addSigner.key && s.key !== removeKey && s.weight > 0,
    );
    const postReplacementWeight =
      remainingTrustedWeight -
      (remainingTrusted.find((s) => s.key === removeKey)?.weight ?? 0) +
      addSigner.weight;
    replacementFeasible =
      canAuthorizeSetOptions &&
      !alreadyPresent &&
      addSigner.key !== policy.accountId &&
      postReplacementWeight >= thresholds.high;
    if (!replacementFeasible) {
      warnings.push(
        `Proposed replacement of ${removeKey} with ${addSigner.key} is not feasible under current authorization or produces insufficient post-recovery weight (${postReplacementWeight} < ${thresholds.high}).`,
      );
    }
  }

  let classification: RecoveryReadinessClassification;
  let classificationExplanation: string;

  if (!canAuthorizeSetOptions || replacementFeasible === false) {
    classification = 'RECOVERY_BLOCKED';
    classificationExplanation = !canAuthorizeSetOptions
      ? `Remaining trusted signer weight (${remainingTrustedWeight}) is below the required high threshold (${thresholds.high}) needed to authorize SetOptions recovery.`
      : 'Proposed signer replacement cannot be safely authorized or leaves the account below high threshold.';
  } else if (
    hasCompromise ||
    alignment.unexpectedOnChainSigners.length > 0 ||
    !alignment.thresholdsMatch
  ) {
    classification = 'RECOVERY_REVIEW_REQUIRED';
    classificationExplanation = hasCompromise
      ? `Remaining trusted signers (${remainingTrustedWeight} >= ${thresholds.high}) can authorize revocation, but key compromise requires immediate security review and containment.`
      : 'Recovery is mathematically possible, but on-chain configuration differs from the approved recovery policy and requires review.';
  } else if (
    !meetsPolicyRecoveryWeight ||
    criticalDependencies.length > 0 ||
    !backupSignersSufficientAlone
  ) {
    classification = 'LIMITED_RECOVERY';
    classificationExplanation = `Recovery transaction can be authorized (${remainingTrustedWeight} >= ${thresholds.high}), but resilience is reduced (criticalDependencies=${criticalDependencies.length}, backupAloneSufficient=${String(backupSignersSufficientAlone)}).`;
  } else {
    classification = 'RECOVERY_READY';
    classificationExplanation = `Remaining trusted weight (${remainingTrustedWeight}) and backup signers (${remainingBackupWeight}) satisfy high threshold (${thresholds.high}) with zero single-signer recovery dependencies.`;
  }

  const actionPlan = buildRecoveryActionPlan(
    scenario,
    canAuthorizeSetOptions,
    remainingTrustedWeight,
    thresholds.high,
    Array.from(compromisedSet),
  );

  return {
    accountId: policy.accountId,
    network: policy.network,
    policyVersion: policy.policyVersion,
    capturedAt: state.capturedAt,
    scenario,
    classification,
    classificationExplanation,
    alignment,
    remainingTrustedWeight,
    remainingBackupWeight,
    requiredThresholds: thresholds,
    requiredRecoveryAuthWeight,
    canAuthorizeRecoveryTransaction: canAuthorizeSetOptions,
    backupSignersSufficientAlone,
    requiresUnavailableSigner,
    replacementFeasible,
    criticalDependencies,
    actionPlan,
    warnings,
    disclaimer:
      'Snapshot-based read-only disaster recovery plan. Account state may change on-chain before recovery is attempted; never executes SetOptions or generates secret keys.',
  };
}

export function formatRecoveryReport(report: RecoveryReadinessReport): string {
  const lines: string[] = [
    `=== Account Recovery Readiness Report: ${report.scenario.description} ===`,
    `Account          : ${report.accountId} (${report.network}) | Policy v${report.policyVersion}`,
    `Classification   : ${report.classification}`,
    `Explanation      : ${report.classificationExplanation}`,
    `Remaining Weight : trusted=${report.remainingTrustedWeight ?? 'N/A'}, backup=${report.remainingBackupWeight ?? 'N/A'}, requiredHigh=${report.requiredThresholds?.high ?? 'N/A'}`,
    `Can Auth Recovery: ${String(report.canAuthorizeRecoveryTransaction)} | Backup Sufficient Alone: ${String(report.backupSignersSufficientAlone)}`,
  ];
  if (report.criticalDependencies.length > 0) {
    lines.push(`Critical Deps    : ${report.criticalDependencies.join(', ')}`);
  }
  if (report.warnings.length > 0) {
    lines.push('Warnings:');
    for (const w of report.warnings) {
      lines.push(`  - ${w}`);
    }
  }
  lines.push('Suggested Recovery Sequence (Read-Only):');
  for (const step of report.actionPlan) {
    lines.push(`  ${step.stepNumber}. ${step.title}: ${step.detail}`);
  }
  return lines.join('\n');
}

export interface RunOptions {
  json?: boolean;
}

export async function run(options: RunOptions = {}): Promise<RecoveryReadinessReport[]> {
  const accountId = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
  const primary1 = 'GB6NVEN5HSUBKMYCE5ZOWSK5K23TBWRUQLZY3KNMXUZ3AQ2ESC4MY4AQ';
  const primary2 = 'GAIH3ULLFQ4DGSECF2AR555KZ4KNDGEKN4AFI4SU2M7B43MGK3QJZNSR';
  const backup1 = 'GBDEVU63Y6NTHJQQZIKVTC23NWLQVP3WJ2RI2OTSJTNYOIGICST6DUXR';
  const backup2 = 'GC5SXLNAM3C4NMGK2PXK4R34B5GNZ47FYQ24ZIBFDFOCU6D4KBN4POAE';
  const replacementKey = 'GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI';

  const policy: RecoveryPolicy = {
    policyVersion: '2026.12',
    accountId,
    network: 'testnet',
    masterWeight: 1,
    thresholds: { low: 1, medium: 2, high: 2 },
    signers: [
      { key: primary1, weight: 1, role: 'primary', label: 'ops-primary-1' },
      { key: primary2, weight: 1, role: 'primary', label: 'ops-primary-2' },
      { key: backup1, weight: 1, role: 'backup', label: 'cold-backup-1' },
      { key: backup2, weight: 1, role: 'backup', label: 'cold-backup-2' },
    ],
    minPrimarySigners: 2,
    minBackupSigners: 2,
    minRecoveryWeight: 2,
  };

  const healthyState: CurrentAccountAuthState = {
    accountId,
    network: 'testnet',
    capturedAt: '2026-12-20T08:45:00Z',
    available: true,
    masterWeight: 1,
    thresholds: { low: 1, medium: 2, high: 2 },
    signers: [
      { key: primary1, weight: 1 },
      { key: primary2, weight: 1 },
      { key: backup1, weight: 1 },
      { key: backup2, weight: 1 },
    ],
  };

  const weakBackupState: CurrentAccountAuthState = {
    ...healthyState,
    masterWeight: 0,
    thresholds: { low: 1, medium: 2, high: 3 },
    signers: [
      { key: primary1, weight: 2 },
      { key: primary2, weight: 1 },
      { key: backup1, weight: 1 },
      { key: backup2, weight: 0 },
    ],
  };

  const incompleteState: CurrentAccountAuthState = {
    accountId,
    network: 'testnet',
    capturedAt: '2026-12-20T08:45:00Z',
    available: false,
    errorMessage: 'Horizon timeout while fetching account signers.',
  };

  const reports: RecoveryReadinessReport[] = [
    simulateRecoveryReadiness(policy, healthyState, {
      type: 'BASELINE_READINESS',
      description: '1. Multisignature account with sufficient backup signers',
    }),
    simulateRecoveryReadiness(policy, healthyState, {
      type: 'LOSS_OF_ONE_PRIMARY',
      description: '2. Loss of one primary signer',
      lostSignerKeys: [primary1],
    }),
    simulateRecoveryReadiness(policy, healthyState, {
      type: 'LOSS_OF_MULTIPLE_SIGNERS',
      description: '3. Loss of multiple signers (both primaries + backup1)',
      lostSignerKeys: [primary1, primary2, backup1],
    }),
    simulateRecoveryReadiness(policy, weakBackupState, {
      type: 'RECOVERY_USING_BACKUPS',
      description: '4. Insufficient backup signer weight when primaries are lost',
      lostSignerKeys: [primary1, primary2],
    }),
    simulateRecoveryReadiness(policy, healthyState, {
      type: 'PROPOSED_SIGNER_REPLACEMENT',
      description: '5. Proposed replacement of compromised primary signer',
      compromisedSignerKeys: [primary1],
      proposedReplacement: {
        removeKey: primary1,
        addSigner: {
          key: replacementKey,
          weight: 1,
          role: 'primary',
          label: 'ops-primary-replacement',
        },
      },
    }),
    simulateRecoveryReadiness(policy, healthyState, {
      type: 'LOSS_OF_MASTER_KEY',
      description: '6. Unavailable master-key authority',
      masterKeyUnavailable: true,
    }),
    simulateRecoveryReadiness(policy, incompleteState, {
      type: 'LOSS_OF_ONE_PRIMARY',
      description: '7. Indeterminate scenario with unavailable Horizon data',
      lostSignerKeys: [primary1],
    }),
  ];

  if (options.json) {
    console.log(JSON.stringify(reports, null, 2));
  } else {
    for (const report of reports) {
      console.log(formatRecoveryReport(report));
      console.log('');
    }
  }

  return reports;
}

if (require.main === module) {
  run().catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  });
}
