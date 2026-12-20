/**
 * Example 327: Stellar Transaction Network Passphrase and Signature Domain Separation Auditor
 *
 * Audits Stellar transaction and fee-bump envelopes for network-context and
 * signature-domain consistency before signing or submission.
 *
 * Security & protocol foundations:
 * - A serialized Stellar XDR envelope does NOT embed its network passphrase.
 * - Domain separation is enforced cryptographically when `tx.signatureBase()`
 *   prepends `SHA-256(networkPassphrase)` + envelope tag prior to hashing (`tx.hash()`).
 * - Changing the network passphrase changes the signature base hash and
 *   invalidates all previously generated signatures for that envelope.
 * - Never silently defaults missing network configuration.
 * - Never exposes secret seeds (`S...`) or submits to any network.
 */
import crypto from 'crypto';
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
} from '@stellar/stellar-sdk';
import chalk from 'chalk';

export type NetworkEnvironmentName = 'testnet' | 'public' | 'futurenet' | 'standalone' | 'custom';

export interface NetworkContextConfig {
  environment: NetworkEnvironmentName;
  networkPassphrase: string;
  endpointUrl: string;
}

export const NAMED_NETWORK_PRESETS: Record<
  Exclude<NetworkEnvironmentName, 'custom'>,
  { passphrase: string; knownHostHints: readonly string[] }
> = {
  testnet: {
    passphrase: Networks.TESTNET,
    knownHostHints: ['horizon-testnet.stellar.org', 'soroban-testnet.stellar.org'],
  },
  public: {
    passphrase: Networks.PUBLIC,
    knownHostHints: ['horizon.stellar.org', 'mainnet.sorobanrpc.com'],
  },
  futurenet: {
    passphrase: Networks.FUTURENET,
    knownHostHints: ['horizon-futurenet.stellar.org', 'rpc-futurenet.stellar.org'],
  },
  standalone: {
    passphrase: Networks.STANDALONE,
    knownHostHints: ['localhost', '127.0.0.1'],
  },
};

export interface ConfigurationConflict {
  code: string;
  severity: 'error' | 'warning';
  message: string;
}

export interface NetworkValidationResult {
  valid: boolean;
  intendedNetwork: NetworkEnvironmentName | null;
  configuredNetwork: NetworkEnvironmentName | null;
  configuredPassphraseSha256: string | null;
  configuredEndpoint: string | null;
  conflicts: ConfigurationConflict[];
}

export interface SignatureDomainEntry {
  index: number;
  hintHex: string;
  matchedSigner: string | null;
  validInConfiguredNetwork: boolean | null;
  validInAlternateNetwork: NetworkEnvironmentName | null;
  status: 'valid' | 'wrong_network_domain' | 'invalid' | 'unknown_signer';
  reason: string;
}

export interface SignatureDomainAuditResult {
  envelopeType: string;
  networkIdHashHex: string;
  signatureBaseByteLength: number;
  transactionHashHex: string;
  signatureCount: number;
  verifiedCount: number;
  wrongDomainCount: number;
  invalidCount: number;
  unknownSignerCount: number;
  entries: SignatureDomainEntry[];
  domainSeparationNote: string;
}

export interface UnusualConfigurationOverride {
  approvedBy: string;
  reason: string;
}

export interface SafeSigningPreflightReport {
  approvedForSigning: boolean;
  overrideApplied: boolean;
  intendedNetwork: NetworkEnvironmentName | null;
  configuredNetwork: NetworkEnvironmentName | null;
  configuredEndpoint: string | null;
  networkValidation: NetworkValidationResult;
  signatureAudit: SignatureDomainAuditResult | null;
  conflicts: ConfigurationConflict[];
  recommendedAction: string;
  submitted: false;
}

export function computeNetworkIdHashHex(networkPassphrase: string): string {
  return crypto.createHash('sha256').update(networkPassphrase, 'utf8').digest('hex');
}

function inferEndpointEnvironment(
  endpointUrl: string,
): Exclude<NetworkEnvironmentName, 'custom'> | null {
  let host: string;
  try {
    host = new URL(endpointUrl).hostname.toLowerCase();
  } catch {
    return null;
  }

  for (const [envName, preset] of Object.entries(NAMED_NETWORK_PRESETS) as Array<
    [
      Exclude<NetworkEnvironmentName, 'custom'>,
      { passphrase: string; knownHostHints: readonly string[] },
    ]
  >) {
    if (preset.knownHostHints.some((hint) => host === hint || host.endsWith(`.${hint}`))) {
      return envName;
    }
  }
  if (host.includes('testnet')) return 'testnet';
  if (host.includes('futurenet')) return 'futurenet';
  return null;
}

