import { ApprovalManager } from './approval-manager';
import { DeploymentAuditLog, DeploymentAuditFilter } from './deployment-audit';
import { DeploymentValidator } from './deployment-validator';
import {
  AtomicPolicyConfigurationStore,
  ConfigurationActivationError,
  EnvironmentConfigurationRegistry,
} from './environment-config';
import { PolicyRegistry } from './policy-registry';
import { RollbackManager } from './rollback-manager';
import {
  ActivePolicyConfiguration,
  ApprovalRequest,
  ApprovalState,
  DeploymentAuditEvent,
  DeploymentEnvironment,
  DeploymentRecord,
  DeploymentRequest,
  DeploymentValidationReport,
  PolicyApprovalDecision,
  RollbackPlan,
  RollbackRequest,
  RollbackResult,
} from './types';

export class DeploymentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeploymentError';
  }
}

export class UnknownDeploymentError extends DeploymentError {
  constructor(deploymentId: string) {
    super(`Deployment "${deploymentId}" was not found.`);
    this.name = 'UnknownDeploymentError';
  }
}

export class UnauthorizedDeploymentError extends DeploymentError {
  constructor(actor: string, environment: string) {
    super(`Actor "${actor}" is not authorized to deploy policies in ${environment}.`);
    this.name = 'UnauthorizedDeploymentError';
  }
}

export class ConcurrentDeploymentError extends DeploymentError {
  constructor(policyId: string, environment: string) {
    super(
      `Another deployment is already in progress for policy "${policyId}" in ${environment}.`,
    );
    this.name = 'ConcurrentDeploymentError';
  }
}

export class IdempotencyConflictError extends DeploymentError {
  constructor(key: string) {
    super(`Idempotency key "${key}" was already used for a different request.`);
    this.name = 'IdempotencyConflictError';
  }
}

export class StaleDeploymentError extends DeploymentError {
  constructor(expectedPrevious: string | null, actualActive: string | null) {
    super(
      `Deployment is stale: expected active version "${String(expectedPrevious)}", but "${String(actualActive)}" is active.`,
    );
    this.name = 'StaleDeploymentError';
  }
}

export class InvalidDeploymentTransitionError extends DeploymentError {
  constructor(deploymentId: string, status: string, action: string) {
    super(`Cannot ${action} deployment "${deploymentId}" while status is ${status}.`);
    this.name = 'InvalidDeploymentTransitionError';
  }
}

export class ApprovalRequiredError extends DeploymentError {
  constructor(deploymentId: string) {
    super(`Deployment "${deploymentId}" has not satisfied required approvals.`);
    this.name = 'ApprovalRequiredError';
  }
}

export class PolicyAlreadyActiveError extends DeploymentError {
  constructor(policyId: string, version: string, environment: string) {
    super(`Policy "${policyId}" version "${version}" is already active in ${environment}.`);
    this.name = 'PolicyAlreadyActiveError';
  }
}

export interface PolicyDeploymentManagerOptions {
  registry: PolicyRegistry;
  environments: EnvironmentConfigurationRegistry;
  validator: DeploymentValidator;
  approvals: ApprovalManager;
  store: AtomicPolicyConfigurationStore;
  audit: DeploymentAuditLog;
  clock?: () => string;
}

export interface ActivateDeploymentOptions {
  simulateFailure?: boolean;
}

