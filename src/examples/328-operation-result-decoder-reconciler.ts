import { xdr } from '@stellar/stellar-sdk';

export type StellarNetworkName = 'testnet' | 'public' | 'futurenet' | 'standalone' | 'custom';

export interface ExplicitNetworkConfig {
  network: StellarNetworkName;
  horizonUrl: string;
  networkPassphrase: string;
}

export interface HorizonTransactionRecord {
  id?: string;
  hash?: string;
  ledger?: number;
  created_at?: string;
  source_account?: string;
  successful?: boolean;
  operation_count?: number;
  fee_charged?: string;
  result_xdr?: string;
  fee_bump_transaction?: {
    hash?: string;
  };
  inner_transaction?: {
    hash?: string;
  };
}

export interface HorizonOperationRecord {
  id?: string;
  type?: string;
  transaction_hash?: string;
  transaction_successful?: boolean;
  source_account?: string;
  created_at?: string;
  operation_index?: number;
}

export type RetrievalStatus = 'FOUND' | 'NOT_FOUND' | 'NETWORK_ERROR' | 'INCOMPLETE_RESPONSE';

export interface TransactionRetrievalResult {
  status: RetrievalStatus;
  requestedHash: string;
  network: ExplicitNetworkConfig;
  transaction?: HorizonTransactionRecord;
  operations: HorizonOperationRecord[];
  operationsFetchError?: string;
  errorMessage?: string;
  warnings: string[];
}

export interface HorizonResultClient {
  fetchTransaction(
    txHash: string,
    network: ExplicitNetworkConfig,
  ): Promise<{
    found: boolean;
    record?: HorizonTransactionRecord;
    error?: string;
  }>;
  fetchOperations(
    txHash: string,
    network: ExplicitNetworkConfig,
  ): Promise<{
    records?: HorizonOperationRecord[];
    error?: string;
  }>;
}

export type TransactionOutcomeClassification =
  'TRANSACTION_SUCCESS' | 'TRANSACTION_FAILED' | 'INCOMPLETE_RESULT' | 'UNSUPPORTED_RESULT';

export type OperationOutcomeClassification =
  'OPERATION_SUCCESS' | 'OPERATION_FAILURE' | 'INCOMPLETE_RESULT' | 'UNSUPPORTED_RESULT';

export type ReconciliationStatus =
  'RECONCILED' | 'RECONCILED_WITH_WARNINGS' | 'INCONSISTENT' | 'INCOMPLETE';

export interface DecodedOperationResult {
  index: number;
  outerCode: string;
  operationType?: string;
  innerCode?: string;
  classification: OperationOutcomeClassification;
  diagnosticMessage: string;
  details: Record<string, string | number | boolean>;
  rawXdr?: string;
}

export interface DecodedTransactionResult {
  decoded: boolean;
  classification: TransactionOutcomeClassification;
  resultCode?: string;
  feeCharged?: string;
  isFeeBump: boolean;
  innerTransactionHash?: string;
  innerResultCode?: string;
  innerFeeCharged?: string;
  diagnosticMessage: string;
  operationResults: DecodedOperationResult[];
  errorMessage?: string;
  rawXdr?: string;
}

export interface ReconciledOperationEntry {
  index: number;
  operationId?: string;
  horizonType?: string;
  decodedType?: string;
  classification: OperationOutcomeClassification;
  outerCode?: string;
  innerCode?: string;
  diagnosticMessage: string;
  warnings: string[];
  rawXdr?: string;
}

export interface LedgerReconciliationReport {
  transactionHash: string;
  network: StellarNetworkName;
  horizonUrl: string;
  ledgerSequence?: number;
  createdAt?: string;
  retrievalStatus: RetrievalStatus;
  transactionClassification: TransactionOutcomeClassification;
  reconciliationStatus: ReconciliationStatus;
  horizonSuccessfulFlag?: boolean;
  declaredOperationCount?: number;
  retrievedOperationCount: number;
  decodedOperationCount: number;
  feeCharged?: string;
  resultCode?: string;
  innerTransactionHash?: string;
  operations: ReconciledOperationEntry[];
  warnings: string[];
  recommendedActions: string[];
  decodedResult?: DecodedTransactionResult;
  rawResultXdr?: string;
}

export interface DecodeOptions {
  includeRawXdr?: boolean;
}

const TX_HASH_REGEX = /^[0-9a-fA-F]{64}$/;
const BASE64_REGEX = /^[A-Za-z0-9+/]+={0,2}$/;

const TX_RESULT_DIAGNOSTICS: Record<string, string> = {
  txSuccess: 'Transaction succeeded and all contained operations were applied to the ledger.',
  txFailed: 'Transaction failed because one or more contained operations failed.',
  txFeeBumpInnerSuccess: 'Fee-bump wrapper and inner transaction both succeeded on the ledger.',
  txFeeBumpInnerFailed: 'Fee-bump wrapper charged a fee, but the inner transaction failed.',
  txTooEarly: 'Transaction ledger close time was earlier than minTime in preconditions.',
  txTooLate: 'Transaction ledger close time exceeded maxTime in preconditions.',
  txMissingOperation: 'Transaction contained zero operations.',
  txBadSeq: 'Transaction sequence number did not match the source account sequence.',
  txBadAuth: 'Too few valid signatures or invalid network passphrase for authorization.',
  txInsufficientBalance: 'Source account balance was too low to cover the transaction fee.',
  txNoAccount: 'Transaction source account does not exist on the ledger.',
  txInsufficientFee: 'Offered fee was lower than the required ledger base fee.',
  txBadAuthExtra: 'Unused extra signatures were attached to the transaction envelope.',
  txInternalError: 'Stellar Core encountered an unexpected internal error during execution.',
  txNotSupported: 'Transaction type or feature is not supported by the current protocol version.',
  txBadSponsorship: 'Sponsorship state was not balanced before transaction completion.',
  txBadMinSeqAgeOrGap: 'Minimum sequence age or ledger gap precondition was not satisfied.',
  txMalformed: 'Transaction envelope structure failed protocol validation.',
  txSorobanInvalid: 'Soroban transaction footprint, resources, or payload failed validation.',
};

