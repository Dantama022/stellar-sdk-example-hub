import { StrKey } from '@stellar/stellar-sdk';

export type SecurityNetwork = 'testnet' | 'public' | 'futurenet' | 'standalone' | 'custom';

export interface SecurityNetworkConfig {
  network: SecurityNetwork;
  horizonUrl: string;
}

export interface ProfileSigner {
  key: string;
  weight: number;
  type: 'ed25519_public_key' | 'sha256_hash' | 'preauth_tx' | 'ed25519_signed_payload';
}

export interface ProfileTrustline {
  assetCode: string;
  assetIssuer: string;
  isAuthorized: boolean;
  isAuthorizedToMaintainLiabilities: boolean;
  isClawbackEnabled: boolean;
  balance: string;
}

export interface AccountSecurityProfile {
  accountId: string;
  network: SecurityNetworkConfig;
  collectedAt: string;
  masterWeight?: number;
  thresholds?: {
    low?: number;
    medium?: number;
    high?: number;
  };
  signers?: ProfileSigner[];
  flags?: {
    authRequired?: boolean;
    authRevocable?: boolean;
    authImmutable?: boolean;
    authClawbackEnabled?: boolean;
  };
  homeDomain?: string;
  trustlines?: ProfileTrustline[];
  numSponsoring?: number;
  numSponsored?: number;
  dataEntries?: Record<string, string>;
}

export type PolicySeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type CheckOutcome = 'PASS' | 'WARN' | 'FAIL' | 'INDETERMINATE';

export type PostureClassification =
  'STRONG' | 'ACCEPTABLE' | 'NEEDS_REVIEW' | 'WEAK' | 'CRITICAL' | 'INDETERMINATE';

export interface PolicyCheckSettings {
  enabled: boolean;
  weight: number;
  severity: PolicySeverity;
}

export interface SecurityPolicyProfile {
  profileName: string;
  version: string;
  checks: {
    minSignerCount: PolicyCheckSettings & { minActiveSigners: number };
    requiredThresholds: PolicyCheckSettings & {
      minLow: number;
      minMedium: number;
      minHigh: number;
    };
    masterKeyRestriction: PolicyCheckSettings & { maxMasterWeight: number };
    approvedSigners: PolicyCheckSettings & { approvedKeys: string[] };
    signerWeightDistribution: PolicyCheckSettings & {
      maxSingleSignerShareRatio: number;
      disallowUnilateralHighThreshold: boolean;
    };
    accountAuthFlags: PolicyCheckSettings & {
      requireAuthRevocable?: boolean;
      requireAuthRequired?: boolean;
      disallowAuthImmutable?: boolean;
    };
    trustlineExposure: PolicyCheckSettings & {
      maxUnauthorizedTrustlines: number;
      maxClawbackEnabledTrustlines: number;
    };
    sponsorshipExposure: PolicyCheckSettings & {
      maxNumSponsoring: number;
      maxNumSponsored: number;
    };
    requiredMetadata: PolicyCheckSettings & {
      requireHomeDomain: boolean;
      expectedHomeDomain?: string;
      requiredDataKeys: string[];
    };
  };
  classificationThresholds: {
    strongMinScore: number;
    acceptableMinScore: number;
    needsReviewMinScore: number;
  };
}

export interface PolicyCheckEvidence {
  policyId: string;
  description: string;
  observedValue: string;
  expectedValue: string;
  result: CheckOutcome;
  severity: PolicySeverity;
  weight: number;
  earnedWeight: number;
  evidenceSource: 'on_chain_account_snapshot';
  remediation: string;
}

export interface ScoreBreakdown {
  numericScore: number;
  maxPossibleWeight: number;
  earnedWeight: number;
  passedCount: number;
  warnCount: number;
  failedCount: number;
  indeterminateCount: number;
  criticalFailureIds: string[];
  scoreMaskedCriticalFailure: boolean;
}

export interface SecurityPostureReport {
  accountId: string;
  network: SecurityNetwork;
  horizonUrl: string;
  collectedAt: string;
  policyProfileName: string;
  policyVersion: string;
  classification: PostureClassification;
  score: ScoreBreakdown;
  evidence: PolicyCheckEvidence[];
  scopeNotice: string;
  disclaimer: string;
}

