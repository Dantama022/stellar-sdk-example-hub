/**
 * Example 323: Stellar Transaction Submission Retry and Idempotency Manager
 *
 * Demonstrates hash-keyed transaction submission tracking, separate Horizon vs
 * Soroban RPC error classification, exponential-backoff retries on transient
 * failures, hash-based reconciliation for ambiguous/timed-out submissions, and
 * optimistic-locking persistence across process restarts.
 *
 * Key safety invariants:
 * - Never mutates or rebuilds a signed envelope with a new sequence number or
 *   altered operations during retries or reconciliation.
 * - Never treats a timeout or missing lookup as immediate definitive failure.
 * - Tracks records by `(networkId, transactionHash)` so identical hashes across
 *   different networks are never conflated.
 * - Never stores secret seeds or private keys.
 * - Note: local idempotency controls prevent duplicate submission jobs within
 *   this store but do NOT guarantee exactly-once processing across independent
 *   external systems without shared coordination.
 */
import fs from 'fs';
import {
  Account,
  Asset,
  BASE_FEE,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import chalk from 'chalk';

export type SubmissionStatus =
  | 'CREATED'
  | 'SUBMITTING'
  | 'PENDING_RECONCILIATION'
  | 'CONFIRMED'
  | 'FAILED'
  | 'EXPIRED'
  | 'UNKNOWN';

/**
 * Valid state transitions for a tracked transaction submission:
 * - CREATED -> SUBMITTING
 * - SUBMITTING -> CONFIRMED | FAILED | EXPIRED | PENDING_RECONCILIATION
 * - PENDING_RECONCILIATION -> CONFIRMED | FAILED | EXPIRED | UNKNOWN | SUBMITTING
 * - UNKNOWN -> CONFIRMED | FAILED | EXPIRED | PENDING_RECONCILIATION
 * - CONFIRMED, FAILED, EXPIRED are terminal states.
 */
export const VALID_SUBMISSION_TRANSITIONS: Record<SubmissionStatus, readonly SubmissionStatus[]> = {
  CREATED: ['SUBMITTING'],
  SUBMITTING: ['CONFIRMED', 'FAILED', 'EXPIRED', 'PENDING_RECONCILIATION'],
  PENDING_RECONCILIATION: ['CONFIRMED', 'FAILED', 'EXPIRED', 'UNKNOWN', 'SUBMITTING'],
  UNKNOWN: ['CONFIRMED', 'FAILED', 'EXPIRED', 'PENDING_RECONCILIATION'],
  CONFIRMED: [],
  FAILED: [],
  EXPIRED: [],
};

export type SubmissionErrorCategory =
  | 'success'
  | 'definitive_rejection'
  | 'temporary_infrastructure_failure'
  | 'rate_limited'
  | 'connection_timeout'
  | 'connection_interrupted'
  | 'ambiguous_outcome';

export interface ClassifiedSubmissionError {
  category: SubmissionErrorCategory;
  retryable: boolean;
  requiresReconciliation: boolean;
  expired: boolean;
  retryAfterMs?: number;
  code: string;
  message: string;
}

export interface SubmissionRecord {
  idempotencyKey: string;
  transactionHash: string;
  networkId: string;
  networkPassphrase: string;
  envelopeXdr: string;
  endpoint: string;
  firstSubmittedAt: number | null;
  lastAttemptAt: number | null;
  attempts: number;
  status: SubmissionStatus;
  lastError: ClassifiedSubmissionError | null;
  lastReconciliationAt: number | null;
  reconciliationAttempts: number;
  ledger: number | null;
  version: number;
}

export interface SubmissionStore {
  get(idempotencyKey: string): SubmissionRecord | undefined;
  createIfAbsent(record: SubmissionRecord): { created: boolean; record: SubmissionRecord };
  compareAndSwap(
    idempotencyKey: string,
    expectedVersion: number,
    nextRecord: SubmissionRecord,
  ): boolean;
  listAll(): SubmissionRecord[];
}

/** In-memory store with optimistic version compare-and-swap (CAS). */
export class InMemorySubmissionStore implements SubmissionStore {
  private readonly records = new Map<string, SubmissionRecord>();

  get(idempotencyKey: string): SubmissionRecord | undefined {
    const existing = this.records.get(idempotencyKey);
    return existing ? { ...existing } : undefined;
  }

  createIfAbsent(record: SubmissionRecord): { created: boolean; record: SubmissionRecord } {
    const existing = this.records.get(record.idempotencyKey);
    if (existing) {
      return { created: false, record: { ...existing } };
    }
    const copy = { ...record };
    this.records.set(record.idempotencyKey, copy);
    return { created: true, record: { ...copy } };
  }

  compareAndSwap(
    idempotencyKey: string,
    expectedVersion: number,
    nextRecord: SubmissionRecord,
  ): boolean {
    const current = this.records.get(idempotencyKey);
    if (current?.version !== expectedVersion) {
      return false;
    }
    this.records.set(idempotencyKey, { ...nextRecord });
    return true;
  }

  listAll(): SubmissionRecord[] {
    return [...this.records.values()].map((r) => ({ ...r }));
  }

  exportSnapshot(): string {
    return JSON.stringify(this.listAll(), null, 2);
  }

  static fromSnapshot(snapshotJson: string): InMemorySubmissionStore {
    const store = new InMemorySubmissionStore();
    const parsed = JSON.parse(snapshotJson) as SubmissionRecord[];
    for (const rec of parsed) {
      store.createIfAbsent(rec);
    }
    return store;
  }
}

/** Simple JSON-file-backed persistent store demonstrating restart recovery. */
export class FileSubmissionStore implements SubmissionStore {
  constructor(private readonly filePath: string) {}

  private readMap(): Map<string, SubmissionRecord> {
    if (!fs.existsSync(this.filePath)) {
      return new Map();
    }
    const raw = fs.readFileSync(this.filePath, 'utf8');
    if (!raw.trim()) return new Map();
    const items = JSON.parse(raw) as SubmissionRecord[];
    return new Map(items.map((item) => [item.idempotencyKey, item]));
  }

  private writeMap(map: Map<string, SubmissionRecord>): void {
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify([...map.values()], null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  get(idempotencyKey: string): SubmissionRecord | undefined {
    const rec = this.readMap().get(idempotencyKey);
    return rec ? { ...rec } : undefined;
  }

  createIfAbsent(record: SubmissionRecord): { created: boolean; record: SubmissionRecord } {
    const map = this.readMap();
    const existing = map.get(record.idempotencyKey);
    if (existing) return { created: false, record: { ...existing } };
    map.set(record.idempotencyKey, { ...record });
    this.writeMap(map);
    return { created: true, record: { ...record } };
  }

  compareAndSwap(
    idempotencyKey: string,
    expectedVersion: number,
    nextRecord: SubmissionRecord,
  ): boolean {
    const map = this.readMap();
    const current = map.get(idempotencyKey);
    if (current?.version !== expectedVersion) {
      return false;
    }
    map.set(idempotencyKey, { ...nextRecord });
    this.writeMap(map);
    return true;
  }

  listAll(): SubmissionRecord[] {
    return [...this.readMap().values()].map((r) => ({ ...r }));
  }
}

export interface RetryPolicyConfig {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  backoffFactor: number;
  maxReconciliationAttempts: number;
}

export const DEFAULT_RETRY_POLICY: RetryPolicyConfig = {
  maxAttempts: 4,
  baseDelayMs: 500,
  maxDelayMs: 10_000,
  backoffFactor: 2,
  maxReconciliationAttempts: 3,
};

/** Compute deterministic exponential backoff delay capped at `maxDelayMs`. */
export function computeBackoffDelayMs(
  attemptNumber: number,
  policy: RetryPolicyConfig,
  retryAfterMs?: number,
): number {
  const safeAttempt = Math.max(1, attemptNumber);
  const exp = policy.baseDelayMs * Math.pow(policy.backoffFactor, safeAttempt - 1);
  const capped = Math.min(exp, policy.maxDelayMs);
  if (retryAfterMs !== undefined && Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
    return Math.min(Math.max(capped, retryAfterMs), policy.maxDelayMs);
  }
  return Math.round(capped);
}

export interface HorizonErrorLike {
  status?: number;
  code?: string;
  message?: string;
  retryAfterMs?: number;
  resultCodes?: {
    transaction?: string;
    operations?: string[];
  };
}

export interface SorobanSubmissionResponseLike {
  status?: 'PENDING' | 'DUPLICATE' | 'TRY_AGAIN_LATER' | 'ERROR';
  httpStatus?: number;
  code?: string;
  message?: string;
  errorResultXdr?: string;
  retryAfterMs?: number;
}

const DEFINITIVE_HORIZON_TX_CODES = new Set([
  'tx_failed',
  'tx_bad_seq',
  'tx_bad_auth',
  'tx_bad_auth_extra',
  'tx_insufficient_balance',
  'tx_no_source_account',
  'tx_insufficient_fee',
  'tx_malformed',
  'tx_too_early',
  'tx_too_late',
  'tx_bad_min_seq_age_or_gap',
  'tx_bad_sponsorship',
  'tx_soroban_invalid',
]);

/** Classify Horizon HTTP / result_codes responses separately from Soroban RPC. */
export function classifyHorizonError(err: HorizonErrorLike): ClassifiedSubmissionError {
  const code = err.code ?? err.resultCodes?.transaction ?? `HTTP_${err.status ?? 'UNKNOWN'}`;
  const message = err.message ?? 'Horizon submission error';

  if (err.code === 'ETIMEDOUT' || err.code === 'ABORT_ERR' || err.status === 504) {
    return {
      category: 'connection_timeout',
      retryable: false,
      requiresReconciliation: true,
      expired: false,
      code,
      message,
    };
  }
  if (
    err.code === 'ECONNRESET' ||
    err.code === 'EPIPE' ||
    err.code === 'ECONNABORTED' ||
    /socket hang up/i.test(message)
  ) {
    return {
      category: 'connection_interrupted',
      retryable: false,
      requiresReconciliation: true,
      expired: false,
      code,
      message,
    };
  }
  if (err.status === 429) {
    return {
      category: 'rate_limited',
      retryable: true,
      requiresReconciliation: false,
      expired: false,
      retryAfterMs: err.retryAfterMs,
      code: 'HORIZON_RATE_LIMITED',
      message,
    };
  }
  if (err.status === 500 || err.status === 502 || err.status === 503) {
    return {
      category: 'temporary_infrastructure_failure',
      retryable: true,
      requiresReconciliation: false,
      expired: false,
      code: `HORIZON_${err.status}`,
      message,
    };
  }
  if (err.status === 400) {
    const txCode = err.resultCodes?.transaction;
    if (txCode === 'tx_too_late') {
      return {
        category: 'definitive_rejection',
        retryable: false,
        requiresReconciliation: false,
        expired: true,
        code: txCode,
        message,
      };
    }
    if (txCode && DEFINITIVE_HORIZON_TX_CODES.has(txCode)) {
      return {
        category: 'definitive_rejection',
        retryable: false,
        requiresReconciliation: false,
        expired: false,
        code: txCode,
        message,
      };
    }
    return {
      category: 'definitive_rejection',
      retryable: false,
      requiresReconciliation: false,
      expired: false,
      code: txCode ?? 'HORIZON_400',
      message,
    };
  }

  return {
    category: 'ambiguous_outcome',
    retryable: false,
    requiresReconciliation: true,
    expired: false,
    code,
    message,
  };
}

/** Classify Soroban RPC sendTransaction responses separately from Horizon. */
export function classifySorobanError(
  res: SorobanSubmissionResponseLike,
): ClassifiedSubmissionError {
  const message = res.message ?? `Soroban RPC response status=${res.status ?? 'unknown'}`;

  if (res.status === 'PENDING' || res.status === 'DUPLICATE') {
    return {
      category: 'success',
      retryable: false,
      requiresReconciliation: true,
      expired: false,
      code: res.status,
      message,
    };
  }
  if (res.status === 'TRY_AGAIN_LATER' || res.httpStatus === 503 || res.httpStatus === 502) {
    return {
      category: 'temporary_infrastructure_failure',
      retryable: true,
      requiresReconciliation: false,
      expired: false,
      retryAfterMs: res.retryAfterMs,
      code: res.status ?? `SOROBAN_${res.httpStatus}`,
      message,
    };
  }
  if (res.httpStatus === 429) {
    return {
      category: 'rate_limited',
      retryable: true,
      requiresReconciliation: false,
      expired: false,
      retryAfterMs: res.retryAfterMs,
      code: 'SOROBAN_RATE_LIMITED',
      message,
    };
  }
  if (res.code === 'ETIMEDOUT' || res.httpStatus === 504) {
    return {
      category: 'connection_timeout',
      retryable: false,
      requiresReconciliation: true,
      expired: false,
      code: res.code ?? 'SOROBAN_504',
      message,
    };
  }
  if (res.code === 'ECONNRESET' || res.code === 'EPIPE') {
    return {
      category: 'connection_interrupted',
      retryable: false,
      requiresReconciliation: true,
      expired: false,
      code: res.code,
      message,
    };
  }
  if (res.status === 'ERROR') {
    return {
      category: 'definitive_rejection',
      retryable: false,
      requiresReconciliation: false,
      expired: false,
      code: res.code ?? 'SOROBAN_TX_ERROR',
      message,
    };
  }

  return {
    category: 'ambiguous_outcome',
    retryable: false,
    requiresReconciliation: true,
    expired: false,
    code: res.code ?? 'SOROBAN_AMBIGUOUS',
    message,
  };
}

export type SubmitAdapterOutcome =
  { ok: true; hash: string; ledger?: number } | { ok: false; error: ClassifiedSubmissionError };

export type LookupAdapterOutcome =
  | { status: 'confirmed'; ledger: number }
  | { status: 'failed'; reason: string; expired?: boolean }
  | { status: 'not_found' }
  | { status: 'error'; message: string };

export interface SubmissionNetworkAdapter {
  readonly endpoint: string;
  submitEnvelope(envelopeXdr: string): Promise<SubmitAdapterOutcome>;
  lookupByHash(transactionHash: string): Promise<LookupAdapterOutcome>;
}

export function buildIdempotencyKey(networkId: string, transactionHash: string): string {
  if (!networkId.trim()) throw new Error('networkId is required');
  if (!transactionHash.trim()) throw new Error('transactionHash is required');
  return `${networkId.trim()}:${transactionHash.trim()}`;
}

export function computeEnvelopeHash(envelopeXdr: string, networkPassphrase: string): string {
  const tx = TransactionBuilder.fromXDR(envelopeXdr, networkPassphrase);
  return tx.hash().toString('hex');
}

export interface SubmissionManagerDeps {
  store: SubmissionStore;
  adapter: SubmissionNetworkAdapter;
  policy?: Partial<RetryPolicyConfig>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Coordinates idempotent registration, safe retry with backoff, and hash-based
 * reconciliation for signed Stellar transaction envelopes.
 */
export class TransactionSubmissionManager {
  private readonly store: SubmissionStore;
  private readonly adapter: SubmissionNetworkAdapter;
  private readonly policy: RetryPolicyConfig;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly inFlight = new Map<string, Promise<SubmissionRecord>>();

  constructor(deps: SubmissionManagerDeps) {
    this.store = deps.store;
    this.adapter = deps.adapter;
    this.policy = { ...DEFAULT_RETRY_POLICY, ...deps.policy };
    this.now = deps.now ?? (() => Date.now());
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** Register a signed envelope idempotently keyed by `(networkId, transactionHash)`. */
  register(
    envelopeXdr: string,
    networkId: string,
    networkPassphrase: string,
  ): { duplicate: boolean; record: SubmissionRecord } {
    const transactionHash = computeEnvelopeHash(envelopeXdr, networkPassphrase);
    const idempotencyKey = buildIdempotencyKey(networkId, transactionHash);

    const initial: SubmissionRecord = {
      idempotencyKey,
      transactionHash,
      networkId,
      networkPassphrase,
      envelopeXdr,
      endpoint: this.adapter.endpoint,
      firstSubmittedAt: null,
      lastAttemptAt: null,
      attempts: 0,
      status: 'CREATED',
      lastError: null,
      lastReconciliationAt: null,
      reconciliationAttempts: 0,
      ledger: null,
      version: 1,
    };

    const { created, record } = this.store.createIfAbsent(initial);
    return { duplicate: !created, record };
  }

  private transition(
    current: SubmissionRecord,
    nextStatus: SubmissionStatus,
    patch: Partial<SubmissionRecord> = {},
  ): SubmissionRecord {
    if (
      current.status !== nextStatus &&
      !VALID_SUBMISSION_TRANSITIONS[current.status].includes(nextStatus)
    ) {
      throw new Error(
        `Invalid submission state transition from ${current.status} to ${nextStatus} for ${current.idempotencyKey}`,
      );
    }

    const updated: SubmissionRecord = {
      ...current,
      ...patch,
      status: nextStatus,
      version: current.version + 1,
    };

    const swapped = this.store.compareAndSwap(current.idempotencyKey, current.version, updated);
    if (!swapped) {
      throw new Error(
        `Concurrent state modification detected for ${current.idempotencyKey} (expected version ${current.version})`,
      );
    }
    return updated;
  }

  /**
   * Submit a signed envelope safely with duplicate suppression, bounded retries
   * on transient failures, and automatic reconciliation on ambiguous outcomes.
   */
  async submit(
    envelopeXdr: string,
    networkId: string,
    networkPassphrase: string,
  ): Promise<{ duplicate: boolean; record: SubmissionRecord }> {
    const { duplicate, record } = this.register(envelopeXdr, networkId, networkPassphrase);
    const key = record.idempotencyKey;

    // Concurrent worker deduplication: join the existing in-flight promise.
    const existingFlight = this.inFlight.get(key);
    if (existingFlight) {
      return { duplicate: true, record: await existingFlight };
    }

    // Already terminal -> do not resubmit.
    if (
      record.status === 'CONFIRMED' ||
      record.status === 'FAILED' ||
      record.status === 'EXPIRED'
    ) {
      return { duplicate: true, record };
    }

    // Already awaiting reconciliation -> reconcile rather than blindly resubmitting.
    if (record.status === 'PENDING_RECONCILIATION' || record.status === 'UNKNOWN') {
      const reconciled = await this.reconcile(key);
      return { duplicate: true, record: reconciled };
    }

    const runPromise = this.executeSubmissionLoop(record);
    this.inFlight.set(key, runPromise);
    try {
      const finalRecord = await runPromise;
      return { duplicate, record: finalRecord };
    } finally {
      this.inFlight.delete(key);
    }
  }

  private async executeSubmissionLoop(initial: SubmissionRecord): Promise<SubmissionRecord> {
    let current = initial;

    while (current.attempts < this.policy.maxAttempts) {
      const attemptTime = this.now();
      current = this.transition(current, 'SUBMITTING', {
        firstSubmittedAt: current.firstSubmittedAt ?? attemptTime,
        lastAttemptAt: attemptTime,
        attempts: current.attempts + 1,
      });

      // Always submit the EXACT preserved signed envelopeXdr — never rebuild.
      const outcome = await this.adapter.submitEnvelope(current.envelopeXdr);
      if (outcome.ok) {
        return this.transition(current, 'CONFIRMED', {
          ledger: outcome.ledger ?? null,
          lastError: null,
        });
      }

      const classified = outcome.error;
      if (classified.expired) {
        return this.transition(current, 'EXPIRED', { lastError: classified });
      }
      if (classified.category === 'definitive_rejection') {
        return this.transition(current, 'FAILED', { lastError: classified });
      }
      if (classified.requiresReconciliation) {
        current = this.transition(current, 'PENDING_RECONCILIATION', { lastError: classified });
        return this.reconcile(current.idempotencyKey);
      }
      if (classified.retryable && current.attempts < this.policy.maxAttempts) {
        const delayMs = computeBackoffDelayMs(
          current.attempts,
          this.policy,
          classified.retryAfterMs,
        );
        current = this.transition(current, 'PENDING_RECONCILIATION', { lastError: classified });
        await this.sleep(delayMs);
        continue;
      }

      // Transient retries exhausted -> move to PENDING_RECONCILIATION then UNKNOWN.
      current = this.transition(current, 'PENDING_RECONCILIATION', { lastError: classified });
      return this.reconcile(current.idempotencyKey);
    }

    return current;
  }

  /**
   * Reconcile an ambiguous submission by querying the network adapter using its
   * immutable transaction hash rather than blindly rebuilding or resubmitting.
   */
  async reconcile(idempotencyKey: string): Promise<SubmissionRecord> {
    const current = this.store.get(idempotencyKey);
    if (!current) {
      throw new Error(`No submission record found for key "${idempotencyKey}"`);
    }
    if (
      current.status === 'CONFIRMED' ||
      current.status === 'FAILED' ||
      current.status === 'EXPIRED'
    ) {
      return current;
    }

    const checkTime = this.now();
    const lookup = await this.adapter.lookupByHash(current.transactionHash);
    const nextAttempts = current.reconciliationAttempts + 1;

    if (lookup.status === 'confirmed') {
      return this.transition(current, 'CONFIRMED', {
        ledger: lookup.ledger,
        lastReconciliationAt: checkTime,
        reconciliationAttempts: nextAttempts,
      });
    }

    if (lookup.status === 'failed') {
      return this.transition(current, lookup.expired ? 'EXPIRED' : 'FAILED', {
        lastReconciliationAt: checkTime,
        reconciliationAttempts: nextAttempts,
        lastError: {
          category: 'definitive_rejection',
          retryable: false,
          requiresReconciliation: false,
          expired: Boolean(lookup.expired),
          code: lookup.reason,
          message: `Reconciliation confirmed rejection: ${lookup.reason}`,
        },
      });
    }

    // Not yet found or lookup error: do NOT automatically rebuild/replace!
    if (nextAttempts >= this.policy.maxReconciliationAttempts) {
      return this.transition(current, 'UNKNOWN', {
        lastReconciliationAt: checkTime,
        reconciliationAttempts: nextAttempts,
      });
    }

    return this.transition(current, 'PENDING_RECONCILIATION', {
      lastReconciliationAt: checkTime,
      reconciliationAttempts: nextAttempts,
    });
  }
}

function makeDemoSignedTx(source: Keypair, seq: string, amount: string): string {
  const tx = new TransactionBuilder(new Account(source.publicKey(), seq), {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.payment({
        destination: Keypair.random().publicKey(),
        asset: Asset.native(),
        amount,
      }),
    )
    .setTimeout(300)
    .build();
  tx.sign(source);
  return tx.toXDR();
}

/**
 * 7. Practical offline demonstration of all 7 submission & recovery scenarios.
 */
export async function run(params?: { json?: boolean }): Promise<void> {
  const jsonOutput = Boolean(params?.json) || process.env.JSON_OUTPUT === 'true';
  const source = Keypair.random();
  const noopSleep = async () => undefined;

  // Scenario 1 & 6: Successful submission + duplicate detection
  const store1 = new InMemorySubmissionStore();
  let calls1 = 0;
  const mgr1 = new TransactionSubmissionManager({
    store: store1,
    sleep: noopSleep,
    adapter: {
      endpoint: 'https://horizon-testnet.stellar.org (simulated)',
      submitEnvelope: async (xdrStr) => {
        calls1 += 1;
        return { ok: true, hash: computeEnvelopeHash(xdrStr, Networks.TESTNET), ledger: 500_001 };
      },
      lookupByHash: async () => ({ status: 'confirmed', ledger: 500_001 }),
    },
  });
  const xdr1 = makeDemoSignedTx(source, '1', '10.0000000');
  const firstSubmit = await mgr1.submit(xdr1, 'testnet', Networks.TESTNET);
  const dupSubmit = await mgr1.submit(xdr1, 'testnet', Networks.TESTNET);

  // Scenario 2 & 3 & 7: Timeout -> persisted -> client restart -> hash reconciliation confirms
  const storeBeforeRestart = new InMemorySubmissionStore();
  const xdr2 = makeDemoSignedTx(source, '2', '20.0000000');
  const mgrTimeout = new TransactionSubmissionManager({
    store: storeBeforeRestart,
    sleep: noopSleep,
    adapter: {
      endpoint: 'https://horizon-testnet.stellar.org (simulated)',
      submitEnvelope: async () => ({
        ok: false,
        error: classifyHorizonError({ code: 'ETIMEDOUT', message: 'Request timed out' }),
      }),
      lookupByHash: async () => ({ status: 'not_found' }),
    },
  });
  const afterTimeout = await mgrTimeout.submit(xdr2, 'testnet', Networks.TESTNET);
  const snapshot = storeBeforeRestart.exportSnapshot();

  // Simulated restart: restore from snapshot and reconcile once ledger confirms
  const storeAfterRestart = InMemorySubmissionStore.fromSnapshot(snapshot);
  const mgrRecovered = new TransactionSubmissionManager({
    store: storeAfterRestart,
    sleep: noopSleep,
    adapter: {
      endpoint: 'https://horizon-testnet.stellar.org (simulated)',
      submitEnvelope: async () => {
        throw new Error('Must reconcile rather than blindly resubmit!');
      },
      lookupByHash: async () => ({ status: 'confirmed', ledger: 500_010 }),
    },
  });
  const afterRestartReconcile = await mgrRecovered.reconcile(afterTimeout.record.idempotencyKey);

  // Scenario 4: Transient 503 retry -> succeeds with identical envelope
  let transientAttempts = 0;
  const mgrRetry = new TransactionSubmissionManager({
    store: new InMemorySubmissionStore(),
    sleep: noopSleep,
    adapter: {
      endpoint: 'https://horizon-testnet.stellar.org (simulated)',
      submitEnvelope: async (xdrStr) => {
        transientAttempts += 1;
        if (transientAttempts === 1) {
          return {
            ok: false,
            error: classifyHorizonError({ status: 503, message: 'Service Unavailable' }),
          };
        }
        return { ok: true, hash: computeEnvelopeHash(xdrStr, Networks.TESTNET), ledger: 500_020 };
      },
      lookupByHash: async () => ({ status: 'not_found' }),
    },
  });
  const xdr3 = makeDemoSignedTx(source, '3', '30.0000000');
  const retryResult = await mgrRetry.submit(xdr3, 'testnet', Networks.TESTNET);

  // Scenario 5: Definitive rejection (tx_bad_seq) -> zero retries
  let badSeqAttempts = 0;
  const mgrReject = new TransactionSubmissionManager({
    store: new InMemorySubmissionStore(),
    sleep: noopSleep,
    adapter: {
      endpoint: 'https://horizon-testnet.stellar.org (simulated)',
      submitEnvelope: async () => {
        badSeqAttempts += 1;
        return {
          ok: false,
          error: classifyHorizonError({
            status: 400,
            resultCodes: { transaction: 'tx_bad_seq' },
            message: 'Bad sequence number',
          }),
        };
      },
      lookupByHash: async () => ({ status: 'not_found' }),
    },
  });
  const xdr4 = makeDemoSignedTx(source, '4', '40.0000000');
  const rejectResult = await mgrReject.submit(xdr4, 'testnet', Networks.TESTNET);

  const report = {
    mode: 'offline_simulated_no_live_submission',
    scenarios: {
      successfulSubmission: { status: firstSubmit.record.status, calls: calls1 },
      duplicateLocalSubmission: { duplicate: dupSubmit.duplicate, callsAfterDup: calls1 },
      timeoutAndRestartReconciliation: {
        statusAfterTimeout: afterTimeout.record.status,
        statusAfterRestartReconcile: afterRestartReconcile.status,
        ledger: afterRestartReconcile.ledger,
      },
      transientRetrySuccess: {
        status: retryResult.record.status,
        attempts: retryResult.record.attempts,
      },
      definitiveRejectionNoRetry: {
        status: rejectResult.record.status,
        attempts: badSeqAttempts,
        errorCode: rejectResult.record.lastError?.code,
      },
    },
  };

  if (jsonOutput) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(chalk.bold('Stellar Transaction Submission Retry & Idempotency Manager'));
  console.log(
    `1. Success + duplicate guard: ${firstSubmit.record.status} (calls=${calls1}, dup=${dupSubmit.duplicate})`,
  );
  console.log(
    `2. Timeout -> restart -> reconcile: ${afterTimeout.record.status} -> ${afterRestartReconcile.status} (ledger=${afterRestartReconcile.ledger})`,
  );
  console.log(
    `3. Transient 503 retry: ${retryResult.record.status} in ${retryResult.record.attempts} attempts`,
  );
  console.log(
    `4. Definitive tx_bad_seq: ${rejectResult.record.status} (attempts=${badSeqAttempts}, no retries)`,
  );
  console.log(chalk.gray('Offline simulation complete — no live network submission performed.'));
}