function cloneRecord(record: DeploymentRecord): DeploymentRecord {
  return JSON.parse(JSON.stringify(record)) as DeploymentRecord;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

function requestSignature(request: DeploymentRequest): string {
  return JSON.stringify({
    policyId: request.policyId,
    version: request.version,
    environment: request.environment,
    actor: request.actor,
    expectedActiveVersion: request.expectedActiveVersion ?? null,
  });
}

function rollbackSignature(request: RollbackRequest): string {
  return JSON.stringify({
    policyId: request.policyId,
    environment: request.environment,
    targetVersion: request.targetVersion,
    actor: request.actor,
    reason: request.reason,
    confirmed: request.confirmed ?? false,
    expectedActiveVersion: request.expectedActiveVersion ?? null,
  });
}

export class PolicyDeploymentManager {
  private readonly registry: PolicyRegistry;
  private readonly environments: EnvironmentConfigurationRegistry;
  private readonly validator: DeploymentValidator;
  private readonly approvals: ApprovalManager;
  private readonly store: AtomicPolicyConfigurationStore;
  private readonly audit: DeploymentAuditLog;
  private readonly rollbackManager: RollbackManager;
  private readonly clock: () => string;

  private readonly records = new Map<string, DeploymentRecord>();
  private readonly historyOrder: string[] = [];
  private readonly inFlight = new Map<string, string>();
  private readonly idempotency = new Map<string, { signature: string; deploymentId: string }>();
  private readonly rollbackIdempotency = new Map<
    string,
    { signature: string; deploymentId: string }
  >();
  private sequence = 0;

  constructor(options: PolicyDeploymentManagerOptions) {
    this.registry = options.registry;
    this.environments = options.environments;
    this.validator = options.validator;
    this.approvals = options.approvals;
    this.store = options.store;
    this.audit = options.audit;
    this.clock = options.clock ?? (() => new Date().toISOString());
    this.rollbackManager = new RollbackManager(
      options.registry,
      options.environments,
      options.validator,
    );
  }

  private flightKey(policyId: string, environment: DeploymentEnvironment): string {
    return `${environment}:${policyId}`;
  }

  private nextDeploymentId(prefix: string): string {
    this.sequence += 1;
    return `${prefix}-${String(this.sequence).padStart(4, '0')}`;
  }

  private getInternalRecord(deploymentId: string): DeploymentRecord {
    const record = this.records.get(deploymentId);
    if (!record) {
      throw new UnknownDeploymentError(deploymentId);
    }
    return record;
  }

  private storeRecord(record: DeploymentRecord): DeploymentRecord {
    const frozen = deepFreeze(cloneRecord(record));
    this.records.set(record.deploymentId, frozen);
    if (!this.historyOrder.includes(record.deploymentId)) {
      this.historyOrder.push(record.deploymentId);
    }
    return cloneRecord(frozen);
  }

  private updateRecord(
    deploymentId: string,
    patch: Partial<DeploymentRecord>,
    timestamp: string,
  ): DeploymentRecord {
    const existing = this.getInternalRecord(deploymentId);
    const next: DeploymentRecord = {
      ...cloneRecord(existing),
      ...patch,
      updatedAt: timestamp,
    };
    return this.storeRecord(next);
  }

  private releaseInFlight(policyId: string, environment: DeploymentEnvironment, deploymentId: string): void {
    const key = this.flightKey(policyId, environment);
    if (this.inFlight.get(key) === deploymentId) {
      this.inFlight.delete(key);
    }
  }

  requestDeployment(request: DeploymentRequest): DeploymentRecord {
    if (!request || typeof request.policyId !== 'string' || !request.policyId.trim()) {
      throw new DeploymentError('policyId is required.');
    }
    if (typeof request.version !== 'string' || !request.version.trim()) {
      throw new DeploymentError('version is required.');
    }
    if (typeof request.actor !== 'string' || !request.actor.trim()) {
      throw new DeploymentError('actor is required.');
    }

    const configuration = this.environments.getConfiguration(request.environment);
    if (!configuration.authorizedDeployers.includes(request.actor)) {
      throw new UnauthorizedDeploymentError(request.actor, request.environment);
    }

    if (request.idempotencyKey) {
      const existing = this.idempotency.get(request.idempotencyKey);
      if (existing) {
        if (existing.signature !== requestSignature(request)) {
          throw new IdempotencyConflictError(request.idempotencyKey);
        }
        return this.getDeployment(existing.deploymentId);
      }
    }

    const key = this.flightKey(request.policyId, request.environment);
    if (this.inFlight.has(key)) {
      throw new ConcurrentDeploymentError(request.policyId, request.environment);
    }

    this.registry.getPolicy(request.policyId, request.version);
    const currentActive = this.store.getActive(request.environment, request.policyId);
    const currentVersion = currentActive?.version ?? null;
    if (
      request.expectedActiveVersion !== undefined &&
      request.expectedActiveVersion !== currentVersion
    ) {
      throw new StaleDeploymentError(request.expectedActiveVersion, currentVersion);
    }
    if (currentVersion === request.version) {
      throw new PolicyAlreadyActiveError(request.policyId, request.version, request.environment);
    }

    const now = this.clock();
    const deploymentId = this.nextDeploymentId('deployment');
    const record: DeploymentRecord = {
      deploymentId,
      policyId: request.policyId,
      targetVersion: request.version,
      environment: request.environment,
      status: 'DRAFT',
      requestedBy: request.actor,
      requestedAt: now,
      previousActiveVersion: currentVersion,
      approvals: [],
      isRollback: false,
      updatedAt: now,
    };
    this.storeRecord(record);
    this.inFlight.set(key, deploymentId);
    if (request.idempotencyKey) {
      this.idempotency.set(request.idempotencyKey, {
        signature: requestSignature(request),
        deploymentId,
      });
    }

    this.audit.record({
      type: 'DEPLOYMENT_REQUESTED',
      policyId: request.policyId,
      policyVersion: request.version,
      environment: request.environment,
      deploymentId,
      actor: request.actor,
      details: {
        previousActiveVersion: currentVersion,
        targetVersion: request.version,
      },
      timestamp: now,
    });

    return this.getDeployment(deploymentId);
  }

  validateDeployment(deploymentId: string): DeploymentRecord {
    const record = this.getInternalRecord(deploymentId);
    if (record.status !== 'DRAFT') {
      throw new InvalidDeploymentTransitionError(deploymentId, record.status, 'validate');
    }

    const startedAt = this.clock();
    this.updateRecord(deploymentId, { status: 'VALIDATING' }, startedAt);
    this.audit.record({
      type: 'VALIDATION_STARTED',
      policyId: record.policyId,
      policyVersion: record.targetVersion,
      environment: record.environment,
      deploymentId,
      actor: record.requestedBy,
      timestamp: startedAt,
    });

    const validationReport: DeploymentValidationReport = this.validator.validate(
      record.policyId,
      record.targetVersion,
      record.environment,
    );
    const completedAt = this.clock();

    if (!validationReport.valid) {
      const failureReason = `Validation failed: ${validationReport.errors.join('; ')}`;
      const updated = this.updateRecord(
        deploymentId,
        {
          status: 'FAILED',
          validationReport,
          failedAt: completedAt,
          failureReason,
        },
        completedAt,
      );
      this.releaseInFlight(record.policyId, record.environment, deploymentId);
      this.audit.record({
        type: 'VALIDATION_COMPLETED',
        policyId: record.policyId,
        policyVersion: record.targetVersion,
        environment: record.environment,
        deploymentId,
        actor: record.requestedBy,
        details: {
          valid: false,
          errors: validationReport.errors,
        },
        timestamp: completedAt,
      });
      this.audit.record({
        type: 'DEPLOYMENT_FAILED',
        policyId: record.policyId,
        policyVersion: record.targetVersion,
        environment: record.environment,
        deploymentId,
        actor: record.requestedBy,
        details: { stage: 'validation', failureReason },
        timestamp: completedAt,
      });
      return updated;
    }

    const updated = this.updateRecord(
      deploymentId,
      { status: 'READY', validationReport },
      completedAt,
    );
    this.audit.record({
      type: 'VALIDATION_COMPLETED',
      policyId: record.policyId,
      policyVersion: record.targetVersion,
      environment: record.environment,
      deploymentId,
      actor: record.requestedBy,
      details: {
        valid: true,
        checkCount: validationReport.checks.length,
      },
      timestamp: completedAt,
    });
    return updated;
  }

  approveDeployment(deploymentId: string, approval: ApprovalRequest): DeploymentRecord {
    const record = this.getInternalRecord(deploymentId);
    if (record.status !== 'READY') {
      throw new InvalidDeploymentTransitionError(deploymentId, record.status, 'approve');
    }
    const registeredPolicy = this.registry.getPolicy(record.policyId, record.targetVersion);
    const timestamp = this.clock();
    const state = this.approvals.recordDecision({
      deploymentId,
      policyId: record.policyId,
      policyVersion: record.targetVersion,
      environment: record.environment,
      policyAuthor: registeredPolicy.author,
      approverId: approval.approverId,
      decision: approval.decision,
      ...(approval.reason ? { reason: approval.reason } : {}),
      timestamp,
    });

    const approvalsSnapshot: PolicyApprovalDecision[] = state.decisions.map((decision) => ({
      ...decision,
    }));

    this.audit.record({
      type: 'APPROVAL_RECORDED',
      policyId: record.policyId,
      policyVersion: record.targetVersion,
      environment: record.environment,
      deploymentId,
      actor: approval.approverId,
      details: {
        decision: approval.decision,
        ...(approval.reason ? { reason: approval.reason } : {}),
        approvalStatus: state.status,
        approvedCount: state.decisions.filter((entry) => entry.decision === 'approved').length,
      },
      timestamp,
    });

    if (state.status === 'rejected') {
      const failureReason = `Rejected by ${approval.approverId}: ${String(approval.reason ?? '')}`;
      const updated = this.updateRecord(
        deploymentId,
        {
          approvals: approvalsSnapshot,
          status: 'FAILED',
          failedAt: timestamp,
          failureReason,
        },
        timestamp,
      );
      this.releaseInFlight(record.policyId, record.environment, deploymentId);
      this.audit.record({
        type: 'DEPLOYMENT_FAILED',
        policyId: record.policyId,
        policyVersion: record.targetVersion,
        environment: record.environment,
        deploymentId,
        actor: approval.approverId,
        details: { stage: 'approval', failureReason },
        timestamp,
      });
      return updated;
    }

    if (state.status === 'approved') {
      return this.updateRecord(
        deploymentId,
        {
          approvals: approvalsSnapshot,
          status: 'APPROVED',
          approvedAt: state.approvedAt,
        },
        timestamp,
      );
    }

    return this.updateRecord(deploymentId, { approvals: approvalsSnapshot }, timestamp);
  }

  activateDeployment(
    deploymentId: string,
    options: ActivateDeploymentOptions = {},
  ): DeploymentRecord {
    const record = this.getInternalRecord(deploymentId);
    if (record.status === 'ACTIVE') {
      return this.getDeployment(deploymentId);
    }
    if (record.status !== 'READY' && record.status !== 'APPROVED') {
      throw new InvalidDeploymentTransitionError(deploymentId, record.status, 'activate');
    }

    const configuration = this.environments.getConfiguration(record.environment);
    if (
      configuration.approval.required &&
      (record.status !== 'APPROVED' ||
        !this.approvals.isSatisfied(deploymentId, record.environment))
    ) {
      throw new ApprovalRequiredError(deploymentId);
    }

    const currentActive = this.store.getActive(record.environment, record.policyId);
    const currentVersion = currentActive?.version ?? null;
    if (currentVersion !== record.previousActiveVersion) {
      const now = this.clock();
      this.updateRecord(
        deploymentId,
        {
          status: 'FAILED',
          failedAt: now,
          failureReason: `Stale deployment: active version is "${String(currentVersion)}", expected "${String(record.previousActiveVersion)}".`,
        },
        now,
      );
      this.releaseInFlight(record.policyId, record.environment, deploymentId);
      this.audit.record({
        type: 'DEPLOYMENT_FAILED',
        policyId: record.policyId,
        policyVersion: record.targetVersion,
        environment: record.environment,
        deploymentId,
        actor: record.requestedBy,
        details: {
          stage: 'pre-activation',
          stale: true,
          expectedPreviousVersion: record.previousActiveVersion,
          actualActiveVersion: currentVersion,
        },
        timestamp: now,
      });
      throw new StaleDeploymentError(record.previousActiveVersion, currentVersion);
    }

    const registeredPolicy = this.registry.getPolicy(record.policyId, record.targetVersion);
    const startedAt = this.clock();
    this.updateRecord(deploymentId, { status: 'DEPLOYING' }, startedAt);
    this.audit.record({
      type: 'DEPLOYMENT_STARTED',
      policyId: record.policyId,
      policyVersion: record.targetVersion,
      environment: record.environment,
      deploymentId,
      actor: record.requestedBy,
      timestamp: startedAt,
    });

    const activatedAt = this.clock();
    const nextConfiguration: ActivePolicyConfiguration = {
      environment: record.environment,
      policyId: record.policyId,
      version: record.targetVersion,
      fingerprint: registeredPolicy.fingerprint,
      deploymentId,
      activatedAt,
      previousVersion: record.previousActiveVersion,
    };

    try {
      const committed = this.store.activate(nextConfiguration, {
        simulateFailure: options.simulateFailure,
      });
      if (
        !this.store.verifyActive(
          record.environment,
          record.policyId,
          record.targetVersion,
          deploymentId,
        )
      ) {
        throw new ConfigurationActivationError(
          'Active configuration verification failed after activation commit.',
        );
      }

      const updated = this.updateRecord(
        deploymentId,
        {
          status: 'ACTIVE',
          deployedAt: committed.activatedAt,
          activatedAt: committed.activatedAt,
        },
        committed.activatedAt,
      );
      this.releaseInFlight(record.policyId, record.environment, deploymentId);
      this.audit.record({
        type: 'DEPLOYMENT_ACTIVATED',
        policyId: record.policyId,
        policyVersion: record.targetVersion,
        environment: record.environment,
        deploymentId,
        actor: record.requestedBy,
        details: {
          activeVersion: record.targetVersion,
          previousActiveVersion: record.previousActiveVersion,
          fingerprint: registeredPolicy.fingerprint,
        },
        timestamp: committed.activatedAt,
      });
      return updated;
    } catch (error) {
      this.store.restore(currentActive, record.environment, record.policyId);
      const failedAt = this.clock();
      const message = error instanceof Error ? error.message : String(error);
      const failureReason = `Activation failed: ${message}`;
      const updated = this.updateRecord(
        deploymentId,
        { status: 'FAILED', failedAt, failureReason },
        failedAt,
      );
      this.releaseInFlight(record.policyId, record.environment, deploymentId);
      this.audit.record({
        type: 'DEPLOYMENT_FAILED',
        policyId: record.policyId,
        policyVersion: record.targetVersion,
        environment: record.environment,
        deploymentId,
        actor: record.requestedBy,
        details: {
          stage: 'activation',
          failureReason,
          preservedActiveVersion: currentVersion,
        },
        timestamp: failedAt,
      });
      return updated;
    }
  }

  rollback(request: RollbackRequest): RollbackResult {
    if (request.idempotencyKey) {
      const existing = this.rollbackIdempotency.get(request.idempotencyKey);
      if (existing) {
        if (existing.signature !== rollbackSignature(request)) {
          throw new IdempotencyConflictError(request.idempotencyKey);
        }
        return this.buildRollbackResult(existing.deploymentId);
      }
    }

    const key = this.flightKey(request.policyId, request.environment);
    if (this.inFlight.has(key)) {
      throw new ConcurrentDeploymentError(request.policyId, request.environment);
    }

    const currentActive = this.store.getActive(request.environment, request.policyId);
    let plan: RollbackPlan;
    try {
      plan = this.rollbackManager.prepareRollback({
        ...request,
        currentActive,
        history: this.getDeploymentHistory(),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.audit.record({
        type: 'ROLLBACK_FAILED',
        policyId: request.policyId,
        policyVersion: request.targetVersion,
        environment: request.environment,
        actor: request.actor,
        details: {
          stage: 'preparation',
          errorName: error instanceof Error ? error.name : 'Error',
          message,
        },
      });
      throw error;
    }

    const previousActive: ActivePolicyConfiguration = currentActive as ActivePolicyConfiguration;
    const now = this.clock();
    const rollbackId = this.nextDeploymentId('rollback');
    const initialRecord: DeploymentRecord = {
      deploymentId: rollbackId,
      policyId: plan.policyId,
      targetVersion: plan.targetVersion,
      environment: plan.environment,
      status: 'DEPLOYING',
      requestedBy: request.actor,
      requestedAt: now,
      previousActiveVersion: plan.previousActiveVersion,
      validationReport: plan.validationReport,
      approvals: [],
      rollbackReason: request.reason,
      ...(plan.previousDeploymentId ? { replacedDeploymentId: plan.previousDeploymentId } : {}),
      isRollback: true,
      updatedAt: now,
    };
    this.storeRecord(initialRecord);
    this.inFlight.set(key, rollbackId);
    if (request.idempotencyKey) {
      this.rollbackIdempotency.set(request.idempotencyKey, {
        signature: rollbackSignature(request),
        deploymentId: rollbackId,
      });
    }
    this.audit.record({
      type: 'ROLLBACK_REQUESTED',
      policyId: plan.policyId,
      policyVersion: plan.targetVersion,
      environment: plan.environment,
      deploymentId: rollbackId,
      actor: request.actor,
      details: {
        targetVersion: plan.targetVersion,
        previousActiveVersion: plan.previousActiveVersion,
        previousDeploymentId: plan.previousDeploymentId,
        reason: request.reason,
        confirmed: request.confirmed === true,
      },
      timestamp: now,
    });

    const activatedAt = this.clock();
    const restoredConfiguration: ActivePolicyConfiguration = {
      environment: plan.environment,
      policyId: plan.policyId,
      version: plan.targetVersion,
      fingerprint: plan.targetPolicy.fingerprint,
      deploymentId: rollbackId,
      activatedAt,
      previousVersion: plan.previousActiveVersion,
    };

    try {
      this.store.activate(restoredConfiguration);
      if (
        !this.store.verifyActive(
          plan.environment,
          plan.policyId,
          plan.targetVersion,
          rollbackId,
        )
      ) {
        throw new ConfigurationActivationError(
          'Restored active policy configuration did not verify after rollback.',
        );
      }
    } catch (error) {
      this.store.restore(previousActive, plan.environment, plan.policyId);
      const failedAt = this.clock();
      const message = error instanceof Error ? error.message : String(error);
      const failureReason = `Rollback activation failed: ${message}`;
      this.updateRecord(rollbackId, { status: 'FAILED', failedAt, failureReason }, failedAt);
      this.releaseInFlight(plan.policyId, plan.environment, rollbackId);
      this.audit.record({
        type: 'ROLLBACK_FAILED',
        policyId: plan.policyId,
        policyVersion: plan.targetVersion,
        environment: plan.environment,
        deploymentId: rollbackId,
        actor: request.actor,
        details: {
          stage: 'activation',
          failureReason,
          preservedActiveVersion: plan.previousActiveVersion,
        },
        timestamp: failedAt,
      });
      return {
        rollbackDeployment: this.getDeployment(rollbackId),
        rolledBackDeployment: plan.previousDeploymentId
          ? this.getDeployment(plan.previousDeploymentId)
          : null,
        activeConfiguration: previousActive,
      };
    }

    const activatedRecord = this.updateRecord(
      rollbackId,
      {
        status: 'ACTIVE',
        deployedAt: activatedAt,
        activatedAt,
      },
      activatedAt,
    );
    this.releaseInFlight(plan.policyId, plan.environment, rollbackId);

    let rolledBackDeployment: DeploymentRecord | null = null;
    if (plan.previousDeploymentId) {
      rolledBackDeployment = this.updateRecord(
        plan.previousDeploymentId,
        {
          status: 'ROLLED_BACK',
          rolledBackAt: activatedAt,
          rollbackReason: request.reason,
        },
        activatedAt,
      );
    }

    this.audit.record({
      type: 'ROLLBACK_COMPLETED',
      policyId: plan.policyId,
      policyVersion: plan.targetVersion,
      environment: plan.environment,
      deploymentId: rollbackId,
      actor: request.actor,
      details: {
        targetVersion: plan.targetVersion,
        previousActiveVersion: plan.previousActiveVersion,
        previousDeploymentId: plan.previousDeploymentId,
        replacedDeploymentId: plan.previousDeploymentId,
        reason: request.reason,
        confirmed: request.confirmed === true,
        restoredFingerprint: plan.targetPolicy.fingerprint,
      },
      timestamp: activatedAt,
    });

    const activeConfiguration = this.store.getActive(plan.environment, plan.policyId);
    if (!activeConfiguration) {
      throw new DeploymentError('Active configuration disappeared after rollback.');
    }

    return {
      rollbackDeployment: activatedRecord,
      rolledBackDeployment,
      activeConfiguration,
    };
  }

  private buildRollbackResult(deploymentId: string): RollbackResult {
    const record = this.getDeployment(deploymentId);
    const rolledBackDeployment = record.replacedDeploymentId
      ? this.getDeployment(record.replacedDeploymentId)
      : null;
    const activeConfiguration = this.store.getActive(record.environment, record.policyId);
    if (!activeConfiguration) {
      throw new DeploymentError(
        `No active configuration exists for deployment "${deploymentId}".`,
      );
    }
    return {
      rollbackDeployment: record,
      rolledBackDeployment,
      activeConfiguration,
    };
  }

  getDeployment(deploymentId: string): DeploymentRecord {
    return cloneRecord(this.getInternalRecord(deploymentId));
  }

  getDeploymentHistory(): DeploymentRecord[] {
    return this.historyOrder.map((deploymentId) => this.getDeployment(deploymentId));
  }

  getDeploymentHistoryFor(
    policyId: string,
    environment: DeploymentEnvironment,
  ): DeploymentRecord[] {
    return this.getDeploymentHistory().filter(
      (record) => record.policyId === policyId && record.environment === environment,
    );
  }

  getActiveConfiguration(
    environment: DeploymentEnvironment,
    policyId: string,
  ): ActivePolicyConfiguration | null {
    return this.store.getActive(environment, policyId);
  }

  getApprovalState(deploymentId: string): ApprovalStateType | null {
    return this.approvals.getState(deploymentId);
  }

  getAuditEvents(filter: DeploymentAuditFilter = {}): DeploymentAuditEvent[] {
    return this.audit.getEvents(filter);
  }
}
