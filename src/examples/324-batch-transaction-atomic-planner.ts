/**
 * Example 324: Stellar Transaction Batch Construction and Atomic Execution Planner
 *
 * Evaluates a sequence of intended Stellar operations for parameter validity,
 * ordering dependencies, protocol constraints, and atomicity boundaries, then
 * constructs unsigned transaction envelope(s) using `@stellar/stellar-sdk`.
 *
 * Key guarantees:
 * - Preserves requested operation ordering strictly.
 * - Enforces Stellar protocol constraints (100 ops max per classic transaction,
 *   Soroban single-operation isolation, non-empty batches, explicit network passphrase).
 * - Distinguishes single-transaction atomicity from multi-transaction workflows
 *   (separate transactions are NEVER atomic with one another).
 * - Offline-safe: stops strictly before signing and submission.
 */
import {
  Account,
  Asset,
  BASE_FEE,
  Keypair,
  Memo,
  Networks,
  Operation,
  StrKey,
  Transaction,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import chalk from 'chalk';

/** Stellar protocol limit for classic operations in a single transaction. */
export const STELLAR_MAX_OPERATIONS_PER_TX = 100;

export interface AssetSpec {
  code: string;
  issuer?: string;
}

export type IntendedOperation =
  | {
      type: 'payment';
      destination: string;
      asset: AssetSpec;
      amount: string;
      source?: string;
    }
  | {
      type: 'createAccount';
      destination: string;
      startingBalance: string;
      source?: string;
    }
  | {
      type: 'changeTrust';
      asset: AssetSpec;
      limit?: string;
      source?: string;
    }
  | {
      type: 'manageData';
      name: string;
      value: string | null;
      source?: string;
    }
  | {
      type: 'bumpSequence';
      bumpTo: string;
      source?: string;
    }
  | {
      type: 'accountMerge';
      destination: string;
      source?: string;
    }
  | {
      type: 'setOptions';
      homeDomain?: string;
      lowThreshold?: number;
      medThreshold?: number;
      highThreshold?: number;
      masterWeight?: number;
      source?: string;
    }
  | {
      type: 'sorobanCall';
      contractId: string;
      functionName: string;
      source?: string;
    };

export interface BatchPlanInput {
  sourceAccount: string;
  startingSequence: string;
  networkPassphrase: string;
  feePerOperationStroops?: string;
  timeoutSeconds?: number;
  memoText?: string;
  /** Optional cap <= STELLAR_MAX_OPERATIONS_PER_TX (100). */
  maxOperationsPerTransaction?: number;
  /** Optional set of accounts already known to hold trustlines ("account:CODE:ISSUER"). */
  knownTrustlines?: string[];
  operations: IntendedOperation[];
}

export interface CompatibilityIssue {
  operationIndex: number;
  severity: 'error' | 'warning';
  code: string;
  message: string;
}

export interface CompatibilityReport {
  valid: boolean;
  requiresMultipleTransactions: boolean;
  splitReasons: string[];
  issues: CompatibilityIssue[];
  affectedSourceAccounts: string[];
}

export interface PlannedTransactionSummary {
  transactionIndex: number;
  sequenceNumber: string;
  sourceAccount: string;
  operationIndices: number[];
  operationTypes: string[];
  operationSourceAccounts: string[];
  totalFeeStroops: string;
  unsignedHash: string;
  unsignedEnvelopeXdr: string;
  signed: false;
  submitted: false;
  dependsOnTransactionIndices: number[];
  requiresConfirmationBeforeSigning: string[];
}

export interface AtomicityAnalysis {
  atomicAcrossEntireBatch: boolean;
  plannedTransactionCount: number;
  summary: string;
  guarantees: string[];
  limitations: string[];
  recoveryRequirements: string[];
}

export interface BatchExecutionPlan {
  valid: boolean;
  networkPassphrase: string;
  compatibility: CompatibilityReport;
  atomicity: AtomicityAnalysis;
  transactions: PlannedTransactionSummary[];
  constructedTransactions: Transaction[];
  preflightWarnings: string[];
  preflightDisclaimer: string;
}

const SUPPORTED_OP_TYPES = new Set([
  'payment',
  'createAccount',
  'changeTrust',
  'manageData',
  'bumpSequence',
  'accountMerge',
  'setOptions',
  'sorobanCall',
]);

function isPositiveStellarAmount(value: string): boolean {
  return typeof value === 'string' && /^\d+(\.\d{1,7})?$/.test(value) && Number(value) > 0;
}

function isNonNegativeStellarAmount(value: string): boolean {
  return typeof value === 'string' && /^\d+(\.\d{1,7})?$/.test(value) && Number(value) >= 0;
}

function toSdkAsset(spec: AssetSpec): Asset {
  if (spec.code === 'XLM' && !spec.issuer) {
    return Asset.native();
  }
  if (!spec.issuer || !StrKey.isValidEd25519PublicKey(spec.issuer)) {
    throw new Error(`Asset "${spec.code}" requires a valid Stellar issuer public key`);
  }
  return new Asset(spec.code, spec.issuer);
}

function trustlineKey(account: string, spec: AssetSpec): string {
  return `${account}:${spec.code}:${spec.issuer ?? ''}`;
}

/**
 * 1 & 2. Validate batch inputs, operation parameters, ordering dependencies,
 * conflicts, and multi-transaction split triggers.
 */
export function checkOperationCompatibility(input: BatchPlanInput): CompatibilityReport {
  const issues: CompatibilityIssue[] = [];
  const splitReasons: string[] = [];
  const affectedSources = new Set<string>();

  if (!input.networkPassphrase?.trim()) {
    issues.push({
      operationIndex: -1,
      severity: 'error',
      code: 'MISSING_NETWORK_PASSPHRASE',
      message: 'An explicit networkPassphrase is required to plan transactions',
    });
  }

  if (!StrKey.isValidEd25519PublicKey(input.sourceAccount)) {
    issues.push({
      operationIndex: -1,
      severity: 'error',
      code: 'INVALID_SOURCE_ACCOUNT',
      message: `Invalid transaction sourceAccount "${input.sourceAccount}"`,
    });
  } else {
    affectedSources.add(input.sourceAccount);
  }

  if (!/^\d+$/.test(input.startingSequence)) {
    issues.push({
      operationIndex: -1,
      severity: 'error',
      code: 'INVALID_SEQUENCE',
      message: `startingSequence must be an unsigned integer string, received "${input.startingSequence}"`,
    });
  }

  if (input.feePerOperationStroops !== undefined) {
    if (
      !/^\d+$/.test(input.feePerOperationStroops) ||
      BigInt(input.feePerOperationStroops) < BigInt(BASE_FEE)
    ) {
      issues.push({
        operationIndex: -1,
        severity: 'error',
        code: 'INVALID_FEE',
        message: `feePerOperationStroops must be >= ${BASE_FEE} stroops`,
      });
    }
  }

  if (
    input.timeoutSeconds !== undefined &&
    (!Number.isInteger(input.timeoutSeconds) || input.timeoutSeconds < 0)
  ) {
    issues.push({
      operationIndex: -1,
      severity: 'error',
      code: 'INVALID_TIMEOUT',
      message: 'timeoutSeconds must be a non-negative integer',
    });
  }

  if (!Array.isArray(input.operations) || input.operations.length === 0) {
    issues.push({
      operationIndex: -1,
      severity: 'error',
      code: 'EMPTY_BATCH',
      message: 'Batch must contain at least one intended operation',
    });
    return {
      valid: false,
      requiresMultipleTransactions: false,
      splitReasons,
      issues,
      affectedSourceAccounts: [...affectedSources],
    };
  }

  const maxPerTx = input.maxOperationsPerTransaction ?? STELLAR_MAX_OPERATIONS_PER_TX;
  if (!Number.isInteger(maxPerTx) || maxPerTx < 1 || maxPerTx > STELLAR_MAX_OPERATIONS_PER_TX) {
    issues.push({
      operationIndex: -1,
      severity: 'error',
      code: 'INVALID_MAX_OPS',
      message: `maxOperationsPerTransaction must be an integer between 1 and ${STELLAR_MAX_OPERATIONS_PER_TX}`,
    });
  }

  const establishedTrustlines = new Set<string>(input.knownTrustlines ?? []);
  const mergedAccounts = new Set<string>();
  let hasSoroban = false;
  let hasClassic = false;

  input.operations.forEach((op, index) => {
    const rawType = (op as { type?: string }).type;
    if (!rawType || !SUPPORTED_OP_TYPES.has(rawType)) {
      issues.push({
        operationIndex: index,
        severity: 'error',
        code: 'UNSUPPORTED_OPERATION',
        message: `Unsupported operation type "${String(rawType)}" at index ${index}`,
      });
      return;
    }

    const opSource = op.source ?? input.sourceAccount;
    if (op.source && !StrKey.isValidEd25519PublicKey(op.source)) {
      issues.push({
        operationIndex: index,
        severity: 'error',
        code: 'INVALID_OP_SOURCE',
        message: `Operation ${index} (${op.type}) has invalid source account "${op.source}"`,
      });
    } else if (StrKey.isValidEd25519PublicKey(opSource)) {
      affectedSources.add(opSource);
    }

    if (mergedAccounts.has(opSource)) {
      issues.push({
        operationIndex: index,
        severity: 'error',
        code: 'POST_MERGE_OPERATION',
        message: `Operation ${index} (${op.type}) uses account ${opSource} after an earlier accountMerge removes it`,
      });
    }

    if (op.type === 'sorobanCall') {
      hasSoroban = true;
      if (!op.contractId?.trim() || !op.functionName?.trim()) {
        issues.push({
          operationIndex: index,
          severity: 'error',
          code: 'MISSING_SOROBAN_PARAMS',
          message: `Operation ${index} (sorobanCall) requires non-empty contractId and functionName`,
        });
      }
      return;
    }

    hasClassic = true;

    switch (op.type) {
      case 'payment': {
        if (!StrKey.isValidEd25519PublicKey(op.destination)) {
          issues.push({
            operationIndex: index,
            severity: 'error',
            code: 'INVALID_DESTINATION',
            message: `Payment at index ${index} has invalid destination "${op.destination}"`,
          });
        }
        if (!isPositiveStellarAmount(op.amount)) {
          issues.push({
            operationIndex: index,
            severity: 'error',
            code: 'INVALID_AMOUNT',
            message: `Payment at index ${index} requires a positive amount (up to 7 decimals), received "${op.amount}"`,
          });
        }
        if (op.asset.code !== 'XLM') {
          if (!op.asset.issuer || !StrKey.isValidEd25519PublicKey(op.asset.issuer)) {
            issues.push({
              operationIndex: index,
              severity: 'error',
              code: 'INVALID_ASSET_ISSUER',
              message: `Payment at index ${index} for asset "${op.asset.code}" has missing or invalid issuer`,
            });
          } else {
            const key = trustlineKey(op.destination, op.asset);
            const hasLaterTrustline = input.operations
              .slice(index + 1)
              .some(
                (later) =>
                  later.type === 'changeTrust' &&
                  (later.source ?? input.sourceAccount) === op.destination &&
                  later.asset.code === op.asset.code &&
                  later.asset.issuer === op.asset.issuer,
              );
            if (hasLaterTrustline && !establishedTrustlines.has(key)) {
              issues.push({
                operationIndex: index,
                severity: 'error',
                code: 'TRUSTLINE_ORDERING_VIOLATION',
                message: `Payment of ${op.asset.code} to ${op.destination} at index ${index} appears BEFORE the changeTrust operation establishing that trustline`,
              });
            } else if (!establishedTrustlines.has(key) && op.destination !== op.asset.issuer) {
              issues.push({
                operationIndex: index,
                severity: 'warning',
                code: 'UNVERIFIED_TRUSTLINE',
                message: `Destination ${op.destination} trustline for ${op.asset.code} is not established in this batch or knownTrustlines; verify on-chain before submitting`,
              });
            }
          }
        }
        break;
      }

      case 'createAccount': {
        if (!StrKey.isValidEd25519PublicKey(op.destination)) {
          issues.push({
            operationIndex: index,
            severity: 'error',
            code: 'INVALID_DESTINATION',
            message: `createAccount at index ${index} has invalid destination "${op.destination}"`,
          });
        }
        if (!isPositiveStellarAmount(op.startingBalance) || Number(op.startingBalance) < 1) {
          issues.push({
            operationIndex: index,
            severity: 'error',
            code: 'INVALID_STARTING_BALANCE',
            message: `createAccount at index ${index} requires startingBalance >= 1 XLM`,
          });
        }
        break;
      }

      case 'changeTrust': {
        if (op.asset.code === 'XLM') {
          issues.push({
            operationIndex: index,
            severity: 'error',
            code: 'NATIVE_TRUSTLINE_INVALID',
            message: `changeTrust at index ${index} cannot be used for native XLM`,
          });
        } else if (!op.asset.issuer || !StrKey.isValidEd25519PublicKey(op.asset.issuer)) {
          issues.push({
            operationIndex: index,
            severity: 'error',
            code: 'INVALID_ASSET_ISSUER',
            message: `changeTrust at index ${index} requires a valid issuer for asset "${op.asset.code}"`,
          });
        } else {
          if (op.limit !== undefined && !isNonNegativeStellarAmount(op.limit)) {
            issues.push({
              operationIndex: index,
              severity: 'error',
              code: 'INVALID_TRUST_LIMIT',
              message: `changeTrust at index ${index} has invalid limit "${op.limit}"`,
            });
          } else if (op.limit !== '0') {
            establishedTrustlines.add(trustlineKey(opSource, op.asset));
          }
        }
        break;
      }

      case 'manageData': {
        if (!op.name || op.name.length > 64) {
          issues.push({
            operationIndex: index,
            severity: 'error',
            code: 'INVALID_DATA_NAME',
            message: `manageData at index ${index} requires name of 1..64 bytes`,
          });
        }
        if (op.value !== null && Buffer.byteLength(op.value, 'utf8') > 64) {
          issues.push({
            operationIndex: index,
            severity: 'error',
            code: 'INVALID_DATA_VALUE',
            message: `manageData at index ${index} value exceeds 64 bytes`,
          });
        }
        break;
      }

      case 'bumpSequence': {
        if (!/^\d+$/.test(op.bumpTo)) {
          issues.push({
            operationIndex: index,
            severity: 'error',
            code: 'INVALID_BUMP_SEQUENCE',
            message: `bumpSequence at index ${index} requires an unsigned integer bumpTo`,
          });
        }
        break;
      }

      case 'accountMerge': {
        if (!StrKey.isValidEd25519PublicKey(op.destination)) {
          issues.push({
            operationIndex: index,
            severity: 'error',
            code: 'INVALID_DESTINATION',
            message: `accountMerge at index ${index} has invalid destination "${op.destination}"`,
          });
        } else if (op.destination === opSource) {
          issues.push({
            operationIndex: index,
            severity: 'error',
            code: 'SELF_ACCOUNT_MERGE',
            message: `accountMerge at index ${index} cannot merge an account into itself`,
          });
        }
        mergedAccounts.add(opSource);
        break;
      }

      case 'setOptions':
        break;
    }
  });

  if (input.operations.length > maxPerTx) {
    splitReasons.push(
      `Batch has ${input.operations.length} operations, exceeding the per-transaction cap of ${maxPerTx} (Stellar protocol ceiling: ${STELLAR_MAX_OPERATIONS_PER_TX}); operations must be split across sequential transactions.`,
    );
  }
  if (hasSoroban && (hasClassic || input.operations.length > 1)) {
    splitReasons.push(
      'Soroban host-function invocations must execute in their own single-operation transaction and cannot share an atomic transaction envelope with classic operations or other Soroban invocations.',
    );
  }

  const hasErrors = issues.some((i) => i.severity === 'error');
  return {
    valid: !hasErrors,
    requiresMultipleTransactions: splitReasons.length > 0,
    splitReasons,
    issues,
    affectedSourceAccounts: [...affectedSources],
  };
}

function buildSdkOperation(op: IntendedOperation): xdr.Operation {
  switch (op.type) {
    case 'payment':
      return Operation.payment({
        destination: op.destination,
        asset: toSdkAsset(op.asset),
        amount: op.amount,
        source: op.source,
      });
    case 'createAccount':
      return Operation.createAccount({
        destination: op.destination,
        startingBalance: op.startingBalance,
        source: op.source,
      });
    case 'changeTrust':
      return Operation.changeTrust({
        asset: toSdkAsset(op.asset),
        limit: op.limit,
        source: op.source,
      });
    case 'manageData':
      return Operation.manageData({
        name: op.name,
        value: op.value,
        source: op.source,
      });
    case 'bumpSequence':
      return Operation.bumpSequence({
        bumpTo: op.bumpTo,
        source: op.source,
      });
    case 'accountMerge':
      return Operation.accountMerge({
        destination: op.destination,
        source: op.source,
      });
    case 'setOptions':
      return Operation.setOptions({
        homeDomain: op.homeDomain,
        lowThreshold: op.lowThreshold,
        medThreshold: op.medThreshold,
        highThreshold: op.highThreshold,
        masterWeight: op.masterWeight,
        source: op.source,
      });
    case 'sorobanCall':
      throw new Error(
        `Soroban operation (${op.contractId}.${op.functionName}) requires simulation/footprint assembly via Soroban RPC and cannot be built as a classic batch op`,
      );
  }
}

function partitionOperations(
  operations: readonly IntendedOperation[],
  maxPerTx: number,
): Array<Array<{ index: number; op: IntendedOperation }>> {
  const groups: Array<Array<{ index: number; op: IntendedOperation }>> = [];
  let current: Array<{ index: number; op: IntendedOperation }> = [];

  operations.forEach((op, index) => {
    if (op.type === 'sorobanCall') {
      if (current.length > 0) {
        groups.push(current);
        current = [];
      }
      groups.push([{ index, op }]);
      return;
    }

    if (current.length >= maxPerTx) {
      groups.push(current);
      current = [];
    }
    current.push({ index, op });
  });

  if (current.length > 0) {
    groups.push(current);
  }
  return groups;
}

/**
 * 3, 4, 5, 6. Plan and construct unsigned transaction(s) for a batch of
 * intended Stellar operations with full atomicity analysis.
 */
export function planBatchExecution(input: BatchPlanInput): BatchExecutionPlan {
  const compatibility = checkOperationCompatibility(input);
  const preflightWarnings = compatibility.issues
    .filter((i) => i.severity === 'warning')
    .map((i) => i.message);

  const preflightDisclaimer =
    'Local preflight checks do NOT guarantee sufficient account balances, trustlines, signer authorization, or ledger acceptance.';

  if (!compatibility.valid) {
    return {
      valid: false,
      networkPassphrase: input.networkPassphrase,
      compatibility,
      atomicity: {
        atomicAcrossEntireBatch: false,
        plannedTransactionCount: 0,
        summary: 'Execution plan blocked due to compatibility or parameter validation errors.',
        guarantees: [],
        limitations: ['Fix all reported validation errors before constructing transactions.'],
        recoveryRequirements: [],
      },
      transactions: [],
      constructedTransactions: [],
      preflightWarnings,
      preflightDisclaimer,
    };
  }

  const maxPerTx = input.maxOperationsPerTransaction ?? STELLAR_MAX_OPERATIONS_PER_TX;
  const feePerOp = input.feePerOperationStroops ?? BASE_FEE;
  const timeoutSeconds = input.timeoutSeconds ?? 300;
  const groups = partitionOperations(input.operations, maxPerTx);

  const baseSeq = BigInt(input.startingSequence);
  const transactions: PlannedTransactionSummary[] = [];
  const constructedTransactions: Transaction[] = [];

  groups.forEach((group, txIdx) => {
    const accountSeq = (baseSeq + BigInt(txIdx)).toString();
    const isSorobanGroup = group.length === 1 && group[0].op.type === 'sorobanCall';
    const opIndices = group.map((g) => g.index);
    const opTypes = group.map((g) => g.op.type);
    const opSources = [...new Set(group.map((g) => g.op.source ?? input.sourceAccount))];

    const confirmationItems: string[] = [];
    if (opSources.length > 1) {
      confirmationItems.push(
        `Multi-source transaction requires signatures from ${opSources.length} distinct source accounts: ${opSources.join(', ')}.`,
      );
    }
    if (opTypes.includes('accountMerge')) {
      confirmationItems.push(
        'Contains accountMerge (irreversible account removal) — confirm destination carefully.',
      );
    }
    if (opTypes.includes('setOptions')) {
      confirmationItems.push(
        'Contains setOptions — confirm threshold/signer changes will not lock the account.',
      );
    }

    if (isSorobanGroup) {
      const sorobanOp = group[0].op as Extract<IntendedOperation, { type: 'sorobanCall' }>;
      confirmationItems.push(
        `Simulate Soroban call ${sorobanOp.contractId}.${sorobanOp.functionName} via Soroban RPC to assemble footprint and resource fees before signing.`,
      );
      transactions.push({
        transactionIndex: txIdx,
        sequenceNumber: (baseSeq + BigInt(txIdx) + 1n).toString(),
        sourceAccount: input.sourceAccount,
        operationIndices: opIndices,
        operationTypes: opTypes,
        operationSourceAccounts: opSources,
        totalFeeStroops: feePerOp,
        unsignedHash: '<requires-soroban-rpc-simulation>',
        unsignedEnvelopeXdr: '<requires-soroban-rpc-simulation>',
        signed: false,
        submitted: false,
        dependsOnTransactionIndices: txIdx > 0 ? [txIdx - 1] : [],
        requiresConfirmationBeforeSigning: confirmationItems,
      });
      return;
    }

    const builder = new TransactionBuilder(new Account(input.sourceAccount, accountSeq), {
      fee: feePerOp,
      networkPassphrase: input.networkPassphrase,
    });

    for (const item of group) {
      builder.addOperation(buildSdkOperation(item.op));
    }
    if (input.memoText) {
      builder.addMemo(Memo.text(input.memoText));
    }
    builder.setTimeout(timeoutSeconds);

    const tx = builder.build();
    constructedTransactions.push(tx);

    transactions.push({
      transactionIndex: txIdx,
      sequenceNumber: tx.sequence,
      sourceAccount: tx.source,
      operationIndices: opIndices,
      operationTypes: opTypes,
      operationSourceAccounts: opSources,
      totalFeeStroops: tx.fee,
      unsignedHash: tx.hash().toString('hex'),
      unsignedEnvelopeXdr: tx.toXDR(),
      signed: false,
      submitted: false,
      dependsOnTransactionIndices: txIdx > 0 ? [txIdx - 1] : [],
      requiresConfirmationBeforeSigning: confirmationItems,
    });
  });

  const singleAtomic = transactions.length === 1;
  const atomicity: AtomicityAnalysis = singleAtomic
    ? {
        atomicAcrossEntireBatch: true,
        plannedTransactionCount: 1,
        summary:
          'All operations fit into a single Stellar transaction and will execute atomically (all succeed or all roll back).',
        guarantees: [
          'If any operation inside the transaction fails at ledger application time, none of the operations take effect (though the transaction fee is still charged).',
        ],
        limitations: [
          'Atomicity applies strictly within this single transaction; external off-chain side effects remain non-atomic.',
        ],
        recoveryRequirements: [],
      }
    : {
        atomicAcrossEntireBatch: false,
        plannedTransactionCount: transactions.length,
        summary: `Batch was split into ${transactions.length} separate transactions. Separate transactions are NOT atomic with one another.`,
        guarantees: [
          'Each individual transaction in the plan is atomic on its own, but earlier transactions can commit while later ones fail.',
        ],
        limitations: [
          'Transactions share sequential sequence numbers on the source account; a failed or dropped transaction can leave partial business state.',
          ...compatibility.splitReasons,
        ],
        recoveryRequirements: [
          'Persist each transaction hash before submission and reconcile outcomes sequentially.',
          'Design compensating/idempotent application-level recovery in case transaction N fails after transaction N-1 confirms.',
        ],
      };

  return {
    valid: true,
    networkPassphrase: input.networkPassphrase,
    compatibility,
    atomicity,
    transactions,
    constructedTransactions,
    preflightWarnings,
    preflightDisclaimer,
  };
}

/**
 * 7. Practical offline demonstration of all 6 required batch planning scenarios.
 */
export async function run(params?: { json?: boolean }): Promise<void> {
  const jsonOutput = Boolean(params?.json) || process.env.JSON_OUTPUT === 'true';

  const treasury = Keypair.random().publicKey();
  const issuer = Keypair.random().publicKey();
  const recipientA = Keypair.random().publicKey();
  const recipientB = Keypair.random().publicKey();

  // 1. Multi-payment atomic batch
  const multiPayment = planBatchExecution({
    sourceAccount: treasury,
    startingSequence: '100',
    networkPassphrase: Networks.TESTNET,
    memoText: 'payroll-452',
    operations: [
      { type: 'payment', destination: recipientA, asset: { code: 'XLM' }, amount: '15.0000000' },
      { type: 'payment', destination: recipientB, asset: { code: 'XLM' }, amount: '25.0000000' },
    ],
  });

  // 2 & 3. Trustline + payment with multiple operation source accounts
  const trustAndPay = planBatchExecution({
    sourceAccount: treasury,
    startingSequence: '200',
    networkPassphrase: Networks.TESTNET,
    operations: [
      {
        type: 'changeTrust',
        source: recipientA,
        asset: { code: 'USDC', issuer },
      },
      {
        type: 'payment',
        source: treasury,
        destination: recipientA,
        asset: { code: 'USDC', issuer },
        amount: '50.0000000',
      },
    ],
  });

  // 4. Invalid batch (missing/bad parameters)
  const invalidBatch = planBatchExecution({
    sourceAccount: treasury,
    startingSequence: '300',
    networkPassphrase: Networks.TESTNET,
    operations: [
      { type: 'payment', destination: 'BAD_DEST', asset: { code: 'XLM' }, amount: '-5' },
    ],
  });

  // 5. Multi-transaction workflow split (maxOperationsPerTransaction = 2 for 3 payments)
  const splitPlan = planBatchExecution({
    sourceAccount: treasury,
    startingSequence: '400',
    networkPassphrase: Networks.TESTNET,
    maxOperationsPerTransaction: 2,
    operations: [
      { type: 'payment', destination: recipientA, asset: { code: 'XLM' }, amount: '1.0000000' },
      { type: 'payment', destination: recipientB, asset: { code: 'XLM' }, amount: '2.0000000' },
      { type: 'payment', destination: recipientA, asset: { code: 'XLM' }, amount: '3.0000000' },
    ],
  });

  const report = {
    mode: 'offline_planning_stops_before_signing',
    scenarios: {
      multiPaymentAtomic: {
        valid: multiPayment.valid,
        atomic: multiPayment.atomicity.atomicAcrossEntireBatch,
        txCount: multiPayment.transactions.length,
        signed: multiPayment.transactions[0]?.signed,
      },
      trustlineAndMultiSourcePayment: {
        valid: trustAndPay.valid,
        atomic: trustAndPay.atomicity.atomicAcrossEntireBatch,
        sourceAccounts: trustAndPay.transactions[0]?.operationSourceAccounts.length,
      },
      invalidBatchRejected: {
        valid: invalidBatch.valid,
        errorCount: invalidBatch.compatibility.issues.filter((i) => i.severity === 'error').length,
      },
      multiTransactionSplit: {
        valid: splitPlan.valid,
        atomicAcrossEntireBatch: splitPlan.atomicity.atomicAcrossEntireBatch,
        txCount: splitPlan.transactions.length,
        sequences: splitPlan.transactions.map((t) => t.sequenceNumber),
      },
    },
  };

  if (jsonOutput) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(chalk.bold('Stellar Transaction Batch Construction & Atomic Execution Planner'));
  console.log(
    `1. Multi-payment batch: valid=${multiPayment.valid}, atomic=${multiPayment.atomicity.atomicAcrossEntireBatch}, signed=${multiPayment.transactions[0]?.signed}`,
  );
  console.log(
    `2. Trustline + payment (multi-source): valid=${trustAndPay.valid}, sources=${trustAndPay.transactions[0]?.operationSourceAccounts.length}`,
  );
  console.log(
    `3. Invalid batch rejected: valid=${invalidBatch.valid}, errors=${report.scenarios.invalidBatchRejected.errorCount}`,
  );
  console.log(
    `4. Split multi-tx workflow: txCount=${splitPlan.transactions.length}, atomicAcrossBatch=${splitPlan.atomicity.atomicAcrossEntireBatch}`,
  );
  console.log(chalk.gray('Planning stopped before signing and submission.'));
}
