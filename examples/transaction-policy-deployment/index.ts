import {
  createTreasuryPolicyV1,
  createTreasuryPolicyV2,
} from '../transaction-policy-regression-testing';
import { TransactionPolicy } from '../transaction-policy-engine/types';
import { ApprovalManager } from './approval-manager';
import { DeploymentAuditLog } from './deployment-audit';
import {
  ApprovalRequiredError,
  ConcurrentDeploymentError,
  PolicyDeploymentManager,
} from './deployment-manager';
import {
  createDefaultRegressionSuiteProvider,
  DeploymentValidator,
  RegressionSuiteProvider,
} from './deployment-validator';
import {
  AtomicPolicyConfigurationStore,
  EnvironmentConfigurationRegistry,
} from './environment-config';
import { PolicyRegistry } from './policy-registry';
import { RollbackConfirmationRequiredError } from './rollback-manager';
import {
  ActivePolicyConfiguration,
  DeploymentAuditEvent,
  DeploymentEnvironment,
  DeploymentRecord,
  EnvironmentConfiguration,
  RollbackResult,
} from './types';

export * from './types';
export * from './policy-registry';
export * from './environment-config';
export * from './deployment-validator';
export * from './deployment-audit';
export * from './approval-manager';
export * from './rollback-manager';
export * from './deployment-manager';

export const DEPLOYMENT_POLICY_ID = 'treasury-payments';
export const DEPLOYMENT_POLICY_AUTHOR = 'treasury-policy-author';

export function createInvalidPolicyVersion(): TransactionPolicy {
  const invalid = JSON.parse(
    JSON.stringify(createTreasuryPolicyV2().policy),
  ) as TransactionPolicy;
  invalid.version = '2.1.0-invalid';
  invalid.description = 'Policy with a malformed native payment threshold for validation failure.';
  invalid.rules = invalid.rules.map((rule) =>
    rule.id === 'max-payment-native' && rule.type === 'max_payment_amount'
      ? { ...rule, maxAmount: 'not-a-decimal' }
      : rule,
  );
  return invalid;
}

export function createDemoEnvironmentConfigurations(): EnvironmentConfiguration[] {
  const requiredRuleIds = [
    'network-testnet',
    'source-allowlist',
    'destination-allowlist',
    'asset-allowlist',
    'max-payment-native',
    'permitted-operations',
  ];

  return [
    {
      environment: 'development',
      description: 'Development environment with fast iteration and no approval gate.',
      authorizedDeployers: ['dev-deployer'],
      authorizedRollbackOperators: ['dev-deployer'],
      approval: {
        required: false,
        minimumApprovals: 0,
        eligibleApprovers: [],
        enforceSeparationOfDuties: false,
      },
      requireRegressionTests: true,
      requireExplicitRollbackConfirmation: false,
      supportedPolicySchemaVersions: ['1'],
      requiredRuleIds,
    },
    {
      environment: 'staging',
      description: 'Staging environment requiring one independent approval and regression tests.',
      authorizedDeployers: ['staging-deployer'],
      authorizedRollbackOperators: ['staging-deployer'],
      approval: {
        required: true,
        minimumApprovals: 1,
        eligibleApprovers: ['staging-approver'],
        enforceSeparationOfDuties: true,
      },
      requireRegressionTests: true,
      requireExplicitRollbackConfirmation: true,
      supportedPolicySchemaVersions: ['1'],
      requiredRuleIds,
    },
    {
      environment: 'production',
      description: 'Production environment requiring two approvals and explicit rollback confirmation.',
      authorizedDeployers: ['prod-deployer'],
      authorizedRollbackOperators: ['prod-deployer'],
      approval: {
        required: true,
        minimumApprovals: 2,
        eligibleApprovers: ['prod-approver-1', 'prod-approver-2'],
        enforceSeparationOfDuties: true,
      },
      requireRegressionTests: true,
      requireExplicitRollbackConfirmation: true,
      supportedPolicySchemaVersions: ['1'],
      requiredRuleIds,
    },
  ];
}

