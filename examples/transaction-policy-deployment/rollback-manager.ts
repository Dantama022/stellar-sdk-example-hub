import { DeploymentValidator } from './deployment-validator';
import { EnvironmentConfigurationRegistry } from './environment-config';
import { PolicyRegistry } from './policy-registry';
import {
  ActivePolicyConfiguration,
  DeploymentRecord,
  RollbackPlan,
  RollbackRequest,
} from './types';

export class RollbackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RollbackError';
  }
}

export class RollbackConfirmationRequiredError extends RollbackError {
  constructor() {
    super('Explicit confirmation is required before performing this rollback.');
    this.name = 'RollbackConfirmationRequiredError';
  }
}

export class UnauthorizedRollbackError extends RollbackError {
  constructor(actor: string, environment: string) {
    super(`Actor "${actor}" is not authorized to roll back policies in ${environment}.`);
    this.name = 'UnauthorizedRollbackError';
  }
}

export class InvalidRollbackTargetError extends RollbackError {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidRollbackTargetError';
  }
}

export class StaleRollbackError extends RollbackError {
  constructor(expected: string, actual: string | null) {
    super(
      `Rollback request is stale: expected active version "${expected}", but "${String(actual)}" is active.`,
    );
    this.name = 'StaleRollbackError';
  }
}

export class NoActivePolicyError extends RollbackError {
  constructor(policyId: string, environment: string) {
    super(`No active policy configuration exists for "${policyId}" in ${environment}.`);
    this.name = 'NoActivePolicyError';
  }
}

export interface PrepareRollbackInput extends RollbackRequest {
  currentActive: ActivePolicyConfiguration | null;
  history: DeploymentRecord[];
}

/**
 * Validates rollback authorization, confirmation, target eligibility, and
 * compatibility. Execution is performed atomically by the deployment manager.
 */
export class RollbackManager {
  private readonly registry: PolicyRegistry;
  private readonly environments: EnvironmentConfigurationRegistry;
  private readonly validator: DeploymentValidator;

  constructor(
    registry: PolicyRegistry,
    environments: EnvironmentConfigurationRegistry,
    validator: DeploymentValidator,
  ) {
    this.registry = registry;
    this.environments = environments;
    this.validator = validator;
  }

  prepareRollback(input: PrepareRollbackInput): RollbackPlan {
    if (!input.targetVersion || !input.targetVersion.trim()) {
      throw new InvalidRollbackTargetError('targetVersion is required.');
    }
    if (!input.actor || !input.actor.trim()) {
      throw new UnauthorizedRollbackError(String(input.actor), input.environment);
    }
    if (typeof input.reason !== 'string' || !input.reason.trim()) {
      throw new RollbackError('A non-empty rollback reason is required.');
    }

    const configuration = this.environments.getConfiguration(input.environment);
    if (!configuration.authorizedRollbackOperators.includes(input.actor)) {
      throw new UnauthorizedRollbackError(input.actor, input.environment);
    }
    if (
      configuration.requireExplicitRollbackConfirmation &&
      input.confirmed !== true
    ) {
      throw new RollbackConfirmationRequiredError();
    }

    const currentActive = input.currentActive;
    if (!currentActive) {
      throw new NoActivePolicyError(input.policyId, input.environment);
    }
    if (
      input.expectedActiveVersion !== undefined &&
      input.expectedActiveVersion !== currentActive.version
    ) {
      throw new StaleRollbackError(input.expectedActiveVersion, currentActive.version);
    }
    if (input.targetVersion === currentActive.version) {
      throw new InvalidRollbackTargetError(
        `Policy version "${input.targetVersion}" is already active in ${input.environment}.`,
      );
    }

    const targetPolicy = this.registry.tryGetPolicy(input.policyId, input.targetVersion);
    if (!targetPolicy) {
      throw new InvalidRollbackTargetError(
        `Rollback target ${input.policyId}@${input.targetVersion} is not registered.`,
      );
    }

    const wasPreviouslyActive = input.history.some(
      (record) =>
        record.policyId === input.policyId &&
        record.environment === input.environment &&
        record.targetVersion === input.targetVersion &&
        (record.status === 'ACTIVE' || record.status === 'ROLLED_BACK'),
    );
    if (!wasPreviouslyActive) {
      throw new InvalidRollbackTargetError(
        `Policy version "${input.targetVersion}" has not been previously activated in ${input.environment}.`,
      );
    }

    const validationReport = this.validator.validate(
      input.policyId,
      input.targetVersion,
      input.environment,
    );
    if (!validationReport.valid) {
      throw new InvalidRollbackTargetError(
        `Rollback target ${input.policyId}@${input.targetVersion} is invalid: ${validationReport.errors.join('; ')}`,
      );
    }

    return {
      policyId: input.policyId,
      environment: input.environment,
      targetVersion: input.targetVersion,
      previousActiveVersion: currentActive.version,
      previousDeploymentId: currentActive.deploymentId,
      targetPolicy,
      configuration,
      validationReport,
    };
  }
}
