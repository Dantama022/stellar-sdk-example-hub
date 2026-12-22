export interface ThroughputPolicy {
  requestsPerSecond: number;
  burstCapacity: number;
  maxConcurrent: number;
  queueCapacity: number;
  minimumDelayMs?: number;
  minimumRequestsPerSecond: number;
  maximumRequestsPerSecond: number;
}

export class TokenBucket {
  private tokens: number;
  private updatedAt: number;

  constructor(
    private readonly capacity: number,
    private refillPerSecond: number,
    private readonly now: () => number = Date.now,
  ) {
    if (
      !Number.isFinite(capacity) ||
      !Number.isFinite(refillPerSecond) ||
      capacity <= 0 ||
      refillPerSecond <= 0
    ) {
      throw new Error('Bucket limits must be positive finite values');
    }
    this.tokens = capacity;
    this.updatedAt = now();
  }

  setRefillRate(rate: number): void {
    if (!Number.isFinite(rate) || rate <= 0) throw new Error('Refill rate must be positive');
    this.refill();
    this.refillPerSecond = rate;
  }

  tryTake(cost = 1): boolean {
    if (!Number.isFinite(cost) || cost <= 0 || cost > this.capacity) {
      throw new Error('Invalid token cost');
    }
    this.refill();
    if (this.tokens < cost) return false;
    this.tokens -= cost;
    return true;
  }

  waitMilliseconds(cost = 1): number {
    this.refill();
    return Math.max(0, Math.ceil(((cost - this.tokens) / this.refillPerSecond) * 1000));
  }

  private refill(): void {
    const current = this.now();
    this.tokens = Math.min(
      this.capacity,
      this.tokens + (Math.max(0, current - this.updatedAt) / 1000) * this.refillPerSecond,
    );
    this.updatedAt = current;
  }
}

export class AdaptiveThroughput {
  private successes = 0;
  private rate: number;

  constructor(
    private readonly policy: ThroughputPolicy,
    private readonly recoverySuccesses = 5,
    private readonly recoveryStep = 1,
    private readonly decreaseFactor = 0.5,
  ) {
    if (
      recoverySuccesses < 1 ||
      !Number.isFinite(recoveryStep) ||
      recoveryStep <= 0 ||
      decreaseFactor <= 0 ||
      decreaseFactor >= 1 ||
      policy.minimumRequestsPerSecond <= 0 ||
      policy.minimumRequestsPerSecond > policy.maximumRequestsPerSecond ||
      policy.requestsPerSecond < policy.minimumRequestsPerSecond ||
      policy.requestsPerSecond > policy.maximumRequestsPerSecond
    ) {
      throw new Error('Invalid adaptive throughput policy');
    }
    this.rate = policy.requestsPerSecond;
  }

  currentRate(): number {
    return this.rate;
  }

  throttled(): number {
    this.successes = 0;
    this.rate = Math.max(this.policy.minimumRequestsPerSecond, this.rate * this.decreaseFactor);
    return this.rate;
  }

  succeeded(): number {
    this.successes += 1;
    if (this.successes >= this.recoverySuccesses) {
      this.successes = 0;
      this.rate = Math.min(this.policy.maximumRequestsPerSecond, this.rate + this.recoveryStep);
    }
    return this.rate;
  }
}

interface Queued {
  run: () => Promise<void>;
  reject: (error: unknown) => void;
}

export function retryAfterMilliseconds(value: unknown, now = Date.now()): number | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const text = String(value).trim();
  if (!text) return undefined;
  const seconds = Number(text);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(text);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

/** One scheduler per dependency/operation class. Workflow requests remain FIFO. */
export class RequestScheduler {
  private readonly bucket: TokenBucket;
  private readonly adaptive: AdaptiveThroughput;
  private readonly queue: Queued[] = [];
  private active = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private completed = 0;
  private rejected = 0;
  private throttledCount = 0;
  private totalResponseTimeMs = 0;
  private cooldownUntil = 0;
  private nextStartAt = 0;