export function createDeterministicDeploymentClock(
  start = '2026-02-01T00:00:00.000Z',
): () => string {
  let current = Date.parse(start);
  return () => {
    const value = new Date(current).toISOString();
    current += 1000;
    return value;
  };
}

export interface DeploymentSystem {
  registry: PolicyRegistry;
  environments: EnvironmentConfigurationRegistry;
  validator: DeploymentValidator;
  approvals: ApprovalManager;
  store: AtomicPolicyConfigurationStore;
  audit: DeploymentAuditLog;
  manager: PolicyDeploymentManager;
}

export function createDeploymentSystem(
  options: {
    clock?: () => string;
    regressionSuiteProvider?: RegressionSuiteProvider;
    activationHook?: (next: ActivePolicyConfiguration) => void;
  } = {},
): DeploymentSystem {
  const clock = options.clock ?? createDeterministicDeploymentClock();
  const registry = new PolicyRegistry({ clock });
  registry.registerPolicy({
    policyId: DEPLOYMENT_POLICY_ID,
    policy: createTreasuryPolicyV1().policy,
    author: DEPLOYMENT_POLICY_AUTHOR,
    source: 'transaction-policy-regression-testing',
  });
  registry.registerPolicy({
    policyId: DEPLOYMENT_POLICY_ID,
    policy: createTreasuryPolicyV2().policy,
    author: DEPLOYMENT_POLICY_AUTHOR,
    source: 'transaction-policy-regression-testing',
  });
  registry.registerPolicy({
    policyId: DEPLOYMENT_POLICY_ID,
    policy: createInvalidPolicyVersion(),
    author: DEPLOYMENT_POLICY_AUTHOR,
    source: 'invalid-policy-demo',
  });

  const environments = new EnvironmentConfigurationRegistry(createDemoEnvironmentConfigurations());
  const validator = new DeploymentValidator(registry, environments, {
    regressionSuiteProvider:
      options.regressionSuiteProvider ?? createDefaultRegressionSuiteProvider(),
    clock,
  });
  const approvals = new ApprovalManager(environments, clock);
  const store = new AtomicPolicyConfigurationStore({
    ...(options.activationHook ? { activationHook: options.activationHook } : {}),
  });
  const audit = new DeploymentAuditLog(clock);
  const manager = new PolicyDeploymentManager({
    registry,
    environments,
    validator,
    approvals,
    store,
    audit,
    clock,
  });

  return { registry, environments, validator, approvals, store, audit, manager };
}

export interface DeploymentDemoScenario {
  system: DeploymentSystem;
  activeVersions: Record<DeploymentEnvironment, string | null>;
  invalidPolicyDeployment: DeploymentRecord;
  failedProductionDeployment: DeploymentRecord;
  successfulProductionDeployment: DeploymentRecord;
  rollbackResult: RollbackResult;
  idempotentReplayMatched: boolean;
  concurrentDeploymentRejected: boolean;
  approvalRequiredEnforced: boolean;
  rollbackConfirmationEnforced: boolean;
  history: DeploymentRecord[];
  auditEvents: DeploymentAuditEvent[];
}

function approveTwice(
  manager: PolicyDeploymentManager,
  deploymentId: string,
): DeploymentRecord {
  manager.approveDeployment(deploymentId, {
    approverId: 'prod-approver-1',
    decision: 'approved',
    reason: 'Policy diff reviewed.',
  });
  return manager.approveDeployment(deploymentId, {
    approverId: 'prod-approver-2',
    decision: 'approved',
    reason: 'Regression results reviewed.',
  });
}

