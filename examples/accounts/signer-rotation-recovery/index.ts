/**
 * ISSUE-XXX: Signer Rotation and Account Recovery
 *
 * Demonstrates safe rotation of Stellar account signers and recovery after
 * key compromise, loss, or routine replacement. Implements account inspection,
 * rotation planning, transaction construction, and post-rotation verification.
 *
 * Usage:
 *   npx ts-node examples/accounts/signer-rotation-recovery/index.ts \
 *     --action inspect \
 *     --account GCZXWJQY4B4FWXXYQ5FLLVKVWPFCQ7NLSVB2CBHYAXL7VXYXBZGGQNK
 *
 *   npx ts-node examples/accounts/signer-rotation-recovery/index.ts \
 *     --action plan-rotation \
 *     --account GCZXWJQY4B4FWXXYQ5FLLVKVWPFCQ7NLSVB2CBHYAXL7VXYXBZGGQNK \
 *     --remove G... --add G... --network testnet
 */

import {
  Horizon,
  Account as SdkAccount,
  TransactionBuilder,
  Networks,
  Operation,
  Transaction,
  FeeBumpTransaction,
  Keypair,
  StrKey,
} from '@stellar/stellar-sdk';

export type StellarNetwork = 'testnet' | 'mainnet' | 'custom';

export interface SignerWeight {
  key: string;
  type: string;
  weight: number;
}

export interface AccountSignerState {
  accountId: string;
  masterWeight: number;
  lowThreshold: number;
  medThreshold: number;
  highThreshold: number;
  signers: SignerWeight[];
  sequenceNumber: string;
}

export interface SignerChange {
  type: 'add' | 'remove' | 'modify';
  key: string;
  oldWeight?: number;
  newWeight?: number;
}

export interface ThresholdUpdate {
  low?: number;
  med?: number;
  high?: number;
}

export interface RotationPlan {
  currentState: AccountSignerState;
  plannedChanges: SignerChange[];
  thresholdUpdates: ThresholdUpdate;
  newState: AccountSignerState;
  riskAssessment: {
    canAuthorizeRotation: boolean;
    wouldLockAccount: boolean;
    warnings: string[];
  };
  transaction?: Transaction | FeeBumpTransaction;
}

export interface AuthorizationAnalysis {
  lowThreshold: { canAuthorize: boolean; signerWeight: number; needed: number };
  medThreshold: { canAuthorize: boolean; signerWeight: number; needed: number };
  highThreshold: { canAuthorize: boolean; signerWeight: number; needed: number };
}

export interface InspectionFinding {
  code: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
}

const NETWORK_CONFIG: Record<StellarNetwork, { horizonUrl: string; passphrase: string }> = {
  testnet: {
    horizonUrl: 'https://horizon-testnet.stellar.org',
    passphrase: Networks.TESTNET_PASSPHRASE,
  },
  mainnet: {
    horizonUrl: 'https://horizon.stellar.org',
    passphrase: Networks.PUBLIC_NETWORK_PASSPHRASE,
  },
  custom: {
    horizonUrl: '',
    passphrase: '',
  },
};

/**
 * Validates a Stellar public key.
 */
export function isValidPublicKey(key: string): boolean {
  return StrKey.isValidEd25519PublicKey(key);
}

/**
 * Validates a signer weight (0-255).
 */
export function isValidWeight(weight: number): boolean {
  return Number.isInteger(weight) && weight >= 0 && weight <= 255;
}

/**
 * Retrieves the current signer configuration of an account.
 */
