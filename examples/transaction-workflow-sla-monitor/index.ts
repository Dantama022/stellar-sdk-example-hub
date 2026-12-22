/**
 * SLA monitor. Evaluates, records and reports; it has no access to signing or
 * submission code. Run the demo: npx ts-node examples/transaction-workflow-sla-monitor/index.ts
 */
import { BreachDetector } from './breach-detector';
import { buildBreachReport, formatBreachReport } from './breach-reporter';
import { ConsoleNotifier, NotificationDispatcher, Notifier } from './notification-adapter';
import { EXAMPLE_POLICIES, PolicyRegistry } from './sla-policy';
import { evaluateWorkflow } from './sla-evaluator';
import { BreachRecord, MonitoredWorkflow, SlaPolicy, StageEvaluation } from './types';

export * from './types';
export * from './sla-policy';
export * from './policy-validator';
export * from './deadline-tracker';
export * from './sla-evaluator';
export * from './breach-detector';
export * from './breach-reporter';
export * from './historical-analytics';
export * from './notification-adapter';

export class SlaMonitor {
  private readonly pinned = new Map<string, { policyId: string; version: number }>();
  private readonly snapshots = new Map<string, StageEvaluation>();
  private readonly detector = new BreachDetector();
  private readonly dispatcher: NotificationDispatcher;

  constructor(
    private readonly registry: PolicyRegistry,
    notifiers: Notifier[] = [],
  ) {
    this.dispatcher = new NotificationDispatcher(notifiers);
  }

  /**
   * A workflow is pinned to the latest ACTIVE policy version the first time it
   * is evaluated and keeps it for its lifetime, so a policy update never
   * changes the rules of an in-flight workflow. New workflows get the new version.
   */
  private policyFor(wf: MonitoredWorkflow): SlaPolicy | undefined {
    const pin = this.pinned.get(wf.workflowId);
    if (pin) return this.registry.get(pin.policyId, pin.version);
    const latest = this.registry.latestActive(wf.workflowType);
    if (latest)
      this.pinned.set(wf.workflowId, { policyId: latest.policyId, version: latest.version });
    return latest;
  }

  async evaluate(
    wf: MonitoredWorkflow,
    nowMs: number = Date.now(),
  ): Promise<{ evaluations: StageEvaluation[]; newBreaches: BreachRecord[] }> {
    const policy = this.policyFor(wf);
    if (!policy) return { evaluations: [], newBreaches: [] };
    const evaluations = evaluateWorkflow(wf, policy, nowMs);
    for (const e of evaluations) {
      const key = `${e.workflowId}|${e.stage}`;
      const prev = this.snapshots.get(key);
      // A finished judgement is final: later policy edits or re-runs cannot rewrite it.
      if (!prev || !prev.completed) this.snapshots.set(key, Object.freeze({ ...e }));
    }
    const newBreaches = this.detector.detect(evaluations);
    // Notifications are best-effort and isolated; failures cannot propagate.
    for (const e of evaluations)
      if (e.outcome === 'approaching_deadline') await this.dispatcher.warn(e);
    for (const b of newBreaches) await this.dispatcher.breach(b);
    return { evaluations, newBreaches };
  }

  history(): StageEvaluation[] {
    return [...this.snapshots.values()].map((e) => ({ ...e }));
  }

  get notificationFailures(): number {
    return this.dispatcher.failures;
  }
}

function main(): void {
  const registry = new PolicyRegistry();
  EXAMPLE_POLICIES.forEach((p) => registry.register(p));
  const monitor = new SlaMonitor(registry, [new ConsoleNotifier()]);
  const now = Date.parse('2026-01-01T01:00:00Z');
  monitor
    .evaluate(
      {
        workflowId: 'wf-9',
        workflowType: 'payment',
        stages: [
          { stage: 'preparation', startedAt: now - 20_000, completedAt: now - 10_000 },
          { stage: 'confirmation', startedAt: now - 70_000 },
        ],
      },
      now,
    )
    .then((r) =>
      r.newBreaches.forEach((b) => console.log(formatBreachReport(buildBreachReport(b)))),
    );
}

if (require.main === module) main();
