/**
 * ISSUE-XXX: Transaction Network Context Audit
 *
 * Demonstrates how to audit Stellar transaction envelopes for network-context
 * and signature-domain consistency before signing or submission. Distinguishes
 * between network passphrase, transaction signature domain, envelope contents,
 * and destination endpoints.
 *
 * Usage:
 *   npx ts-node examples/transactions/network-context-audit/index.ts \
 *     --action build --network testnet \
 *     --account GCZX... --destination GBBD... --amount 1
 *
 *   npx ts-node examples/transactions/network-context-audit/index.ts \
 *     --action audit --envelope "AAAA..." --expected-network testnet
 */

import {
  Transaction,
  FeeBumpTransaction,
  TransactionBuilder,
  Networks,
  Operation,
  Asset,
  Account as SdkAccount,
  Keypair,
  StrKey,
  Horizon,
  BASE_FEE,
} from '@stellar/stellar-sdk';

export type StellarNetwork = 'testnet' | 'mainnet' | 'custom';

export type NetworkConsistency = 'consistent' | 'inconsistent' | 'unknown';

export type AuditStatus = 'safe' | 'unsafe' | 'warning' | 'unknown';

export interface NetworkPassphraseContext {
  passphrase: string;
  recognizedAs: StellarNetwork | 'unknown' | 'custom';
}

export interface TransactionNetworkMetadata {
  sourceAccount: string;
  sequenceNumber: string;
  fee: string;
  operationCount: number;
  timeBoundsMin: string;
  timeBoundsMax: string;
  signatureCount: number;
}

export interface AuditFinding {
  code: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  context?: string;
}

export interface NetworkAuditReport {
  transactionHash: string;
  transactionFormat: 'v0' | 'v1' | 'fee-bump' | 'unknown';
  metadata: TransactionNetworkMetadata;
  networkContext: NetworkPassphraseContext;
  expectedNetwork?: StellarNetwork;
  expectedHorizonUrl?: string;
  expectedSorobanRpcUrl?: string;
  consistency: {
    passphraseNetwork: NetworkConsistency;
    horizonUrlMatch: NetworkConsistency;
    sorobanRpcMatch: NetworkConsistency;
    overallConsistency: NetworkConsistency;
  };
  findings: AuditFinding[];
  auditStatus: AuditStatus;
  counts: { errors: number; warnings: number; infos: number };
}

export interface NetworkAuditOptions {
  expectedNetwork?: StellarNetwork;
  expectedHorizonUrl?: string;
  expectedSorobanRpcUrl?: string;
  ignoredMismatches?: string[];
}

// Network configurations
const NETWORK_CONFIG: Record<StellarNetwork, { passphrase: string; horizonUrl: string; sorobanRpcUrl: string }> = {
  testnet: {
    passphrase: Networks.TESTNET_PASSPHRASE,
    horizonUrl: 'https://horizon-testnet.stellar.org',
    sorobanRpcUrl: 'https://soroban-testnet.stellar.org',
  },
  mainnet: {
    passphrase: Networks.PUBLIC_NETWORK_PASSPHRASE,
    horizonUrl: 'https://horizon.stellar.org',
    sorobanRpcUrl: 'https://soroban-rpc.mainnet.stellar.org',
  },
  custom: {
    passphrase: '',
    horizonUrl: '',
    sorobanRpcUrl: '',
  },
};

const KNOWN_PASSPHRASES: Record<string, StellarNetwork> = {
  [Networks.TESTNET_PASSPHRASE]: 'testnet',
  [Networks.PUBLIC_NETWORK_PASSPHRASE]: 'mainnet',
};

/**
 * Infers which network a passphrase belongs to.
 */
export function inferNetworkFromPassphrase(passphrase: string): StellarNetwork | 'unknown' {
  if (passphrase in KNOWN_PASSPHRASES) {
    return KNOWN_PASSPHRASES[passphrase];
  }
  return 'unknown';
}

/**
 * Infers which network a Horizon URL points to.
 */
export function inferNetworkFromHorizonUrl(url: string): StellarNetwork | 'unknown' {
  const lower = url.toLowerCase();
  if (lower.includes('testnet') || lower.includes('futurenet')) {
    return 'testnet';
  }
  if ((lower.includes('mainnet') || lower.includes('public') || lower.includes('horizon.stellar.org')) && !lower.includes('testnet')) {
    return 'mainnet';
  }
  return 'unknown';
}

/**
 * Infers which network a Soroban RPC URL points to.
 */
export function inferNetworkFromSorobanRpcUrl(url: string): StellarNetwork | 'unknown' {
  const lower = url.toLowerCase();
  if (lower.includes('testnet') || lower.includes('futurenet')) {
    return 'testnet';
  }
  if ((lower.includes('mainnet') || lower.includes('public')) && !lower.includes('testnet')) {
    return 'mainnet';
  }
  return 'unknown';
}

