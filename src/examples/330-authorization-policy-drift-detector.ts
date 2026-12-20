import { StrKey } from '@stellar/stellar-sdk';

export type NetworkKind = 'testnet' | 'public' | 'futurenet' | 'standalone' | 'custom';

export interface DriftNetworkConfig {
  network: NetworkKind;
  horizonUrl: string;
}

export type BaselineSignerType =
  'ed25519_public_key' | 'sha256_hash' | 'preauth_tx' | 'ed25519_signed_payload';

export interface BaselineSigner {
  key: string;
  weight: number;
  type: BaselineSignerType;
}

export interface ThresholdSettings {
  low: number;
  medium: number;
  high: number;
}

export interface AccountFlagSettings {
  authRequired: boolean;
  authRevocable: boolean;
  authImmutable: boolean;
  authClawbackEnabled: boolean;
}

export interface AuthorizationBaseline {
  baselineId: string;
  version: number;
  accountId: string;
  network: NetworkKind;
  createdAt: string;
  approvedBy: string;
  reason: string;
  masterWeight: number;
  thresholds: ThresholdSettings;
  signers: BaselineSigner[];
  flags: AccountFlagSettings;
}

export interface HorizonAccountPayload {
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

export interface AccountStateRetrieval {
  status: 'FOUND' | 'NOT_FOUND' | 'NETWORK_ERROR' | 'INCOMPLETE';
  accountId: string;
  network: DriftNetworkConfig;
  retrievedAt: string;
  masterWeight?: number;
  thresholds?: Partial<ThresholdSettings>;
  signers?: BaselineSigner[];
  flags?: Partial<AccountFlagSettings>;
  missingFields: string[];
  errorMessage?: string;
}

export interface HorizonAccountClient {
  fetchAccount(
    accountId: string,
    network: DriftNetworkConfig,
  ): Promise<{ found: boolean; record?: HorizonAccountPayload; error?: string }>;
}

export type DriftClassification =
  'NO_DRIFT' | 'LOW_RISK' | 'MEDIUM_RISK' | 'HIGH_RISK' | 'CRITICAL_RISK' | 'INDETERMINATE';

export interface DriftRiskPolicy {
  unexpectedSignerSeverity: Exclude<DriftClassification, 'NO_DRIFT' | 'INDETERMINATE'>;
  missingSignerSeverity: Exclude<DriftClassification, 'NO_DRIFT' | 'INDETERMINATE'>;
  thresholdReductionSeverity: Exclude<DriftClassification, 'NO_DRIFT' | 'INDETERMINATE'>;
  thresholdIncreaseSeverity: Exclude<DriftClassification, 'NO_DRIFT' | 'INDETERMINATE'>;
  masterWeightChangeSeverity: Exclude<DriftClassification, 'NO_DRIFT' | 'INDETERMINATE'>;
  signerWeightChangeSeverity: Exclude<DriftClassification, 'NO_DRIFT' | 'INDETERMINATE'>;
  flagChangeSeverity: Exclude<DriftClassification, 'NO_DRIFT' | 'INDETERMINATE'>;
}

export const DEFAULT_DRIFT_RISK_POLICY: DriftRiskPolicy = {
  unexpectedSignerSeverity: 'CRITICAL_RISK',
  missingSignerSeverity: 'HIGH_RISK',
  thresholdReductionSeverity: 'HIGH_RISK',
  thresholdIncreaseSeverity: 'MEDIUM_RISK',
  masterWeightChangeSeverity: 'HIGH_RISK',
  signerWeightChangeSeverity: 'MEDIUM_RISK',
  flagChangeSeverity: 'MEDIUM_RISK',
};

export interface DriftDifference {
  category:
    | 'UNEXPECTED_SIGNER'
    | 'MISSING_SIGNER'
    | 'MODIFIED_SIGNER_WEIGHT'
    | 'MASTER_WEIGHT_CHANGED'
    | 'THRESHOLD_CHANGED'
    | 'FLAG_CHANGED'
    | 'UNKNOWN_INCOMPLETE';
  field: string;
  expected: string | number | boolean | null;
  observed: string | number | boolean | null;
  severity: Exclude<DriftClassification, 'NO_DRIFT'>;
  description: string;
}

export interface AuthorizationFeasibilitySummary {
  evaluable: boolean;
  totalCurrentWeight?: number;
  lowAchievable?: boolean;
  mediumAchievable?: boolean;
  highAchievable?: boolean;
  securityNotes: string[];
}

export interface ProposedBaselineUpdate {
  fromVersion: number;
  proposedVersion: number;
  proposedBaseline: AuthorizationBaseline;
  requiresExplicitApproval: true;
  detectedDifferenceCount: number;
}

export interface DriftAuditReport {
  accountId: string;
  network: NetworkKind;
  horizonUrl: string;
  baselineVersion: number;
  retrievedAt: string;
  retrievalStatus: AccountStateRetrieval['status'];
  classification: DriftClassification;
  differences: DriftDifference[];
  feasibility: AuthorizationFeasibilitySummary;
  baselineUpdateStatus: 'NOT_NEEDED' | 'PENDING_EXPLICIT_APPROVAL' | 'UNAVAILABLE_INCOMPLETE';
  proposedBaseline?: ProposedBaselineUpdate;
  recommendedInvestigationSteps: string[];
  disclaimer: string;
}

const SEVERITY_ORDER: Record<DriftClassification, number> = {
  NO_DRIFT: 0,
  LOW_RISK: 1,
  MEDIUM_RISK: 2,
  HIGH_RISK: 3,
  CRITICAL_RISK: 4,
  INDETERMINATE: 5,
};

function isValidSigner(key: string, type: BaselineSignerType): boolean {
  if (!key || key.startsWith('S')) {
    return false;
  }
  if (type === 'ed25519_public_key') {
    return StrKey.isValidEd25519PublicKey(key);
  }
  if (type === 'ed25519_signed_payload') {
    return StrKey.isValidSignedPayload(key);
  }
  if (type === 'sha256_hash') {
    return /^X[A-Z2-7]{55}$/.test(key);
  }
  if (type === 'preauth_tx') {
    return /^T[A-Z2-7]{55}$/.test(key);
  }
  return false;
}

function assertWeight(val: number, label: string): void {
  if (!Number.isInteger(val) || val < 0 || val > 255) {
    throw new Error(`${label} must be an integer between 0 and 255.`);
  }
}

export function validateAuthorizationBaseline(baseline: AuthorizationBaseline): void {
  if (!baseline.baselineId || baseline.baselineId.trim().length === 0) {
    throw new Error('baselineId is required.');
  }
  if (!Number.isInteger(baseline.version) || baseline.version < 1) {
    throw new Error('baseline version must be a positive integer.');
  }
  if (!StrKey.isValidEd25519PublicKey(baseline.accountId)) {
    throw new Error(`Invalid Stellar accountId in baseline: '${baseline.accountId}'.`);
  }
  if (!baseline.approvedBy || baseline.approvedBy.trim().length === 0) {
    throw new Error('Baseline must record approvedBy metadata.');
  }
  assertWeight(baseline.masterWeight, 'baseline.masterWeight');
  assertWeight(baseline.thresholds.low, 'baseline.thresholds.low');
  assertWeight(baseline.thresholds.medium, 'baseline.thresholds.medium');
  assertWeight(baseline.thresholds.high, 'baseline.thresholds.high');

  const seen = new Set<string>();
  for (const s of baseline.signers) {
    if (s.key === baseline.accountId) {
      throw new Error(
        'Master key must be specified via masterWeight, not inside baseline.signers.',
      );
    }
    if (!isValidSigner(s.key, s.type)) {
      throw new Error(`Invalid or unsafe signer key in baseline: '${s.key}'.`);
    }
    assertWeight(s.weight, `baseline.signer(${s.key}).weight`);
    if (seen.has(s.key)) {
      throw new Error(`Duplicate signer '${s.key}' in authorization baseline.`);
    }
    seen.add(s.key);
  }
}

/**
 * Versioned, append-only baseline store that preserves prior baseline versions
 * and enforces explicit approval before advancing versions.
 */
export class BaselineVersionStore {
  private readonly versions: AuthorizationBaseline[] = [];

