/**
 * Example 322: Stellar Transaction Authorization and Multi-Signature Readiness Simulator
 *
 * Evaluates whether a Stellar transaction has the authorization structure and
 * valid signatures required across its transaction source account and every
 * operation-level source account before submission.
 *
 * Security & protocol notes:
 * - Follows Stellar's per-account threshold rules (low / medium / high) and
 *   deduplicates signer weights so duplicate signatures from the same key never
 *   double-count.
 * - Keeps cryptographic Ed25519 signature verification strictly separate from
 *   signature presence and threshold calculation.
 * - Returns `indeterminate` (never a false `ready`) when any affected account's
 *   signer/threshold snapshot is unavailable or incomplete.
 * - Unsupported signer types (`preauth_tx`, `sha256_hash`, `ed25519_signed_payload`)
 *   are reported explicitly rather than silently ignored.
 * - Offline-safe: never exposes secret seeds and never auto-signs or submits.
 */
import {
  Account,
  Asset,
  BASE_FEE,
  FeeBumpTransaction,
  Keypair,
  Networks,
  Operation,
  StrKey,
  Transaction,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import chalk from 'chalk';

export type ThresholdLevel = 'low' | 'medium' | 'high';

export type SignerKeyType =
  'ed25519_public_key' | 'sha256_hash' | 'preauth_tx' | 'ed25519_signed_payload';

export interface AccountSignerInput {
  key: string;
  weight: number;
  type?: SignerKeyType;
}

export interface AccountThresholds {
  low: number;
  med: number;
  high: number;
}

export interface AccountAuthorizationConfig {
  accountId: string;
  masterWeight: number;
  thresholds: AccountThresholds;
  signers: AccountSignerInput[];
}

export interface NormalizedAccountAuthorization {
  accountId: string;
  masterWeight: number;
  thresholds: AccountThresholds;
  ed25519Signers: Array<{ publicKey: string; weight: number; isMaster: boolean }>;
  unsupportedSigners: Array<{ key: string; weight: number; type: SignerKeyType }>;
  totalEd25519Weight: number;
}

export interface OperationThresholdRequirement {
  operationIndex: number;
  operationType: string;
  sourceAccount: string;
  usesTransactionSource: boolean;
  thresholdLevel: ThresholdLevel;
  reason: string;
}

export interface VerifiedSignatureEntry {
  signatureIndex: number;
  hintHex: string;
  matchedAccounts: string[];
  matchedSignerKey: string | null;
  cryptographicallyValid: boolean | null;
  duplicateOfIndex: number | null;
  status: 'valid' | 'duplicate' | 'invalid' | 'unknown_signer';
  reason: string;
}

export type AccountReadinessStatus =
  'ready' | 'insufficient_weight' | 'invalid_signature' | 'indeterminate';

export type CoordinationStrategy =
  'highest_weight_first' | 'lowest_weight_first' | 'preserve_order';

export interface AccountCoordinationPlan {
  accountId: string;
  strategy: CoordinationStrategy;
  requiredThresholdLevel: ThresholdLevel;
  requiredWeight: number;
  verifiedWeight: number;
  remainingWeightNeeded: number;
  alreadyVerifiedSigners: Array<{ publicKey: string; weight: number }>;
  recommendedNextSigners: Array<{ publicKey: string; weight: number }>;
  achievableWithKnownEd25519Signers: boolean;
}

export interface AccountAuthorizationReport {
  accountId: string;
  status: AccountReadinessStatus;
  configurationAvailable: boolean;
  requiredThresholdLevel: ThresholdLevel;
  requiredWeight: number | null;
  availableVerifiedWeight: number;
  remainingWeight: number | null;
  triggeringOperations: OperationThresholdRequirement[];
  verifiedSigners: Array<{ publicKey: string; weight: number }>;
  missingRequirements: string[];
  coordinationPlan: AccountCoordinationPlan | null;
  warnings: string[];
}

export type OverallReadinessResult = 'ready' | 'not_ready' | 'indeterminate';

export interface AuthorizationReadinessReport {
  transactionHash: string;
  sourceAccount: string;
  affectedAccounts: string[];
  operationRequirements: OperationThresholdRequirement[];
  signatureInspection: {
    totalSignaturesPresent: number;
    cryptographicallyValidCount: number;
    duplicateCount: number;
    invalidCount: number;
    unknownSignerCount: number;
    entries: VerifiedSignatureEntry[];
  };
  accountReports: AccountAuthorizationReport[];
  overallReadiness: OverallReadinessResult;
  missingAuthorizationRequirements: string[];
  limitations: string[];
}

const THRESHOLD_RANK: Record<ThresholdLevel, number> = {
  low: 1,
  medium: 2,
  high: 3,
};

function isByteInt(n: number): boolean {
  return Number.isInteger(n) && n >= 0 && n <= 255;
}

function inferSignerType(signer: AccountSignerInput): SignerKeyType {
  if (signer.type) return signer.type;
  if (StrKey.isValidEd25519PublicKey(signer.key)) return 'ed25519_public_key';
  if (signer.key.startsWith('X')) return 'sha256_hash';
  if (signer.key.startsWith('T')) return 'preauth_tx';
  if (StrKey.isValidSignedPayload(signer.key) || signer.key.startsWith('P')) {
    return 'ed25519_signed_payload';
  }
  return 'ed25519_public_key';
}

/**
 * 1. Validate and normalize an account's authorization configuration.
 */
export function normalizeAccountAuthorization(
  config: AccountAuthorizationConfig,
): NormalizedAccountAuthorization {
  if (!StrKey.isValidEd25519PublicKey(config.accountId)) {
    throw new Error(`Invalid Stellar accountId: "${config.accountId}"`);
  }
  if (!isByteInt(config.masterWeight)) {
    throw new Error(`Invalid masterWeight (${config.masterWeight}); must be an integer 0..255`);
  }
  const { low, med, high } = config.thresholds;
  if (!isByteInt(low) || !isByteInt(med) || !isByteInt(high)) {
    throw new Error('Thresholds (low, med, high) must each be integers in 0..255');
  }

  const ed25519Map = new Map<string, { publicKey: string; weight: number; isMaster: boolean }>();
  const unsupportedSigners: Array<{ key: string; weight: number; type: SignerKeyType }> = [];

  if (config.masterWeight > 0) {
    ed25519Map.set(config.accountId, {
      publicKey: config.accountId,
      weight: config.masterWeight,
      isMaster: true,
    });
  }

  for (const signer of config.signers) {
    if (!isByteInt(signer.weight)) {
      throw new Error(`Invalid signer weight (${signer.weight}) for signer "${signer.key}"`);
    }
    const type = inferSignerType(signer);
    if (type === 'ed25519_public_key') {
      if (!StrKey.isValidEd25519PublicKey(signer.key)) {
        throw new Error(`Invalid Ed25519 signer public key: "${signer.key}"`);
      }
      if (signer.weight === 0) {
        if (signer.key === config.accountId) {
          ed25519Map.delete(config.accountId);
        }
        continue;
      }
      const existing = ed25519Map.get(signer.key);
      if (existing && !existing.isMaster) {
        throw new Error(`Duplicate signer key "${signer.key}" in account ${config.accountId}`);
      }
      ed25519Map.set(signer.key, {
        publicKey: signer.key,
        weight: signer.weight,
        isMaster: signer.key === config.accountId,
      });
    } else if (signer.weight > 0) {
      unsupportedSigners.push({ key: signer.key, weight: signer.weight, type });
    }
  }

  const ed25519Signers = [...ed25519Map.values()];
  const totalEd25519Weight = ed25519Signers.reduce((sum, s) => sum + s.weight, 0);

  return {
    accountId: config.accountId,
    masterWeight: config.masterWeight,
    thresholds: { low, med, high },
    ed25519Signers,
    unsupportedSigners,
    totalEd25519Weight,
  };
}

/**
 * 2. Classify the Stellar protocol threshold level (low / medium / high)
 * required for an individual transaction operation.
 */
export function classifyOperationThreshold(operation: Operation): {
  level: ThresholdLevel;
  reason: string;
} {
  switch (operation.type) {
    case 'allowTrust':
    case 'setTrustLineFlags':
    case 'bumpSequence':
    case 'inflation':
      return {
        level: 'low',
        reason: `${operation.type} requires LOW threshold under Stellar protocol rules`,
      };

    case 'accountMerge':
      return {
        level: 'high',
        reason: 'accountMerge permanently removes the account and requires HIGH threshold',
      };

    case 'setOptions': {
      const setsAuth =
        operation.masterWeight !== undefined ||
        operation.lowThreshold !== undefined ||
        operation.medThreshold !== undefined ||
        operation.highThreshold !== undefined ||
        operation.signer !== undefined;
      if (setsAuth) {
        return {
          level: 'high',
          reason:
            'setOptions modifying thresholds, masterWeight, or signers requires HIGH threshold',
        };
      }
      return {
        level: 'medium',
        reason:
          'setOptions modifying non-authorization attributes (flags/homeDomain/inflationDest) requires MEDIUM threshold',
      };
    }

    default:
      return {
        level: 'medium',
        reason: `${operation.type} requires MEDIUM threshold under Stellar protocol rules`,
      };
  }
}

/**
 * Extract operation-level authorization requirements including operation-level
 * source accounts.
 */
export function analyzeOperationRequirements(tx: Transaction): OperationThresholdRequirement[] {
  return tx.operations.map((op, operationIndex) => {
    const { level, reason } = classifyOperationThreshold(op);
    const hasCustomSource = Boolean(op.source);
    return {
      operationIndex,
      operationType: op.type,
      sourceAccount: op.source ?? tx.source,
      usesTransactionSource: !hasCustomSource,
      thresholdLevel: level,
      reason,
    };
  });
}

function thresholdValue(thresholds: AccountThresholds, level: ThresholdLevel): number {
  switch (level) {
    case 'low':
      return thresholds.low;
    case 'medium':
      return thresholds.med;
    case 'high':
      return thresholds.high;
  }
}

function resolveTransaction(input: Transaction | string, networkPassphrase: string): Transaction {
  if (typeof input !== 'string') {
    if (input instanceof FeeBumpTransaction) {
      throw new Error(
        'FeeBumpTransaction passed; inspect the inner transaction or use the fee-bump auditor for outer fee-payer checks',
      );
    }
    return input;
  }
  const parsed = TransactionBuilder.fromXDR(input, networkPassphrase);
  if (parsed instanceof FeeBumpTransaction) {
    throw new Error(
      'FeeBumpTransaction XDR passed; extract innerTransaction before running per-operation multisig readiness simulation',
    );
  }
  return parsed;
}

/**
 * 5. Build a signer coordination plan for a single account.
 */
export function planAccountCoordination(
  account: NormalizedAccountAuthorization,
  requiredThresholdLevel: ThresholdLevel,
  verifiedKeys: ReadonlySet<string>,
  strategy: CoordinationStrategy = 'highest_weight_first',
): AccountCoordinationPlan {
  const requiredWeight = thresholdValue(account.thresholds, requiredThresholdLevel);
  const alreadyVerifiedSigners = account.ed25519Signers
    .filter((s) => verifiedKeys.has(s.publicKey))
    .map((s) => ({ publicKey: s.publicKey, weight: s.weight }));

  const verifiedWeight = alreadyVerifiedSigners.reduce((sum, s) => sum + s.weight, 0);
  const remainingWeightNeeded = Math.max(0, requiredWeight - verifiedWeight);

  const candidates = account.ed25519Signers
    .filter((s) => !verifiedKeys.has(s.publicKey) && s.weight > 0)
    .map((s) => ({ publicKey: s.publicKey, weight: s.weight }));

  if (strategy === 'highest_weight_first') {
    candidates.sort((a, b) => b.weight - a.weight || a.publicKey.localeCompare(b.publicKey));
  } else if (strategy === 'lowest_weight_first') {
    candidates.sort((a, b) => a.weight - b.weight || a.publicKey.localeCompare(b.publicKey));
  }

  const recommendedNextSigners: Array<{ publicKey: string; weight: number }> = [];
  let accumulated = 0;
  for (const candidate of candidates) {
    if (accumulated >= remainingWeightNeeded) break;
    recommendedNextSigners.push(candidate);
    accumulated += candidate.weight;
  }

  return {
    accountId: account.accountId,
    strategy,
    requiredThresholdLevel,
    requiredWeight,
    verifiedWeight,
    remainingWeightNeeded,
    alreadyVerifiedSigners,
    recommendedNextSigners,
    achievableWithKnownEd25519Signers: accumulated >= remainingWeightNeeded,
  };
}

/**
 * 3, 4, 6. Simulate transaction authorization readiness across all affected accounts
 * and return a structured report without signing or submitting.
 */
export function simulateAuthorizationReadiness(
  transactionOrXdr: Transaction | string,
  options: {
    networkPassphrase: string;
    accounts: Record<string, AccountAuthorizationConfig | undefined>;
    coordinationStrategy?: CoordinationStrategy;
  },
): AuthorizationReadinessReport {
  const tx = resolveTransaction(transactionOrXdr, options.networkPassphrase);
  const txHash = tx.hash();
  const txHashHex = txHash.toString('hex');
  const strategy = options.coordinationStrategy ?? 'highest_weight_first';

  const operationRequirements = analyzeOperationRequirements(tx);

  // Collect every affected account (tx.source always requires at least LOW threshold).
  const accountRequiredLevel = new Map<string, ThresholdLevel>();
  accountRequiredLevel.set(tx.source, 'low');

  const opsByAccount = new Map<string, OperationThresholdRequirement[]>();
  opsByAccount.set(tx.source, []);

  for (const req of operationRequirements) {
    const current = accountRequiredLevel.get(req.sourceAccount);
    if (!current || THRESHOLD_RANK[req.thresholdLevel] > THRESHOLD_RANK[current]) {
      accountRequiredLevel.set(req.sourceAccount, req.thresholdLevel);
    }
    const list = opsByAccount.get(req.sourceAccount) ?? [];
    list.push(req);
    opsByAccount.set(req.sourceAccount, list);
  }

  const affectedAccounts = [...accountRequiredLevel.keys()];

  // Normalize all provided account authorization configs.
  const normalizedAccounts = new Map<string, NormalizedAccountAuthorization>();
  for (const accountId of affectedAccounts) {
    const raw = options.accounts[accountId];
    if (raw) {
      normalizedAccounts.set(accountId, normalizeAccountAuthorization(raw));
    }
  }

  // Build hint -> candidate Ed25519 signers map across all known affected accounts.
  const signerCandidatesByHint = new Map<
    string,
    Array<{ publicKey: string; keypair: Keypair; accounts: Set<string> }>
  >();

  for (const [accountId, norm] of normalizedAccounts.entries()) {
    for (const signer of norm.ed25519Signers) {
      const kp = Keypair.fromPublicKey(signer.publicKey);
      const hintHex = Buffer.from(kp.signatureHint()).toString('hex');
      const bucket = signerCandidatesByHint.get(hintHex) ?? [];
      let entry = bucket.find((b) => b.publicKey === signer.publicKey);
      if (!entry) {
        entry = { publicKey: signer.publicKey, keypair: kp, accounts: new Set<string>() };
        bucket.push(entry);
        signerCandidatesByHint.set(hintHex, bucket);
      }
      entry.accounts.add(accountId);
    }
  }

  // Verify every signature cryptographically, deduplicating repeated valid signers.
  const firstValidIndexByKey = new Map<string, number>();
  const verifiedSignersByAccount = new Map<string, Set<string>>();
  const invalidSignatureAccounts = new Set<string>();
  for (const accountId of affectedAccounts) {
    verifiedSignersByAccount.set(accountId, new Set<string>());
  }

  const entries: VerifiedSignatureEntry[] = tx.signatures.map(
    (sig: xdr.DecoratedSignature, signatureIndex: number) => {
      const hintHex = Buffer.from(sig.hint()).toString('hex');
      const rawSig = Buffer.from(sig.signature());
      const candidates = signerCandidatesByHint.get(hintHex) ?? [];

      if (candidates.length === 0) {
        return {
          signatureIndex,
          hintHex,
          matchedAccounts: [],
          matchedSignerKey: null,
          cryptographicallyValid: null,
          duplicateOfIndex: null,
          status: 'unknown_signer',
          reason: `Signature hint ${hintHex} does not match any known Ed25519 signer across affected accounts`,
        };
      }

      for (const candidate of candidates) {
        let ok = false;
        try {
          ok = candidate.keypair.verify(txHash, rawSig);
        } catch {
          ok = false;
        }
        if (ok) {
          const priorIndex = firstValidIndexByKey.get(candidate.publicKey);
          if (priorIndex !== undefined) {
            return {
              signatureIndex,
              hintHex,
              matchedAccounts: [...candidate.accounts],
              matchedSignerKey: candidate.publicKey,
              cryptographicallyValid: true,
              duplicateOfIndex: priorIndex,
              status: 'duplicate',
              reason: `Duplicate valid signature from ${candidate.publicKey} (already counted at index ${priorIndex}; weight is NOT double-counted)`,
            };
          }

          firstValidIndexByKey.set(candidate.publicKey, signatureIndex);
          for (const accId of candidate.accounts) {
            verifiedSignersByAccount.get(accId)?.add(candidate.publicKey);
          }

          return {
            signatureIndex,
            hintHex,
            matchedAccounts: [...candidate.accounts],
            matchedSignerKey: candidate.publicKey,
            cryptographicallyValid: true,
            duplicateOfIndex: null,
            status: 'valid',
            reason: `Cryptographically verified Ed25519 signature from ${candidate.publicKey}`,
          };
        }
      }

      for (const accId of candidates[0].accounts) {
        invalidSignatureAccounts.add(accId);
      }

      return {
        signatureIndex,
        hintHex,
        matchedAccounts: [...candidates[0].accounts],
        matchedSignerKey: candidates[0].publicKey,
        cryptographicallyValid: false,
        duplicateOfIndex: null,
        status: 'invalid',
        reason: `Signature hint matched ${candidates[0].publicKey}, but Ed25519 verification against transaction hash failed`,
      };
    },
  );

  // Evaluate authorization readiness separately per affected account.
  const accountReports: AccountAuthorizationReport[] = affectedAccounts.map((accountId) => {
    const requiredThresholdLevel = accountRequiredLevel.get(accountId)!;
    const triggeringOperations = opsByAccount.get(accountId) ?? [];
    const norm = normalizedAccounts.get(accountId);

    if (!norm) {
      return {
        accountId,
        status: 'indeterminate',
        configurationAvailable: false,
        requiredThresholdLevel,
        requiredWeight: null,
        availableVerifiedWeight: 0,
        remainingWeight: null,
        triggeringOperations,
        verifiedSigners: [],
        missingRequirements: [
          `Account authorization configuration for ${accountId} is unavailable; cannot evaluate ${requiredThresholdLevel} threshold`,
        ],
        coordinationPlan: null,
        warnings: [
          'Provide live Horizon account signer and threshold metadata before approving this account.',
        ],
      };
    }

    const requiredWeight = thresholdValue(norm.thresholds, requiredThresholdLevel);
    const verifiedSet = verifiedSignersByAccount.get(accountId) ?? new Set<string>();
    const verifiedSigners = norm.ed25519Signers
      .filter((s) => verifiedSet.has(s.publicKey))
      .map((s) => ({ publicKey: s.publicKey, weight: s.weight }));

    const availableVerifiedWeight = verifiedSigners.reduce((sum, s) => sum + s.weight, 0);
    const remainingWeight = Math.max(0, requiredWeight - availableVerifiedWeight);
    const warnings: string[] = [];
    const missingRequirements: string[] = [];

    if (norm.unsupportedSigners.length > 0) {
      warnings.push(
        `Account ${accountId} configures ${norm.unsupportedSigners.length} non-Ed25519 signer(s) (${norm.unsupportedSigners.map((s) => s.type).join(', ')}); this simulator only verifies Ed25519 signatures.`,
      );
    }

    const hasInvalidForAccount = invalidSignatureAccounts.has(accountId);
    let status: AccountReadinessStatus;
    if (hasInvalidForAccount) {
      status = 'invalid_signature';
      missingRequirements.push(
        `Account ${accountId} received a cryptographically invalid signature; remove corrupted signature(s) and re-sign`,
      );
    } else if (remainingWeight === 0) {
      status = 'ready';
    } else if (norm.unsupportedSigners.length > 0) {
      // Cannot determine whether hash-x / pre-auth / signed-payload signers satisfy the shortfall.
      status = 'indeterminate';
      missingRequirements.push(
        `Account ${accountId} has ${availableVerifiedWeight}/${requiredWeight} verified Ed25519 weight for ${requiredThresholdLevel} threshold, and non-Ed25519 signers cannot be evaluated offline`,
      );
    } else {
      status = 'insufficient_weight';
      missingRequirements.push(
        `Account ${accountId} requires ${requiredWeight} weight (${requiredThresholdLevel} threshold) but only has ${availableVerifiedWeight} verified weight (short by ${remainingWeight})`,
      );
    }

    const coordinationPlan = planAccountCoordination(
      norm,
      requiredThresholdLevel,
      verifiedSet,
      strategy,
    );

    return {
      accountId,
      status,
      configurationAvailable: true,
      requiredThresholdLevel,
      requiredWeight,
      availableVerifiedWeight,
      remainingWeight,
      triggeringOperations,
      verifiedSigners,
      missingRequirements,
      coordinationPlan,
      warnings,
    };
  });

  const hasNotReady = accountReports.some(
    (r) => r.status === 'insufficient_weight' || r.status === 'invalid_signature',
  );
  const hasIndeterminate = accountReports.some((r) => r.status === 'indeterminate');

  const overallReadiness: OverallReadinessResult = hasNotReady
    ? 'not_ready'
    : hasIndeterminate
      ? 'indeterminate'
      : 'ready';

  const missingAuthorizationRequirements = accountReports.flatMap((r) => r.missingRequirements);

  const limitations = [
    'Readiness is evaluated against the supplied account snapshot; on-chain signers or thresholds may change before ledger application.',
    'Only Ed25519 public-key signatures are cryptographically verified; hash(x), pre-auth transaction, and CAP-40 signed-payload signers are flagged rather than simulated.',
    'Passing authorization readiness does not guarantee sufficient balances, valid sequence numbers, or ledger acceptance.',
  ];

  return {
    transactionHash: txHashHex,
    sourceAccount: tx.source,
    affectedAccounts,
    operationRequirements,
    signatureInspection: {
      totalSignaturesPresent: tx.signatures.length,
      cryptographicallyValidCount: entries.filter((e) => e.status === 'valid').length,
      duplicateCount: entries.filter((e) => e.status === 'duplicate').length,
      invalidCount: entries.filter((e) => e.status === 'invalid').length,
      unknownSignerCount: entries.filter((e) => e.status === 'unknown_signer').length,
      entries,
    },
    accountReports,
    overallReadiness,
    missingAuthorizationRequirements,
    limitations,
  };
}

/**
 * 7. Offline demonstration covering all 7 required authorization scenarios.
 */
export async function run(params?: { json?: boolean }): Promise<void> {
  const jsonOutput = Boolean(params?.json) || process.env.JSON_OUTPUT === 'true';

  const singleKey = Keypair.random();
  const multiMaster = Keypair.random();
  const cosignerA = Keypair.random();
  const cosignerB = Keypair.random();
  const opSourceKey = Keypair.random();
  const unknownKey = Keypair.random();
  const recipient = Keypair.random();

  // 1. Single-signer account
  const txSingle = new TransactionBuilder(new Account(singleKey.publicKey(), '10'), {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.payment({
        destination: recipient.publicKey(),
        asset: Asset.native(),
        amount: '5.0000000',
      }),
    )
    .setTimeout(300)
    .build();
  txSingle.sign(singleKey);

  const singleReport = simulateAuthorizationReadiness(txSingle, {
    networkPassphrase: Networks.TESTNET,
    accounts: {
      [singleKey.publicKey()]: {
        accountId: singleKey.publicKey(),
        masterWeight: 1,
        thresholds: { low: 1, med: 1, high: 1 },
        signers: [],
      },
    },
  });

  // 2 & 3. Multi-signer account (sufficient vs insufficient)
  const multiAccountConfig: AccountAuthorizationConfig = {
    accountId: multiMaster.publicKey(),
    masterWeight: 1,
    thresholds: { low: 1, med: 2, high: 3 },
    signers: [
      { key: cosignerA.publicKey(), weight: 1 },
      { key: cosignerB.publicKey(), weight: 2 },
    ],
  };

  const txMulti = new TransactionBuilder(new Account(multiMaster.publicKey(), '20'), {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.payment({
        destination: recipient.publicKey(),
        asset: Asset.native(),
        amount: '15.0000000',
      }),
    )
    .setTimeout(300)
    .build();
  txMulti.sign(cosignerA);

  const insufficientReport = simulateAuthorizationReadiness(txMulti, {
    networkPassphrase: Networks.TESTNET,
    accounts: { [multiMaster.publicKey()]: multiAccountConfig },
  });

  txMulti.sign(cosignerB);
  const sufficientReport = simulateAuthorizationReadiness(txMulti, {
    networkPassphrase: Networks.TESTNET,
    accounts: { [multiMaster.publicKey()]: multiAccountConfig },
  });

  // 4. Mixed thresholds (LOW bumpSequence + HIGH setOptions)
  const txMixed = new TransactionBuilder(new Account(multiMaster.publicKey(), '30'), {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(Operation.bumpSequence({ bumpTo: '35' }))
    .addOperation(Operation.setOptions({ highThreshold: 3 }))
    .setTimeout(300)
    .build();
  txMixed.sign(cosignerA, cosignerB);

  const mixedThresholdReport = simulateAuthorizationReadiness(txMixed, {
    networkPassphrase: Networks.TESTNET,
    accounts: { [multiMaster.publicKey()]: multiAccountConfig },
  });

  // 5. Operation-level source account
  const txOpSource = new TransactionBuilder(new Account(singleKey.publicKey(), '40'), {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.payment({
        source: opSourceKey.publicKey(),
        destination: recipient.publicKey(),
        asset: Asset.native(),
        amount: '2.0000000',
      }),
    )
    .setTimeout(300)
    .build();
  txOpSource.sign(singleKey, opSourceKey);

  const opSourceReport = simulateAuthorizationReadiness(txOpSource, {
    networkPassphrase: Networks.TESTNET,
    accounts: {
      [singleKey.publicKey()]: {
        accountId: singleKey.publicKey(),
        masterWeight: 1,
        thresholds: { low: 1, med: 1, high: 1 },
        signers: [],
      },
      [opSourceKey.publicKey()]: {
        accountId: opSourceKey.publicKey(),
        masterWeight: 1,
        thresholds: { low: 1, med: 1, high: 1 },
        signers: [],
      },
    },
  });

  // 6. Unknown signer attached
  const txUnknown = new TransactionBuilder(new Account(singleKey.publicKey(), '50'), {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.payment({
        destination: recipient.publicKey(),
        asset: Asset.native(),
        amount: '1.0000000',
      }),
    )
    .setTimeout(300)
    .build();
  txUnknown.sign(unknownKey);

  const unknownSignerReport = simulateAuthorizationReadiness(txUnknown, {
    networkPassphrase: Networks.TESTNET,
    accounts: {
      [singleKey.publicKey()]: {
        accountId: singleKey.publicKey(),
        masterWeight: 1,
        thresholds: { low: 1, med: 1, high: 1 },
        signers: [],
      },
    },
  });

  // 7. Missing account configuration -> indeterminate (never false approval)
  const indeterminateReport = simulateAuthorizationReadiness(txSingle, {
    networkPassphrase: Networks.TESTNET,
    accounts: {},
  });

  const summary = {
    mode: 'offline_simulation_no_network_submission',
    scenarios: {
      singleSigner: singleReport.overallReadiness,
      multiSignerInsufficient: {
        readiness: insufficientReport.overallReadiness,
        remainingWeight: insufficientReport.accountReports[0].remainingWeight,
      },
      multiSignerSufficient: sufficientReport.overallReadiness,
      mixedThresholdHigh: {
        readiness: mixedThresholdReport.overallReadiness,
        requiredLevel: mixedThresholdReport.accountReports[0].requiredThresholdLevel,
        verifiedWeight: mixedThresholdReport.accountReports[0].availableVerifiedWeight,
      },
      operationLevelSourceAccount: {
        readiness: opSourceReport.overallReadiness,
        affectedAccountCount: opSourceReport.affectedAccounts.length,
      },
      unknownSigner: {
        readiness: unknownSignerReport.overallReadiness,
        unknownSignerCount: unknownSignerReport.signatureInspection.unknownSignerCount,
      },
      missingAccountConfig: indeterminateReport.overallReadiness,
    },
  };

  if (jsonOutput) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  console.log(
    chalk.bold('Stellar Transaction Authorization & Multi-Signature Readiness Simulator'),
  );
  console.log(`1. Single signer:              ${summary.scenarios.singleSigner}`);
  console.log(
    `2. Multi-signer insufficient:  ${summary.scenarios.multiSignerInsufficient.readiness} (short by ${summary.scenarios.multiSignerInsufficient.remainingWeight})`,
  );
  console.log(`3. Multi-signer sufficient:    ${summary.scenarios.multiSignerSufficient}`);
  console.log(
    `4. Mixed thresholds (HIGH):    ${summary.scenarios.mixedThresholdHigh.readiness} (weight=${summary.scenarios.mixedThresholdHigh.verifiedWeight})`,
  );
  console.log(
    `5. Operation-level source:     ${summary.scenarios.operationLevelSourceAccount.readiness} (${summary.scenarios.operationLevelSourceAccount.affectedAccountCount} accounts)`,
  );
  console.log(
    `6. Unknown signer:             ${summary.scenarios.unknownSigner.readiness} (unknown=${summary.scenarios.unknownSigner.unknownSignerCount})`,
  );
  console.log(`7. Missing account metadata:   ${summary.scenarios.missingAccountConfig}`);
  console.log(chalk.gray('Offline simulation complete — no secrets exposed and no tx submitted.'));
}