export function createDefaultInstitutionalPolicy(approvedKeys: string[]): SecurityPolicyProfile {
  return {
    profileName: 'institutional-multisig-standard',
    version: '1.0.0',
    checks: {
      minSignerCount: {
        enabled: true,
        weight: 15,
        severity: 'HIGH',
        minActiveSigners: 3,
      },
      requiredThresholds: {
        enabled: true,
        weight: 20,
        severity: 'CRITICAL',
        minLow: 1,
        minMedium: 2,
        minHigh: 2,
      },
      masterKeyRestriction: {
        enabled: true,
        weight: 15,
        severity: 'CRITICAL',
        maxMasterWeight: 1,
      },
      approvedSigners: {
        enabled: true,
        weight: 15,
        severity: 'CRITICAL',
        approvedKeys,
      },
      signerWeightDistribution: {
        enabled: true,
        weight: 15,
        severity: 'HIGH',
        maxSingleSignerShareRatio: 0.5,
        disallowUnilateralHighThreshold: true,
      },
      accountAuthFlags: {
        enabled: true,
        weight: 5,
        severity: 'MEDIUM',
        requireAuthRevocable: true,
      },
      trustlineExposure: {
        enabled: true,
        weight: 5,
        severity: 'MEDIUM',
        maxUnauthorizedTrustlines: 0,
        maxClawbackEnabledTrustlines: 0,
      },
      sponsorshipExposure: {
        enabled: true,
        weight: 5,
        severity: 'LOW',
        maxNumSponsoring: 5,
        maxNumSponsored: 5,
      },
      requiredMetadata: {
        enabled: true,
        weight: 5,
        severity: 'LOW',
        requireHomeDomain: true,
        requiredDataKeys: ['custody_tier'],
      },
    },
    classificationThresholds: {
      strongMinScore: 90,
      acceptableMinScore: 75,
      needsReviewMinScore: 55,
    },
  };
}

export function validateSecurityPolicyProfile(policy: SecurityPolicyProfile): void {
  if (!policy.profileName || policy.profileName.trim().length === 0) {
    throw new Error('SecurityPolicyProfile requires a non-empty profileName.');
  }
  const { strongMinScore, acceptableMinScore, needsReviewMinScore } =
    policy.classificationThresholds;
  if (
    strongMinScore < acceptableMinScore ||
    acceptableMinScore < needsReviewMinScore ||
    needsReviewMinScore < 0 ||
    strongMinScore > 100
  ) {
    throw new Error(
      'Invalid classificationThresholds: must satisfy 0 <= needsReviewMinScore <= acceptableMinScore <= strongMinScore <= 100.',
    );
  }
  const allChecks: PolicyCheckSettings[] = Object.values(policy.checks);
  const enabledChecks = allChecks.filter((c) => c.enabled);
  if (enabledChecks.length === 0) {
    throw new Error('SecurityPolicyProfile must have at least one enabled check.');
  }
  for (const check of enabledChecks) {
    if (!Number.isFinite(check.weight) || check.weight <= 0) {
      throw new Error('Enabled security policy checks must have a positive finite weight.');
    }
  }
  for (const key of policy.checks.approvedSigners.approvedKeys) {
    if (key.startsWith('S') || !StrKey.isValidEd25519PublicKey(key)) {
      throw new Error(`Invalid or secret key in approvedSigners policy: '${key}'.`);
    }
  }
}

function validateProfileBasics(profile: AccountSecurityProfile): void {
  if (!StrKey.isValidEd25519PublicKey(profile.accountId)) {
    throw new Error(`Invalid Stellar accountId: '${profile.accountId}'.`);
  }
  if (!profile.network.horizonUrl || !/^https?:\/\//i.test(profile.network.horizonUrl)) {
    throw new Error('Explicit Horizon URL is required in AccountSecurityProfile.');
  }
}

function activeSignerList(profile: AccountSecurityProfile): Array<{ key: string; weight: number }> {
  const list: Array<{ key: string; weight: number }> = [];
  if (typeof profile.masterWeight === 'number' && profile.masterWeight > 0) {
    list.push({ key: profile.accountId, weight: profile.masterWeight });
  }
  for (const s of profile.signers ?? []) {
    if (s.weight > 0) {
      list.push({ key: s.key, weight: s.weight });
    }
  }
  return list;
}

/**
 * Evaluate all enabled checks deterministically against the collected on-chain snapshot.
 */