  constructor(initialBaseline: AuthorizationBaseline) {
    validateAuthorizationBaseline(initialBaseline);
    this.versions.push(this.cloneBaseline(initialBaseline));
  }

  private cloneBaseline(b: AuthorizationBaseline): AuthorizationBaseline {
    return {
      ...b,
      thresholds: { ...b.thresholds },
      flags: { ...b.flags },
      signers: b.signers.map((s) => ({ ...s })).sort((a, b2) => a.key.localeCompare(b2.key)),
    };
  }

  public getCurrent(): AuthorizationBaseline {
    return this.cloneBaseline(this.versions[this.versions.length - 1]);
  }

  public getHistory(): AuthorizationBaseline[] {
    return this.versions.map((v) => this.cloneBaseline(v));
  }

  public approveAndStoreUpdate(
    proposal: ProposedBaselineUpdate,
    approval: { approved: boolean; approver: string; reason: string; approvedAt?: string },
  ): AuthorizationBaseline {
    if (!approval.approved) {
      throw new Error(
        'Baseline update rejected: explicit approval (`approved: true`) is required.',
      );
    }
    if (!approval.approver || approval.approver.trim().length === 0) {
      throw new Error('Baseline approval requires a non-empty approver identity.');
    }
    if (!approval.reason || approval.reason.trim().length === 0) {
      throw new Error('Baseline approval requires an explicit reason.');
    }

    const current = this.getCurrent();
    if (proposal.fromVersion !== current.version) {
      throw new Error(
        `Stale baseline proposal: expected fromVersion=${current.version}, received ${proposal.fromVersion}.`,
      );
    }

    const next: AuthorizationBaseline = {
      ...this.cloneBaseline(proposal.proposedBaseline),
      version: current.version + 1,
      approvedBy: approval.approver.trim(),
      reason: approval.reason.trim(),
      createdAt: approval.approvedAt ?? new Date().toISOString(),
    };
    validateAuthorizationBaseline(next);
    this.versions.push(next);
    return this.getCurrent();
  }
}

export function createReadOnlyHorizonAccountClient(): HorizonAccountClient {
  return {
    async fetchAccount(accountId: string, network: DriftNetworkConfig) {
      const url = `${network.horizonUrl.replace(/\/+$/, '')}/accounts/${encodeURIComponent(accountId)}`;
      try {
        const res = await fetch(url, { method: 'GET', headers: { Accept: 'application/json' } });
        if (res.status === 404) {
          return { found: false, error: `Account ${accountId} was not found (404).` };
        }
        if (!res.ok) {
          return { found: false, error: `Horizon returned HTTP ${res.status}.` };
        }
        const record = (await res.json()) as HorizonAccountPayload;
        return { found: true, record };
      } catch (err) {
        return { found: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
  };
}

export async function retrieveAccountAuthorizationState(
  accountId: string,
  network: DriftNetworkConfig,
  client: HorizonAccountClient = createReadOnlyHorizonAccountClient(),
  retrievedAt = new Date().toISOString(),
): Promise<AccountStateRetrieval> {
  if (!StrKey.isValidEd25519PublicKey(accountId)) {
    throw new Error(`Invalid Stellar accountId: '${accountId}'.`);
  }
  if (!network.horizonUrl || !/^https?:\/\//i.test(network.horizonUrl)) {
    throw new Error('Explicit Horizon URL is required.');
  }

  const res = await client.fetchAccount(accountId, network);
  if (!res.found) {
    const isNotFound = res.error?.includes('404') || res.error?.toLowerCase().includes('not found');
    return {
      status: isNotFound ? 'NOT_FOUND' : 'NETWORK_ERROR',
      accountId,
      network,
      retrievedAt,
      missingFields: ['account'],
      errorMessage: res.error ?? 'Account lookup failed.',
    };
  }

  const rec = res.record;
  if (!rec) {
    return {
      status: 'INCOMPLETE',
      accountId,
      network,
      retrievedAt,
      missingFields: ['account'],
      errorMessage: 'Empty account record returned by Horizon.',
    };
  }

  const missingFields: string[] = [];
  if (!rec.thresholds) {
    missingFields.push('thresholds');
  } else {
    if (typeof rec.thresholds.low_threshold !== 'number') missingFields.push('thresholds.low');
    if (typeof rec.thresholds.med_threshold !== 'number') missingFields.push('thresholds.medium');
    if (typeof rec.thresholds.high_threshold !== 'number') missingFields.push('thresholds.high');
  }
  if (!Array.isArray(rec.signers)) {
    missingFields.push('signers');
  }
  if (!rec.flags) {
    missingFields.push('flags');
  }

  let masterWeight: number | undefined;
  let normalizedSigners: BaselineSigner[] | undefined;

  if (Array.isArray(rec.signers)) {
    normalizedSigners = [];
    for (const s of rec.signers) {
      if (!s.key || typeof s.weight !== 'number') {
        missingFields.push('signer_entry_incomplete');
        continue;
      }
      if (s.key === accountId) {
        masterWeight = s.weight;
      } else {
        normalizedSigners.push({
          key: s.key,
          weight: s.weight,
          type: (s.type ?? 'ed25519_public_key') as BaselineSignerType,
        });
      }
    }
    if (masterWeight === undefined) {
      missingFields.push('masterWeight');
    }
    normalizedSigners.sort((a, b) => a.key.localeCompare(b.key));
  }

  return {
    status: missingFields.length > 0 ? 'INCOMPLETE' : 'FOUND',
    accountId,
    network,
    retrievedAt,
    masterWeight,
    thresholds: rec.thresholds
      ? {
          low: rec.thresholds.low_threshold,
          medium: rec.thresholds.med_threshold,
          high: rec.thresholds.high_threshold,
        }
      : undefined,
    signers: normalizedSigners,
    flags: rec.flags
      ? {
          authRequired: rec.flags.auth_required,
          authRevocable: rec.flags.auth_revocable,
          authImmutable: rec.flags.auth_immutable,
          authClawbackEnabled: rec.flags.auth_clawback_enabled,
        }
      : undefined,
    missingFields,
  };
}

function elevateSeverity(
  current: DriftClassification,
  candidate: DriftClassification,
): DriftClassification {
  return SEVERITY_ORDER[candidate] > SEVERITY_ORDER[current] ? candidate : current;
}

export function detectAuthorizationDrift(
  baseline: AuthorizationBaseline,
  current: AccountStateRetrieval,
  policy: DriftRiskPolicy = DEFAULT_DRIFT_RISK_POLICY,
): DriftAuditReport {
  validateAuthorizationBaseline(baseline);

  if (baseline.accountId !== current.accountId) {
    throw new Error(
      `Account mismatch: baseline is for '${baseline.accountId}' but retrieved state is for '${current.accountId}'.`,
    );
  }

  if (current.status !== 'FOUND' || current.missingFields.length > 0) {
    const differences: DriftDifference[] = current.missingFields.map((field) => ({
      category: 'UNKNOWN_INCOMPLETE',
      field,
      expected: 'present',
      observed: null,
      severity: 'INDETERMINATE',
      description: `Field '${field}' was unavailable in Horizon response; refusing to infer removal or compliance.`,
    }));

    return {
      accountId: baseline.accountId,
      network: current.network.network,
      horizonUrl: current.network.horizonUrl,
      baselineVersion: baseline.version,
      retrievedAt: current.retrievedAt,
      retrievalStatus: current.status,
      classification: 'INDETERMINATE',
      differences,
      feasibility: {
        evaluable: false,
        securityNotes: [
          'Cannot evaluate threshold achievability because account authorization data is incomplete.',
        ],
      },
      baselineUpdateStatus: 'UNAVAILABLE_INCOMPLETE',
      recommendedInvestigationSteps: [
        'Re-query Horizon and confirm complete signer, threshold, and flag fields are returned.',
        'Do not update or replace the approved baseline while account state is indeterminate.',
      ],
      disclaimer:
        'Read-only drift report. Incomplete Horizon data is always classified as INDETERMINATE.',
    };
  }

  const differences: DriftDifference[] = [];
  let classification: DriftClassification = 'NO_DRIFT';

  const currentMaster = current.masterWeight ?? 0;
  const currentThresholds = current.thresholds as ThresholdSettings;
  const currentSigners = current.signers ?? [];
  const currentFlags: AccountFlagSettings = {
    authRequired: Boolean(current.flags?.authRequired),
    authRevocable: Boolean(current.flags?.authRevocable),
    authImmutable: Boolean(current.flags?.authImmutable),
    authClawbackEnabled: Boolean(current.flags?.authClawbackEnabled),
  };

  // Master weight comparison
  if (currentMaster !== baseline.masterWeight) {
    const sev =
      currentMaster > baseline.masterWeight ? 'CRITICAL_RISK' : policy.masterWeightChangeSeverity;
    differences.push({
      category: 'MASTER_WEIGHT_CHANGED',
      field: 'masterWeight',
      expected: baseline.masterWeight,
      observed: currentMaster,
      severity: sev,
      description: `Master-key weight changed from ${baseline.masterWeight} to ${currentMaster}.`,
    });
    classification = elevateSeverity(classification, sev);
  }

  // Threshold comparisons
  for (const level of ['low', 'medium', 'high'] as const) {
    const exp = baseline.thresholds[level];
    const obs = currentThresholds[level];
    if (obs !== exp) {
      const sev = obs < exp ? policy.thresholdReductionSeverity : policy.thresholdIncreaseSeverity;
      differences.push({
        category: 'THRESHOLD_CHANGED',
        field: `thresholds.${level}`,
        expected: exp,
        observed: obs,
        severity: sev,
        description: `${level} threshold changed from ${exp} to ${obs} (${
          obs < exp ? 'reduced protection' : 'increased requirement'
        }).`,
      });
      classification = elevateSeverity(classification, sev);
    }
  }

  // Order-independent signer comparison
  const expectedMap = new Map(baseline.signers.map((s) => [s.key, s]));
  const observedMap = new Map(currentSigners.map((s) => [s.key, s]));

  for (const [key, obs] of observedMap.entries()) {
    const exp = expectedMap.get(key);
    if (!exp) {
      differences.push({
        category: 'UNEXPECTED_SIGNER',
        field: `signers.${key}`,
        expected: null,
        observed: obs.weight,
        severity: policy.unexpectedSignerSeverity,
        description: `Unexpected signer '${key}' (weight ${obs.weight}, type ${obs.type}) is present on-chain.`,
      });
      classification = elevateSeverity(classification, policy.unexpectedSignerSeverity);
    } else if (exp.weight !== obs.weight) {
      const sev = obs.weight > exp.weight ? 'HIGH_RISK' : policy.signerWeightChangeSeverity;
      differences.push({
        category: 'MODIFIED_SIGNER_WEIGHT',
        field: `signers.${key}`,
        expected: exp.weight,
        observed: obs.weight,
        severity: sev,
        description: `Signer '${key}' weight changed from ${exp.weight} to ${obs.weight}.`,
      });
      classification = elevateSeverity(classification, sev);
    }
  }

  for (const [key, exp] of expectedMap.entries()) {
    if (!observedMap.has(key)) {
      differences.push({
        category: 'MISSING_SIGNER',
        field: `signers.${key}`,
        expected: exp.weight,
        observed: null,
        severity: policy.missingSignerSeverity,
        description: `Approved signer '${key}' (expected weight ${exp.weight}) is missing from on-chain configuration.`,
      });
      classification = elevateSeverity(classification, policy.missingSignerSeverity);
    }
  }

  // Account flag comparisons
  for (const flagKey of [
    'authRequired',
    'authRevocable',
    'authImmutable',
    'authClawbackEnabled',
  ] as const) {
    if (baseline.flags[flagKey] !== currentFlags[flagKey]) {
      differences.push({
        category: 'FLAG_CHANGED',
        field: `flags.${flagKey}`,
        expected: baseline.flags[flagKey],
        observed: currentFlags[flagKey],
        severity: policy.flagChangeSeverity,
        description: `Account flag '${flagKey}' changed from ${String(baseline.flags[flagKey])} to ${String(currentFlags[flagKey])}.`,
      });
      classification = elevateSeverity(classification, policy.flagChangeSeverity);
    }
  }

  // Current threshold feasibility & security analysis
  const totalCurrentWeight = currentMaster + currentSigners.reduce((acc, s) => acc + s.weight, 0);
  const lowAchievable = currentThresholds.low === 0 || totalCurrentWeight >= currentThresholds.low;
  const mediumAchievable =
    currentThresholds.medium === 0 || totalCurrentWeight >= currentThresholds.medium;
  const highAchievable =
    currentThresholds.high === 0 || totalCurrentWeight >= currentThresholds.high;

  const securityNotes: string[] = [];
  if (!highAchievable || !mediumAchievable || !lowAchievable) {
    classification = 'CRITICAL_RISK';
    securityNotes.push(
      `Account lockout detected: total current weight (${totalCurrentWeight}) cannot satisfy thresholds (${currentThresholds.low}/${currentThresholds.medium}/${currentThresholds.high}).`,
    );
  }
  if (differences.some((d) => d.category === 'UNEXPECTED_SIGNER')) {
    securityNotes.push(
      'Unexpected signer increases signing surface; verify whether an authorized operational change occurred.',
    );
  }
  if (
    differences.some(
      (d) =>
        d.category === 'THRESHOLD_CHANGED' &&
        typeof d.observed === 'number' &&
        typeof d.expected === 'number' &&
        d.observed < d.expected,
    )
  ) {
    securityNotes.push(
      'Reduced authorization thresholds weaken quorum protection against compromised keys.',
    );
  }
  if (differences.some((d) => d.category === 'MISSING_SIGNER')) {
    securityNotes.push(
      'Missing approved signer may impair disaster recovery or leave remaining signers as single points of failure.',
    );
  }
  if (differences.length === 0) {
    securityNotes.push(
      'Current on-chain authorization settings match the approved baseline and remain feasible.',
    );
  }

  const proposedBaseline: ProposedBaselineUpdate | undefined =
    differences.length > 0
      ? {
          fromVersion: baseline.version,
          proposedVersion: baseline.version + 1,
          proposedBaseline: {
            baselineId: baseline.baselineId,
            version: baseline.version + 1,
            accountId: baseline.accountId,
            network: current.network.network,
            createdAt: current.retrievedAt,
            approvedBy: 'UNAPPROVED_PROPOSAL',
            reason: 'Pending explicit human review and approval',
            masterWeight: currentMaster,
            thresholds: { ...currentThresholds },
            signers: currentSigners.map((s) => ({ ...s })),
            flags: { ...currentFlags },
          },
          requiresExplicitApproval: true,
          detectedDifferenceCount: differences.length,
        }
      : undefined;

  const recommendedInvestigationSteps =
    differences.length === 0
      ? ['No drift detected; continue scheduled read-only baseline monitoring.']
      : [
          'Review recent SetOptions transactions on Horizon for this account to identify who authorized the change.',
          'Cross-check detected differences against approved change-management tickets before assuming malicious activity.',
          'Only invoke BaselineVersionStore.approveAndStoreUpdate() after explicit security sign-off; never auto-accept drift.',
        ];

  return {
    accountId: baseline.accountId,
    network: current.network.network,
    horizonUrl: current.network.horizonUrl,
    baselineVersion: baseline.version,
    retrievedAt: current.retrievedAt,
    retrievalStatus: current.status,
    classification,
    differences,
    feasibility: {
      evaluable: true,
      totalCurrentWeight,
      lowAchievable,
      mediumAchievable,
      highAchievable,
      securityNotes,
    },
    baselineUpdateStatus: differences.length === 0 ? 'NOT_NEEDED' : 'PENDING_EXPLICIT_APPROVAL',
    proposedBaseline,
    recommendedInvestigationSteps,
    disclaimer:
      'Detected configuration drift does not independently prove unauthorized or malicious activity; correlate with signed SetOptions history and change tickets.',
  };
}

export function formatDriftAuditReport(title: string, report: DriftAuditReport): string {
  const lines: string[] = [
    `=== Authorization Policy Drift Audit: ${title} ===`,
    `Account          : ${report.accountId} (${report.network})`,
    `Baseline Version : v${report.baselineVersion} | Retrieved: ${report.retrievedAt}`,
    `Classification   : ${report.classification} (status=${report.retrievalStatus})`,
    `Baseline Update  : ${report.baselineUpdateStatus}`,
  ];
  if (report.feasibility.evaluable) {
    lines.push(
      `Feasibility      : totalWeight=${report.feasibility.totalCurrentWeight}, L/M/H=${String(report.feasibility.lowAchievable)}/${String(report.feasibility.mediumAchievable)}/${String(report.feasibility.highAchievable)}`,
    );
  }
  if (report.differences.length > 0) {
    lines.push(`Differences (${report.differences.length}):`);
    for (const d of report.differences) {
      lines.push(`  [${d.severity}] ${d.category} (${d.field}): ${d.description}`);
    }
  } else {
    lines.push('Differences      : None');
  }
  return lines.join('\n');
}

export interface RunOptions {
  json?: boolean;
}

export async function run(options: RunOptions = {}): Promise<{
  reports: Array<{ scenario: string; report: DriftAuditReport }>;
  approvedVersionCount: number;
}> {
  const accountId = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
  const signerA = 'GB6NVEN5HSUBKMYCE5ZOWSK5K23TBWRUQLZY3KNMXUZ3AQ2ESC4MY4AQ';
  const signerB = 'GAIH3ULLFQ4DGSECF2AR555KZ4KNDGEKN4AFI4SU2M7B43MGK3QJZNSR';
  const unexpectedSigner = 'GBDEVU63Y6NTHJQQZIKVTC23NWLQVP3WJ2RI2OTSJTNYOIGICST6DUXR';

  const network: DriftNetworkConfig = {
    network: 'testnet',
    horizonUrl: 'https://horizon-testnet.stellar.org',
  };

  const store = new BaselineVersionStore({
    baselineId: 'treasury-auth-policy',
    version: 1,
    accountId,
    network: 'testnet',
    createdAt: '2026-12-01T00:00:00Z',
    approvedBy: 'security-committee',
    reason: 'Initial approved 2-of-3 multisig baseline',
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
  });

  const makeClient = (payload?: HorizonAccountPayload): HorizonAccountClient => ({
    async fetchAccount() {
      if (!payload) return { found: false, error: 'Account not found (404).' };
      return { found: true, record: payload };
    },
  });

  const baseline = store.getCurrent();
  const basePayload = (): HorizonAccountPayload => ({
    account_id: accountId,
    thresholds: { low_threshold: 1, med_threshold: 2, high_threshold: 2 },
    flags: {
      auth_required: false,
      auth_revocable: true,
      auth_immutable: false,
      auth_clawback_enabled: false,
    },
    signers: [
      // Deliberately reversed order vs baseline to verify order-independence
      { key: signerB, weight: 1, type: 'ed25519_public_key' },
      { key: accountId, weight: 1, type: 'ed25519_public_key' },
      { key: signerA, weight: 1, type: 'ed25519_public_key' },
    ],
  });

  const scenarios: Array<{ scenario: string; payload: HorizonAccountPayload }> = [
    { scenario: '1. Matching approved baseline', payload: basePayload() },
    {
      scenario: '2. Unexpected signer addition',
      payload: {
        ...basePayload(),
        signers: [
          ...(basePayload().signers ?? []),
          { key: unexpectedSigner, weight: 1, type: 'ed25519_public_key' },
        ],
      },
    },
    {
      scenario: '3. Missing approved signer',
      payload: {
        ...basePayload(),
        signers: [
          { key: accountId, weight: 1, type: 'ed25519_public_key' },
          { key: signerA, weight: 1, type: 'ed25519_public_key' },
        ],
      },
    },
    {
      scenario: '4. Unexpected threshold reduction',
      payload: {
        ...basePayload(),
        thresholds: { low_threshold: 1, med_threshold: 1, high_threshold: 1 },
      },
    },
    {
      scenario: '5. Master-key weight modification',
      payload: {
        ...basePayload(),
        signers: [
          { key: accountId, weight: 3, type: 'ed25519_public_key' },
          { key: signerA, weight: 1, type: 'ed25519_public_key' },
          { key: signerB, weight: 1, type: 'ed25519_public_key' },
        ],
      },
    },
    {
      scenario: '6. Multiple simultaneous authorization changes',
      payload: {
        ...basePayload(),
        thresholds: { low_threshold: 1, med_threshold: 1, high_threshold: 3 },
        flags: {
          auth_required: true,
          auth_revocable: true,
          auth_immutable: false,
          auth_clawback_enabled: false,
        },
        signers: [
          { key: accountId, weight: 0, type: 'ed25519_public_key' },
          { key: signerA, weight: 2, type: 'ed25519_public_key' },
          { key: unexpectedSigner, weight: 1, type: 'ed25519_public_key' },
        ],
      },
    },
    {
      scenario: '7. Incomplete Horizon response (INDETERMINATE)',
      payload: {
        account_id: accountId,
        thresholds: { low_threshold: 1 },
      },
    },
  ];

  const reports: Array<{ scenario: string; report: DriftAuditReport }> = [];
  for (const s of scenarios) {
    const state = await retrieveAccountAuthorizationState(
      accountId,
      network,
      makeClient(s.payload),
      '2026-12-20T08:35:00Z',
    );
    reports.push({
      scenario: s.scenario,
      report: detectAuthorizationDrift(baseline, state),
    });
  }

  // 8. Explicitly approved baseline update (e.g., after approving scenario 2's added signer)
  const proposal = reports[1].report.proposedBaseline;
  if (proposal) {
    store.approveAndStoreUpdate(proposal, {
      approved: true,
      approver: 'ciso-approval-board',
      reason: 'Approved addition of cold-storage backup signer under ticket SEC-458',
      approvedAt: '2026-12-20T08:36:00Z',
    });
  }

  if (options.json) {
    console.log(
      JSON.stringify({ reports, approvedVersionCount: store.getHistory().length }, null, 2),
    );
  } else {
    for (const r of reports) {
      console.log(formatDriftAuditReport(r.scenario, r.report));
      console.log('');
    }
    console.log(
      `8. Explicit baseline update workflow: preserved ${store.getHistory().length} versions (v1 -> v${store.getCurrent().version}).`,
    );
  }

  return { reports, approvedVersionCount: store.getHistory().length };
}

if (require.main === module) {
  run().catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  });
}
