import { BreachRecord, StageEvaluation } from './types';

export interface SlaNotification {
  kind: 'warning' | 'breach';
  workflowId: string;
  workflowType: string;
  stage: string;
  policyId: string;
  policyVersion: number;
  expectedMs: number;
  actualMs: number;
  severity?: string;
  at: string;
}

export interface Notifier {
  notify(payload: SlaNotification): Promise<void> | void;
}

export class ConsoleNotifier implements Notifier {
  constructor(private readonly log: (line: string) => void = console.log) {}
  notify(p: SlaNotification): void {
    this.log(
      `[sla:${p.kind}] ${p.workflowType}/${p.workflowId} ${p.stage} ${p.actualMs}/${p.expectedMs}ms policy=${p.policyId}@v${p.policyVersion}`,
    );
  }
}

/**
 * Fans notifications out to optional notifiers. Each (workflow, stage, kind,
 * policy version) is sent once. A failing notifier is isolated and counted; the
 * dispatcher never throws, so monitoring cannot interrupt transaction processing.
 */
export class NotificationDispatcher {
  private readonly sent = new Set<string>();
  failures = 0;
  constructor(private readonly notifiers: Notifier[] = []) {}

  async warn(e: StageEvaluation): Promise<boolean> {
    return this.send(
      'warning',
      e.workflowId,
      e.workflowType,
      e.stage,
      e.policyId,
      e.policyVersion,
      e.expectedMs,
      e.actualMs ?? 0,
      undefined,
      e.evaluatedAt,
    );
  }

  async breach(b: BreachRecord): Promise<boolean> {
    return this.send(
      'breach',
      b.workflowId,
      b.workflowType,
      b.stage,
      b.policyId,
      b.policyVersion,
      b.expectedMs,
      b.actualMs,
      b.severity,
      b.detectedAt,
    );
  }

  private async send(
    kind: 'warning' | 'breach',
    workflowId: string,
    workflowType: string,
    stage: string,
    policyId: string,
    policyVersion: number,
    expectedMs: number,
    actualMs: number,
    severity: string | undefined,
    at: number,
  ): Promise<boolean> {
    const key = `${workflowId}|${stage}|${kind}|${policyId}@${policyVersion}`;
    if (this.sent.has(key)) return false;
    this.sent.add(key);
    const payload: SlaNotification = {
      kind,
      workflowId,
      workflowType,
      stage,
      policyId,
      policyVersion,
      expectedMs,
      actualMs,
      ...(severity ? { severity } : {}),
      at: new Date(at).toISOString(),
    };
    for (const n of this.notifiers) {
      try {
        await n.notify(payload);
      } catch {
        this.failures++;
      }
    }
    return true;
  }
}