function inferPassphraseEnvironment(
  passphrase: string,
): Exclude<NetworkEnvironmentName, 'custom'> | null {
  for (const [envName, preset] of Object.entries(NAMED_NETWORK_PRESETS) as Array<
    [
      Exclude<NetworkEnvironmentName, 'custom'>,
      { passphrase: string; knownHostHints: readonly string[] },
    ]
  >) {
    if (preset.passphrase === passphrase) {
      return envName;
    }
  }
  return null;
}

/**
 * 1 & 3. Validate explicit intended network vs configured signing context and
 * service endpoint without ever silently defaulting missing values.
 */
export function validateNetworkConfiguration(options: {
  intendedNetwork?: NetworkEnvironmentName;
  signingContext?: Partial<NetworkContextConfig>;
}): NetworkValidationResult {
  const conflicts: ConfigurationConflict[] = [];
  const intended = options.intendedNetwork ?? null;
  const ctx = options.signingContext;

  if (!intended) {
    conflicts.push({
      code: 'MISSING_INTENDED_NETWORK',
      severity: 'error',
      message: 'Explicit intendedNetwork is required; never silently default network context.',
    });
  }
  if (!ctx?.environment) {
    conflicts.push({
      code: 'MISSING_CONFIGURED_ENVIRONMENT',
      severity: 'error',
      message: 'signingContext.environment is required.',
    });
  }
  if (!ctx?.networkPassphrase?.trim()) {
    conflicts.push({
      code: 'MISSING_NETWORK_PASSPHRASE',
      severity: 'error',
      message: 'signingContext.networkPassphrase must be explicitly provided.',
    });
  }
  if (!ctx?.endpointUrl?.trim()) {
    conflicts.push({
      code: 'MISSING_ENDPOINT_URL',
      severity: 'error',
      message: 'signingContext.endpointUrl must be explicitly provided.',
    });
  } else {
    try {
      const parsed = new URL(ctx.endpointUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        conflicts.push({
          code: 'INVALID_ENDPOINT_SCHEME',
          severity: 'error',
          message: `Unsupported endpoint scheme "${parsed.protocol}" in "${ctx.endpointUrl}"`,
        });
      }
    } catch {
      conflicts.push({
        code: 'INVALID_ENDPOINT_URL',
        severity: 'error',
        message: `Endpoint URL "${ctx.endpointUrl}" is not a valid URL`,
      });
    }
  }

  if (intended && ctx?.environment && intended !== ctx.environment) {
    conflicts.push({
      code: 'INTENDED_VS_CONFIGURED_MISMATCH',
      severity: 'error',
      message: `Intended network "${intended}" conflicts with configured signing environment "${ctx.environment}"`,
    });
  }

  if (ctx?.environment && ctx.networkPassphrase?.trim()) {
    const passphrase = ctx.networkPassphrase;
    const detectedPassphraseEnv = inferPassphraseEnvironment(passphrase);

    if (ctx.environment !== 'custom') {
      const expected = NAMED_NETWORK_PRESETS[ctx.environment].passphrase;
      if (passphrase !== expected) {
        conflicts.push({
          code: 'PASSPHRASE_ENVIRONMENT_MISMATCH',
          severity: 'error',
          message: `Configured environment "${ctx.environment}" expects its canonical Stellar passphrase, but received a passphrase matching "${detectedPassphraseEnv ?? 'custom'}"`,
        });
      }
    } else if (detectedPassphraseEnv === 'public' || detectedPassphraseEnv === 'testnet') {
      conflicts.push({
        code: 'CUSTOM_ENV_USING_PREDEFINED_PASSPHRASE',
        severity: 'warning',
        message: `Custom environment is using the well-known ${detectedPassphraseEnv} passphrase; prefer naming the environment "${detectedPassphraseEnv}" explicitly.`,
      });
    }
  }

  if (ctx?.endpointUrl?.trim() && ctx.environment && ctx.environment !== 'custom') {
    const endpointEnv = inferEndpointEnvironment(ctx.endpointUrl);
    if (endpointEnv && endpointEnv !== ctx.environment) {
      conflicts.push({
        code: 'ENDPOINT_ENVIRONMENT_MISMATCH',
        severity: 'error',
        message: `Endpoint "${ctx.endpointUrl}" appears to target "${endpointEnv}", which conflicts with configured environment "${ctx.environment}"`,
      });
    }
  }

  return {
    valid: !conflicts.some((c) => c.severity === 'error'),
    intendedNetwork: intended,
    configuredNetwork: ctx?.environment ?? null,
    configuredPassphraseSha256: ctx?.networkPassphrase?.trim()
      ? computeNetworkIdHashHex(ctx.networkPassphrase)
      : null,
    configuredEndpoint: ctx?.endpointUrl ?? null,
    conflicts,
  };
}