export async function inspectSignerConfiguration(
  accountId: string,
  horizonUrl: string,
): Promise<{ state: AccountSignerState; findings: InspectionFinding[] }> {
  const findings: InspectionFinding[] = [];

  if (!isValidPublicKey(accountId)) {
    findings.push({
      code: 'invalid-account',
      severity: 'error',
      message: `Account ID "${accountId}" is not a valid Stellar public key`,
    });
    throw new Error(`Invalid account ID: ${accountId}`);
  }

  try {
    const server = new Horizon.Server(horizonUrl);
    const account = await server.loadAccount(accountId);

    const state: AccountSignerState = {
      accountId,
      masterWeight: account.masterWeight ?? 1,
      lowThreshold: account.thresholds.low_threshold ?? 0,
      medThreshold: account.thresholds.med_threshold ?? 0,
      highThreshold: account.thresholds.high_threshold ?? 0,
      signers: (account.signers ?? []).map((signer) => ({
        key: signer.key,
        type: signer.type,
        weight: signer.weight ?? 0,
      })),
      sequenceNumber: account.sequenceNumber(),
    };

    // Analyze configuration consistency
    if (state.signers.length === 0) {
      findings.push({
        code: 'no-signers',
        severity: 'warning',
        message: 'Account has no signers configured. Only master key can authorize transactions.',
      });
    }

    // Check for impossible thresholds
    const totalWeight = state.masterWeight + state.signers.reduce((sum, s) => sum + s.weight, 0);
    if (state.highThreshold > totalWeight) {
      findings.push({
        code: 'impossible-high-threshold',
        severity: 'error',
        message: `High threshold (${state.highThreshold}) exceeds total available signer weight (${totalWeight})`,
      });
    }
    if (state.medThreshold > totalWeight) {
      findings.push({
        code: 'impossible-med-threshold',
        severity: 'error',
        message: `Medium threshold (${state.medThreshold}) exceeds total available signer weight (${totalWeight})`,
      });
    }
    if (state.lowThreshold > totalWeight) {
      findings.push({
        code: 'impossible-low-threshold',
        severity: 'error',
        message: `Low threshold (${state.lowThreshold}) exceeds total available signer weight (${totalWeight})`,
      });
    }

    // Check threshold consistency
    if (state.lowThreshold > state.medThreshold || state.medThreshold > state.highThreshold) {
      findings.push({
        code: 'invalid-threshold-ordering',
        severity: 'warning',
        message: `Thresholds should follow: low <= med <= high. Current: low=${state.lowThreshold}, med=${state.medThreshold}, high=${state.highThreshold}`,
      });
    }

    return { state, findings };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    findings.push({
      code: 'horizon-error',
      severity: 'error',
      message: `Failed to load account from Horizon: ${message}`,
    });
    throw new Error(`Failed to inspect account: ${message}`);
  }
}

/**
 * Analyzes whether the current signers can authorize operations at each threshold level.
 */
export function analyzeAuthorization(
  state: AccountSignerState,
  excludeSigners: string[] = [],
): AuthorizationAnalysis {
  const availableWeight = state.masterWeight + state.signers
    .filter((s) => !excludeSigners.includes(s.key))
    .reduce((sum, s) => sum + s.weight, 0);

  return {
    lowThreshold: {
      canAuthorize: availableWeight >= state.lowThreshold,
      signerWeight: availableWeight,
      needed: state.lowThreshold,
    },
    medThreshold: {
      canAuthorize: availableWeight >= state.medThreshold,
      signerWeight: availableWeight,
      needed: state.medThreshold,
    },
    highThreshold: {
      canAuthorize: availableWeight >= state.highThreshold,
      signerWeight: availableWeight,
      needed: state.highThreshold,
    },
  };
}

/**
 * Plans a signer rotation, returning the transaction without submitting it.
 */