export function evaluateSecurityChecks(
  profile: AccountSecurityProfile,
  policy: SecurityPolicyProfile,
): PolicyCheckEvidence[] {
  validateProfileBasics(profile);
  validateSecurityPolicyProfile(policy);

  const evidence: PolicyCheckEvidence[] = [];
  const hasSignerData = typeof profile.masterWeight === 'number' && Array.isArray(profile.signers);
  const hasThresholdData =
    typeof profile.thresholds?.low === 'number' &&
    typeof profile.thresholds?.medium === 'number' &&
    typeof profile.thresholds?.high === 'number';

  // 1. Minimum signer count
  const cMinSigners = policy.checks.minSignerCount;
  if (cMinSigners.enabled) {
    if (!hasSignerData) {
      evidence.push({
        policyId: 'MIN_SIGNER_COUNT',
        description: 'Account must have a minimum number of active positive-weight signers.',
        observedValue: 'UNAVAILABLE',
        expectedValue: `>= ${cMinSigners.minActiveSigners} active signers`,
        result: 'INDETERMINATE',
        severity: cMinSigners.severity,
        weight: cMinSigners.weight,
        earnedWeight: 0,
        evidenceSource: 'on_chain_account_snapshot',
        remediation: 'Retrieve complete Horizon signer data before assessing signer count.',
      });
    } else {
      const activeCount = activeSignerList(profile).length;
      const passed = activeCount >= cMinSigners.minActiveSigners;
      evidence.push({
        policyId: 'MIN_SIGNER_COUNT',
        description: 'Account must have a minimum number of active positive-weight signers.',
        observedValue: `${activeCount} active signer(s)`,
        expectedValue: `>= ${cMinSigners.minActiveSigners} active signers`,
        result: passed ? 'PASS' : 'FAIL',
        severity: cMinSigners.severity,
        weight: cMinSigners.weight,
        earnedWeight: passed ? cMinSigners.weight : 0,
        evidenceSource: 'on_chain_account_snapshot',
        remediation: passed
          ? 'None.'
          : `Add backup signers so at least ${cMinSigners.minActiveSigners} active signers share custody.`,
      });
    }
  }

  // 2. Required authorization thresholds
  const cThresh = policy.checks.requiredThresholds;
  if (cThresh.enabled) {
    if (!hasThresholdData) {
      evidence.push({
        policyId: 'REQUIRED_THRESHOLDS',
        description: 'Low, medium, and high thresholds must meet policy minimums.',
        observedValue: 'UNAVAILABLE',
        expectedValue: `L>=${cThresh.minLow}, M>=${cThresh.minMedium}, H>=${cThresh.minHigh}`,
        result: 'INDETERMINATE',
        severity: cThresh.severity,
        weight: cThresh.weight,
        earnedWeight: 0,
        evidenceSource: 'on_chain_account_snapshot',
        remediation: 'Retrieve complete account threshold metadata from Horizon.',
      });
    } else {
      const low = profile.thresholds?.low ?? 0;
      const med = profile.thresholds?.medium ?? 0;
      const high = profile.thresholds?.high ?? 0;
      const passed = low >= cThresh.minLow && med >= cThresh.minMedium && high >= cThresh.minHigh;
      evidence.push({
        policyId: 'REQUIRED_THRESHOLDS',
        description: 'Low, medium, and high thresholds must meet policy minimums.',
        observedValue: `L=${low}, M=${med}, H=${high}`,
        expectedValue: `L>=${cThresh.minLow}, M>=${cThresh.minMedium}, H>=${cThresh.minHigh}`,
        result: passed ? 'PASS' : 'FAIL',
        severity: cThresh.severity,
        weight: cThresh.weight,
        earnedWeight: passed ? cThresh.weight : 0,
        evidenceSource: 'on_chain_account_snapshot',
        remediation: passed
          ? 'None.'
          : 'Raise account thresholds via SetOptions after confirming sufficient combined signer weight.',
      });
    }
  }

  // 3. Master-key weight restriction
  const cMaster = policy.checks.masterKeyRestriction;
  if (cMaster.enabled) {
    if (typeof profile.masterWeight !== 'number') {
      evidence.push({
        policyId: 'MASTER_KEY_WEIGHT_RESTRICTION',
        description: 'Master key weight must not exceed the configured ceiling.',
        observedValue: 'UNAVAILABLE',
        expectedValue: `masterWeight <= ${cMaster.maxMasterWeight}`,
        result: 'INDETERMINATE',
        severity: cMaster.severity,
        weight: cMaster.weight,
        earnedWeight: 0,
        evidenceSource: 'on_chain_account_snapshot',
        remediation: 'Fetch account master key weight before evaluating this policy.',
      });
    } else {
      const passed = profile.masterWeight <= cMaster.maxMasterWeight;
      evidence.push({
        policyId: 'MASTER_KEY_WEIGHT_RESTRICTION',
        description: 'Master key weight must not exceed the configured ceiling.',
        observedValue: `masterWeight=${profile.masterWeight}`,
        expectedValue: `masterWeight <= ${cMaster.maxMasterWeight}`,
        result: passed ? 'PASS' : 'FAIL',
        severity: cMaster.severity,
        weight: cMaster.weight,
        earnedWeight: passed ? cMaster.weight : 0,
        evidenceSource: 'on_chain_account_snapshot',
        remediation: passed
          ? 'None.'
          : `Reduce masterWeight to ${cMaster.maxMasterWeight} or lower via SetOptions.`,
      });
    }
  }

  // 4. Approved signer identities
  const cApproved = policy.checks.approvedSigners;
  if (cApproved.enabled) {
    if (!Array.isArray(profile.signers)) {
      evidence.push({
        policyId: 'APPROVED_SIGNER_IDENTITIES',
        description: 'All additional signers must belong to the approved allow-list.',
        observedValue: 'UNAVAILABLE',
        expectedValue: `All signers in allow-list (${cApproved.approvedKeys.length} keys)`,
        result: 'INDETERMINATE',
        severity: cApproved.severity,
        weight: cApproved.weight,
        earnedWeight: 0,
        evidenceSource: 'on_chain_account_snapshot',
        remediation: 'Fetch complete signer list from Horizon before evaluating allow-list.',
      });
    } else {
      const allowSet = new Set(cApproved.approvedKeys);
      const unapproved = profile.signers.filter((s) => s.weight > 0 && !allowSet.has(s.key));
      const passed = unapproved.length === 0;
      evidence.push({
        policyId: 'APPROVED_SIGNER_IDENTITIES',
        description: 'All additional signers must belong to the approved allow-list.',
        observedValue: passed
          ? `All ${profile.signers.length} additional signer(s) approved`
          : `${unapproved.length} unapproved signer(s): ${unapproved.map((s) => s.key).join(', ')}`,
        expectedValue: '0 unapproved signers',
        result: passed ? 'PASS' : 'FAIL',
        severity: cApproved.severity,
        weight: cApproved.weight,
        earnedWeight: passed ? cApproved.weight : 0,
        evidenceSource: 'on_chain_account_snapshot',
        remediation: passed
          ? 'None.'
          : 'Investigate unapproved signers (difference does not itself prove compromise) and update allow-list or remove unauthorized signers after review.',
      });
    }
  }

  // 5. Signer weight distribution
  const cDist = policy.checks.signerWeightDistribution;
  if (cDist.enabled) {
    if (!hasSignerData || !hasThresholdData) {
      evidence.push({
        policyId: 'SIGNER_WEIGHT_DISTRIBUTION',
        description:
          'No single signer should dominate total weight or unilaterally satisfy high threshold.',
        observedValue: 'UNAVAILABLE',
        expectedValue: `maxShare <= ${cDist.maxSingleSignerShareRatio}`,
        result: 'INDETERMINATE',
        severity: cDist.severity,
        weight: cDist.weight,
        earnedWeight: 0,
        evidenceSource: 'on_chain_account_snapshot',
        remediation: 'Provide complete signers and thresholds to analyze weight distribution.',
      });
    } else {
      const active = activeSignerList(profile);
      const totalWeight = active.reduce((sum, s) => sum + s.weight, 0);
      const maxWeight = active.reduce((max, s) => Math.max(max, s.weight), 0);
      const maxShare = totalWeight > 0 ? maxWeight / totalWeight : 1;
      const highThresh = profile.thresholds?.high ?? 0;
      const unilateralHigh =
        cDist.disallowUnilateralHighThreshold && highThresh > 0 && maxWeight >= highThresh;
      const shareExceeded = maxShare > cDist.maxSingleSignerShareRatio;
      const passed = totalWeight > 0 && !unilateralHigh && !shareExceeded;
      evidence.push({
        policyId: 'SIGNER_WEIGHT_DISTRIBUTION',
        description:
          'No single signer should dominate total weight or unilaterally satisfy high threshold.',
        observedValue: `maxWeight=${maxWeight}/${totalWeight} (share=${maxShare.toFixed(2)}), unilateralHigh=${String(unilateralHigh)}`,
        expectedValue: `share <= ${cDist.maxSingleSignerShareRatio.toFixed(2)}, unilateralHigh=false`,
        result: passed ? 'PASS' : 'FAIL',
        severity: cDist.severity,
        weight: cDist.weight,
        earnedWeight: passed ? cDist.weight : 0,
        evidenceSource: 'on_chain_account_snapshot',
        remediation: passed
          ? 'None.'
          : 'Rebalance signer weights and high threshold so no individual key holds unilateral control.',
      });
    }
  }

  // 6. Account authorization flags
  const cFlags = policy.checks.accountAuthFlags;
  if (cFlags.enabled) {
    if (!profile.flags) {
      evidence.push({
        policyId: 'ACCOUNT_AUTH_FLAGS',
        description: 'Account authorization flags must match policy requirements.',
        observedValue: 'UNAVAILABLE',
        expectedValue: 'Configured account flags',
        result: 'INDETERMINATE',
        severity: cFlags.severity,
        weight: cFlags.weight,
        earnedWeight: 0,
        evidenceSource: 'on_chain_account_snapshot',
        remediation: 'Retrieve Horizon account flags object.',
      });
    } else {
      const mismatches: string[] = [];
      if (cFlags.requireAuthRevocable && !profile.flags.authRevocable) {
        mismatches.push('authRevocable=false');
      }
      if (cFlags.requireAuthRequired && !profile.flags.authRequired) {
        mismatches.push('authRequired=false');
      }
      if (cFlags.disallowAuthImmutable && profile.flags.authImmutable) {
        mismatches.push('authImmutable=true');
      }
      const passed = mismatches.length === 0;
      evidence.push({
        policyId: 'ACCOUNT_AUTH_FLAGS',
        description: 'Account authorization flags must match policy requirements.',
        observedValue: passed ? 'All required flags satisfied' : mismatches.join(', '),
        expectedValue: 'Policy flag rules satisfied',
        result: passed ? 'PASS' : 'WARN',
        severity: cFlags.severity,
        weight: cFlags.weight,
        earnedWeight: passed ? cFlags.weight : Math.floor(cFlags.weight / 2),
        evidenceSource: 'on_chain_account_snapshot',
        remediation: passed ? 'None.' : 'Review and align account flags with custody policy.',
      });
    }
  }

  // 7. Trustline exposure controls
  const cTrust = policy.checks.trustlineExposure;
  if (cTrust.enabled) {
    if (!Array.isArray(profile.trustlines)) {
      evidence.push({
        policyId: 'TRUSTLINE_EXPOSURE_CONTROLS',
        description: 'Unauthorized or clawback-enabled trustline exposure must stay within limits.',
        observedValue: 'UNAVAILABLE',
        expectedValue: `unauthorized <= ${cTrust.maxUnauthorizedTrustlines}, clawback <= ${cTrust.maxClawbackEnabledTrustlines}`,
        result: 'INDETERMINATE',
        severity: cTrust.severity,
        weight: cTrust.weight,
        earnedWeight: 0,
        evidenceSource: 'on_chain_account_snapshot',
        remediation: 'Retrieve account trustline balances from Horizon.',
      });
    } else {
      const unauthorizedCount = profile.trustlines.filter((t) => !t.isAuthorized).length;
      const clawbackCount = profile.trustlines.filter((t) => t.isClawbackEnabled).length;
      const passed =
        unauthorizedCount <= cTrust.maxUnauthorizedTrustlines &&
        clawbackCount <= cTrust.maxClawbackEnabledTrustlines;
      evidence.push({
        policyId: 'TRUSTLINE_EXPOSURE_CONTROLS',
        description: 'Unauthorized or clawback-enabled trustline exposure must stay within limits.',
        observedValue: `unauthorized=${unauthorizedCount}, clawback=${clawbackCount}`,
        expectedValue: `unauthorized <= ${cTrust.maxUnauthorizedTrustlines}, clawback <= ${cTrust.maxClawbackEnabledTrustlines}`,
        result: passed ? 'PASS' : 'WARN',
        severity: cTrust.severity,
        weight: cTrust.weight,
        earnedWeight: passed ? cTrust.weight : 0,
        evidenceSource: 'on_chain_account_snapshot',
        remediation: passed
          ? 'None.'
          : 'Audit unauthorized or clawback-enabled assets held on this account.',
      });
    }
  }

  // 8. Sponsorship exposure
  const cSponsor = policy.checks.sponsorshipExposure;
  if (cSponsor.enabled) {
    if (typeof profile.numSponsoring !== 'number' || typeof profile.numSponsored !== 'number') {
      evidence.push({
        policyId: 'SPONSORSHIP_EXPOSURE',
        description: 'Account reserve sponsorship relationships must remain within bounds.',
        observedValue: 'UNAVAILABLE',
        expectedValue: `sponsoring <= ${cSponsor.maxNumSponsoring}, sponsored <= ${cSponsor.maxNumSponsored}`,
        result: 'INDETERMINATE',
        severity: cSponsor.severity,
        weight: cSponsor.weight,
        earnedWeight: 0,
        evidenceSource: 'on_chain_account_snapshot',
        remediation: 'Collect num_sponsoring and num_sponsored from Horizon.',
      });
    } else {
      const passed =
        profile.numSponsoring <= cSponsor.maxNumSponsoring &&
        profile.numSponsored <= cSponsor.maxNumSponsored;
      evidence.push({
        policyId: 'SPONSORSHIP_EXPOSURE',
        description: 'Account reserve sponsorship relationships must remain within bounds.',
        observedValue: `sponsoring=${profile.numSponsoring}, sponsored=${profile.numSponsored}`,
        expectedValue: `sponsoring <= ${cSponsor.maxNumSponsoring}, sponsored <= ${cSponsor.maxNumSponsored}`,
        result: passed ? 'PASS' : 'WARN',
        severity: cSponsor.severity,
        weight: cSponsor.weight,
        earnedWeight: passed ? cSponsor.weight : 0,
        evidenceSource: 'on_chain_account_snapshot',
        remediation: passed
          ? 'None.'
          : 'Review sponsored reserve dependencies to avoid unexpected reserve locks.',
      });
    }
  }

  // 9. Required metadata (home domain + account data entries)
  const cMeta = policy.checks.requiredMetadata;
  if (cMeta.enabled) {
    const missingItems: string[] = [];
    if (cMeta.requireHomeDomain) {
      if (!profile.homeDomain || profile.homeDomain.trim().length === 0) {
        missingItems.push('homeDomain');
      } else if (cMeta.expectedHomeDomain && profile.homeDomain !== cMeta.expectedHomeDomain) {
        missingItems.push(`homeDomain!=${cMeta.expectedHomeDomain}`);
      }
    }
    const entries = profile.dataEntries ?? {};
    for (const reqKey of cMeta.requiredDataKeys) {
      if (!(reqKey in entries)) {
        missingItems.push(`data:${reqKey}`);
      }
    }
    const passed = missingItems.length === 0;
    evidence.push({
      policyId: 'REQUIRED_ACCOUNT_METADATA',
      description: 'Required home domain and account data keys must be present.',
      observedValue: passed
        ? 'All required metadata present'
        : `Missing: ${missingItems.join(', ')}`,
      expectedValue: `homeDomain=${String(cMeta.requireHomeDomain)}, keys=[${cMeta.requiredDataKeys.join(', ')}]`,
      result: passed ? 'PASS' : 'WARN',
      severity: cMeta.severity,
      weight: cMeta.weight,
      earnedWeight: passed ? cMeta.weight : 0,
      evidenceSource: 'on_chain_account_snapshot',
      remediation: passed
        ? 'None.'
        : 'Populate required homeDomain or ManageData entries via governance workflow.',
    });
  }

  return evidence;
}

