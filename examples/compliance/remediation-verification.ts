import {
  AccountEvidence,
  CorrectiveAction,
  EvidenceProvider,
  EvidenceReference,
  QAFinding,
  TransactionEvidence,
  VerificationCheckResult,
  VerificationReport,
  VerificationRequirement,
  VerificationStatus,
} from './remediation-verification-types';

const TX_HASH_RE = /^[a-f0-9]{64}$/i;
const STELLAR_ACCOUNT_RE = /^G[A-Z2-7]{55}$/;
const MUXED_ACCOUNT_RE = /^M[A-Z2-7]{68}$/;

export function isValidTransactionHash(hash: string): boolean {
  return TX_HASH_RE.test(hash.trim());
}

export function isValidAccountId(accountId: string): boolean {
  const v = accountId.trim();
  return STELLAR_ACCOUNT_RE.test(v) || MUXED_ACCOUNT_RE.test(v);
}

export function assertValidTransactionHash(hash: string): void {
  if (!isValidTransactionHash(hash)) {
    throw new Error(`Invalid transaction hash: ${hash}`);
  }
}

export function assertValidAccountId(accountId: string): void {
  if (!isValidAccountId(accountId)) {
    throw new Error(`Invalid Stellar account identifier: ${accountId}`);
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

function evidenceId(prefix: string, key: string): string {
  return `${prefix}:${key}`;
}

export class HorizonEvidenceProvider implements EvidenceProvider {
  constructor(private readonly horizonUrl: string) {}

  async fetchTransaction(hash: string, network: string): Promise<TransactionEvidence> {
    assertValidTransactionHash(hash);
    // Lazy import to keep module load independent of SDK runtime details.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const sdk = require('@stellar/stellar-sdk');
    const server = new sdk.Horizon.Server(this.horizonUrl);
    const tx = await server.transactions().transaction(hash).call();
    const opsPage = await server.operations().forTransaction(hash).call();
    const opTypes = (opsPage.records || []).map((op: { type: string }) => op.type);
    return {
      hash: tx.hash,
      network,
      successful: Boolean(tx.successful),
      sourceAccount: tx.source_account,
      operationTypes: opTypes,
      ledger: tx.ledger_attr,
      createdAt: tx.created_at,
    };
  }

  async fetchAccount(accountId: string, network: string): Promise<AccountEvidence> {
    assertValidAccountId(accountId);
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const sdk = require('@stellar/stellar-sdk');
    const server = new sdk.Horizon.Server(this.horizonUrl);
    const account = await server.loadAccount(accountId);
    return {
      accountId,
      network,
      signers: (account.signers || []).map((s: { key: string; weight: number; type?: string }) => ({
        key: s.key,
        weight: s.weight,
        type: s.type,
      })),
      thresholds: {
        low_threshold: account.thresholds.low_threshold,
        med_threshold: account.thresholds.med_threshold,
        high_threshold: account.thresholds.high_threshold,
      },
      balances: (account.balances || []).map((b: Record<string, string>) => ({ ...b })),
    };
  }
}

export async function collectTransactionEvidence(
  provider: EvidenceProvider,
  hash: string,
  network: string,
): Promise<EvidenceReference> {
  assertValidTransactionHash(hash);
  const id = evidenceId('tx', hash);
  try {
    const data = await provider.fetchTransaction(hash, network);
    return {
      evidenceId: id,
      source: 'stellar-network',
      retrievedAt: nowIso(),
      network,
      transactionHash: hash,
      data: data as unknown as Record<string, unknown>,
    };
  } catch (error) {
    return {
      evidenceId: id,
      source: 'stellar-network',
      retrievedAt: nowIso(),
      network,
      transactionHash: hash,
      unavailableReason: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function collectAccountEvidence(
  provider: EvidenceProvider,
  accountId: string,
  network: string,
): Promise<EvidenceReference> {
  assertValidAccountId(accountId);
  const id = evidenceId('acct', accountId);
  try {
    const data = await provider.fetchAccount(accountId, network);
    return {
      evidenceId: id,
      source: 'stellar-network',
      retrievedAt: nowIso(),
      network,
      accountId,
      data: data as unknown as Record<string, unknown>,
    };
  } catch (error) {
    return {
      evidenceId: id,
      source: 'stellar-network',
      retrievedAt: nowIso(),
      network,
      accountId,
      unavailableReason: error instanceof Error ? error.message : String(error),
    };
  }
}

function unavailable(requirement: VerificationRequirement, evidence: EvidenceReference[]): VerificationCheckResult {
  const missing = evidence.filter((e) => e.unavailableReason);
  return {
    requirementId: requirement.requirementId,
    checkType: requirement.checkType,
    status: 'inconclusive',
    expected: requirement.expected,
    message: `Evidence unavailable: ${missing.map((m) => m.unavailableReason).join('; ') || 'no evidence'}`,
    evidenceIds: evidence.map((e) => e.evidenceId),
  };
}

function asTx(e: EvidenceReference | undefined): TransactionEvidence | undefined {
  if (!e || e.unavailableReason || !e.data) return undefined;
  return e.data as unknown as TransactionEvidence;
}

function asAccount(e: EvidenceReference | undefined): AccountEvidence | undefined {
  if (!e || e.unavailableReason || !e.data) return undefined;
  return e.data as unknown as AccountEvidence;
}

export function evaluateRequirement(
  requirement: VerificationRequirement,
  evidence: EvidenceReference[],
): VerificationCheckResult {
  if (evidence.length === 0 || evidence.every((e) => !!e.unavailableReason)) {
    return unavailable(requirement, evidence);
  }

  const tx = asTx(evidence.find((e) => e.transactionHash));
  const account = asAccount(evidence.find((e) => e.accountId));

  switch (requirement.checkType) {
    case 'transaction_outcome': {
      if (!tx) return unavailable(requirement, evidence);
      const expectedSuccess = Boolean(requirement.expected.successful);
      const ok = tx.successful === expectedSuccess;
      return {
        requirementId: requirement.requirementId,
        checkType: requirement.checkType,
        status: ok ? 'passed' : 'failed',
        expected: requirement.expected,
        actual: { successful: tx.successful, hash: tx.hash },
        message: ok
          ? 'Transaction outcome matches expected result.'
          : `Expected successful=${expectedSuccess} but got ${tx.successful}.`,
        evidenceIds: evidence.map((e) => e.evidenceId),
      };
    }
    case 'network_match': {
      const expectedNetwork = String(requirement.expected.network || '');
      const mismatched = evidence.filter((e) => e.network && e.network !== expectedNetwork);
      if (evidence.some((e) => !e.network && !e.unavailableReason)) {
        return {
          requirementId: requirement.requirementId,
          checkType: requirement.checkType,
          status: 'inconclusive',
          expected: requirement.expected,
          actual: { networks: evidence.map((e) => e.network) },
          message: 'Network context missing from evidence.',
          evidenceIds: evidence.map((e) => e.evidenceId),
        };
      }
      const ok = mismatched.length === 0;
      return {
        requirementId: requirement.requirementId,
        checkType: requirement.checkType,
        status: ok ? 'passed' : 'failed',
        expected: requirement.expected,
        actual: { networks: evidence.map((e) => e.network) },
        message: ok ? 'All evidence matches expected network.' : 'Network mismatch detected.',
        evidenceIds: evidence.map((e) => e.evidenceId),
      };
    }
    case 'operation_types': {
      if (!tx) return unavailable(requirement, evidence);
      const expected = (requirement.expected.operationTypes as string[]) || [];
      const actual = tx.operationTypes || [];
      const missing = expected.filter((t) => !actual.includes(t));
      const ok = missing.length === 0;
      return {
        requirementId: requirement.requirementId,
        checkType: requirement.checkType,
        status: ok ? 'passed' : 'failed',
        expected: requirement.expected,
        actual: { operationTypes: actual },
        message: ok ? 'Transaction contains expected operation types.' : `Missing operation types: ${missing.join(', ')}`,
        evidenceIds: evidence.map((e) => e.evidenceId),
      };
    }
    case 'account_signer_configuration': {
      if (!account) return unavailable(requirement, evidence);
      const minSigners = Number(requirement.expected.minSigners ?? 0);
      const requiredSigner = requirement.expected.requiredSigner as string | undefined;
      const maxLow = requirement.expected.maxLowThreshold as number | undefined;
      const signerKeys = account.signers.map((s) => s.key);
      const problems: string[] = [];
      if (account.signers.length < minSigners) problems.push(`expected >= ${minSigners} signers`);
      if (requiredSigner && !signerKeys.includes(requiredSigner)) problems.push(`missing signer ${requiredSigner}`);
      if (maxLow !== undefined && account.thresholds.low_threshold > maxLow) {
        problems.push(`low_threshold ${account.thresholds.low_threshold} exceeds ${maxLow}`);
      }
      const ok = problems.length === 0;
      return {
        requirementId: requirement.requirementId,
        checkType: requirement.checkType,
        status: ok ? 'passed' : 'failed',
        expected: requirement.expected,
        actual: { signers: signerKeys, thresholds: account.thresholds },
        message: ok ? 'Account signer configuration satisfies requirement.' : problems.join('; '),
        evidenceIds: evidence.map((e) => e.evidenceId),
      };
    }
    case 'account_asset_state': {
      if (!account) return unavailable(requirement, evidence);
      const assetCode = String(requirement.expected.assetCode || 'XLM');
      const minBalance = requirement.expected.minBalance !== undefined ? Number(requirement.expected.minBalance) : undefined;
      const bal = account.balances.find((b) =>
        assetCode === 'XLM' ? b.asset_type === 'native' : b.asset_code === assetCode,
      );
      if (!bal) {
        return {
          requirementId: requirement.requirementId,
          checkType: requirement.checkType,
          status: 'failed',
          expected: requirement.expected,
          actual: { balances: account.balances },
          message: `Asset ${assetCode} not found on account.`,
          evidenceIds: evidence.map((e) => e.evidenceId),
        };
      }
      const amount = Number(bal.balance);
      const ok = minBalance === undefined || amount >= minBalance;
      return {
        requirementId: requirement.requirementId,
        checkType: requirement.checkType,
        status: ok ? 'passed' : 'failed',
        expected: requirement.expected,
        actual: { assetCode, balance: bal.balance },
        message: ok ? 'Account asset state satisfies requirement.' : `Balance ${bal.balance} is below ${minBalance}.`,
        evidenceIds: evidence.map((e) => e.evidenceId),
      };
    }
    case 'validation_failure_cleared': {
      // Expects evidence to include a boolean flag `validationFailed`.
      const flags = evidence.map((e) => (e.data ? (e.data.validationFailed as boolean | undefined) : undefined));
      if (flags.every((f) => f === undefined)) return unavailable(requirement, evidence);
      const anyFailed = flags.some((f) => f === true);
      return {
        requirementId: requirement.requirementId,
        checkType: requirement.checkType,
        status: anyFailed ? 'failed' : 'passed',
        expected: requirement.expected,
        actual: { validationFailedFlags: flags },
        message: anyFailed ? 'Previously identified validation failure is still present.' : 'Validation failure is no longer observed.',
        evidenceIds: evidence.map((e) => e.evidenceId),
      };
    }
    case 'custom': {
      return {
        requirementId: requirement.requirementId,
        checkType: requirement.checkType,
        status: 'requires_manual_review',
        expected: requirement.expected,
        actual: { evidenceCount: evidence.length },
        message: 'Custom checks require manual review.',
        evidenceIds: evidence.map((e) => e.evidenceId),
      };
    }
    default: {
      return {
        requirementId: requirement.requirementId,
        checkType: requirement.checkType,
        status: 'requires_manual_review',
        expected: requirement.expected,
        message: `Unsupported check type: ${String(requirement.checkType)}`,
        evidenceIds: evidence.map((e) => e.evidenceId),
      };
    }
  }
}

function deriveFinalStatus(checks: VerificationCheckResult[]): VerificationStatus {
  if (checks.length === 0) return 'inconclusive';
  if (checks.some((c) => c.status === 'failed')) return 'failed';
  if (checks.some((c) => c.status === 'inconclusive')) return 'inconclusive';
  if (checks.some((c) => c.status === 'requires_manual_review' || c.status === 'pending')) {
    return 'requires_manual_review';
  }
  return checks.every((c) => c.status === 'passed') ? 'passed' : 'inconclusive';
}

export async function verifyRemediation(options: {
  finding: QAFinding;
  correctiveAction: CorrectiveAction;
  requirements: VerificationRequirement[];
  provider: EvidenceProvider;
  network: string;
  reportId?: string;
}): Promise<VerificationReport> {
  const { finding, correctiveAction, requirements, provider, network } = options;

  // Validate identifiers up front.
  for (const hash of finding.transactionHashes) assertValidTransactionHash(hash);
  for (const account of finding.affectedAccounts) assertValidAccountId(account);

  const evidence: EvidenceReference[] = [];
  for (const hash of finding.transactionHashes) {
    evidence.push(await collectTransactionEvidence(provider, hash, network));
  }
  for (const account of finding.affectedAccounts) {
    evidence.push(await collectAccountEvidence(provider, account, network));
  }

  const checks = requirements.map((requirement) => {
    // Select evidence relevant to the requirement.
    const relevant = evidence.filter((e) => {
      if (requirement.checkType === 'account_signer_configuration' || requirement.checkType === 'account_asset_state') {
        return !!e.accountId;
      }
      if (
        requirement.checkType === 'transaction_outcome' ||
        requirement.checkType === 'operation_types'
      ) {
        return !!e.transactionHash;
      }
      return true;
    });
    return evaluateRequirement(requirement, relevant.length > 0 ? relevant : evidence);
  });

  const outstandingUncertainties: string[] = [];
  for (const c of checks) {
    if (c.status === 'inconclusive') outstandingUncertainties.push(`${c.requirementId}: ${c.message}`);
    if (c.status === 'requires_manual_review') outstandingUncertainties.push(`${c.requirementId}: requires manual review`);
  }
  for (const e of evidence) {
    if (e.unavailableReason) outstandingUncertainties.push(`Evidence ${e.evidenceId} unavailable: ${e.unavailableReason}`);
  }

  const finalStatus = deriveFinalStatus(checks);

  return {
    reportId: options.reportId || `remediation-verification:${finding.findingId}:${Date.now()}`,
    finding,
    correctiveAction,
    networkContext: network,
    timestamp: nowIso(),
    evidence,
    checks,
    regressionTests: [],
    passedChecks: checks.filter((c) => c.status === 'passed').length,
    failedChecks: checks.filter((c) => c.status === 'failed').length,
    inconclusiveChecks: checks.filter((c) => c.status === 'inconclusive').length,
    finalStatus,
    outstandingUncertainties,
  };
}