export function runDeploymentDemoScenario(): DeploymentDemoScenario {
  const system = createDeploymentSystem();
  const { manager } = system;

  const devV1Request = manager.requestDeployment({
    policyId: DEPLOYMENT_POLICY_ID,
    version: '1.0.0',
    environment: 'development',
    actor: 'dev-deployer',
    idempotencyKey: 'deploy-v1-development',
  });
  const devV1Replay = manager.requestDeployment({
    policyId: DEPLOYMENT_POLICY_ID,
    version: '1.0.0',
    environment: 'development',
    actor: 'dev-deployer',
    idempotencyKey: 'deploy-v1-development',
  });
  const idempotentReplayMatched = devV1Replay.deploymentId === devV1Request.deploymentId;
  manager.validateDeployment(devV1Request.deploymentId);
  manager.activateDeployment(devV1Request.deploymentId);

  const devV2Request = manager.requestDeployment({
    policyId: DEPLOYMENT_POLICY_ID,
    version: '2.0.0',
    environment: 'development',
    actor: 'dev-deployer',
  });
  let concurrentDeploymentRejected = false;
  try {
    manager.requestDeployment({
      policyId: DEPLOYMENT_POLICY_ID,
      version: '2.0.0',
      environment: 'development',
      actor: 'dev-deployer',
    });
  } catch (error) {
    concurrentDeploymentRejected = error instanceof ConcurrentDeploymentError;
  }
  manager.validateDeployment(devV2Request.deploymentId);
  manager.activateDeployment(devV2Request.deploymentId);

  const stagingV1Request = manager.requestDeployment({
    policyId: DEPLOYMENT_POLICY_ID,
    version: '1.0.0',
    environment: 'staging',
    actor: 'staging-deployer',
  });
  manager.validateDeployment(stagingV1Request.deploymentId);
  let approvalRequiredEnforced = false;
  try {
    manager.activateDeployment(stagingV1Request.deploymentId);
  } catch (error) {
    approvalRequiredEnforced = error instanceof ApprovalRequiredError;
  }
  manager.approveDeployment(stagingV1Request.deploymentId, {
    approverId: 'staging-approver',
    decision: 'approved',
    reason: 'Staging validation reviewed.',
  });
  manager.activateDeployment(stagingV1Request.deploymentId);

  const productionV1Request = manager.requestDeployment({
    policyId: DEPLOYMENT_POLICY_ID,
    version: '1.0.0',
    environment: 'production',
    actor: 'prod-deployer',
  });
  manager.validateDeployment(productionV1Request.deploymentId);
  approveTwice(manager, productionV1Request.deploymentId);
  manager.activateDeployment(productionV1Request.deploymentId);

  const stagingV2Request = manager.requestDeployment({
    policyId: DEPLOYMENT_POLICY_ID,
    version: '2.0.0',
    environment: 'staging',
    actor: 'staging-deployer',
  });
  manager.validateDeployment(stagingV2Request.deploymentId);
  manager.approveDeployment(stagingV2Request.deploymentId, {
    approverId: 'staging-approver',
    decision: 'approved',
    reason: 'EURC approval change accepted for staging.',
  });
  manager.activateDeployment(stagingV2Request.deploymentId);

  const productionV2Request = manager.requestDeployment({
    policyId: DEPLOYMENT_POLICY_ID,
    version: '2.0.0',
    environment: 'production',
    actor: 'prod-deployer',
    expectedActiveVersion: '1.0.0',
  });
  manager.validateDeployment(productionV2Request.deploymentId);
  approveTwice(manager, productionV2Request.deploymentId);
  const failedProductionDeployment = manager.activateDeployment(
    productionV2Request.deploymentId,
    { simulateFailure: true },
  );

  const productionV2RetryRequest = manager.requestDeployment({
    policyId: DEPLOYMENT_POLICY_ID,
    version: '2.0.0',
    environment: 'production',
    actor: 'prod-deployer',
    expectedActiveVersion: '1.0.0',
  });
  manager.validateDeployment(productionV2RetryRequest.deploymentId);
  approveTwice(manager, productionV2RetryRequest.deploymentId);
  const successfulProductionDeployment = manager.activateDeployment(
    productionV2RetryRequest.deploymentId,
  );

  const invalidRequest = manager.requestDeployment({
    policyId: DEPLOYMENT_POLICY_ID,
    version: '2.1.0-invalid',
    environment: 'development',
    actor: 'dev-deployer',
  });
  const invalidPolicyDeployment = manager.validateDeployment(invalidRequest.deploymentId);

  let rollbackConfirmationEnforced = false;
  try {
    manager.rollback({
      policyId: DEPLOYMENT_POLICY_ID,
      environment: 'production',
      targetVersion: '1.0.0',
      actor: 'prod-deployer',
      reason: 'Verify explicit production rollback confirmation.',
      confirmed: false,
    });
  } catch (error) {
    rollbackConfirmationEnforced = error instanceof RollbackConfirmationRequiredError;
  }

  const rollbackResult = manager.rollback({
    policyId: DEPLOYMENT_POLICY_ID,
    environment: 'production',
    targetVersion: '1.0.0',
    actor: 'prod-deployer',
    reason: 'Restore validated v1 after production v2 configuration incident.',
    confirmed: true,
    expectedActiveVersion: '2.0.0',
  });

  const activeVersions: Record<DeploymentEnvironment, string | null> = {
    development:
      manager.getActiveConfiguration('development', DEPLOYMENT_POLICY_ID)?.version ?? null,
    staging: manager.getActiveConfiguration('staging', DEPLOYMENT_POLICY_ID)?.version ?? null,
    production:
      manager.getActiveConfiguration('production', DEPLOYMENT_POLICY_ID)?.version ?? null,
  };

  return {
    system,
    activeVersions,
    invalidPolicyDeployment,
    failedProductionDeployment,
    successfulProductionDeployment,
    rollbackResult,
    idempotentReplayMatched,
    concurrentDeploymentRejected,
    approvalRequiredEnforced,
    rollbackConfirmationEnforced,
    history: manager.getDeploymentHistory(),
    auditEvents: manager.getAuditEvents(),
  };
}

