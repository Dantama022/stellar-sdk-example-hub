import { Horizon, Transaction } from '@stellar/stellar-sdk';
import { digest, Job, Store } from './store';

type Receipt = { hash: string; successful: boolean };
export interface Gateway {
  network: string;
  endpoint: string;
  submit(tx: Transaction): Promise<Receipt>;
  lookup(hash: string): Promise<Receipt>;
}

// Explicit opt-in adapter. No example or test invokes a live server.
export function horizon(server: Horizon.Server, network: string): Gateway {
  return {
    network,
    endpoint: server.serverURL.toString(),
    async submit(tx) {
      if (!tx.signatures.length || tx.networkPassphrase !== network) {
        throw Error('Horizon requires an externally signed envelope on the selected network');
      }
      return server.submitTransaction(tx);
    },
    lookup: (hash) => server.transactions().transaction(hash).call(),
  };
}

type Problem = { status?: number; extras?: { result_codes?: { transaction?: string } } };
export function classifyError(error: unknown) {
  const err = error as { code?: string; response?: Problem & { data?: Problem } };
  const response = err?.response;
  const body = response?.data ?? response;
  const status = response?.status ?? body?.status;
  const code = body?.extras?.result_codes?.transaction;
  if (status === 400 && code === 'tx_too_late') return 'EXPIRED';
  if (
    status === 400 &&
    code &&
    [
      'tx_failed',
      'tx_bad_auth',
      'tx_bad_auth_extra',
      'tx_missing_operation',
      'tx_malformed',
      'tx_insufficient_fee',
      'tx_insufficient_balance',
      'tx_no_source_account',
      'tx_not_supported',
    ].includes(code)
  ) {
    return 'REJECTED';
  }
  if (status === 429) return 'RATE_LIMIT';
  if (err?.code === 'ECONNREFUSED' || err?.code === 'EAI_AGAIN') return 'UNREACHABLE';
  if (status === 504 || status === 408 || err?.code === 'ETIMEDOUT' || err?.code === 'ECONNABORTED')
    return 'TIMEOUT';
  if (err?.code === 'ECONNRESET' || err?.code === 'EPIPE') return 'INTERRUPTED';
  if (status === 404) return 'NOT_FOUND';
  if (status && status >= 500) return 'SERVICE_ERROR';
  return 'AMBIGUOUS';
}

export const backoff = (attempt: number, base: number, cap: number) =>
  Math.min(cap, base * 2 ** (attempt - 1));

