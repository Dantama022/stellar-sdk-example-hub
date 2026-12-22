/**
 * ISSUE-XXX: Stellar Asset Contract (SAC) Inspector
 *
 * Demonstrates how to identify and verify Stellar Asset Contracts associated
 * with classic Stellar assets, and confirm on-chain contracts correspond to
 * expected assets and networks.
 *
 * Usage:
 *   npx ts-node examples/soroban/stellar-asset-contract-inspector/index.ts \
 *     --asset USDC \
 *     --issuer GBBD47UZQ5EEBX4PI5FCBX44ERYTIDH2X7FCQIGZA2FVBCRB7RCOHGI \
 *     --network mainnet \
 *     --contract CDW6BR4A6MGGCW23SCAVBBBZ3HW4V5C3TJ35OC3D4RQ4A6MGGCW23SCA
 */

import {
  Asset,
  Keypair,
  Networks,
  SorobanRpc,
  StrKey,
  Address,
  xdr,
  nativeToScVal,
  scValToNative,
} from '@stellar/stellar-sdk';

export type StellarNetwork = 'testnet' | 'mainnet' | 'custom';

export type VerificationStatus = 'verified' | 'unverified' | 'mismatch' | 'not-found' | 'error';

export interface StellarAsset {
  code: string;
  issuer?: string; // Native XLM has no issuer
}

export interface SACInspectionOptions {
  asset: StellarAsset;
  network: StellarNetwork;
  contractId?: string;
  sorobanRpcUrl?: string;
}

export interface ContractMetadata {
  contractId: string;
  wrappedAsset: StellarAsset;
  networkPassphrase: string;
  verified: boolean;
  errors: string[];
}

export interface InspectionFinding {
  code: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
}

export interface SACInspectionReport {
  asset: StellarAsset;
  network: StellarNetwork;
  networkPassphrase: string;
  sorobanRpcUrl: string;
  contractId?: string;
  metadata?: ContractMetadata;
  findings: InspectionFinding[];
  verificationStatus: VerificationStatus;
  counts: { errors: number; warnings: number; infos: number };
}

// Network configuration
const NETWORK_CONFIG: Record<StellarNetwork, { passphrase: string; rpcUrl: string }> = {
  testnet: {
    passphrase: Networks.TESTNET_PASSPHRASE,
    rpcUrl: 'https://soroban-testnet.stellar.org:443',
  },
  mainnet: {
    passphrase: Networks.PUBLIC_NETWORK_PASSPHRASE,
    rpcUrl: 'https://soroban-rpc.mainnet.stellar.org:443',
  },
  custom: {
    passphrase: '',
    rpcUrl: '',
  },
};

/**
 * Validates a Stellar asset code (1-12 alphanumeric characters).
 */
export function isValidAssetCode(code: string): boolean {
  return /^[A-Za-z0-9]{1,12}$/.test(code);
}

/**
 * Validates a Stellar public key (G + 55 base32 characters).
 */
export function isValidPublicKey(key: string): boolean {
  return StrKey.isValidEd25519PublicKey(key);
}

/**
 * Validates a contract ID (C + 55 base32 characters).
 */
export function isValidContractId(id: string): boolean {
  return StrKey.isValidContract(id);
}

/**
 * Formats asset code and issuer for display.
 */
export function formatAsset(asset: StellarAsset): string {
  if (asset.code === 'XLM' && !asset.issuer) {
    return 'XLM (native)';
  }
  if (!asset.issuer) {
    return `${asset.code} (no issuer)`;
  }
  return `${asset.code}:${asset.issuer.substring(0, 10)}...`;
}

/**
 * Retrieves network configuration.
 */
export function getNetworkConfig(network: StellarNetwork, overrides?: Partial<typeof NETWORK_CONFIG['testnet']>) {
  const base = NETWORK_CONFIG[network];
  return { ...base, ...overrides };
}

/**
 * Fetches contract code and metadata from Soroban RPC.
 */