/**
 * Compute deterministic posture score and classification without letting a high aggregate score
 * ever conceal a CRITICAL security failure or missing required data.
 */
export function calculateSecurityPosture(
  profile: AccountSecurityProfile,
  policy: SecurityPolicyProfile,
): SecurityPostureReport {
  const evidence = evaluateSecurityChecks(profile, policy);
  const maxPossibleWeight = evidence.reduce((acc, e) => acc + e.weight, 0);
  const earnedWeight = evidence.reduce((acc, e) => acc + e.earnedWeight, 0);
  const numericScore =
    maxPossibleWeight > 0 ? Math.round((earnedWeight / maxPossibleWeight) * 100) : 0;

  const passedCount = evidence.filter((e) => e.result === 'PASS').length;
  const warnCount = evidence.filter((e) => e.result === 'WARN').length;
  const failedCount = evidence.filter((e) => e.result === 'FAIL').length;
  const indeterminateCount = evidence.filter((e) => e.result === 'INDETERMINATE').length;
  const criticalFailureIds = evidence
    .filter((e) => e.result === 'FAIL' && e.severity === 'CRITICAL')
    .map((e) => e.policyId);

  const hasCriticalIndeterminate = evidence.some(
    (e) => e.result === 'INDETERMINATE' && (e.severity === 'CRITICAL' || e.severity === 'HIGH'),
  );

  let classification: PostureClassification;
  if (criticalFailureIds.length > 0) {
    classification = 'CRITICAL';
  } else if (hasCriticalIndeterminate || indeterminateCount > 0) {
    classification = 'INDETERMINATE';
  } else if (numericScore >= policy.classificationThresholds.strongMinScore && failedCount === 0) {
    classification = 'STRONG';
  } else if (numericScore >= policy.classificationThresholds.acceptableMinScore) {
    classification = 'ACCEPTABLE';
  } else if (numericScore >= policy.classificationThresholds.needsReviewMinScore) {
    classification = 'NEEDS_REVIEW';
  } else {
    classification = 'WEAK';
  }

  const scoreMaskedCriticalFailure =
    criticalFailureIds.length > 0 &&
    numericScore >= policy.classificationThresholds.acceptableMinScore;

  return {
    accountId: profile.accountId,
    network: profile.network.network,
    horizonUrl: profile.network.horizonUrl,
    collectedAt: profile.collectedAt,
    policyProfileName: policy.profileName,
    policyVersion: policy.version,
    classification,
    score: {
      numericScore,
      maxPossibleWeight,
      earnedWeight,
      passedCount,
      warnCount,
      failedCount,
      indeterminateCount,
      criticalFailureIds,
      scoreMaskedCriticalFailure,
    },
    evidence,
    scopeNotice:
      'Evaluates on-chain observable Stellar account state only; off-chain custody, HSM controls, and key storage practices must be audited separately.',
    disclaimer:
      'Internal security posture assessment indicator only; a numerical score does not guarantee account safety or regulatory compliance.',
  };
}