export async function planSignerRotation(
  options: {
    accountId: string;
    removeSigners?: string[];
    addSigners?: Array<{ key: string; weight: number }>;
    updateThresholds?: ThresholdUpdate;
    horizonUrl: string;
    networkPassphrase: string;
  },
): Promise<RotationPlan> {
  const { state, findings: inspectionFindings } = await inspectSignerConfiguration(
    options.accountId,
    options.horizonUrl,
  );

  const plan: RotationPlan = {
    currentState: state,
    plannedChanges: [],
    thresholdUpdates: options.updateThresholds ?? {},
    newState: { ...state },
    riskAssessment: {
      canAuthorizeRotation: false,
      wouldLockAccount: false,
      warnings: inspectionFindings
        .filter((f) => f.severity !== 'error')
        .map((f) => f.message),
    },
    transaction: undefined,
  };

  // Build planned changes
  if (options.removeSigners) {
    for (const key of options.removeSigners) {
      if (!isValidPublicKey(key)) {
        plan.riskAssessment.warnings.push(`Invalid signer key to remove: ${key}`);
        continue;
      }
      const signer = state.signers.find((s) => s.key === key);
      if (!signer) {
        plan.riskAssessment.warnings.push(`Signer ${key} not found on account`);
        continue;
      }
      plan.plannedChanges.push({
        type: 'remove',
        key,
        oldWeight: signer.weight,
      });
      plan.newState.signers = plan.newState.signers.filter((s) => s.key !== key);
    }
  }

  if (options.addSigners) {
    for (const { key, weight } of options.addSigners) {
      if (!isValidPublicKey(key)) {
        plan.riskAssessment.warnings.push(`Invalid signer key to add: ${key}`);
        continue;
      }
      if (!isValidWeight(weight)) {
        plan.riskAssessment.warnings.push(`Invalid weight for signer ${key}: ${weight}`);
        continue;
      }
      const existing = state.signers.find((s) => s.key === key);
      if (existing) {
        plan.plannedChanges.push({
          type: 'modify',
          key,
          oldWeight: existing.weight,
          newWeight: weight,
        });
        const newSigner = plan.newState.signers.find((s) => s.key === key);
        if (newSigner) newSigner.weight = weight;
      } else {
        plan.plannedChanges.push({
          type: 'add',
          key,
          newWeight: weight,
        });
        plan.newState.signers.push({
          key,
          type: 'ed25519_public_key',
          weight,
        });
      }
    }
  }

  // Update thresholds
  if (options.updateThresholds?.low !== undefined) {
    plan.newState.lowThreshold = options.updateThresholds.low;
  }
  if (options.updateThresholds?.med !== undefined) {
    plan.newState.medThreshold = options.updateThresholds.med;
  }
  if (options.updateThresholds?.high !== undefined) {
    plan.newState.highThreshold = options.updateThresholds.high;
  }

  // Analyze whether current configuration can authorize the rotation
  const authAnalysis = analyzeAuthorization(state, options.removeSigners);
  plan.riskAssessment.canAuthorizeRotation = authAnalysis.highThreshold.canAuthorize;

  if (!plan.riskAssessment.canAuthorizeRotation) {
    plan.riskAssessment.warnings.push(
      `Current signers cannot authorize rotation. Need ${authAnalysis.highThreshold.needed} weight, have ${authAnalysis.highThreshold.signerWeight}`,
    );
  }

  // Check if new config would lock the account
  const newAuth = analyzeAuthorization(plan.newState);
  if (
    !newAuth.lowThreshold.canAuthorize ||
    !newAuth.medThreshold.canAuthorize ||
    !newAuth.highThreshold.canAuthorize
  ) {
    plan.riskAssessment.wouldLockAccount = true;
    if (!newAuth.highThreshold.canAuthorize) {
      plan.riskAssessment.warnings.push(
        `WARNING: New configuration would lock account! Cannot authorize high-threshold operations.`,
      );
    }
  }

  // Build the transaction
  try {
    const sdkAccount = new SdkAccount(state.accountId, state.sequenceNumber);
    const builder = new TransactionBuilder(sdkAccount, {
      fee: '100',
      networkPassphrase: options.networkPassphrase,
    });

    // Add operations to modify signers
    for (const change of plan.plannedChanges) {
      if (change.type === 'remove') {
        builder.addOperation(
          Operation.setOptions({
            signer: {
              ed25519PublicKey: change.key,
              weight: 0, // Setting weight to 0 removes the signer
            },
          }),
        );
      } else if (change.type === 'add' || change.type === 'modify') {
        builder.addOperation(
          Operation.setOptions({
            signer: {
              ed25519PublicKey: change.key,
              weight: change.newWeight!,
            },
          }),
        );
      }
    }

    // Update thresholds if any changed
    const thresholdUpdates: Record<string, number> = {};
    if (options.updateThresholds?.low !== undefined) {
      thresholdUpdates.lowThreshold = options.updateThresholds.low;
    }
    if (options.updateThresholds?.med !== undefined) {
      thresholdUpdates.medThreshold = options.updateThresholds.med;
    }
    if (options.updateThresholds?.high !== undefined) {
      thresholdUpdates.highThreshold = options.updateThresholds.high;
    }

    if (Object.keys(thresholdUpdates).length > 0) {
      builder.addOperation(Operation.setOptions(thresholdUpdates));
    }

    builder.setTimeout(300); // 5 minutes
    plan.transaction = builder.build();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    plan.riskAssessment.warnings.push(`Failed to build transaction: ${message}`);
  }

  return plan;
}

/**
 * Formats signer configuration for console output.
 */
export function formatSignerState(state: AccountSignerState): string {
  const lines: string[] = [
    'Signer Configuration',
    '====================',
    `Account:        ${state.accountId.substring(0, 16)}...`,
    `Master Weight:  ${state.masterWeight}`,
    ``,
    `Thresholds:`,
    `  Low:          ${state.lowThreshold}`,
    `  Medium:       ${state.medThreshold}`,
    `  High:         ${state.highThreshold}`,
    ``,
    `Signers (${state.signers.length}):`,
  ];

  for (const signer of state.signers) {
    const isMaster = signer.key === state.accountId;
    const label = isMaster ? '(master)' : '';
    lines.push(`  ${signer.key.substring(0, 10)}... weight=${signer.weight} ${label}`);
  }

  const auth = analyzeAuthorization(state);
  lines.push(``, `Authorization Analysis:`, `  Low Ops:    ${auth.lowThreshold.canAuthorize ? '✓' : '✗'}`);
  lines.push(`  Med Ops:    ${auth.medThreshold.canAuthorize ? '✓' : '✗'}`);
  lines.push(`  High Ops:   ${auth.highThreshold.canAuthorize ? '✓' : '✗'}`);

  return lines.join('\n');
}

