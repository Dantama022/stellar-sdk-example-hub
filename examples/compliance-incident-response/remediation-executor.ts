import {
  IncidentValidationError,
  appendTimeline,
  sanitizeParameters,
} from './incident-model';
import { RemediationApprovalManager } from './remediation-approval';
import {
  Incident,
  RemediationActionPlan,
  RemediationExecutionResult,
} from './types';

export interface ExecutionContext {
  executionId: string;
  idempotencyKey: string;
  executedBy: string;
  now: string;
  sanitizedInputs: Record<string, string | number | boolean>;
}

export interface RemediationExecutor {
  executeAction(
    action: RemediationActionPlan,
    context: ExecutionContext,
  ): Promise<RemediationExecutionResult>;
}

export class MockRemediationExecutor implements RemediationExecutor {
  private readonly partialFailureActionIds = new Set<string>();
  private readonly failingActionIds = new Set<string>();

  simulatePartialFailure(actionId: string): void {
    this.partialFailureActionIds.add(actionId);
  }

  simulateFailure(actionId: string): void {
    this.failingActionIds.add(actionId);
  }

  clearSimulation(actionId: string): void {
    this.partialFailureActionIds.delete(actionId);
    this.failingActionIds.delete(actionId);
  }

  async executeAction(
    action: RemediationActionPlan,
    context: ExecutionContext,
  ): Promise<RemediationExecutionResult> {
    if (this.failingActionIds.has(action.actionId)) {
      return {
        executionId: context.executionId,
        actionId: action.actionId,
        idempotencyKey: context.idempotencyKey,
        status: 'failed',
        executedBy: context.executedBy,
        executedAt: context.now,
        inputsSanitized: context.sanitizedInputs,
        outputs: [],
        error: `Mock execution failed for action "${action.actionId}"`,
      };
    }

    if (this.partialFailureActionIds.has(action.actionId)) {
      const [first, ...rest] = action.affectedResources;
      return {
        executionId: context.executionId,
        actionId: action.actionId,
        idempotencyKey: context.idempotencyKey,
        status: 'partial_failure',
        executedBy: context.executedBy,
        executedAt: context.now,
        inputsSanitized: context.sanitizedInputs,
        outputs: first ? [`Applied ${action.type} to ${first}`] : [],
        failedTargets: rest.length > 0 ? rest : ['secondary-target'],
        error: 'Partial execution failure on remaining targets',
      };
    }

    return {
      executionId: context.executionId,
      actionId: action.actionId,
      idempotencyKey: context.idempotencyKey,
      status: 'succeeded',
      executedBy: context.executedBy,
      executedAt: context.now,
      inputsSanitized: context.sanitizedInputs,
      outputs: action.affectedResources.map(
        (res) => `[MOCK] Executed ${action.type} on resource "${res}"`,
      ),
    };
  }
}

export interface ExecuteRemediationOptions {
  idempotencyKey: string;
  executedBy: string;
  highImpactConfirmed?: boolean;
  now: string;
}

/**
 * Enforces approval policies, high-impact confirmation, idempotency, and
 * non-repetition of completed actions before invoking a RemediationExecutor.
 */
export class ControlledRemediationCoordinator {
  private execSeq = 0;

  constructor(
    private readonly approvalManager: RemediationApprovalManager,
    private readonly executor: RemediationExecutor,
  ) {}

  async execute(
    incident: Incident,
    actionId: string,
    options: ExecuteRemediationOptions,
  ): Promise<RemediationExecutionResult> {
    const action = incident.remediationPlan?.actions.find((a) => a.actionId === actionId);
    if (!action) {
      throw new IncidentValidationError(
        `Remediation action "${actionId}" not found in incident "${incident.incidentId}"`,
      );
    }

    // 1. Idempotency check: return existing result if same idempotencyKey was already executed
    const byIdemKey = incident.executions.find(
      (e) => e.actionId === actionId && e.idempotencyKey === options.idempotencyKey,
    );
    if (byIdemKey) {
      return byIdemKey;
    }

    // 2. Prevent repeated execution of already-succeeded actions
    const alreadySucceeded = incident.executions.find(
      (e) => e.actionId === actionId && e.status === 'succeeded',
    );
    if (alreadySucceeded) {
      throw new IncidentValidationError(
        `Remediation action "${actionId}" has already succeeded (${alreadySucceeded.executionId}); repeated execution blocked.`,
      );
    }

    // 3. Enforce approval policy
    const approvalStatus = this.approvalManager.evaluateApprovalStatus(
      incident,
      actionId,
      options.now,
    );
    if (!approvalStatus.authorized) {
      appendTimeline(
        incident,
        options.executedBy,
        'remediation_execution_rejected',
        `Rejected execution of ${actionId}: ${approvalStatus.reason}`,
        options.now,
        incident.status,
        incident.status,
      );
      throw new IncidentValidationError(
        `Unauthorized remediation execution for "${actionId}": ${approvalStatus.reason}`,
      );
    }

    // 4. Enforce explicit confirmation for high-impact operations
    if (action.highImpact && !options.highImpactConfirmed) {
      throw new IncidentValidationError(
        `High-impact remediation action "${actionId}" requires explicit highImpactConfirmed=true`,
      );
    }

    this.execSeq += 1;
    const executionId = `exec-${String(this.execSeq).padStart(4, '0')}`;
    const sanitizedInputs = sanitizeParameters(action.parameters);

    const prevStatus = incident.status;
    incident.status = 'remediating';

    const result = await this.executor.executeAction(action, {
      executionId,
      idempotencyKey: options.idempotencyKey,
      executedBy: options.executedBy,
      now: options.now,
      sanitizedInputs,
    });

    incident.executions.push(result);
    appendTimeline(
      incident,
      options.executedBy,
      'remediation_executed',
      `Executed ${actionId} (${executionId}): status=${result.status}`,
      options.now,
      prevStatus,
      'remediating',
    );

    return result;
  }
}