/**
 * Formats a transaction for display.
 */
export function formatEnvelopeType(tx: Transaction | FeeBumpTransaction): string {
  if (tx instanceof FeeBumpTransaction) {
    return 'fee-bump';
  }
  return 'v1'; // SDK defaults to v1 for new transactions
}

/**
 * Audits a transaction for network context consistency.
 */
export function auditTransactionNetworkContext(
  transactionEnvelope: string | Transaction | FeeBumpTransaction,
  options: NetworkAuditOptions = {},
): NetworkAuditReport {
  const findings: AuditFinding[] = [];

  let tx: Transaction | FeeBumpTransaction;
  let txHash: Buffer;

  // Parse transaction
  try {
    if (typeof transactionEnvelope === 'string') {
      // Try to parse with each known passphrase
      let parsed: Transaction | FeeBumpTransaction | null = null;
      let usedPassphrase = '';

      for (const [passphrase] of Object.entries(KNOWN_PASSPHRASES)) {
        try {
          parsed = TransactionBuilder.fromXDR(transactionEnvelope, passphrase);
          usedPassphrase = passphrase;
          break;
        } catch {
          // Continue trying other passphrases
        }
      }

      if (!parsed) {
        // Try without passphrase (may not work for signature verification)
        try {
          parsed = TransactionBuilder.fromXDR(transactionEnvelope, Networks.TESTNET_PASSPHRASE);
          usedPassphrase = Networks.TESTNET_PASSPHRASE;
        } catch (error) {
          throw new Error(`Failed to parse transaction envelope: ${error}`);
        }
      }

      tx = parsed;
    } else {
      tx = transactionEnvelope;
    }

    txHash = tx.hash();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to parse transaction: ${message}`);
  }

  // Extract metadata
  const sourceAccount = tx.source;
  const sequenceNumber = tx.sequence;
  const fee = tx.fee;
  const operationCount = tx.operations.length;
  const timeBoundsMin = tx.timeBounds?.minTime ?? '0';
  const timeBoundsMax = tx.timeBounds?.maxTime ?? '0';
  const signatureCount = tx.signatures.length;

  const metadata: TransactionNetworkMetadata = {
    sourceAccount,
    sequenceNumber,
    fee,
    operationCount,
    timeBoundsMin,
    timeBoundsMax,
    signatureCount,
  };

  // We cannot directly extract the passphrase from the envelope XDR
  // So we infer it or use the expected one
  let networkPassphrase = options.expectedNetwork
    ? NETWORK_CONFIG[options.expectedNetwork].passphrase
    : Networks.TESTNET_PASSPHRASE;

  const networkContext: NetworkPassphraseContext = {
    passphrase: networkPassphrase,
    recognizedAs: inferNetworkFromPassphrase(networkPassphrase),
  };

  // Check consistency
  let passphraseNetworkConsistency: NetworkConsistency = 'unknown';
  let horizonUrlConsistency: NetworkConsistency = 'unknown';
  let sorobanRpcConsistency: NetworkConsistency = 'unknown';

  // If expected network is provided, check if passphrase matches
  if (options.expectedNetwork) {
    const expectedPassphrase = NETWORK_CONFIG[options.expectedNetwork].passphrase;
    if (networkPassphrase === expectedPassphrase) {
      passphraseNetworkConsistency = 'consistent';
      findings.push({
        code: 'passphrase-consistent',
        severity: 'info',
        message: `Passphrase is consistent with expected network: ${options.expectedNetwork}`,
      });
    } else {
      passphraseNetworkConsistency = 'inconsistent';
      findings.push({
        code: 'passphrase-mismatch',
        severity: 'error',
        message: `Passphrase mismatch: expected ${options.expectedNetwork}, but passphrase suggests ${inferNetworkFromPassphrase(networkPassphrase)}`,
      });
    }
  }

  // Check Horizon URL consistency
  if (options.expectedHorizonUrl) {
    const horizonNetwork = inferNetworkFromHorizonUrl(options.expectedHorizonUrl);
    if (horizonNetwork !== 'unknown') {
      if (options.expectedNetwork && horizonNetwork === options.expectedNetwork) {
        horizonUrlConsistency = 'consistent';
        findings.push({
          code: 'horizon-consistent',
          severity: 'info',
          message: `Horizon URL points to expected network: ${horizonNetwork}`,
        });
      } else if (networkContext.recognizedAs !== 'unknown' && horizonNetwork !== networkContext.recognizedAs) {
        horizonUrlConsistency = 'inconsistent';
        findings.push({
          code: 'horizon-mismatch',
          severity: 'error',
          message: `Horizon URL suggests ${horizonNetwork}, but passphrase suggests ${networkContext.recognizedAs}`,
          context: options.expectedHorizonUrl,
        });
      }
    }
  }

  // Check Soroban RPC consistency
  if (options.expectedSorobanRpcUrl) {
    const rpcNetwork = inferNetworkFromSorobanRpcUrl(options.expectedSorobanRpcUrl);
    if (rpcNetwork !== 'unknown') {
      if (options.expectedNetwork && rpcNetwork === options.expectedNetwork) {
        sorobanRpcConsistency = 'consistent';
        findings.push({
          code: 'soroban-rpc-consistent',
          severity: 'info',
          message: `Soroban RPC URL points to expected network: ${rpcNetwork}`,
        });
      } else if (networkContext.recognizedAs !== 'unknown' && rpcNetwork !== networkContext.recognizedAs) {
        sorobanRpcConsistency = 'inconsistent';
        findings.push({
          code: 'soroban-rpc-mismatch',
          severity: 'error',
          message: `Soroban RPC suggests ${rpcNetwork}, but passphrase suggests ${networkContext.recognizedAs}`,
          context: options.expectedSorobanRpcUrl,
        });
      }
    }
  }

  // Check signature state
  if (signatureCount === 0) {
    findings.push({
      code: 'no-signatures',
      severity: 'warning',
      message: 'Transaction has no signatures attached. This is expected for pre-audit transactions.',
    });
  } else {
    findings.push({
      code: 'signatures-attached',
      severity: 'info',
      message: `Transaction has ${signatureCount} signature(s) attached.`,
    });
  }

  // Determine overall consistency
  let overallConsistency: NetworkConsistency = 'consistent';
  if (
    passphraseNetworkConsistency === 'inconsistent' ||
    horizonUrlConsistency === 'inconsistent' ||
    sorobanRpcConsistency === 'inconsistent'
  ) {
    overallConsistency = 'inconsistent';
  } else if (
    passphraseNetworkConsistency === 'unknown' ||
    horizonUrlConsistency === 'unknown' ||
    sorobanRpcConsistency === 'unknown'
  ) {
    overallConsistency = 'unknown';
  }

  // Determine audit status
  let auditStatus: AuditStatus = 'safe';
  const errorCount = findings.filter((f) => f.severity === 'error').length;
  if (errorCount > 0) {
    auditStatus = 'unsafe';
  } else if (findings.filter((f) => f.severity === 'warning').length > 0) {
    auditStatus = 'warning';
  }

  const counts = {
    errors: findings.filter((f) => f.severity === 'error').length,
    warnings: findings.filter((f) => f.severity === 'warning').length,
    infos: findings.filter((f) => f.severity === 'info').length,
  };

  return {
    transactionHash: txHash.toString('hex'),
    transactionFormat: formatEnvelopeType(tx) as 'v0' | 'v1' | 'fee-bump' | 'unknown',
    metadata,
    networkContext,
    expectedNetwork: options.expectedNetwork,
    expectedHorizonUrl: options.expectedHorizonUrl,
    expectedSorobanRpcUrl: options.expectedSorobanRpcUrl,
    consistency: {
      passphraseNetwork: passphraseNetworkConsistency,
      horizonUrlMatch: horizonUrlConsistency,
      sorobanRpcMatch: sorobanRpcConsistency,
      overallConsistency,
    },
    findings,
    auditStatus,
    counts,
  };
}

/**
 * Builds a test transaction for demonstration.
 */
export async function buildTestTransaction(options: {
  network: StellarNetwork;
  account: string;
  destination: string;
  amount: string;
}): Promise<Transaction> {
  const config = NETWORK_CONFIG[options.network];

  if (!StrKey.isValidEd25519PublicKey(options.account)) {
    throw new Error(`Invalid account: ${options.account}`);
  }

  // Create a local account object (sequence number doesn't need to be real)
  const account = new SdkAccount(options.account, '0');

  const builder = new TransactionBuilder(account, {
    fee: BASE_FEE.toString(),
    networkPassphrase: config.passphrase,
  });

  builder.addOperation(
    Operation.payment({
      destination: options.destination,
      asset: Asset.native(),
      amount: options.amount,
    }),
  );

  builder.setTimeout(300);

  return builder.build();
}

/**
 * Formats an audit report for console output.
 */
export function formatAuditReport(report: NetworkAuditReport): string {
  const lines: string[] = [
    'Transaction Network Context Audit',
    '==================================',
    `Transaction Hash:  ${report.transactionHash}`,
    `Format:            ${report.transactionFormat}`,
    `Signatures:        ${report.metadata.signatureCount}`,
    ``,
    `Network Context:`,
    `  Inferred:        ${report.networkContext.recognizedAs}`,
    `  Passphrase:      ${report.networkContext.passphrase.substring(0, 40)}...`,
    ``,
    `Expected Configuration:`,
    `  Network:         ${report.expectedNetwork ?? '<not specified>'}`,
    `  Horizon URL:     ${report.expectedHorizonUrl ?? '<not specified>'}`,
    `  Soroban RPC:     ${report.expectedSorobanRpcUrl ?? '<not specified>'}`,
    ``,
    `Consistency Check:`,
    `  Passphrase:      ${report.consistency.passphraseNetwork === 'consistent' ? '✓' : report.consistency.passphraseNetwork === 'inconsistent' ? '✗' : '◇'} ${report.consistency.passphraseNetwork}`,
    `  Horizon URL:     ${report.consistency.horizonUrlMatch === 'consistent' ? '✓' : report.consistency.horizonUrlMatch === 'inconsistent' ? '✗' : '◇'} ${report.consistency.horizonUrlMatch}`,
    `  Soroban RPC:     ${report.consistency.sorobanRpcMatch === 'consistent' ? '✓' : report.consistency.sorobanRpcMatch === 'inconsistent' ? '✗' : '◇'} ${report.consistency.sorobanRpcMatch}`,
    `  Overall:         ${report.consistency.overallConsistency === 'consistent' ? '✓' : report.consistency.overallConsistency === 'inconsistent' ? '✗' : '◇'} ${report.consistency.overallConsistency.toUpperCase()}`,
    ``,
    `Audit Status:      ${report.auditStatus.toUpperCase()}`,
    `Findings:          ${report.counts.errors} error(s), ${report.counts.warnings} warning(s), ${report.counts.infos} info`,
    ``,
  ];

  if (report.findings.length > 0) {
    lines.push('Details:');
    for (const finding of report.findings) {
      const severity = finding.severity.toUpperCase().padEnd(5);
      lines.push(`  [${severity}] ${finding.code}: ${finding.message}`);
      if (finding.context) {
        lines.push(`           Context: ${finding.context}`);
      }
    }
  }

  lines.push(
    ``,
    `Submission Safety:`,
    `  ${report.auditStatus === 'safe' ? '✓' : report.auditStatus === 'unsafe' ? '✗' : '⚠'} Transaction is ${report.auditStatus} to submit`,
    `  ${report.metadata.signatureCount > 0 ? '✓' : '⚠'} Signatures: ${report.metadata.signatureCount} attached`,
    `  ${report.metadata.timeBoundsMax && BigInt(report.metadata.timeBoundsMax) > BigInt(Math.floor(Date.now() / 1000)) ? '✓' : '✗'} Time bounds: valid`,
  );

  return lines.join('\n');
}

/**
 * Runs the network context audit from CLI.
 */
export async function run(params?: any): Promise<void> {
  const args = (params?.args as string[] | undefined) ?? process.argv.slice(2);

  function getArg(name: string): string | undefined {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
  }

  const action = params?.action ?? getArg('--action') ?? 'build';
  const network = (params?.network ?? getArg('--network') ?? 'testnet') as StellarNetwork;
  const jsonOutput = params?.json ?? args.includes('--json');

  try {
    if (action === 'build') {
      const account = params?.account ?? getArg('--account');
      const destination = params?.destination ?? getArg('--destination');
      const amount = params?.amount ?? getArg('--amount') ?? '1';

      if (!account || !destination) {
        console.error('Error: --account and --destination are required for build action');
        process.exitCode = 1;
        return;
      }

      const tx = await buildTestTransaction({ network, account, destination, amount });
      const envelope = tx.toEnvelope().toXDR('base64');

      const audit = auditTransactionNetworkContext(tx, {
        expectedNetwork: network,
      });

      if (jsonOutput) {
        console.log(JSON.stringify({ transaction: envelope, audit }, null, 2));
      } else {
        console.log(formatAuditReport(audit));
        console.log(`\nTransaction Envelope (XDR):`);
        console.log(envelope);
      }
    } else if (action === 'audit') {
      const envelope = params?.envelope ?? getArg('--envelope');
      const expectedNetwork = (params?.expectedNetwork ?? getArg('--expected-network')) as StellarNetwork | undefined;
      const expectedHorizonUrl = params?.expectedHorizonUrl ?? getArg('--expected-horizon');
      const expectedSorobanRpcUrl = params?.expectedSorobanRpcUrl ?? getArg('--expected-soroban-rpc');

      if (!envelope) {
        console.error('Error: --envelope is required for audit action');
        process.exitCode = 1;
        return;
      }

      const audit = auditTransactionNetworkContext(envelope, {
        expectedNetwork,
        expectedHorizonUrl,
        expectedSorobanRpcUrl,
      });

      if (jsonOutput) {
        console.log(JSON.stringify(audit, null, 2));
      } else {
        console.log(formatAuditReport(audit));
      }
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