const OUTER_OP_DIAGNOSTICS: Record<string, string> = {
  opInner: 'Operation reached inner execution handler.',
  opBadAuth: 'Insufficient signer weight or invalid signatures for this operation source account.',
  opNoAccount: 'Operation source account does not exist on the ledger.',
  opNotSupported: 'Operation is not supported under the active protocol version.',
  opTooManySubentries: 'Account exceeded the maximum allowed number of subentries.',
  opExceededWorkLimit: 'Operation exceeded ledger work or resource execution limits.',
  opTooManySponsoring: 'Account exceeded the maximum number of sponsored entries.',
};

const INNER_OP_DIAGNOSTICS: Record<string, string> = {
  paymentSuccess: 'Payment transferred the specified asset amount to the destination account.',
  paymentMalformed: 'Payment parameters (such as negative or zero amount) were invalid.',
  paymentUnderfunded: 'Source account lacked sufficient spendable balance for the payment.',
  paymentSrcNoTrust: 'Source account did not hold a trustline for the non-native asset.',
  paymentSrcNotAuthorized: 'Source account was not authorized to send this asset.',
  paymentNoDestination: 'Destination account does not exist on the ledger.',
  paymentNoTrust: 'Destination account lacked a trustline for the non-native asset.',
  paymentNotAuthorized: 'Destination account was not authorized to receive this asset.',
  paymentLineFull: 'Destination trustline limit would be exceeded by the payment.',
  paymentNoIssuer: 'Asset issuer account does not exist on the ledger.',
  createAccountSuccess: 'Created and funded the new Stellar destination account.',
  createAccountMalformed: 'Destination address or starting balance was invalid.',
  createAccountUnderfunded: 'Source account lacked sufficient XLM to fund the new account.',
  createAccountLowReserve: 'Starting balance was below the minimum account reserve.',
  createAccountAlreadyExist: 'Destination account already exists on the ledger.',
  changeTrustSuccess: 'Trustline created, updated, or removed successfully.',
  changeTrustMalformed: 'Trustline asset or limit parameter was malformed.',
  changeTrustNoIssuer: 'Issuer account for the trustline asset does not exist.',
  changeTrustInvalidLimit: 'New trustline limit was below current balance or liabilities.',
  changeTrustLowReserve: 'Account lacked enough XLM reserve to open an additional trustline.',
  changeTrustSelfNotAllowed: 'Issuer account cannot create a trustline to its own asset.',
  changeTrustTrustLineMissing: 'Cannot remove a trustline that does not exist.',
  changeTrustCannotDelete: 'Cannot remove a trustline that still has a non-zero balance.',
  changeTrustNotAuthMaintainLiabilities: 'Trustline authorization state prevented the change.',
  setOptionsSuccess: 'Account options, thresholds, flags, or signers were updated.',
  setOptionsLowReserve: 'Account lacked enough XLM reserve to add another signer.',
  setOptionsTooManySigners: 'Account reached the maximum protocol limit of 20 signers.',
  setOptionsBadFlags: 'Invalid or conflicting account flag bitmask specified.',
  setOptionsInvalidInflation: 'Specified inflation destination account does not exist.',
  setOptionsCantChange: 'Options cannot be modified because AUTH_IMMUTABLE is set.',
  setOptionsUnknownFlag: 'Unknown account flag bit was set.',
  setOptionsThresholdOutOfRange: 'Threshold or master weight was outside the valid 0..255 range.',
  setOptionsBadSigner: 'Signer key or weight was invalid (e.g., master key added as signer).',
  setOptionsInvalidHomeDomain: 'Home domain exceeded 32 bytes or contained invalid ASCII.',
  setOptionsAuthRevocableRequired: 'AUTH_CLAWBACK_ENABLED requires AUTH_REVOCABLE to be enabled.',
  manageDataSuccess: 'Account data entry was created, updated, or deleted.',
  manageDataNotSupportedYet: 'ManageData is not enabled on this network.',
  manageDataNameNotFound: 'Attempted to delete a data entry key that does not exist.',
  manageDataLowReserve: 'Account lacked enough XLM reserve to store a new data entry.',
  manageDataInvalidName: 'Data entry name was empty or invalid.',
};

const HORIZON_TO_XDR_OP_TYPE: Record<string, string> = {
  create_account: 'createAccount',
  payment: 'payment',
  path_payment_strict_receive: 'pathPaymentStrictReceive',
  path_payment_strict_send: 'pathPaymentStrictSend',
  manage_sell_offer: 'manageSellOffer',
  manage_buy_offer: 'manageBuyOffer',
  create_passive_sell_offer: 'createPassiveSellOffer',
  set_options: 'setOptions',
  change_trust: 'changeTrust',
  allow_trust: 'allowTrust',
  account_merge: 'accountMerge',
  manage_data: 'manageData',
  bump_sequence: 'bumpSequence',
  create_claimable_balance: 'createClaimableBalance',
  claim_claimable_balance: 'claimClaimableBalance',
  begin_sponsoring_future_reserves: 'beginSponsoringFutureReserves',
  end_sponsoring_future_reserves: 'endSponsoringFutureReserves',
  revoke_sponsorship: 'revokeSponsorship',
  clawback: 'clawback',
  clawback_claimable_balance: 'clawbackClaimableBalance',
  set_trust_line_flags: 'setTrustLineFlags',
  liquidity_pool_deposit: 'liquidityPoolDeposit',
  liquidity_pool_withdraw: 'liquidityPoolWithdraw',
  invoke_host_function: 'invokeHostFunction',
  extend_footprint_ttl: 'extendFootprintTtl',
  restore_footprint: 'restoreFootprint',
};

