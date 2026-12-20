/**
 * Example 325: Stellar Transaction Pre-Signing Policy and Risk Assessment Engine
 *
 * Read-only, deterministic pre-signing assessment engine that inspects Stellar
 * transaction envelopes against configurable security policies and classifies
 * risk as `LOW`, `REVIEW_REQUIRED`, or `BLOCKED` before any signing occurs.
 *
 * Security invariants:
 * - Strictly read-only: NEVER signs or submits transactions and NEVER exposes secrets.
 * - Conservative by default: unknown or unlisted operation types are never silently approved.
 * - `LOW` risk means no configured policy violation was detected — it is NOT a
 *   substitute for signature verification, authorization checks, or business controls.
 */
import {
  Account,
  Asset,
  BASE_FEE,
  FeeBumpTransaction,
  Keypair,
  Memo,
  Networks,
  Operation,
  Transaction,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import chalk from 'chalk';

export type RiskAssessmentOutcome = 'LOW' | 'REVIEW_REQUIRED' | 'BLOCKED';

export interface TransactionPolicy {
  policyVersion: string;
  /** Hard ceiling on transaction fee in stroops (violations -> BLOCKED). */
  maxFeeStroops: bigint;
  /** Optional warning threshold on transaction fee in stroops (-> REVIEW_REQUIRED). */
  warnFeeStroops?: bigint;
  /** Maximum operations allowed in a single transaction. */
  maxOperations: number;
  /** Explicit allowlist of permitted operation types. Any unlisted op is BLOCKED. */
  allowedOperationTypes: readonly string[];
  /** Operation types that require explicit human review even when permitted. */
  reviewRequiredOperationTypes: readonly string[];
  /** Optional destination allowlist; when non-empty, destinations outside are BLOCKED. */
  allowedDestinations?: readonly string[];
  /** Restricted destination accounts; any payment/merge to these is BLOCKED. */
  restrictedDestinations: readonly string[];
  /** Optional allowed transaction/operation source accounts. */
  allowedSourceAccounts?: readonly string[];
  /** Require explicit non-zero maxTime bound before signing. */
  requireTimeBounds?: boolean;
  /** Optional single-payment amount review threshold (numeric XLM/asset units). */
  reviewPaymentAmountThreshold?: number;
}

export const SENSITIVE_OPERATION_TYPES = new Set<string>([
  'accountMerge',
  'setOptions',
  'allowTrust',
  'setTrustLineFlags',
  'clawback',
  'clawbackClaimableBalance',
  'beginSponsoringFutureReserves',
  'endSponsoringFutureReserves',
  'revokeSponsorship',
  'liquidityPoolDeposit',
  'liquidityPoolWithdraw',
]);

export const DEFAULT_TRANSACTION_POLICY: TransactionPolicy = {
  policyVersion: '1.0.0',
  maxFeeStroops: 100_000n,
  warnFeeStroops: 10_000n,
  maxOperations: 20,
  allowedOperationTypes: [
    'payment',
    'createAccount',
    'changeTrust',
    'manageData',
    'bumpSequence',
    'setOptions',
    'liquidityPoolDeposit',
    'liquidityPoolWithdraw',
  ],
  reviewRequiredOperationTypes: ['setOptions', 'liquidityPoolDeposit', 'liquidityPoolWithdraw'],
  restrictedDestinations: [],
  requireTimeBounds: true,
  reviewPaymentAmountThreshold: 10_000,
};

export interface InspectedOperationSummary {
  index: number;
  type: string;
  sourceAccount: string;
  usesExplicitSource: boolean;
  destination?: string;
  amount?: string;
  asset?: string;
  sensitive: boolean;
  sensitivityReasons: string[];
}

export interface TransactionInspectionSummary {
  envelopeType: string;
  transactionHash: string;
  sourceAccount: string;
  sequence: string;
  feeStroops: string;
  operationCount: number;
  memo: { type: string; value: string | null };
  timeBounds: { minTime: string; maxTime: string } | null;
  hasPreconditions: boolean;
  operations: InspectedOperationSummary[];
}

export interface PolicyFinding {
  code: string;
  severity: 'warning' | 'blocking';
  operationIndex?: number;
  reason: string;
}

export interface PolicyAssessmentReport {
  assessment: RiskAssessmentOutcome;
  policyVersion: string;
  transactionSummary: TransactionInspectionSummary;
  checksPerformed: string[];
  warnings: PolicyFinding[];
  blockingViolations: PolicyFinding[];
  requiredHumanApprovals: string[];
  recommendedNextAction: string;
  signed: false;
  submitted: false;
  disclaimer: string;
}

function formatMemo(memo: Memo): { type: string; value: string | null } {
  if (memo.type === 'none') return { type: 'none', value: null };
  if (memo.value instanceof Buffer || memo.value instanceof Uint8Array) {
    return {
      type: memo.type,
      value:
        memo.type === 'text'
          ? Buffer.from(memo.value).toString('utf8')
          : Buffer.from(memo.value).toString('hex'),
    };
  }
  return { type: memo.type, value: memo.value === null ? null : String(memo.value) };
}

function formatAsset(asset: unknown): string | undefined {
  if (!asset || typeof asset !== 'object') return undefined;
  const a = asset as { isNative?: () => boolean; code?: string; issuer?: string };
  if (typeof a.isNative === 'function' && a.isNative()) return 'XLM';
  if (a.code && a.issuer) return `${a.code}:${a.issuer}`;
  return a.code;
}

/**
 * 3. Detect sensitive operations and classify why they warrant extra scrutiny.
 */
export function detectOperationSensitivity(op: Operation): string[] {
  const reasons: string[] = [];

  switch (op.type) {
    case 'accountMerge':
      reasons.push('accountMerge permanently removes the source account and transfers all XLM');
      break;
    case 'setOptions':
      if (op.signer !== undefined) reasons.push('setOptions modifies account signers');
      if (
        op.masterWeight !== undefined ||
        op.lowThreshold !== undefined ||
        op.medThreshold !== undefined ||
        op.highThreshold !== undefined
      ) {
        reasons.push('setOptions modifies account masterWeight or authorization thresholds');
      }
      if (op.setFlags !== undefined || op.clearFlags !== undefined || op.homeDomain !== undefined) {
        reasons.push('setOptions modifies asset issuance flags or account configuration');
      }
      if (reasons.length === 0) {
        reasons.push('setOptions modifies account configuration');
      }
      break;
    case 'allowTrust':
    case 'setTrustLineFlags':
      reasons.push(`${op.type} alters trustline authorization or clawback flags`);
      break;
    case 'clawback':
    case 'clawbackClaimableBalance':
      reasons.push(`${op.type} forcibly burns issued assets from a holder`);
      break;
    case 'beginSponsoringFutureReserves':
    case 'endSponsoringFutureReserves':
    case 'revokeSponsorship':
      reasons.push(`${op.type} modifies ledger entry reserve sponsorship`);
      break;
    case 'liquidityPoolDeposit':
    case 'liquidityPoolWithdraw':
      reasons.push(`${op.type} interacts with an AMM liquidity pool (slippage/price exposure)`);
      break;
    default:
      if (SENSITIVE_OPERATION_TYPES.has(op.type)) {
        reasons.push(`${op.type} is classified as a sensitive operation`);
      }
  }

  return reasons;
}

/**
 * 2. Inspect a Transaction, FeeBumpTransaction, or base64 XDR envelope
 * without signing or submitting it.
 */
export function inspectTransactionForPolicy(
  input: Transaction | FeeBumpTransaction | string,
  networkPassphrase: string,
): TransactionInspectionSummary {
  let tx: Transaction;
  let envelopeType: string;

  if (typeof input === 'string') {
    if (!input.trim()) {
      throw new Error('Transaction envelope XDR must be a non-empty string');
    }
    let parsed: Transaction | FeeBumpTransaction;
    try {
      parsed = TransactionBuilder.fromXDR(input, networkPassphrase);
    } catch (err) {
      throw new Error(
        `Unable to parse transaction XDR for policy inspection: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    envelopeType = parsed.toEnvelope().switch().name;
    tx = parsed instanceof FeeBumpTransaction ? parsed.innerTransaction : parsed;
  } else if (input instanceof FeeBumpTransaction) {
    envelopeType = input.toEnvelope().switch().name;
    tx = input.innerTransaction;
  } else {
    envelopeType = input.toEnvelope().switch().name;
    tx = input;
  }

  const operations: InspectedOperationSummary[] = tx.operations.map((op, index) => {
    const raw = op as unknown as Record<string, unknown>;
    const destination =
      typeof raw.destination === 'string'
        ? raw.destination
        : typeof raw.trustor === 'string'
          ? raw.trustor
          : undefined;
    const amount =
      typeof raw.amount === 'string'
        ? raw.amount
        : typeof raw.startingBalance === 'string'
          ? raw.startingBalance
          : typeof raw.destAmount === 'string'
            ? raw.destAmount
            : undefined;
    const asset = formatAsset(raw.asset ?? raw.destAsset ?? raw.sendAsset);
    const sensitivityReasons = detectOperationSensitivity(op);

    return {
      index,
      type: op.type,
      sourceAccount: op.source ?? tx.source,
      usesExplicitSource: Boolean(op.source),
      destination,
      amount,
      asset,
      sensitive: sensitivityReasons.length > 0,
      sensitivityReasons,
    };
  });

  const timeBounds = tx.timeBounds
    ? { minTime: String(tx.timeBounds.minTime), maxTime: String(tx.timeBounds.maxTime) }
    : null;

  const hasPreconditions =
    Boolean(timeBounds) ||
    Boolean(tx.ledgerBounds) ||
    tx.minAccountSequence !== undefined ||
    tx.minAccountSequenceAge !== undefined ||
    tx.minAccountSequenceLedgerGap !== undefined ||
    (tx.extraSigners?.length ?? 0) > 0;

  return {
    envelopeType,
    transactionHash: tx.hash().toString('hex'),
    sourceAccount: tx.source,
    sequence: tx.sequence,
    feeStroops: tx.fee,
    operationCount: tx.operations.length,
    memo: formatMemo(tx.memo),
    timeBounds,
    hasPreconditions,
    operations,
  };
}

/**
 * 4, 5, 6. Evaluate a transaction against a configurable policy and produce
 * a structured risk assessment (`LOW`, `REVIEW_REQUIRED`, or `BLOCKED`).
 */
export function evaluateTransactionPolicy(
  input: Transaction | FeeBumpTransaction | string,
  networkPassphrase: string,
  policy: TransactionPolicy = DEFAULT_TRANSACTION_POLICY,
): PolicyAssessmentReport {
  const summary = inspectTransactionForPolicy(input, networkPassphrase);
  const checksPerformed: string[] = [
    'transaction_fee_bounds',
    'operation_count_limit',
    'source_account_policy',
    'operation_type_allowlist',
    'destination_restrictions',
    'sensitive_operation_detection',
    'time_bounds_check',
  ];

  const warnings: PolicyFinding[] = [];
  const blockingViolations: PolicyFinding[] = [];
  const requiredHumanApprovals: string[] = [];

  // 1. Fee evaluation
  const fee = BigInt(summary.feeStroops);
  if (fee > policy.maxFeeStroops) {
    blockingViolations.push({
      code: 'EXCESSIVE_FEE',
      severity: 'blocking',
      reason: `Transaction fee (${fee.toString()} stroops) exceeds policy maximum (${policy.maxFeeStroops.toString()} stroops)`,
    });
  } else if (policy.warnFeeStroops !== undefined && fee > policy.warnFeeStroops) {
    warnings.push({
      code: 'HIGH_FEE_WARNING',
      severity: 'warning',
      reason: `Transaction fee (${fee.toString()} stroops) exceeds review warning threshold (${policy.warnFeeStroops.toString()} stroops)`,
    });
    requiredHumanApprovals.push('Treasury reviewer approval for elevated transaction fee');
  }

  // 2. Operation count
  if (summary.operationCount === 0) {
    blockingViolations.push({
      code: 'EMPTY_OPERATIONS',
      severity: 'blocking',
      reason: 'Transaction contains zero operations',
    });
  } else if (summary.operationCount > policy.maxOperations) {
    blockingViolations.push({
      code: 'OPERATION_COUNT_EXCEEDED',
      severity: 'blocking',
      reason: `Operation count (${summary.operationCount}) exceeds policy limit (${policy.maxOperations})`,
    });
  }

  // 3. Time bounds check
  if (policy.requireTimeBounds && (!summary.timeBounds || summary.timeBounds.maxTime === '0')) {
    warnings.push({
      code: 'MISSING_TIME_BOUNDS',
      severity: 'warning',
      reason:
        'Transaction has no finite maxTime bound; an unconfirmed transaction could remain valid indefinitely',
    });
    requiredHumanApprovals.push('Confirm whether unbounded transaction lifetime is intentional');
  }

  // 4. Source account allowlist (if configured)
  const allowedSources = policy.allowedSourceAccounts
    ? new Set(policy.allowedSourceAccounts)
    : null;
  if (allowedSources && !allowedSources.has(summary.sourceAccount)) {
    blockingViolations.push({
      code: 'DISALLOWED_SOURCE_ACCOUNT',
      severity: 'blocking',
      reason: `Transaction source account ${summary.sourceAccount} is not in policy.allowedSourceAccounts`,
    });
  }

  const allowedOps = new Set(policy.allowedOperationTypes);
  const reviewOps = new Set(policy.reviewRequiredOperationTypes);
  const restrictedDests = new Set(policy.restrictedDestinations);
  const allowedDests =
    policy.allowedDestinations && policy.allowedDestinations.length > 0
      ? new Set(policy.allowedDestinations)
      : null;

  // 5. Per-operation inspection
  for (const op of summary.operations) {
    if (allowedSources && op.usesExplicitSource && !allowedSources.has(op.sourceAccount)) {
      blockingViolations.push({
        code: 'UNEXPECTED_OP_SOURCE_ACCOUNT',
        severity: 'blocking',
        operationIndex: op.index,
        reason: `Operation ${op.index} (${op.type}) overrides source account to ${op.sourceAccount}, which is not allowed by policy`,
      });
    } else if (op.usesExplicitSource && op.sourceAccount !== summary.sourceAccount) {
      warnings.push({
        code: 'EXPLICIT_OP_SOURCE_OVERRIDE',
        severity: 'warning',
        operationIndex: op.index,
        reason: `Operation ${op.index} (${op.type}) uses a different source account (${op.sourceAccount}) from transaction source (${summary.sourceAccount})`,
      });
    }

    if (!allowedOps.has(op.type)) {
      blockingViolations.push({
        code: 'DISALLOWED_OPERATION_TYPE',
        severity: 'blocking',
        operationIndex: op.index,
        reason: `Operation ${op.index} has type "${op.type}", which is not permitted by policy.allowedOperationTypes (unknown/unlisted operations are conservatively blocked)`,
      });
    }

    if (op.destination) {
      if (restrictedDests.has(op.destination)) {
        blockingViolations.push({
          code: 'RESTRICTED_DESTINATION',
          severity: 'blocking',
          operationIndex: op.index,
          reason: `Operation ${op.index} (${op.type}) targets restricted destination ${op.destination}`,
        });
      } else if (allowedDests && !allowedDests.has(op.destination)) {
        blockingViolations.push({
          code: 'DESTINATION_NOT_ALLOWLISTED',
          severity: 'blocking',
          operationIndex: op.index,
          reason: `Operation ${op.index} (${op.type}) targets destination ${op.destination}, which is outside policy.allowedDestinations`,
        });
      }
    }

    if (
      policy.reviewPaymentAmountThreshold !== undefined &&
      op.amount !== undefined &&
      Number(op.amount) >= policy.reviewPaymentAmountThreshold
    ) {
      warnings.push({
        code: 'LARGE_AMOUNT_REVIEW',
        severity: 'warning',
        operationIndex: op.index,
        reason: `Operation ${op.index} (${op.type}) amount (${op.amount} ${op.asset ?? ''}) meets or exceeds review threshold (${policy.reviewPaymentAmountThreshold})`,
      });
      requiredHumanApprovals.push(
        `Manual sign-off required for operation ${op.index} amount (${op.amount})`,
      );
    }

    if (op.sensitive || reviewOps.has(op.type)) {
      const reasonText =
        op.sensitivityReasons.length > 0
          ? op.sensitivityReasons.join('; ')
          : `Operation ${op.index} (${op.type}) is marked review-required by policy`;
      warnings.push({
        code: 'SENSITIVE_OPERATION_REVIEW',
        severity: 'warning',
        operationIndex: op.index,
        reason: reasonText,
      });
      requiredHumanApprovals.push(
        `Security review required for operation ${op.index} (${op.type})`,
      );
    }
  }

  let assessment: RiskAssessmentOutcome;
  let recommendedNextAction: string;
  if (blockingViolations.length > 0) {
    assessment = 'BLOCKED';
    recommendedNextAction =
      'Do NOT sign or submit this transaction. Resolve every blocking policy violation first.';
  } else if (warnings.length > 0) {
    assessment = 'REVIEW_REQUIRED';
    recommendedNextAction =
      'Pause signing until all required human approvals and review warnings have been explicitly acknowledged.';
  } else {
    assessment = 'LOW';
    recommendedNextAction =
      'No configured policy violations detected. Proceed to authorization, signature verification, and business-rule checks before signing.';
  }

  return {
    assessment,
    policyVersion: policy.policyVersion,
    transactionSummary: summary,
    checksPerformed,
    warnings,
    blockingViolations,
    requiredHumanApprovals: [...new Set(requiredHumanApprovals)],
    recommendedNextAction,
    signed: false,
    submitted: false,
    disclaimer:
      'A LOW risk assessment indicates only that no configured policy rules were violated; it is NOT proof that a transaction is safe and does not replace signature verification, on-chain authorization checks, or application business controls.',
  };
}

/**
 * 7. Practical offline demonstration of all 6 policy assessment scenarios.
 */
export async function run(params?: { json?: boolean }): Promise<void> {
  const jsonOutput = Boolean(params?.json) || process.env.JSON_OUTPUT === 'true';

  const source = Keypair.random().publicKey();
  const safeDest = Keypair.random().publicKey();
  const restrictedDest = Keypair.random().publicKey();

  const policy: TransactionPolicy = {
    ...DEFAULT_TRANSACTION_POLICY,
    restrictedDestinations: [restrictedDest],
    maxFeeStroops: 50_000n,
    warnFeeStroops: 10_000n,
    reviewPaymentAmountThreshold: 500,
  };

  const buildTx = (ops: ReturnType<typeof Operation.payment>[], fee = BASE_FEE) => {
    const b = new TransactionBuilder(new Account(source, '10'), {
      fee,
      networkPassphrase: Networks.TESTNET,
    });
    for (const op of ops) b.addOperation(op);
    return b.setTimeout(300).build();
  };

  // 1. Normal payment -> LOW
  const normal = evaluateTransactionPolicy(
    buildTx([
      Operation.payment({ destination: safeDest, asset: Asset.native(), amount: '25.0000000' }),
    ]),
    Networks.TESTNET,
    policy,
  );

  // 2. Payment to restricted destination -> BLOCKED
  const restricted = evaluateTransactionPolicy(
    buildTx([
      Operation.payment({
        destination: restrictedDest,
        asset: Asset.native(),
        amount: '10.0000000',
      }),
    ]),
    Networks.TESTNET,
    policy,
  );

  // 3. Excessive fee -> BLOCKED
  const excessiveFee = evaluateTransactionPolicy(
    buildTx(
      [Operation.payment({ destination: safeDest, asset: Asset.native(), amount: '10.0000000' })],
      '250000',
    ),
    Networks.TESTNET,
    policy,
  );

  // 4. Sensitive account-management operation (setOptions) -> REVIEW_REQUIRED
  const sensitive = evaluateTransactionPolicy(
    buildTx([Operation.setOptions({ highThreshold: 3 })]),
    Networks.TESTNET,
    policy,
  );

  // 5. Disallowed operation (accountMerge not in allowlist) -> BLOCKED
  const disallowed = evaluateTransactionPolicy(
    buildTx([Operation.accountMerge({ destination: safeDest })]),
    Networks.TESTNET,
    policy,
  );

  // 6. Large payment requiring explicit human approval -> REVIEW_REQUIRED
  const approvalNeeded = evaluateTransactionPolicy(
    buildTx([
      Operation.payment({ destination: safeDest, asset: Asset.native(), amount: '2500.0000000' }),
    ]),
    Networks.TESTNET,
    policy,
  );

  const report = {
    mode: 'offline_read_only_policy_engine',
    scenarios: {
      normalPayment: normal.assessment,
      restrictedDestination: {
        assessment: restricted.assessment,
        code: restricted.blockingViolations[0]?.code,
      },
      excessiveFee: {
        assessment: excessiveFee.assessment,
        code: excessiveFee.blockingViolations[0]?.code,
      },
      sensitiveSetOptions: {
        assessment: sensitive.assessment,
        approvals: sensitive.requiredHumanApprovals,
      },
      disallowedAccountMerge: {
        assessment: disallowed.assessment,
        code: disallowed.blockingViolations[0]?.code,
      },
      largeAmountApproval: {
        assessment: approvalNeeded.assessment,
        approvals: approvalNeeded.requiredHumanApprovals,
      },
    },
  };

  if (jsonOutput) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(chalk.bold('Stellar Transaction Pre-Signing Policy & Risk Assessment Engine'));
  console.log(`1. Normal payment:         ${normal.assessment}`);
  console.log(
    `2. Restricted destination: ${restricted.assessment} (${restricted.blockingViolations[0]?.code})`,
  );
  console.log(
    `3. Excessive fee:          ${excessiveFee.assessment} (${excessiveFee.blockingViolations[0]?.code})`,
  );
  console.log(`4. Sensitive setOptions:   ${sensitive.assessment}`);
  console.log(
    `5. Disallowed merge op:    ${disallowed.assessment} (${disallowed.blockingViolations[0]?.code})`,
  );
  console.log(`6. Large payment approval: ${approvalNeeded.assessment}`);
  console.log(
    chalk.gray('Read-only policy evaluation complete — no transaction was signed or submitted.'),
  );
}
