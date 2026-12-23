import {
  ActivePolicyConfiguration,
  DeploymentEnvironment,
  EnvironmentConfiguration,
} from './types';

export class EnvironmentConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EnvironmentConfigurationError';
  }
}

export class UnknownEnvironmentError extends EnvironmentConfigurationError {
  constructor(environment: string) {
    super(`Unknown deployment environment: "${environment}".`);
    this.name = 'UnknownEnvironmentError';
  }
}

export class ConfigurationActivationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigurationActivationError';
  }
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string' && entry.trim());
}

function hasDuplicates(values: string[]): boolean {
  return new Set(values).size !== values.length;
}

export function validateEnvironmentConfiguration(
  config: unknown,
): ValidationResult {
  const errors: string[] = [];
  if (!config || typeof config !== 'object') {
    return { valid: false, errors: ['Environment configuration must be a non-null object.'] };
  }
  const candidate = config as Partial<EnvironmentConfiguration>;

  if (
    candidate.environment !== 'development' &&
    candidate.environment !== 'staging' &&
    candidate.environment !== 'production'
  ) {
    errors.push('environment must be development, staging, or production');
  }
  if (typeof candidate.description !== 'string' || !candidate.description.trim()) {
    errors.push('description must be a non-empty string');
  }
  if (!isStringArray(candidate.authorizedDeployers) || candidate.authorizedDeployers.length === 0) {
    errors.push('authorizedDeployers must be a non-empty array');
  } else if (hasDuplicates(candidate.authorizedDeployers)) {
    errors.push('authorizedDeployers must not contain duplicates');
  }
  if (
    !isStringArray(candidate.authorizedRollbackOperators) ||
    candidate.authorizedRollbackOperators.length === 0
  ) {
    errors.push('authorizedRollbackOperators must be a non-empty array');
  } else if (hasDuplicates(candidate.authorizedRollbackOperators)) {
    errors.push('authorizedRollbackOperators must not contain duplicates');
  }

  if (!candidate.approval || typeof candidate.approval !== 'object') {
    errors.push('approval configuration is required');
  } else {
    const approval = candidate.approval;
    if (typeof approval.required !== 'boolean') {
      errors.push('approval.required must be a boolean');
    }
    if (
      typeof approval.minimumApprovals !== 'number' ||
      !Number.isInteger(approval.minimumApprovals) ||
      approval.minimumApprovals < 0
    ) {
      errors.push('approval.minimumApprovals must be a non-negative integer');
    }
    if (!isStringArray(approval.eligibleApprovers)) {
      errors.push('approval.eligibleApprovers must be an array of non-empty strings');
    } else if (hasDuplicates(approval.eligibleApprovers)) {
      errors.push('approval.eligibleApprovers must not contain duplicates');
    }
    if (typeof approval.enforceSeparationOfDuties !== 'boolean') {
      errors.push('approval.enforceSeparationOfDuties must be a boolean');
    }
    if (
      approval.required === true &&
      (typeof approval.minimumApprovals !== 'number' || approval.minimumApprovals < 1)
    ) {
      errors.push('approval.minimumApprovals must be at least 1 when approval is required');
    }
    if (
      approval.required === true &&
      Array.isArray(approval.eligibleApprovers) &&
      typeof approval.minimumApprovals === 'number' &&
      approval.minimumApprovals > approval.eligibleApprovers.length
    ) {
      errors.push('approval.minimumApprovals cannot exceed eligibleApprovers count');
    }
    if (approval.required === false && approval.minimumApprovals !== 0) {
      errors.push('approval.minimumApprovals must be 0 when approval is not required');
    }
  }

  if (typeof candidate.requireRegressionTests !== 'boolean') {
    errors.push('requireRegressionTests must be a boolean');
  }
  if (typeof candidate.requireExplicitRollbackConfirmation !== 'boolean') {
    errors.push('requireExplicitRollbackConfirmation must be a boolean');
  }
  if (
    !isStringArray(candidate.supportedPolicySchemaVersions) ||
    candidate.supportedPolicySchemaVersions.length === 0
  ) {
    errors.push('supportedPolicySchemaVersions must be a non-empty array');
  } else if (hasDuplicates(candidate.supportedPolicySchemaVersions)) {
    errors.push('supportedPolicySchemaVersions must not contain duplicates');
  }
  if (!isStringArray(candidate.requiredRuleIds)) {
    errors.push('requiredRuleIds must be an array of non-empty strings');
  } else if (hasDuplicates(candidate.requiredRuleIds)) {
    errors.push('requiredRuleIds must not contain duplicates');
  }

  return { valid: errors.length === 0, errors };
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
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

export class EnvironmentConfigurationRegistry {
  private readonly configurations = new Map<DeploymentEnvironment, EnvironmentConfiguration>();

  constructor(configurations: EnvironmentConfiguration[]) {
    for (const config of configurations) {
      const validation = validateEnvironmentConfiguration(config);
      if (!validation.valid) {
        throw new EnvironmentConfigurationError(
          `Invalid environment configuration: ${validation.errors.join('; ')}`,
        );
      }
      if (this.configurations.has(config.environment)) {
        throw new EnvironmentConfigurationError(
          `Duplicate configuration for environment "${config.environment}".`,
        );
      }
      this.configurations.set(config.environment, deepFreeze(cloneJson(config)));
    }
  }

  getConfiguration(environment: DeploymentEnvironment): EnvironmentConfiguration {
    const config = this.configurations.get(environment);
    if (!config) {
      throw new UnknownEnvironmentError(environment);
    }
    return config;
  }

  hasConfiguration(environment: DeploymentEnvironment): boolean {
    return this.configurations.has(environment);
  }

  listConfigurations(): EnvironmentConfiguration[] {
    return Array.from(this.configurations.values()).sort((a, b) =>
      a.environment.localeCompare(b.environment),
    );
  }
}

export interface AtomicPolicyConfigurationStoreOptions {
  activationHook?: (next: ActivePolicyConfiguration) => void;
}

/**
 * Application-level active policy configuration store. Each environment/policy
 * pair is replaced as a single immutable object, so a failed activation cannot
 * leave a partially updated configuration behind.
 */
export class AtomicPolicyConfigurationStore {
  private readonly active = new Map<string, ActivePolicyConfiguration>();
  private readonly activationHook?: (next: ActivePolicyConfiguration) => void;

  constructor(options: AtomicPolicyConfigurationStoreOptions = {}) {
    this.activationHook = options.activationHook;
  }

  private key(environment: DeploymentEnvironment, policyId: string): string {
    return `${environment}:${policyId}`;
  }

  private validateConfiguration(config: ActivePolicyConfiguration): void {
    if (
      !config ||
      typeof config.environment !== 'string' ||
      typeof config.policyId !== 'string' ||
      !config.policyId.trim() ||
      typeof config.version !== 'string' ||
      !config.version.trim() ||
      typeof config.fingerprint !== 'string' ||
      !config.fingerprint.trim() ||
      typeof config.deploymentId !== 'string' ||
      !config.deploymentId.trim()
    ) {
      throw new ConfigurationActivationError('Active policy configuration is incomplete.');
    }
  }

  getActive(
    environment: DeploymentEnvironment,
    policyId: string,
  ): ActivePolicyConfiguration | null {
    return this.active.get(this.key(environment, policyId)) ?? null;
  }

  getActiveForEnvironment(environment: DeploymentEnvironment): ActivePolicyConfiguration[] {
    return Array.from(this.active.values())
      .filter((config) => config.environment === environment)
      .sort((a, b) => a.policyId.localeCompare(b.policyId));
  }

  activate(
    next: ActivePolicyConfiguration,
    options: { simulateFailure?: boolean } = {},
  ): ActivePolicyConfiguration {
    this.validateConfiguration(next);
    if (options.simulateFailure) {
      throw new ConfigurationActivationError(
        'Simulated deployment activation failure before atomic configuration commit.',
      );
    }
    if (this.activationHook) {
      try {
        this.activationHook(next);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new ConfigurationActivationError(
          `Activation failed before atomic commit: ${message}`,
        );
      }
    }

    const immutableCopy = deepFreeze(cloneJson(next));
    this.active.set(this.key(next.environment, next.policyId), immutableCopy);
    return immutableCopy;
  }

  restore(
    previous: ActivePolicyConfiguration | null,
    environment: DeploymentEnvironment,
    policyId: string,
  ): ActivePolicyConfiguration | null {
    const key = this.key(environment, policyId);
    if (previous === null) {
      this.active.delete(key);
      return null;
    }
    const immutableCopy = deepFreeze(cloneJson(previous));
    this.active.set(key, immutableCopy);
    return immutableCopy;
  }

  verifyActive(
    environment: DeploymentEnvironment,
    policyId: string,
    version: string,
    deploymentId?: string,
  ): boolean {
    const active = this.getActive(environment, policyId);
    if (!active) {
      return false;
    }
    if (active.version !== version) {
      return false;
    }
    return deploymentId === undefined || active.deploymentId === deploymentId;
  }
}