export function validateExplicitNetworkConfig(network: ExplicitNetworkConfig): void {
  if (!network.network) {
    throw new Error('Explicit network name is required.');
  }
  if (!network.horizonUrl || !/^https?:\/\//i.test(network.horizonUrl.trim())) {
    throw new Error('Explicit Horizon URL starting with http:// or https:// is required.');
  }
  if (!network.networkPassphrase || network.networkPassphrase.trim().length === 0) {
    throw new Error('Explicit networkPassphrase is required.');
  }
}

export function isValidTransactionHash(hash: string): boolean {
  return TX_HASH_REGEX.test(hash.trim());
}

/**
 * Default read-only Horizon HTTP client using global fetch.
 * Never submits transactions or accepts signing keys.
 */
export function createHorizonReadOnlyClient(): HorizonResultClient {
  return {
    async fetchTransaction(txHash: string, network: ExplicitNetworkConfig) {
      const base = network.horizonUrl.replace(/\/+$/, '');
      const url = `${base}/transactions/${encodeURIComponent(txHash)}`;
      try {
        const res = await fetch(url, { method: 'GET', headers: { Accept: 'application/json' } });
        if (res.status === 404) {
          return { found: false, error: `Transaction ${txHash} was not found on ${base}.` };
        }
        if (!res.ok) {
          return {
            found: false,
            error: `Horizon returned HTTP ${res.status} while fetching transaction ${txHash}.`,
          };
        }
        const record = (await res.json()) as HorizonTransactionRecord;
        return { found: true, record };
      } catch (err) {
        return {
          found: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
    async fetchOperations(txHash: string, network: ExplicitNetworkConfig) {
      const base = network.horizonUrl.replace(/\/+$/, '');
      const url = `${base}/transactions/${encodeURIComponent(txHash)}/operations?limit=200`;
      try {
        const res = await fetch(url, { method: 'GET', headers: { Accept: 'application/json' } });
        if (!res.ok) {
          return {
            error: `Horizon returned HTTP ${res.status} while fetching operations for ${txHash}.`,
          };
        }
        const payload = (await res.json()) as {
          _embedded?: { records?: HorizonOperationRecord[] };
        };
        return { records: payload._embedded?.records ?? [] };
      } catch (err) {
        return { error: err instanceof Error ? err.message : String(err) };
      }
    },
  };
}

/**
 * Retrieve a transaction record and its associated operations from Horizon (read-only).
 * Kept strictly separate from XDR decoding so callers can also decode offline XDR directly.
 */
export async function retrieveTransactionAndOperations(
  txHash: string,
  network: ExplicitNetworkConfig,
  client: HorizonResultClient = createHorizonReadOnlyClient(),
): Promise<TransactionRetrievalResult> {
  validateExplicitNetworkConfig(network);
  const normalizedHash = txHash.trim().toLowerCase();
  const warnings: string[] = [];

  if (!isValidTransactionHash(normalizedHash)) {
    return {
      status: 'INCOMPLETE_RESPONSE',
      requestedHash: normalizedHash,
      network,
      operations: [],
      errorMessage: 'Transaction hash must be a 64-character hexadecimal string.',
      warnings: ['Invalid transaction hash format supplied.'],
    };
  }

  const txResponse = await client.fetchTransaction(normalizedHash, network);
  if (!txResponse.found) {
    const isNotFound =
      txResponse.error?.toLowerCase().includes('not found') ||
      txResponse.error?.includes('404') ||
      !txResponse.error;
    return {
      status: isNotFound ? 'NOT_FOUND' : 'NETWORK_ERROR',
      requestedHash: normalizedHash,
      network,
      operations: [],
      errorMessage: txResponse.error ?? `Transaction ${normalizedHash} not found.`,
      warnings: [
        isNotFound
          ? 'Transaction record was not found on the configured Horizon endpoint.'
          : 'Network error prevented retrieving transaction record from Horizon.',
      ],
    };
  }

  if (!txResponse.record) {
    return {
      status: 'INCOMPLETE_RESPONSE',
      requestedHash: normalizedHash,
      network,
      operations: [],
      errorMessage: 'Horizon reported success but returned an empty transaction payload.',
      warnings: ['Missing transaction payload in Horizon response.'],
    };
  }

  const opsResponse = await client.fetchOperations(normalizedHash, network);
  if (opsResponse.error) {
    warnings.push(`Operation list retrieval failed: ${opsResponse.error}`);
  }

  const operations = opsResponse.records ?? [];
  const missingCriticalMetadata =
    typeof txResponse.record.ledger !== 'number' ||
    typeof txResponse.record.result_xdr !== 'string' ||
    txResponse.record.result_xdr.trim().length === 0;

  if (missingCriticalMetadata) {
    warnings.push(
      'Transaction record is missing critical ledger metadata or result_xdr; reconciliation will be incomplete.',
    );
  }

  const status: RetrievalStatus =
    opsResponse.error || missingCriticalMetadata ? 'INCOMPLETE_RESPONSE' : 'FOUND';

  return {
    status,
    requestedHash: normalizedHash,
    network,
    transaction: txResponse.record,
    operations,
    operationsFetchError: opsResponse.error,
    warnings,
  };
}

function isSuccessInnerCode(code: string): boolean {
  return /Success$/i.test(code) || code === 'accountMergeSuccess';
}

function extractOptionalInnerDetails(innerVal: unknown): Record<string, string | number | boolean> {
  const details: Record<string, string | number | boolean> = {};
  if (!innerVal || typeof innerVal !== 'object') {
    return details;
  }
  const candidate = innerVal as {
    value?: () => unknown;
    switch?: () => { name?: string };
  };
  try {
    const armValue = typeof candidate.value === 'function' ? candidate.value() : undefined;
    if (armValue && typeof armValue === 'object') {
      const obj = armValue as {
        toString?: () => string;
        offersClaimed?: () => unknown[];
      };
      if (typeof obj.offersClaimed === 'function') {
        details.offersClaimedCount = obj.offersClaimed().length;
      } else if (Buffer.isBuffer(armValue)) {
        details.valueHex = armValue.toString('hex');
      } else if (
        typeof obj.toString === 'function' &&
        obj.toString() !== '[object Object]' &&
        obj.toString().length <= 128
      ) {
        details.resultValue = obj.toString();
      }
    }
  } catch {
    // Arm has no nested value payload (void union arm), which is normal for most result codes.
  }
  return details;
}

/**
 * Decode a single Stellar XDR OperationResult object into structured diagnostics.
 */
export function decodeOperationResult(
  opResult: xdr.OperationResult,
  index: number,
  options: DecodeOptions = {},
): DecodedOperationResult {
  const rawXdr = options.includeRawXdr ? opResult.toXDR('base64') : undefined;
  const outerCode = opResult.switch().name;

  if (outerCode !== 'opInner') {
    const knownOuter = OUTER_OP_DIAGNOSTICS[outerCode];
    return {
      index,
      outerCode,
      classification: knownOuter ? 'OPERATION_FAILURE' : 'UNSUPPORTED_RESULT',
      diagnosticMessage:
        knownOuter ??
        `Unsupported or unrecognized outer OperationResult discriminant '${outerCode}'.`,
      details: { outerCode },
      rawXdr,
    };
  }

  try {
    const tr = opResult.tr();
    const opType = tr.switch().name;
    const innerValue = tr.value() as
      { switch?: () => { name?: string }; value?: () => unknown } | undefined;
    const innerCode =
      innerValue && typeof innerValue.switch === 'function' ? innerValue.switch()?.name : undefined;

    if (!innerCode) {
      return {
        index,
        outerCode,
        operationType: opType,
        classification: 'UNSUPPORTED_RESULT',
        diagnosticMessage: `Operation type '${opType}' did not expose a recognized inner result discriminant.`,
        details: { outerCode, operationType: opType },
        rawXdr,
      };
    }

    const success = isSuccessInnerCode(innerCode);
    const knownMessage = INNER_OP_DIAGNOSTICS[innerCode];
    const extraDetails = extractOptionalInnerDetails(innerValue);

    return {
      index,
      outerCode,
      operationType: opType,
      innerCode,
      classification: success ? 'OPERATION_SUCCESS' : 'OPERATION_FAILURE',
      diagnosticMessage:
        knownMessage ??
        (success
          ? `Operation '${opType}' succeeded with result code '${innerCode}'.`
          : `Operation '${opType}' failed with result code '${innerCode}'.`),
      details: {
        outerCode,
        operationType: opType,
        innerCode,
        ...extraDetails,
      },
      rawXdr,
    };
  } catch (err) {
    return {
      index,
      outerCode,
      classification: 'UNSUPPORTED_RESULT',
      diagnosticMessage: `Failed to decode inner OperationResult structure: ${
        err instanceof Error ? err.message : String(err)
      }`,
      details: { outerCode },
      rawXdr,
    };
  }
}

/**
 * Decode a base64 TransactionResult XDR string into structured transaction & operation diagnostics.
 */
export function decodeTransactionResultXdr(
  resultXdr: string | undefined,
  options: DecodeOptions = {},
): DecodedTransactionResult {
  if (!resultXdr || resultXdr.trim().length === 0) {
    return {
      decoded: false,
      classification: 'INCOMPLETE_RESULT',
      isFeeBump: false,
      diagnosticMessage:
        'Transaction result_xdr is missing; cannot confirm transaction or operation outcomes.',
      operationResults: [],
      errorMessage: 'Missing result_xdr payload.',
    };
  }

  const trimmed = resultXdr.trim();
  const rawXdr = options.includeRawXdr ? trimmed : undefined;

  if (trimmed.length % 4 !== 0 || !BASE64_REGEX.test(trimmed)) {
    return {
      decoded: false,
      classification: 'UNSUPPORTED_RESULT',
      isFeeBump: false,
      diagnosticMessage: 'Transaction result_xdr is not valid canonical base64.',
      operationResults: [],
      errorMessage: 'Malformed base64 encoding in result_xdr.',
      rawXdr,
    };
  }

  let parsed: xdr.TransactionResult;
  try {
    parsed = xdr.TransactionResult.fromXDR(trimmed, 'base64');
  } catch (err) {
    return {
      decoded: false,
      classification: 'UNSUPPORTED_RESULT',
      isFeeBump: false,
      diagnosticMessage:
        'Failed to parse base64 payload as a Stellar xdr.TransactionResult structure.',
      operationResults: [],
      errorMessage: err instanceof Error ? err.message : String(err),
      rawXdr,
    };
  }

  const feeCharged = parsed.feeCharged().toString();
  const resultUnion = parsed.result();
  const resultCode = resultUnion.switch().name;

  if (resultCode === 'txFeeBumpInnerSuccess' || resultCode === 'txFeeBumpInnerFailed') {
    const innerPair = resultUnion.innerResultPair();
    const innerHash = Buffer.from(innerPair.transactionHash()).toString('hex');
    const innerRes = innerPair.result();
    const innerFeeCharged = innerRes.feeCharged().toString();
    const innerUnion = innerRes.result();
    const innerCode = innerUnion.switch().name;

    let rawOps: xdr.OperationResult[] = [];
    if (innerCode === 'txSuccess' || innerCode === 'txFailed') {
      rawOps = innerUnion.results();
    }

    const operationResults = rawOps.map((op, idx) => decodeOperationResult(op, idx, options));
    const isSuccess = resultCode === 'txFeeBumpInnerSuccess' && innerCode === 'txSuccess';

    return {
      decoded: true,
      classification: isSuccess ? 'TRANSACTION_SUCCESS' : 'TRANSACTION_FAILED',
      resultCode,
      feeCharged,
      isFeeBump: true,
      innerTransactionHash: innerHash,
      innerResultCode: innerCode,
      innerFeeCharged,
      diagnosticMessage:
        TX_RESULT_DIAGNOSTICS[resultCode] ??
        `Fee-bump transaction completed with outer code '${resultCode}' and inner code '${innerCode}'.`,
      operationResults,
      rawXdr,
    };
  }

  if (resultCode === 'txSuccess' || resultCode === 'txFailed') {
    const rawOps = resultUnion.results();
    const operationResults = rawOps.map((op, idx) => decodeOperationResult(op, idx, options));
    return {
      decoded: true,
      classification: resultCode === 'txSuccess' ? 'TRANSACTION_SUCCESS' : 'TRANSACTION_FAILED',
      resultCode,
      feeCharged,
      isFeeBump: false,
      diagnosticMessage:
        TX_RESULT_DIAGNOSTICS[resultCode] ??
        `Transaction finished with result code '${resultCode}'.`,
      operationResults,
      rawXdr,
    };
  }

  const knownTxMessage = TX_RESULT_DIAGNOSTICS[resultCode];
  return {
    decoded: true,
    classification: knownTxMessage ? 'TRANSACTION_FAILED' : 'UNSUPPORTED_RESULT',
    resultCode,
    feeCharged,
    isFeeBump: false,
    diagnosticMessage:
      knownTxMessage ?? `Unsupported transaction result discriminant '${resultCode}'.`,
    operationResults: [],
    rawXdr,
  };
}

/**
 * Reconcile Horizon transaction/operation records with decoded XDR TransactionResult details.
 * Never infers operation success from the mere presence of a Horizon operation record.
 */
export function reconcileLedgerOutcome(
  retrieval: TransactionRetrievalResult,
  options: DecodeOptions = {},
): LedgerReconciliationReport {
  const warnings: string[] = [...retrieval.warnings];
  const recommendedActions: string[] = [];

  if (!retrieval.transaction) {
    recommendedActions.push(
      retrieval.status === 'NOT_FOUND'
        ? 'Verify the transaction hash and confirm you queried the intended Stellar network (Testnet vs Public).'
        : 'Retry Horizon lookup with backoff and verify Horizon endpoint connectivity.',
    );
    return {
      transactionHash: retrieval.requestedHash,
      network: retrieval.network.network,
      horizonUrl: retrieval.network.horizonUrl,
      retrievalStatus: retrieval.status,
      transactionClassification: 'INCOMPLETE_RESULT',
      reconciliationStatus: 'INCOMPLETE',
      retrievedOperationCount: 0,
      decodedOperationCount: 0,
      operations: [],
      warnings,
      recommendedActions,
    };
  }

  const tx = retrieval.transaction;
  const decoded = decodeTransactionResultXdr(tx.result_xdr, options);
  let hasInconsistency = false;
  let isIncomplete = retrieval.status === 'INCOMPLETE_RESPONSE' || !decoded.decoded;

  const recordHash = (tx.hash ?? tx.id)?.toLowerCase();
  if (!recordHash) {
    warnings.push('Horizon transaction record is missing hash/id metadata.');
    isIncomplete = true;
  } else if (recordHash !== retrieval.requestedHash) {
    warnings.push(
      `Hash mismatch: requested '${retrieval.requestedHash}' but Horizon returned '${recordHash}'.`,
    );
    hasInconsistency = true;
  }

  if (typeof tx.ledger !== 'number' || !Number.isInteger(tx.ledger) || tx.ledger <= 0) {
    warnings.push('Ledger sequence is missing or invalid in the Horizon transaction record.');
    isIncomplete = true;
  }

  if (
    decoded.isFeeBump &&
    decoded.innerTransactionHash &&
    tx.inner_transaction?.hash &&
    tx.inner_transaction.hash.toLowerCase() !== decoded.innerTransactionHash.toLowerCase()
  ) {
    warnings.push(
      `Fee-bump inner hash mismatch: Horizon reported '${tx.inner_transaction.hash}' but XDR decoded '${decoded.innerTransactionHash}'.`,
    );
    hasInconsistency = true;
  }

  if (typeof tx.successful === 'boolean' && decoded.decoded) {
    const decodedSuccess = decoded.classification === 'TRANSACTION_SUCCESS';
    const decodedFailed = decoded.classification === 'TRANSACTION_FAILED';
    if ((tx.successful && decodedFailed) || (!tx.successful && decodedSuccess)) {
      warnings.push(
        `Transaction status mismatch: Horizon successful=${String(tx.successful)} disagrees with decoded XDR code '${decoded.resultCode}'.`,
      );
      hasInconsistency = true;
    }
  } else if (typeof tx.successful !== 'boolean') {
    warnings.push('Horizon transaction record is missing the boolean `successful` field.');
    isIncomplete = true;
  }

  if (tx.fee_charged && decoded.feeCharged && tx.fee_charged !== decoded.feeCharged) {
    warnings.push(
      `Fee charged mismatch: Horizon reported '${tx.fee_charged}' stroops while XDR decoded '${decoded.feeCharged}' stroops.`,
    );
    hasInconsistency = true;
  }

  // Check duplicate operation IDs and cross-transaction operation records
  const seenOpIds = new Set<string>();
  for (const op of retrieval.operations) {
    if (op.id) {
      if (seenOpIds.has(op.id)) {
        warnings.push(`Duplicate Horizon operation record detected with id '${op.id}'.`);
        hasInconsistency = true;
      }
      seenOpIds.add(op.id);
    }
    if (
      op.transaction_hash &&
      op.transaction_hash.toLowerCase() !== retrieval.requestedHash &&
      op.transaction_hash.toLowerCase() !== (decoded.innerTransactionHash ?? '')
    ) {
      warnings.push(
        `Operation '${op.id ?? 'unknown'}' references transaction '${op.transaction_hash}', which does not match '${retrieval.requestedHash}'.`,
      );
      hasInconsistency = true;
    }
  }

  const declaredCount = tx.operation_count;
  const retrievedCount = retrieval.operations.length;
  const decodedCount = decoded.operationResults.length;

  if (typeof declaredCount === 'number' && retrievedCount !== declaredCount) {
    warnings.push(
      `Operation count mismatch: transaction declares ${declaredCount} operation(s), but Horizon returned ${retrievedCount}.`,
    );
    isIncomplete = true;
  }

  if (
    decoded.decoded &&
    (decoded.resultCode === 'txSuccess' ||
      decoded.resultCode === 'txFailed' ||
      decoded.innerResultCode === 'txSuccess' ||
      decoded.innerResultCode === 'txFailed') &&
    typeof declaredCount === 'number' &&
    decodedCount !== declaredCount
  ) {
    warnings.push(
      `Decoded OperationResult count (${decodedCount}) does not match declared operation_count (${declaredCount}).`,
    );
    hasInconsistency = true;
  }

  const totalSlots = Math.max(declaredCount ?? 0, retrievedCount, decodedCount);
  const operations: ReconciledOperationEntry[] = [];

  for (let idx = 0; idx < totalSlots; idx += 1) {
    const hOp = retrieval.operations[idx];
    const dOp = decoded.operationResults[idx];
    const opWarnings: string[] = [];

    if (!hOp && dOp) {
      opWarnings.push('Decoded XDR operation result has no matching Horizon operation record.');
      isIncomplete = true;
    }

    if (hOp && !dOp) {
      opWarnings.push(
        'Horizon operation record has no corresponding decoded XDR OperationResult; refusing to infer operation success.',
      );
      isIncomplete = true;
    }

    if (hOp?.type && dOp?.operationType) {
      const mappedHorizonType = HORIZON_TO_XDR_OP_TYPE[hOp.type] ?? hOp.type;
      if (mappedHorizonType !== dOp.operationType) {
        opWarnings.push(
          `Operation type mismatch at index ${idx}: Horizon='${hOp.type}' vs XDR='${dOp.operationType}'.`,
        );
        hasInconsistency = true;
      }
    }

    if (dOp?.classification === 'UNSUPPORTED_RESULT') {
      opWarnings.push('Operation result structure is unsupported or could not be fully decoded.');
    }

    const classification: OperationOutcomeClassification = dOp
      ? dOp.classification
      : 'INCOMPLETE_RESULT';

    const diagnosticMessage = dOp
      ? dOp.diagnosticMessage
      : 'Operation outcome cannot be confirmed without a decoded XDR OperationResult.';

    operations.push({
      index: idx,
      operationId: hOp?.id,
      horizonType: hOp?.type,
      decodedType: dOp?.operationType,
      classification,
      outerCode: dOp?.outerCode,
      innerCode: dOp?.innerCode,
      diagnosticMessage,
      warnings: opWarnings,
      rawXdr: dOp?.rawXdr,
    });
  }

  if (decoded.classification === 'TRANSACTION_FAILED') {
    const failedOps = operations.filter((o) => o.classification === 'OPERATION_FAILURE');
    if (failedOps.length > 0) {
      recommendedActions.push(
        `Inspect failing operation(s) at index ${failedOps.map((o) => o.index).join(', ')} and remediate the reported XDR error code before rebuilding and re-signing.`,
      );
    } else {
      recommendedActions.push(
        `Remediate top-level transaction error '${decoded.resultCode ?? 'unknown'}' (e.g., sequence number, fee, time bounds, or signers) before retrying.`,
      );
    }
  } else if (
    decoded.classification === 'TRANSACTION_SUCCESS' &&
    !hasInconsistency &&
    !isIncomplete
  ) {
    recommendedActions.push(
      'No remediation required; transaction and all decoded operation results reconciled cleanly against ledger metadata.',
    );
  }

  if (hasInconsistency) {
    recommendedActions.push(
      'Investigate data inconsistency between Horizon records and decoded XDR before updating downstream accounting state.',
    );
  }
  if (isIncomplete) {
    recommendedActions.push(
      'Fetch complete Horizon transaction metadata, full operation pagination, and unmodified result_xdr before finalizing ledger reconciliation.',
    );
  }
  if (!decoded.decoded && decoded.errorMessage) {
    warnings.push(`XDR decode failure: ${decoded.errorMessage}`);
    recommendedActions.push(
      'Verify result_xdr was not truncated or altered in transit and re-fetch raw XDR from Horizon.',
    );
  }

  let reconciliationStatus: ReconciliationStatus;
  if (hasInconsistency) {
    reconciliationStatus = 'INCONSISTENT';
  } else if (isIncomplete) {
    reconciliationStatus = 'INCOMPLETE';
  } else if (warnings.length > 0 || operations.some((o) => o.warnings.length > 0)) {
    reconciliationStatus = 'RECONCILED_WITH_WARNINGS';
  } else {
    reconciliationStatus = 'RECONCILED';
  }

  return {
    transactionHash: retrieval.requestedHash,
    network: retrieval.network.network,
    horizonUrl: retrieval.network.horizonUrl,
    ledgerSequence: tx.ledger,
    createdAt: tx.created_at,
    retrievalStatus: retrieval.status,
    transactionClassification: decoded.classification,
    reconciliationStatus,
    horizonSuccessfulFlag: tx.successful,
    declaredOperationCount: declaredCount,
    retrievedOperationCount: retrievedCount,
    decodedOperationCount: decodedCount,
    feeCharged: decoded.feeCharged ?? tx.fee_charged,
    resultCode: decoded.resultCode,
    innerTransactionHash: decoded.innerTransactionHash,
    operations,
    warnings,
    recommendedActions,
    decodedResult: decoded,
    rawResultXdr: options.includeRawXdr ? tx.result_xdr : undefined,
  };
}

export function formatReconciliationReport(report: LedgerReconciliationReport): string {
  const lines: string[] = [
    '=== Stellar Transaction Operation Result & Ledger Reconciliation Report ===',
    `Transaction Hash : ${report.transactionHash}`,
    `Network          : ${report.network} (${report.horizonUrl})`,
    `Ledger Sequence  : ${report.ledgerSequence ?? 'N/A'}`,
    `Retrieval Status : ${report.retrievalStatus}`,
    `Tx Classification: ${report.transactionClassification}${report.resultCode ? ` (${report.resultCode})` : ''}`,
    `Reconciliation   : ${report.reconciliationStatus}`,
    `Fee Charged      : ${report.feeCharged ?? 'N/A'} stroops`,
    `Operations       : declared=${report.declaredOperationCount ?? 'N/A'}, retrieved=${report.retrievedOperationCount}, decoded=${report.decodedOperationCount}`,
  ];

  if (report.innerTransactionHash) {
    lines.push(`Inner Tx Hash    : ${report.innerTransactionHash}`);
  }

  if (report.operations.length > 0) {
    lines.push('Operation Breakdown:');
    for (const op of report.operations) {
      const code = op.innerCode ?? op.outerCode ?? 'UNAVAILABLE';
      lines.push(
        `  [${op.index}] type=${op.horizonType ?? op.decodedType ?? 'unknown'} | ${op.classification} (${code}) - ${op.diagnosticMessage}`,
      );
      for (const w of op.warnings) {
        lines.push(`      warning: ${w}`);
      }
    }
  }

  if (report.warnings.length > 0) {
    lines.push('Reconciliation Warnings:');
    for (const w of report.warnings) {
      lines.push(`  - ${w}`);
    }
  }

  if (report.recommendedActions.length > 0) {
    lines.push('Recommended Actions:');
    for (const action of report.recommendedActions) {
      lines.push(`  - ${action}`);
    }
  }

  return lines.join('\n');
}

/**
 * Helper for building valid base64 Stellar TransactionResult XDR fixtures for deterministic offline demos & tests.
 */
export function buildSampleTransactionResultXdr(
  kind: 'single-payment-ok' | 'multi-op-ok' | 'failed-payment' | 'fee-bump-ok' | 'bad-auth-op',
): string {
  const payOk = xdr.OperationResult.opInner(
    xdr.OperationResultTr.payment(xdr.PaymentResult.paymentSuccess()),
  );
  const changeTrustOk = xdr.OperationResult.opInner(
    xdr.OperationResultTr.changeTrust(xdr.ChangeTrustResult.changeTrustSuccess()),
  );
  const setOptionsOk = xdr.OperationResult.opInner(
    xdr.OperationResultTr.setOptions(xdr.SetOptionsResult.setOptionsSuccess()),
  );
  const payUnderfunded = xdr.OperationResult.opInner(
    xdr.OperationResultTr.payment(xdr.PaymentResult.paymentUnderfunded()),
  );
  const badAuthOp = xdr.OperationResult.opBadAuth();

  if (kind === 'single-payment-ok') {
    return new xdr.TransactionResult({
      feeCharged: xdr.Int64.fromString('100'),
      result: xdr.TransactionResultResult.txSuccess([payOk]),
      ext: xdr.TransactionResultExt.fromXDR(Buffer.alloc(4)),
    }).toXDR('base64');
  }

  if (kind === 'multi-op-ok') {
    return new xdr.TransactionResult({
      feeCharged: xdr.Int64.fromString('300'),
      result: xdr.TransactionResultResult.txSuccess([changeTrustOk, payOk, setOptionsOk]),
      ext: xdr.TransactionResultExt.fromXDR(Buffer.alloc(4)),
    }).toXDR('base64');
  }

  if (kind === 'failed-payment') {
    return new xdr.TransactionResult({
      feeCharged: xdr.Int64.fromString('200'),
      result: xdr.TransactionResultResult.txFailed([payOk, payUnderfunded]),
      ext: xdr.TransactionResultExt.fromXDR(Buffer.alloc(4)),
    }).toXDR('base64');
  }

  if (kind === 'bad-auth-op') {
    return new xdr.TransactionResult({
      feeCharged: xdr.Int64.fromString('100'),
      result: xdr.TransactionResultResult.txFailed([badAuthOp]),
      ext: xdr.TransactionResultExt.fromXDR(Buffer.alloc(4)),
    }).toXDR('base64');
  }

  const innerHash = Buffer.from('b'.repeat(64), 'hex');
  const innerResult = new xdr.InnerTransactionResult({
    feeCharged: xdr.Int64.fromString('100'),
    result: xdr.InnerTransactionResultResult.txSuccess([changeTrustOk, payOk]),
    ext: xdr.InnerTransactionResultExt.fromXDR(Buffer.alloc(4)),
  });
  return new xdr.TransactionResult({
    feeCharged: xdr.Int64.fromString('500'),
    result: xdr.TransactionResultResult.txFeeBumpInnerSuccess(
      new xdr.InnerTransactionResultPair({
        transactionHash: innerHash,
        result: innerResult,
      }),
    ),
    ext: xdr.TransactionResultExt.fromXDR(Buffer.alloc(4)),
  }).toXDR('base64');
}

export function createFixtureHorizonClient(
  fixtures: Record<
    string,
    {
      transaction?: HorizonTransactionRecord;
      operations?: HorizonOperationRecord[];
      txError?: string;
      opsError?: string;
    }
  >,
): HorizonResultClient {
  return {
    async fetchTransaction(txHash: string) {
      const entry = fixtures[txHash.toLowerCase()];
      if (!entry) {
        return { found: false, error: `Transaction ${txHash} not found (404).` };
      }
      if (entry.txError) {
        return { found: false, error: entry.txError };
      }
      return { found: true, record: entry.transaction };
    },
    async fetchOperations(txHash: string) {
      const entry = fixtures[txHash.toLowerCase()];
      if (!entry) {
        return { error: `Operations for ${txHash} not found (404).` };
      }
      if (entry.opsError) {
        return { error: entry.opsError };
      }
      return { records: entry.operations ?? [] };
    },
  };
}

export interface RunOptions {
  json?: boolean;
  includeRawXdr?: boolean;
}

export async function run(options: RunOptions = {}): Promise<LedgerReconciliationReport[]> {
  const testnetConfig: ExplicitNetworkConfig = {
    network: 'testnet',
    horizonUrl: 'https://horizon-testnet.stellar.org',
    networkPassphrase: 'Test SDF Network ; September 2015',
  };

  const hashes = {
    singleOk: '1'.repeat(64),
    multiOk: '2'.repeat(64),
    failed: '3'.repeat(64),
    feeBump: '4'.repeat(64),
    unavailable: '5'.repeat(64),
    malformedXdr: '6'.repeat(64),
    incomplete: '7'.repeat(64),
  };

  const client = createFixtureHorizonClient({
    [hashes.singleOk]: {
      transaction: {
        id: hashes.singleOk,
        hash: hashes.singleOk,
        ledger: 1450201,
        created_at: '2026-12-20T08:00:00Z',
        successful: true,
        operation_count: 1,
        fee_charged: '100',
        result_xdr: buildSampleTransactionResultXdr('single-payment-ok'),
      },
      operations: [{ id: 'op-100', type: 'payment', transaction_hash: hashes.singleOk }],
    },
    [hashes.multiOk]: {
      transaction: {
        id: hashes.multiOk,
        hash: hashes.multiOk,
        ledger: 1450202,
        created_at: '2026-12-20T08:00:05Z',
        successful: true,
        operation_count: 3,
        fee_charged: '300',
        result_xdr: buildSampleTransactionResultXdr('multi-op-ok'),
      },
      operations: [
        { id: 'op-201', type: 'change_trust', transaction_hash: hashes.multiOk },
        { id: 'op-202', type: 'payment', transaction_hash: hashes.multiOk },
        { id: 'op-203', type: 'set_options', transaction_hash: hashes.multiOk },
      ],
    },
    [hashes.failed]: {
      transaction: {
        id: hashes.failed,
        hash: hashes.failed,
        ledger: 1450203,
        created_at: '2026-12-20T08:00:10Z',
        successful: false,
        operation_count: 2,
        fee_charged: '200',
        result_xdr: buildSampleTransactionResultXdr('failed-payment'),
      },
      operations: [
        { id: 'op-301', type: 'payment', transaction_hash: hashes.failed },
        { id: 'op-302', type: 'payment', transaction_hash: hashes.failed },
      ],
    },
    [hashes.feeBump]: {
      transaction: {
        id: hashes.feeBump,
        hash: hashes.feeBump,
        ledger: 1450204,
        created_at: '2026-12-20T08:00:15Z',
        successful: true,
        operation_count: 2,
        fee_charged: '500',
        inner_transaction: { hash: 'b'.repeat(64) },
        result_xdr: buildSampleTransactionResultXdr('fee-bump-ok'),
      },
      operations: [
        { id: 'op-401', type: 'change_trust', transaction_hash: hashes.feeBump },
        { id: 'op-402', type: 'payment', transaction_hash: hashes.feeBump },
      ],
    },
    [hashes.malformedXdr]: {
      transaction: {
        id: hashes.malformedXdr,
        hash: hashes.malformedXdr,
        ledger: 1450206,
        created_at: '2026-12-20T08:00:25Z',
        successful: true,
        operation_count: 1,
        fee_charged: '100',
        result_xdr: 'NOT-VALID-BASE64!!!',
      },
      operations: [{ id: 'op-601', type: 'payment', transaction_hash: hashes.malformedXdr }],
    },
    [hashes.incomplete]: {
      transaction: {
        id: hashes.incomplete,
        hash: hashes.incomplete,
        ledger: 1450207,
        created_at: '2026-12-20T08:00:30Z',
        successful: true,
        operation_count: 2,
        fee_charged: '200',
      },
      operations: [{ id: 'op-701', type: 'payment', transaction_hash: hashes.incomplete }],
    },
  });

  const scenarioHashes = [
    hashes.singleOk,
    hashes.multiOk,
    hashes.failed,
    hashes.feeBump,
    hashes.unavailable,
    hashes.malformedXdr,
    hashes.incomplete,
  ];

  const reports: LedgerReconciliationReport[] = [];
  for (const hash of scenarioHashes) {
    const retrieval = await retrieveTransactionAndOperations(hash, testnetConfig, client);
    const report = reconcileLedgerOutcome(retrieval, {
      includeRawXdr: Boolean(options.includeRawXdr),
    });
    reports.push(report);
  }

  if (options.json) {
    console.log(JSON.stringify(reports, null, 2));
  } else {
    for (const report of reports) {
      console.log(formatReconciliationReport(report));
      console.log('');
    }
  }

  return reports;
}

if (require.main === module) {
  run({ includeRawXdr: false }).catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  });
}