/**
 * Formats a rotation plan for console output.
 */
export function formatRotationPlan(plan: RotationPlan): string {
  const lines: string[] = [
    'Signer Rotation Plan',
    '====================',
    `Current State:   ${plan.currentState.signers.length} signers, thresholds [${plan.currentState.lowThreshold}, ${plan.currentState.medThreshold}, ${plan.currentState.highThreshold}]`,
    ``,
    `Planned Changes:`,
  ];

  if (plan.plannedChanges.length === 0) {
    lines.push(`  (no changes)`);
  }

  for (const change of plan.plannedChanges) {
    if (change.type === 'remove') {
      lines.push(`  - Remove: ${change.key.substring(0, 10)}... (weight ${change.oldWeight})`);
    } else if (change.type === 'add') {
      lines.push(`  - Add:    ${change.key.substring(0, 10)}... (weight ${change.newWeight})`);
    } else if (change.type === 'modify') {
      lines.push(
        `  - Modify: ${change.key.substring(0, 10)}... (weight ${change.oldWeight} -> ${change.newWeight})`,
      );
    }
  }

  if (Object.keys(plan.thresholdUpdates).length > 0) {
    lines.push(`  - Update thresholds: ${JSON.stringify(plan.thresholdUpdates)}`);
  }

  lines.push(
    ``,
    `New State:       ${plan.newState.signers.length} signers, thresholds [${plan.newState.lowThreshold}, ${plan.newState.medThreshold}, ${plan.newState.highThreshold}]`,
    ``,
    `Risk Assessment:`,
    `  ${plan.riskAssessment.canAuthorizeRotation ? '✓' : '✗'} Current config can authorize rotation`,
    `  ${!plan.riskAssessment.wouldLockAccount ? '✓' : '✗'} New config maintains operability`,
  );

  if (plan.riskAssessment.warnings.length > 0) {
    lines.push(`  Warnings:`);
    for (const warning of plan.riskAssessment.warnings) {
      lines.push(`    ⚠ ${warning}`);
    }
  }

  if (plan.transaction) {
    lines.push(
      ``,
      `Transaction:`,
      `  Signatures: ${plan.transaction.signatures.length}`,
      `  Operations: ${plan.transaction.operations.length}`,
      `  Status:    Ready for signatures`,
    );
  }

  return lines.join('\n');
}

/**
 * Runs the signer rotation example from CLI.
 */
export async function run(params?: any): Promise<void> {
  const args = (params?.args as string[] | undefined) ?? process.argv.slice(2);

  function getArg(name: string): string | undefined {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
  }

  const action = params?.action ?? getArg('--action') ?? 'inspect';
  const account = params?.account ?? getArg('--account');
  const network = (params?.network ?? getArg('--network') ?? 'testnet') as StellarNetwork;
  const config = NETWORK_CONFIG[network];

  if (!account) {
    console.error('Error: --account is required');
    process.exitCode = 1;
    return;
  }

  try {
    if (action === 'inspect') {
      const { state, findings } = await inspectSignerConfiguration(account, config.horizonUrl);
      console.log(formatSignerState(state));

      if (findings.length > 0) {
        console.log(`\nFindings:`);
        for (const finding of findings) {
          const severity = finding.severity.toUpperCase().padEnd(5);
          console.log(`  [${severity}] ${finding.code}: ${finding.message}`);
        }
      }
    } else if (action === 'plan-rotation') {
      const removeSigners = getArg('--remove')?.split(',').map((s) => s.trim()) ?? [];
      const addSignersRaw = getArg('--add')?.split(',').map((s) => s.trim()) ?? [];
      const addSigners = addSignersRaw.map((key) => ({ key, weight: 1 }));

      const plan = await planSignerRotation({
        accountId: account,
        removeSigners: removeSigners.filter((s) => s.length > 0),
        addSigners,
        horizonUrl: config.horizonUrl,
        networkPassphrase: config.passphrase,
      });

      console.log(formatRotationPlan(plan));
    } else {
      console.error(`Unknown action: ${action}`);
      process.exitCode = 1;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Error: ${message}`);
    process.exitCode = 1;
  }
}
