export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitPolicy {
  failureThreshold: number;
  recoveryTimeoutMs: number;
  halfOpenLimit: number;
  successThreshold: number;
}

export class CircuitOpenError extends Error {
  constructor() {
    super('Dependency circuit is open or has no available recovery probe');
    this.name = 'CircuitOpenError';
  }
}

export function isDependencyFailure(error: unknown): boolean {
  if (typeof error === 'object' && error !== null && 'status' in error) {
    const status = error.status;
    if (typeof status === 'number') return status === 408 || status === 429 || status >= 500;
  }
  const message = error instanceof Error ? error.message : String(error);
  if (/(validation|invalid|unauthori[sz]ed|forbidden|bad[\s_-]*request)/i.test(message)) {
    return false;
  }
  return true;
}

/** In-memory, per-dependency breaker. Supply a classifier to ignore application errors. */
export class CircuitBreaker {
  private currentState: CircuitState = 'CLOSED';
  private failures = 0;
  private probes = 0;
  private probeSuccesses = 0;
  private openedAt = 0;

  constructor(
    private readonly policy: CircuitPolicy,
    private readonly now: () => number = Date.now,
    private readonly isDependencyFailure: (error: unknown) => boolean = isDependencyFailure,
  ) {
    if (
      policy.failureThreshold < 1 ||
      policy.recoveryTimeoutMs < 0 ||
      policy.halfOpenLimit < 1 ||
      policy.successThreshold < 1
    ) {
      throw new Error('Invalid circuit breaker policy');
    }
  }

  get state(): CircuitState {
    if (
      this.currentState === 'OPEN' &&
      this.now() - this.openedAt >= this.policy.recoveryTimeoutMs
    ) {
      this.currentState = 'HALF_OPEN';
      this.probeSuccesses = 0;
    }
    return this.currentState;
  }

  async execute<T>(operation: () => Promise<T>): Promise<T> {
    const state = this.state;
    if (state === 'OPEN') throw new CircuitOpenError();
    const isProbe = state === 'HALF_OPEN';
    if (isProbe && this.probes >= this.policy.halfOpenLimit) throw new CircuitOpenError();
    if (isProbe) this.probes += 1;
    try {
      const result = await operation();
      if (isProbe && this.currentState === 'HALF_OPEN') {
        this.probeSuccesses += 1;
        if (this.probeSuccesses >= this.policy.successThreshold) {
          this.currentState = 'CLOSED';
          this.failures = 0;
        }
      } else if (this.currentState === 'CLOSED') {
        this.failures = 0;
      }
      return result;
    } catch (error) {
      if (this.isDependencyFailure(error)) {
        if (this.currentState === 'HALF_OPEN') this.open();
        else if (
          this.currentState === 'CLOSED' &&
          ++this.failures >= this.policy.failureThreshold
        ) {
          this.open();
        }
      }
      throw error;
    } finally {
      if (isProbe) this.probes -= 1;
    }
  }

  status(): { state: CircuitState; consecutiveFailures: number; activeProbes: number } {
    return {
      state: this.state,
      consecutiveFailures: this.failures,
      activeProbes: this.probes,
    };
  }

  private open(): void {
    this.currentState = 'OPEN';
    this.openedAt = this.now();
    this.probeSuccesses = 0;
  }
}

export async function demonstrateCircuitBreaker(): Promise<void> {
  const breaker = new CircuitBreaker(
    {
      failureThreshold: 2,
      recoveryTimeoutMs: 1000,
      halfOpenLimit: 1,
      successThreshold: 1,
    },
  );
  for (let i = 0; i < 2; i += 1) {
    try {
      await breaker.execute(async () => {
        throw new Error('simulated dependency outage');
      });
    } catch {
      // Expected simulated outage.
    }
  }
  console.log('Circuit opened:', breaker.status().state);
}

if (require.main === module) {
  void demonstrateCircuitBreaker().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