export function formatDeploymentDemoConsole(scenario: DeploymentDemoScenario): string {
  const lines: string[] = [
    '=== Policy Deployment and Rollback Demonstration ===',
    `Active versions: development=${String(scenario.activeVersions.development)}, staging=${String(scenario.activeVersions.staging)}, production=${String(scenario.activeVersions.production)}`,
    `Idempotent replay matched existing deployment: ${scenario.idempotentReplayMatched ? 'yes' : 'no'}`,
    `Concurrent deployment rejected: ${scenario.concurrentDeploymentRejected ? 'yes' : 'no'}`,
    `Approval gate enforced: ${scenario.approvalRequiredEnforced ? 'yes' : 'no'}`,
    `Rollback confirmation enforced: ${scenario.rollbackConfirmationEnforced ? 'yes' : 'no'}`,
    '',
    'Deployment History:',
  ];

  for (const record of scenario.history) {
    lines.push(
      `  - ${record.deploymentId}: ${record.policyId} v${record.targetVersion} in ${record.environment} -> ${record.status}${record.isRollback ? ' (rollback)' : ''}`,
    );
    if (record.failureReason) {
      lines.push(`      failure: ${record.failureReason}`);
    }
    if (record.rollbackReason) {
      lines.push(`      rollback reason: ${record.rollbackReason}`);
    }
  }

  lines.push('', `Audit events recorded: ${scenario.auditEvents.length}`);
  lines.push('Transactions submitted to Stellar: 0');
  lines.push(
    'Disclaimer: Policy deployment and rollback are application configuration operations and do not modify Stellar ledger state or reverse already submitted transactions.',
  );
  return lines.join('\n');
}

export function runDemo(options: { json?: boolean } = {}): void {
  const scenario = runDeploymentDemoScenario();
  if (options.json) {
    console.log(
      JSON.stringify(
        {
          activeVersions: scenario.activeVersions,
          invalidPolicyValidationErrors:
            scenario.invalidPolicyDeployment.validationReport?.errors ?? [],
          failedProductionDeployment: scenario.failedProductionDeployment,
          successfulProductionDeployment: scenario.successfulProductionDeployment,
          rollbackResult: scenario.rollbackResult,
          history: scenario.history,
          auditEvents: scenario.auditEvents,
        },
        null,
        2,
      ),
    );
    return;
  }
  console.log(formatDeploymentDemoConsole(scenario));
}

if (require.main === module) {
  runDemo({ json: process.argv.includes('--json') });
}