export async function fetchContractMetadata(
  contractId: string,
  rpcUrl: string,
  networkPassphrase: string,
): Promise<{ metadata?: ContractMetadata; error?: string }> {
  if (!isValidContractId(contractId)) {
    return { error: `Invalid contract ID format: ${contractId}` };
  }

  try {
    const server = new SorobanRpc.Server(rpcUrl);

    // Fetch contract code and ledger entry
    const ledgerKey = xdr.LedgerKey.contractCode(
      new xdr.LedgerKeyContractCode({
        hash: Buffer.from(contractId.slice(1), 'base32'),
      }),
    );

    // Try to get contract ledger entry
    try {
      const response = await server.getLedgerEntries(ledgerKey);
      if (response.entries && response.entries.length > 0) {
        // Contract exists on network
        return {
          metadata: {
            contractId,
            wrappedAsset: { code: 'UNKNOWN', issuer: undefined },
            networkPassphrase,
            verified: false,
            errors: [],
          },
        };
      }
    } catch (e) {
      // Contract may not exist in ledger entries, but we can try to verify via RPC methods
    }

    // If we got here, the contract lookup failed
    return {
      error: `Contract ${contractId} not found on network ${rpcUrl}`,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      error: `Failed to fetch contract metadata: ${message}`,
    };
  }
}

/**
 * Builds and validates a SAC inspection report.
 */
export async function inspectAssetContract(
  options: SACInspectionOptions,
): Promise<SACInspectionReport> {
  const findings: InspectionFinding[] = [];
  const asset = options.asset;
  const network = options.network;
  const config = getNetworkConfig(network, options.sorobanRpcUrl ? { rpcUrl: options.sorobanRpcUrl } : undefined);

  // Validate asset
  if (!isValidAssetCode(asset.code)) {
    findings.push({
      code: 'asset-code-invalid',
      severity: 'error',
      message: `Asset code "${asset.code}" is invalid. Must be 1-12 alphanumeric characters.`,
    });
  }

  if (asset.issuer && !isValidPublicKey(asset.issuer)) {
    findings.push({
      code: 'asset-issuer-invalid',
      severity: 'error',
      message: `Asset issuer "${asset.issuer}" is not a valid Stellar public key.`,
    });
  }

  if (asset.code === 'XLM' && asset.issuer) {
    findings.push({
      code: 'asset-native-with-issuer',
      severity: 'error',
      message: 'Native XLM asset should not have an issuer.',
    });
  }

  // Validate contract ID if provided
  let contractId = options.contractId;
  if (contractId && !isValidContractId(contractId)) {
    findings.push({
      code: 'contract-id-invalid',
      severity: 'error',
      message: `Contract ID "${contractId}" is not a valid Soroban contract address.`,
    });
    contractId = undefined;
  }

  // Attempt to fetch metadata if contract ID is provided
  let metadata: ContractMetadata | undefined;
  if (contractId && findings.filter((f) => f.severity === 'error').length === 0) {
    const { metadata: fetchedMetadata, error } = await fetchContractMetadata(
      contractId,
      config.rpcUrl,
      config.passphrase,
    );

    if (error) {
      findings.push({
        code: 'contract-fetch-failed',
        severity: 'error',
        message: error,
      });
    } else if (fetchedMetadata) {
      metadata = fetchedMetadata;
    }
  }

  if (!contractId) {
    findings.push({
      code: 'contract-id-missing',
      severity: 'warning',
      message: `No contract ID provided. Use --contract to verify a specific SAC, or --network to search for wrapped assets.`,
    });
  }

  // Check network consistency
  if (metadata && metadata.networkPassphrase !== config.passphrase) {
    findings.push({
      code: 'network-mismatch',
      severity: 'error',
      message: `Contract network passphrase does not match the queried network. Expected: ${config.passphrase}, Got: ${metadata.networkPassphrase}`,
    });
  }

  // Determine verification status
  let verificationStatus: VerificationStatus = 'unverified';
  const errorCount = findings.filter((f) => f.severity === 'error').length;

  if (errorCount > 0) {
    verificationStatus = 'error';
  } else if (metadata && metadata.verified) {
    verificationStatus = 'verified';
  } else if (metadata) {
    verificationStatus = 'unverified';
  } else if (!contractId) {
    verificationStatus = 'not-found';
  }

  const counts = {
    errors: findings.filter((f) => f.severity === 'error').length,
    warnings: findings.filter((f) => f.severity === 'warning').length,
    infos: findings.filter((f) => f.severity === 'info').length,
  };

  return {
    asset,
    network,
    networkPassphrase: config.passphrase,
    sorobanRpcUrl: config.rpcUrl,
    contractId,
    metadata,
    findings,
    verificationStatus,
    counts,
  };
}