export function exportComplianceEvidenceJson(report: SecurityPostureReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatSecurityPostureReport(title: string, report: SecurityPostureReport): string {
  const lines: string[] = [
    `=== Stellar Account Security Posture Audit: ${title} ===`,
    `Account        : ${report.accountId} (${report.network})`,
    `Policy Profile : ${report.policyProfileName} v${report.policyVersion}`,
    `Classification : ${report.classification} | Score: ${report.score.numericScore}/100 (${report.score.earnedWeight}/${report.score.maxPossibleWeight} pts)`,
    `Checks Summary : PASS=${report.score.passedCount}, WARN=${report.score.warnCount}, FAIL=${report.score.failedCount}, INDETERMINATE=${report.score.indeterminateCount}`,
  ];
  if (report.score.criticalFailureIds.length > 0) {
    lines.push(
      `CRITICAL FAIL  : ${report.score.criticalFailureIds.join(', ')} (classification forced to CRITICAL regardless of numeric score)`,
    );
  }
  for (const e of report.evidence) {
    lines.push(
      `  [${e.result}] (${e.severity}, ${e.earnedWeight}/${e.weight}) ${e.policyId}: observed="${e.observedValue}" | expected="${e.expectedValue}"`,
    );
  }
  return lines.join('\n');
}

export interface RunOptions {
  json?: boolean;
}

export async function run(
  options: RunOptions = {},
): Promise<Array<{ scenario: string; report: SecurityPostureReport }>> {
  const accountId = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
  const signerA = 'GB6NVEN5HSUBKMYCE5ZOWSK5K23TBWRUQLZY3KNMXUZ3AQ2ESC4MY4AQ';
  const signerB = 'GAIH3ULLFQ4DGSECF2AR555KZ4KNDGEKN4AFI4SU2M7B43MGK3QJZNSR';
  const unapprovedSigner = 'GBDEVU63Y6NTHJQQZIKVTC23NWLQVP3WJ2RI2OTSJTNYOIGICST6DUXR';

  const net: SecurityNetworkConfig = {
    network: 'testnet',
    horizonUrl: 'https://horizon-testnet.stellar.org',
  };

  const institutionalPolicy = createDefaultInstitutionalPolicy([signerA, signerB]);

  const healthyProfile: AccountSecurityProfile = {
    accountId,
    network: net,
    collectedAt: '2026-12-20T08:40:00Z',
    masterWeight: 1,
    thresholds: { low: 1, medium: 2, high: 2 },
    signers: [
      { key: signerA, weight: 1, type: 'ed25519_public_key' },
      { key: signerB, weight: 1, type: 'ed25519_public_key' },
    ],
    flags: {
      authRequired: false,
      authRevocable: true,
      authImmutable: false,
      authClawbackEnabled: false,
    },
    homeDomain: 'treasury.example.org',
    trustlines: [
      {
        assetCode: 'USDC',
        assetIssuer: signerA,
        isAuthorized: true,
        isAuthorizedToMaintainLiabilities: true,
        isClawbackEnabled: false,
        balance: '10000.0000000',
      },
    ],
    numSponsoring: 0,
    numSponsored: 0,
    dataEntries: { custody_tier: 'tier1' },
  };

  const customLitePolicy: SecurityPolicyProfile = {
    ...createDefaultInstitutionalPolicy([signerA, signerB]),
    profileName: 'dev-sandbox-lightweight',
    version: '1.0.0',
    checks: {
      ...createDefaultInstitutionalPolicy([signerA, signerB]).checks,
      minSignerCount: { enabled: true, weight: 25, severity: 'MEDIUM', minActiveSigners: 2 },
      requiredMetadata: {
        enabled: false,
        weight: 5,
        severity: 'LOW',
        requireHomeDomain: false,
        requiredDataKeys: [],
      },
      accountAuthFlags: { enabled: false, weight: 5, severity: 'LOW' },
    },
  };

  const scenarios: Array<{
    scenario: string;
    profile: AccountSecurityProfile;
    policy: SecurityPolicyProfile;
  }> = [
    {
      scenario: '1. Well-configured institutional multisig account',
      profile: healthyProfile,
      policy: institutionalPolicy,
    },
    {
      scenario: '2. Insufficient signer distribution (concentrated weight)',
      profile: {
        ...healthyProfile,
        signers: [
          { key: signerA, weight: 3, type: 'ed25519_public_key' },
          { key: signerB, weight: 1, type: 'ed25519_public_key' },
        ],
      },
      policy: institutionalPolicy,
    },
    {
      scenario: '3. Unexpectedly weak authorization thresholds',
      profile: {
        ...healthyProfile,
        thresholds: { low: 1, medium: 1, high: 1 },
      },
      policy: institutionalPolicy,
    },
    {
      scenario: '4. Excessive master-key weight',
      profile: {
        ...healthyProfile,
        masterWeight: 4,
      },
      policy: institutionalPolicy,
    },
    {
      scenario: '5. Missing authorization information (INDETERMINATE)',
      profile: {
        accountId,
        network: net,
        collectedAt: '2026-12-20T08:40:00Z',
        homeDomain: 'treasury.example.org',
      },
      policy: institutionalPolicy,
    },
    {
      scenario: '6. Multiple simultaneous policy violations',
      profile: {
        ...healthyProfile,
        masterWeight: 3,
        thresholds: { low: 0, medium: 1, high: 1 },
        signers: [{ key: unapprovedSigner, weight: 2, type: 'ed25519_public_key' }],
        homeDomain: '',
        dataEntries: {},
      },
      policy: institutionalPolicy,
    },
    {
      scenario: '7. Custom lightweight developer sandbox policy',
      profile: {
        ...healthyProfile,
        homeDomain: '',
        dataEntries: {},
      },
      policy: customLitePolicy,
    },
  ];

  const results = scenarios.map((s) => ({
    scenario: s.scenario,
    report: calculateSecurityPosture(s.profile, s.policy),
  }));

  if (options.json) {
    console.log(JSON.stringify(results, null, 2));
  } else {
    for (const r of results) {
      console.log(formatSecurityPostureReport(r.scenario, r.report));
      console.log('');
    }
  }

  return results;
}

if (require.main === module) {
  run().catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  });
}
