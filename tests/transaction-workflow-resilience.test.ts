import {
  RequestScheduler,
  TokenBucket,
  ThroughputPolicy,
  retryAfterMilliseconds,
} from '../examples/transaction-workflow-rate-limiter';
import {
  CircuitBreaker,
  CircuitOpenError,
  isDependencyFailure,
} from '../examples/transaction-workflow-circuit-breaker';
import {
  createCheckpoint,
  restoreCheckpoint,
  validateCheckpoint,
} from '../examples/transaction-workflow-checkpointing';
import {
  CompensationExecutor,
  planCompensations,
} from '../examples/transaction-workflow-compensation';

const policy: ThroughputPolicy = {
  requestsPerSecond: 5,
  burstCapacity: 2,
  maxConcurrent: 1,
  queueCapacity: 1,
  minimumRequestsPerSecond: 1,
  maximumRequestsPerSecond: 5,
};

test('token bucket allows configured burst and refills over time', () => {
  let time = 0;
  const bucket = new TokenBucket(2, 1, () => time);
  expect(bucket.tryTake()).toBe(true);
  expect(bucket.tryTake()).toBe(true);
  expect(bucket.tryTake()).toBe(false);
  time = 1000;
  expect(bucket.tryTake()).toBe(true);
});

test('Retry-After values are parsed and capped by the scheduler', () => {
  expect(retryAfterMilliseconds('2', 0)).toBe(2000);
  expect(retryAfterMilliseconds('invalid', 0)).toBeUndefined();
  expect(isDependencyFailure({ status: 401 })).toBe(false);
  expect(isDependencyFailure({ status: 429 })).toBe(true);
});

test('scheduler bounds queued requests separately from active work', async () => {
  const scheduler = new RequestScheduler(policy);
  let release!: (value: number) => void;
  const active = scheduler.run(() => new Promise<number>((resolve) => (release = resolve)));
  const queued = scheduler.run(async () => 2);
  await expect(scheduler.run(async () => 3)).rejects.toThrow(/capacity exceeded/);
  expect(scheduler.status()).toMatchObject({ active: 1, queued: 1, rejected: 1 });
  release(1);
  await expect(active).resolves.toBe(1);
  await expect(queued).resolves.toBe(2);
});

test('circuit opens on failures, admits a recovery probe, then closes', async () => {
  let time = 0;
  const breaker = new CircuitBreaker(
    { failureThreshold: 1, recoveryTimeoutMs: 10, halfOpenLimit: 1, successThreshold: 1 },
    () => time,
  );
  await expect(
    breaker.execute(async () => {
      throw new Error('down');
    }),
  ).rejects.toThrow('down');
  await expect(breaker.execute(async () => 'blocked')).rejects.toBeInstanceOf(CircuitOpenError);
  time = 10;
  await expect(breaker.execute(async () => 'healthy')).resolves.toBe('healthy');
  expect(breaker.status().state).toBe('CLOSED');
});

test('checkpoint integrity and transaction reconciliation preserve uncertainty', async () => {
  const checkpoint = createCheckpoint({
    workflowId: 'w1',
    createdAt: new Date(0).toISOString(),
    actions: [
      { id: 'confirmed', status: 'completed', transactionHash: 'hash-1' },
      { id: 'unknown', status: 'completed', transactionHash: 'hash-2' },
      { id: 'not-found', status: 'completed', transactionHash: 'hash-3' },
    ],
  });
  const result = await restoreCheckpoint(checkpoint, async (hash) =>
    hash === 'hash-1' ? 'confirmed' : hash === 'hash-2' ? 'uncertain' : 'not_found',
  );
  expect(result).toMatchObject({
    completed: ['confirmed'],
    review: ['unknown', 'not-found'],
    dryRun: true,
  });
  checkpoint.actions[0].id = 'modified';
  expect(() => validateCheckpoint(checkpoint)).toThrow(/integrity mismatch/);
});

test('only confirmed successes are planned and ambiguous compensation cannot replay', async () => {
  const plan = planCompensations([
    { id: 'first', dependsOn: [], outcome: 'confirmed_success', compensationActionId: 'undo-first' },
    { id: 'second', dependsOn: ['first'], outcome: 'confirmed_success', compensationActionId: 'undo-second' },
    { id: 'unknown', dependsOn: [], outcome: 'uncertain', compensationActionId: 'review' },
  ]);
  expect(plan.map((item) => item.originalActionId)).toEqual(['second', 'first']);
  const executor = new CompensationExecutor();
  await expect(
    executor.execute(plan[0], async () => {}, { authorized: false, dryRun: false }),
  ).rejects.toThrow(/authorization/);
  await expect(
    executor.execute(
      plan[0],
      async () => {
        throw new Error('ambiguous submission');
      },
      { authorized: true, dryRun: false },
    ),
  ).rejects.toThrow('ambiguous submission');
  expect(executor.status(plan[0])).toBe('REQUIRES_REVIEW');
  await expect(
    executor.execute(plan[0], async () => {}, { authorized: true, dryRun: false }),
  ).rejects.toThrow(/REQUIRES_REVIEW/);
});