  constructor(
    private readonly policy: ThroughputPolicy,
    private readonly now: () => number = Date.now,
  ) {
    if (
      policy.maxConcurrent < 1 ||
      !Number.isInteger(policy.maxConcurrent) ||
      policy.queueCapacity < 1 ||
      !Number.isInteger(policy.queueCapacity) ||
      policy.burstCapacity < 1 ||
      policy.requestsPerSecond <= 0 ||
      (policy.minimumDelayMs !== undefined && policy.minimumDelayMs < 0)
    ) {
      throw new Error('Throughput limits must be positive');
    }
    this.adaptive = new AdaptiveThroughput(policy);
    this.bucket = new TokenBucket(policy.burstCapacity, policy.requestsPerSecond, now);
  }

  run<T>(operation: () => Promise<T>): Promise<T> {
    if (this.queue.length >= this.policy.queueCapacity) {
      this.rejected += 1;
      return Promise.reject(new Error('Request queue capacity exceeded'));
    }
    return new Promise<T>((resolve, reject) => {
      this.queue.push({
        run: async () => {
          resolve(await operation());
        },
        reject,
      });
      this.pump();
    });
  }

  status(): {
    queued: number;
    active: number;
    completed: number;
    rejected: number;
    throttled: number;
    effectiveRequestsPerSecond: number;
    averageResponseTimeMs: number;
  } {
    return {
      queued: this.queue.length,
      active: this.active,
      completed: this.completed,
      rejected: this.rejected,
      throttled: this.throttledCount,
      effectiveRequestsPerSecond: this.adaptive.currentRate(),
      averageResponseTimeMs:
        this.completed === 0 ? 0 : this.totalResponseTimeMs / this.completed,
    };
  }

  private pump(): void {
    while (!this.timer && this.active < this.policy.maxConcurrent && this.queue.length > 0) {
      if (this.now() < this.cooldownUntil) {
        this.timer = setTimeout(() => {
          this.timer = undefined;
          this.pump();
        }, this.cooldownUntil - this.now());
        break;
      }
      if (this.now() < this.nextStartAt) {
        this.timer = setTimeout(() => {
          this.timer = undefined;
          this.pump();
        }, this.nextStartAt - this.now());
        break;
      }
      if (!this.bucket.tryTake()) {
        this.timer = setTimeout(() => {
          this.timer = undefined;
          this.pump();
        }, this.bucket.waitMilliseconds());
        break;
      }
      const next = this.queue.shift();
      if (!next) break;
      this.active += 1;
      const startedAt = this.now();
      this.nextStartAt = startedAt + (this.policy.minimumDelayMs ?? 0);
      void next
        .run()
        .then(() => {
          this.completed += 1;
          this.totalResponseTimeMs += Math.max(0, this.now() - startedAt);
          this.adaptive.succeeded();
          this.bucket.setRefillRate(this.adaptive.currentRate());
        })
        .catch((error: unknown) => {
          if (
            typeof error === 'object' &&
            error !== null &&
            'status' in error &&
            error.status === 429
          ) {
            this.throttledCount += 1;
            this.bucket.setRefillRate(this.adaptive.throttled());
            const retryAfter = 'retryAfter' in error
              ? retryAfterMilliseconds(error.retryAfter, this.now())
              : undefined;
            this.cooldownUntil = Math.max(
              this.cooldownUntil,
              this.now() + Math.min(30_000, retryAfter ?? 1000),
            );
          }
          next.reject(error);
        })
        .finally(() => {
          this.active -= 1;
          this.pump();
        });
    }
  }
}

export async function demonstrateRateLimiting(): Promise<void> {
  const policy: ThroughputPolicy = {
    requestsPerSecond: 10,
    burstCapacity: 2,
    maxConcurrent: 2,
    queueCapacity: 8,
    minimumRequestsPerSecond: 1,
    maximumRequestsPerSecond: 10,
  };
  const scheduler = new RequestScheduler(policy);
  await Promise.all(
    Array.from({ length: 5 }, (_, index) =>
      scheduler.run(async () => `mock request ${index + 1}`),
    ),
  );
  console.log(scheduler.status());
}

if (require.main === module) {
  void demonstrateRateLimiting().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