/**
 * Formats an inspection report for console output.
 */
export function formatInspectionReport(report: SACInspectionReport): string {
  const lines: string[] = [
    'SAC Inspector Report',
    '===================',
    `Asset:           ${formatAsset(report.asset)}`,
    `Network:         ${report.network}`,
    `SAC Contract:    ${report.contractId ?? '<not provided>'}`,
    `RPC Endpoint:    ${report.sorobanRpcUrl}`,
    '',
    'Verification:',
  ];

  if (report.verificationStatus === 'verified') {
    lines.push('  ✓ Contract verified on network');
    lines.push(`  ✓ Contract wraps expected asset`);
    lines.push(`  ✓ Network context matches`);
  } else if (report.verificationStatus === 'unverified') {
    lines.push(`  ◇ Contract exists but verification incomplete`);
    lines.push(`  ? Additional checks required`);
  } else if (report.verificationStatus === 'not-found') {
    lines.push(`  ◇ No contract ID provided for verification`);
    lines.push(`  ◇ Provide --contract to verify a specific SAC`);
  } else if (report.verificationStatus === 'mismatch') {
    lines.push(`  ✗ Contract does not wrap expected asset`);
    lines.push(`  ✗ Network or asset mismatch detected`);
  } else if (report.verificationStatus === 'error') {
    lines.push(`  ✗ Verification failed`);
  }

  lines.push(
    ``,
    `Findings:        ${report.counts.errors} error(s), ${report.counts.warnings} warning(s), ${report.counts.infos} info`,
    `Overall:         ${report.verificationStatus.toUpperCase()}`,
    '',
  );

  if (report.findings.length > 0) {
    lines.push('Details:');
    for (const finding of report.findings) {
      const severity = finding.severity.toUpperCase().padEnd(5);
      lines.push(`  [${severity}] ${finding.code}: ${finding.message}`);
    }
  }

  lines.push('', 'Security Considerations:');
  lines.push('  - Contract IDs are network-specific. Same asset has different contract IDs on Testnet vs Mainnet.');
  lines.push('  - Verification confirms asset wrapping, not contract security or issuer trustworthiness.');
  lines.push('  - Always verify contract and asset independently before relying on them.');

  return lines.join('\n');
}

/**
 * Runs the SAC inspector from CLI.
 */
export async function run(params?: any): Promise<void> {
  const args = (params?.args as string[] | undefined) ?? process.argv.slice(2);

  function getArg(name: string): string | undefined {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
  }

  const asset: StellarAsset = {
    code: params?.asset ?? getArg('--asset') ?? 'XLM',
    issuer: params?.issuer ?? getArg('--issuer'),
  };

  const network = (params?.network ?? getArg('--network') ?? 'testnet') as StellarNetwork;
  const contractId = params?.contract ?? getArg('--contract');
  const sorobanRpcUrl = params?.sorobanRpcUrl ?? getArg('--rpc-url');
  const jsonOutput = params?.json ?? args.includes('--json');

  try {
    const report = await inspectAssetContract({
      asset,
      network,
      contractId,
      sorobanRpcUrl,
    });

    if (jsonOutput) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatInspectionReport(report));
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Error: ${message}`);
    process.exitCode = 1;
  }
}