interface Options {
  retries: number;
  polls: number;
  baseMs: number;
  maxMs: number;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

const defaults: Options = {
  retries: 2,
  polls: 3,
  baseMs: 250,
  maxMs: 4000,
  now: Date.now,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

function receiptStatus(receipt: Receipt, hash: string) {
  if (receipt?.hash !== hash || typeof receipt.successful !== 'boolean') return undefined;
  return receipt.successful ? 'CONFIRMED' : 'FAILED';
}

export class Submissions {
  private readonly options: Options;

  constructor(
    private readonly store: Store,
    private readonly client: Gateway,
    options: Partial<Options> = {},
  ) {
    this.options = { ...defaults, ...options };
    const { retries, polls, baseMs, maxMs } = this.options;
    if (
      ![retries, polls, baseMs, maxMs].every(Number.isSafeInteger) ||
      retries < 0 ||
      retries > 30 ||
      polls < 1 ||
      polls > 100 ||
      baseMs < 0 ||
      maxMs < baseMs ||
      maxMs > 2147483647
    )
      throw Error('Invalid retry settings');
    if (!client.network.trim() || !client.endpoint.trim())
      throw Error('Missing network or endpoint');
  }

  register(tx: Transaction, envelopeRef: string) {
    if (!envelopeRef.trim() || tx.networkPassphrase !== this.client.network) {
      throw Error('Missing reference or network mismatch');
    }
    const hash = tx.hash().toString('hex');
    const key = JSON.stringify([this.client.network, hash]);
    const created = this.store.publish(key, {
      hash,
      network: this.client.network,
      endpoint: this.client.endpoint,
      envelopeRef,
      envelopeDigest: digest(tx.toXDR()),
      version: 0,
      status: 'CREATED',
      attempts: 0,
      firstSubmission: null,
      lastAttempt: null,
      lastError: null,
      lastReconciliation: null,
    });
    return { key, created };
  }

  private read(key: string) {
    const job = this.store.read(key);
    if (
      !job ||
      job.network !== this.client.network ||
      job.endpoint !== this.client.endpoint ||
      JSON.stringify([job.network, job.hash]) !== key
    )
      throw Error('Unknown job or network mismatch');
    return job;
  }

  private update(key: string, job: Job, changes: Partial<Job>) {
    const next = { ...job, ...changes, version: job.version + 1 };
    if (!this.store.publish(key, next))
      throw Error('Concurrent job update. Reload before recovery.');
    return next;
  }

  private async delay(attempt: number) {
    const { sleep, baseMs, maxMs } = this.options;
    await sleep(backoff(attempt, baseMs, maxMs));
  }

  async submit(key: string, tx: Transaction): Promise<Job> {
    let job = this.read(key);
    if (job.status !== 'CREATED') throw Error('Duplicate submission. Reconcile by hash.');
    const envelope = tx.toXDR();
    if (
      tx.networkPassphrase !== job.network ||
      digest(envelope) !== job.envelopeDigest ||
      tx.hash().toString('hex') !== job.hash
    )
      throw Error('Changed envelope or network');
    for (;;) {
      const now = this.options.now();
      const original = new Transaction(envelope, job.network);
      const end = Number(original.timeBounds?.maxTime);
      if (end > 0 && now > end * 1000) {
        return this.update(key, job, { status: 'EXPIRED', lastError: 'Local expiry before send' });
      }
      job = this.update(key, job, {
        status: 'SUBMITTING',
        attempts: job.attempts + 1,
        firstSubmission: job.firstSubmission ?? now,
        lastAttempt: now,
      });
      let failure: string = 'AMBIGUOUS';
      let status: ReturnType<typeof receiptStatus>;
      try {
        status = receiptStatus(await this.client.submit(original), job.hash);
      } catch (error) {
        failure = classifyError(error);
      }
      if (status || failure === 'REJECTED' || failure === 'EXPIRED') {
        return this.update(key, job, {
          status: status ?? (failure === 'EXPIRED' ? 'EXPIRED' : 'FAILED'),
          lastError: status === 'CONFIRMED' ? null : status ? 'Ledger failure' : failure,
        });
      }
      // Only retry explicit throttling or a failure to establish a connection.
      if (['RATE_LIMIT', 'UNREACHABLE'].includes(failure) && job.attempts <= this.options.retries) {
        job = this.update(key, job, { lastError: failure });
        await this.delay(job.attempts);
        continue;
      }
      this.update(key, job, { status: 'PENDING_RECONCILIATION', lastError: failure });
      return this.reconcile(key);
    }
  }

  async reconcile(key: string): Promise<Job> {
    let job = this.read(key);
    if (!['SUBMITTING', 'UNKNOWN', 'PENDING_RECONCILIATION'].includes(job.status)) return job;
    for (let i = 1; i <= this.options.polls; i++) {
      let status: ReturnType<typeof receiptStatus>;
      let reason = 'Ambiguous lookup';
      try {
        status = receiptStatus(await this.client.lookup(job.hash), job.hash);
      } catch (error) {
        reason = classifyError(error);
      }
      job = this.update(key, job, {
        lastReconciliation: this.options.now(),
        status: status ?? (i === this.options.polls ? 'UNKNOWN' : 'PENDING_RECONCILIATION'),
        lastError: status === 'CONFIRMED' ? null : status ? 'Ledger failure' : reason,
      });
      if (status || job.status === 'UNKNOWN') return job;
      await this.delay(i);
    }
    return job;
  }
}