function decodeEnvelopeInNetwork(
  input: Transaction | FeeBumpTransaction | string,
  networkPassphrase: string,
): Transaction | FeeBumpTransaction {
  if (typeof input === 'string') {
    if (!input.trim()) {
      throw new Error('Transaction envelope XDR must be a non-empty string');
    }
    try {
      return TransactionBuilder.fromXDR(input, networkPassphrase);
    } catch (err) {
      throw new Error(
        `Unable to decode transaction envelope XDR: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  // Re-decode from XDR under the supplied networkPassphrase so signatureBase()
  // and hash() are strictly computed in the requested network domain.
  return TransactionBuilder.fromXDR(input.toXDR(), networkPassphrase);
}

/**
 * 2 & 4. Inspect the envelope's signature domain and verify attached signatures
 * under the configured network passphrase (plus detect cross-network signatures).
 */
export function auditSignatureDomain(
  envelopeOrXdr: Transaction | FeeBumpTransaction | string,
  options: {
    networkPassphrase: string;
    expectedSigners?: readonly string[];
  },
): SignatureDomainAuditResult {
  if (!options.networkPassphrase?.trim()) {
    throw new Error('networkPassphrase is required to compute signature base and verify domain');
  }

  const tx = decodeEnvelopeInNetwork(envelopeOrXdr, options.networkPassphrase);
  const envelopeXdr = tx.toXDR();
  const envelopeType = tx.toEnvelope().switch().name;
  const sigBase = tx.signatureBase();
  const txHash = tx.hash();
  const networkIdHashHex = computeNetworkIdHashHex(options.networkPassphrase);

  const defaultSigners = tx instanceof FeeBumpTransaction ? [tx.feeSource] : [tx.source];
  const candidateKeys = (
    options.expectedSigners && options.expectedSigners.length > 0
      ? options.expectedSigners
      : defaultSigners
  ).filter((pk) => StrKey.isValidEd25519PublicKey(pk));

  const candidates = candidateKeys.map((pk) => {
    const kp = Keypair.fromPublicKey(pk);
    return {
      publicKey: pk,
      keypair: kp,
      hintHex: Buffer.from(kp.signatureHint()).toString('hex'),
    };
  });

  // Precompute alternate well-known network hashes to diagnose cross-network signing mistakes.
  const alternateHashes: Array<{ env: Exclude<NetworkEnvironmentName, 'custom'>; hash: Buffer }> =
    [];
  for (const [envName, preset] of Object.entries(NAMED_NETWORK_PRESETS) as Array<
    [
      Exclude<NetworkEnvironmentName, 'custom'>,
      { passphrase: string; knownHostHints: readonly string[] },
    ]
  >) {
    if (preset.passphrase === options.networkPassphrase) continue;
    try {
      const altTx = TransactionBuilder.fromXDR(envelopeXdr, preset.passphrase);
      alternateHashes.push({ env: envName, hash: altTx.hash() });
    } catch {
      // Ignore if alternate decode fails
    }
  }

  const entries: SignatureDomainEntry[] = tx.signatures.map((sig, index) => {
    const hintHex = Buffer.from(sig.hint()).toString('hex');
    const rawSig = Buffer.from(sig.signature());
    const matched = candidates.filter((c) => c.hintHex === hintHex);

    if (matched.length === 0) {
      return {
        index,
        hintHex,
        matchedSigner: null,
        validInConfiguredNetwork: null,
        validInAlternateNetwork: null,
        status: 'unknown_signer',
        reason: `Signature hint ${hintHex} does not match any supplied expected signer public key`,
      };
    }

    for (const c of matched) {
      let ok = false;
      try {
        ok = c.keypair.verify(txHash, rawSig);
      } catch {
        ok = false;
      }
      if (ok) {
        return {
          index,
          hintHex,
          matchedSigner: c.publicKey,
          validInConfiguredNetwork: true,
          validInAlternateNetwork: null,
          status: 'valid',
          reason: `Verified against ${c.publicKey} in the configured network signature domain`,
        };
      }

      // Check if this signature was accidentally created under a different well-known network!
      for (const alt of alternateHashes) {
        let altOk = false;
        try {
          altOk = c.keypair.verify(alt.hash, rawSig);
        } catch {
          altOk = false;
        }
        if (altOk) {
          return {
            index,
            hintHex,
            matchedSigner: c.publicKey,
            validInConfiguredNetwork: false,
            validInAlternateNetwork: alt.env,
            status: 'wrong_network_domain',
            reason: `Signature from ${c.publicKey} is INVALID in the configured network but verifies under "${alt.env}" — cross-network passphrase mismatch detected`,
          };
        }
      }
    }

    return {
      index,
      hintHex,
      matchedSigner: matched[0].publicKey,
      validInConfiguredNetwork: false,
      validInAlternateNetwork: null,
      status: 'invalid',
      reason: `Signature from ${matched[0].publicKey} failed Ed25519 verification in the configured network domain`,
    };
  });

  return {
    envelopeType,
    networkIdHashHex,
    signatureBaseByteLength: sigBase.length,
    transactionHashHex: txHash.toString('hex'),
    signatureCount: tx.signatures.length,
    verifiedCount: entries.filter((e) => e.status === 'valid').length,
    wrongDomainCount: entries.filter((e) => e.status === 'wrong_network_domain').length,
    invalidCount: entries.filter((e) => e.status === 'invalid').length,
    unknownSignerCount: entries.filter((e) => e.status === 'unknown_signer').length,
    entries,
    domainSeparationNote:
      'Serialized Stellar XDR envelopes do not carry the network passphrase. Domain separation relies on prepending SHA-256(networkPassphrase) to the signature base before signing or verifying.',
  };
}

/**
 * 5 & 6. Safe signing preflight requiring explicit intended network, rejecting
 * unresolved network conflicts unless an explicit override is supplied.
 */
export function runSafeSigningPreflight(options: {
  envelopeOrXdr: Transaction | FeeBumpTransaction | string;
  intendedNetwork?: NetworkEnvironmentName;
  signingContext?: Partial<NetworkContextConfig>;
  expectedSigners?: readonly string[];
  allowUnusualConfigurationOverride?: UnusualConfigurationOverride;
}): SafeSigningPreflightReport {
  const networkValidation = validateNetworkConfiguration({
    intendedNetwork: options.intendedNetwork,
    signingContext: options.signingContext,
  });

  const conflicts: ConfigurationConflict[] = [...networkValidation.conflicts];
  let signatureAudit: SignatureDomainAuditResult | null = null;

  if (options.signingContext?.networkPassphrase?.trim()) {
    try {
      signatureAudit = auditSignatureDomain(options.envelopeOrXdr, {
        networkPassphrase: options.signingContext.networkPassphrase,
        expectedSigners: options.expectedSigners,
      });

      if (signatureAudit.wrongDomainCount > 0) {
        conflicts.push({
          code: 'CROSS_NETWORK_SIGNATURE_DETECTED',
          severity: 'error',
          message: `${signatureAudit.wrongDomainCount} attached signature(s) belong to a different Stellar network passphrase domain`,
        });
      }
      if (signatureAudit.invalidCount > 0) {
        conflicts.push({
          code: 'INVALID_SIGNATURE_IN_DOMAIN',
          severity: 'error',
          message: `${signatureAudit.invalidCount} attached signature(s) failed verification in the configured network domain`,
        });
      }
    } catch (err) {
      conflicts.push({
        code: 'ENVELOPE_DECODE_ERROR',
        severity: 'error',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const hasHardErrors = conflicts.some((c) => c.severity === 'error');
  const hasOnlyOverrideableWarnings =
    !hasHardErrors && conflicts.some((c) => c.severity === 'warning');
  const overrideValid = Boolean(
    options.allowUnusualConfigurationOverride?.approvedBy?.trim() &&
    options.allowUnusualConfigurationOverride?.reason?.trim(),
  );

  // Never allow overriding missing configuration, decode errors, or cross-network mismatches.
  const approvedForSigning = !hasHardErrors && (!hasOnlyOverrideableWarnings || overrideValid);

  let recommendedAction: string;
  if (hasHardErrors) {
    recommendedAction =
      'STOP signing and submission. Resolve all network-context or signature-domain errors explicitly.';
  } else if (hasOnlyOverrideableWarnings && !overrideValid) {
    recommendedAction =
      'Review configuration warning(s) and supply an explicit UnusualConfigurationOverride before signing.';
  } else {
    recommendedAction =
      'Network context and signature domain are consistent. Proceed to signing with your external signer (never log secret seeds).';
  }

  return {
    approvedForSigning,
    overrideApplied: hasOnlyOverrideableWarnings && overrideValid,
    intendedNetwork: networkValidation.intendedNetwork,
    configuredNetwork: networkValidation.configuredNetwork,
    configuredEndpoint: networkValidation.configuredEndpoint,
    networkValidation,
    signatureAudit,
    conflicts,
    recommendedAction,
    submitted: false,
  };
}

/**
 * 7. Practical offline demonstration of Testnet, Public audit, mismatch, and custom network.
 */
export async function run(params?: { json?: boolean }): Promise<void> {
  const jsonOutput = Boolean(params?.json) || process.env.JSON_OUTPUT === 'true';

  const source = Keypair.random();
  const destination = Keypair.random();

  const buildSigned = (passphrase: string) => {
    const tx = new TransactionBuilder(new Account(source.publicKey(), '10'), {
      fee: BASE_FEE,
      networkPassphrase: passphrase,
    })
      .addOperation(
        Operation.payment({
          destination: destination.publicKey(),
          asset: Asset.native(),
          amount: '10.0000000',
        }),
      )
      .setTimeout(300)
      .build();
    tx.sign(source);
    return tx;
  };

  // 1. Safe Testnet example
  const testnetTx = buildSigned(Networks.TESTNET);
  const testnetAudit = runSafeSigningPreflight({
    envelopeOrXdr: testnetTx.toXDR(),
    intendedNetwork: 'testnet',
    signingContext: {
      environment: 'testnet',
      networkPassphrase: Networks.TESTNET,
      endpointUrl: 'https://horizon-testnet.stellar.org',
    },
    expectedSigners: [source.publicKey()],
  });

  // 2. Safe Public Network configuration audit (strictly offline — zero submission!)
  const publicTx = buildSigned(Networks.PUBLIC);
  const publicAudit = runSafeSigningPreflight({
    envelopeOrXdr: publicTx.toXDR(),
    intendedNetwork: 'public',
    signingContext: {
      environment: 'public',
      networkPassphrase: Networks.PUBLIC,
      endpointUrl: 'https://horizon.stellar.org',
    },
    expectedSigners: [source.publicKey()],
  });

  // 3. Deliberate Testnet-signed transaction audited against Public Network
  const mismatchAudit = runSafeSigningPreflight({
    envelopeOrXdr: testnetTx.toXDR(),
    intendedNetwork: 'public',
    signingContext: {
      environment: 'public',
      networkPassphrase: Networks.PUBLIC,
      endpointUrl: 'https://horizon.stellar.org',
    },
    expectedSigners: [source.publicKey()],
  });

  // 4. Custom private network passphrase
  const customPassphrase = 'Enterprise Consortium Stellar Network ; 2026';
  const customTx = buildSigned(customPassphrase);
  const customAudit = runSafeSigningPreflight({
    envelopeOrXdr: customTx.toXDR(),
    intendedNetwork: 'custom',
    signingContext: {
      environment: 'custom',
      networkPassphrase: customPassphrase,
      endpointUrl: 'https://horizon.internal.example',
    },
    expectedSigners: [source.publicKey()],
  });

  const report = {
    mode: 'offline_domain_separation_audit_no_network_submission',
    scenarios: {
      testnetValid: {
        approved: testnetAudit.approvedForSigning,
        hash: testnetAudit.signatureAudit?.transactionHashHex,
      },
      publicValidOfflineAudit: {
        approved: publicAudit.approvedForSigning,
        hash: publicAudit.signatureAudit?.transactionHashHex,
      },
      testnetVsPublicMismatch: {
        approved: mismatchAudit.approvedForSigning,
        wrongDomainCount: mismatchAudit.signatureAudit?.wrongDomainCount,
        conflictCodes: mismatchAudit.conflicts.map((c) => c.code),
      },
      customNetworkValid: {
        approved: customAudit.approvedForSigning,
        networkIdHash: customAudit.signatureAudit?.networkIdHashHex,
      },
    },
  };

  if (jsonOutput) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(chalk.bold('Stellar Network Passphrase & Signature Domain Separation Auditor'));
  console.log(`1. Testnet audit:        approved=${testnetAudit.approvedForSigning}`);
  console.log(`2. Public offline audit: approved=${publicAudit.approvedForSigning}`);
  console.log(
    `3. Cross-network check:  approved=${mismatchAudit.approvedForSigning} (wrongDomain=${mismatchAudit.signatureAudit?.wrongDomainCount})`,
  );
  console.log(`4. Custom network audit: approved=${customAudit.approvedForSigning}`);
  console.log(
    chalk.gray('Offline audit complete — zero secrets logged and zero network submission.'),
  );
}
