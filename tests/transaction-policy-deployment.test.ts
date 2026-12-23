import {
  ApprovalManager,
  AtomicPolicyConfigurationStore,
  createDemoEnvironmentConfigurations,
  createDeterministicDeploymentClock,
  createInvalidPolicyVersion,
  createDefaultRegressionSuiteProvider,
  DeploymentAuditLog,
  DeploymentValidator,
  DEPLOYMENT_POLICY_AUTHOR,
  DEPLOYMENT_POLICY_ID,
  EnvironmentConfigurationRegistry,
  formatDeploymentDemoConsole,
  PolicyDeploymentManager,
  PolicyRegistry,
  runDeploymentDemoScenario,
  validateEnvironmentConfiguration,
} from '../examples/transaction-policy-deployment';
import {
  createTreasuryPolicyV1,
  createTreasuryPolicyV2,
} from '../examples/transaction-policy-regression-testing';

function registerDemoPolicies(registry: PolicyRegistry): void {
  registry.registerPolicy({
    policyId: DEPLOYMENT_POLICY_ID,
    policy: createTreasuryPolicyV1().policy,
    author: DEPLOYMENT_POLICY_AUTHOR,
  });
  registry.registerPolicy({
    policyId: DEPLOYMENT_POLICY_ID,
    policy: createTreasuryPolicyV2().policy,
    author: DEPLOYMENT_POLICY_AUTHOR,
  });
}

function createTestSystem() {
  const clock = createDeterministicDeploymentClock();
  const registry = new PolicyRegistry({ clock });
  registerDemoPolicies(registry);
  registry.registerPolicy({
    policyId: DEPLOYMENT_POLICY_ID,
    policy: createInvalidPolicyVersion(),
    author: DEPLOYMENT_POLICY_AUTHOR,
  });
  const environments = new EnvironmentConfigurationRegistry(createDemoEnvironmentConfigurations());
  const validator = new DeploymentValidator(registry, environments, {
    regressionSuiteProvider: createDefaultRegressionSuiteProvider(),
    clock,
  });
  const approvals = new ApprovalManager(environments, clock);
  const store = new AtomicPolicyConfigurationStore();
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
  return { clock, registry, environments, validator, approvals, store, audit, manager };
}

describe('transaction-policy-deployment', () => {
  it('prevents duplicate policy versions and computes deterministic fingerprints', () => {
    const { registry } = createTestSystem();
    expect(() =>
      registry.registerPolicy({
        policyId: DEPLOYMENT_POLICY_ID,
        policy: createTreasuryPolicyV1().policy,
        author: DEPLOYMENT_POLICY_AUTHOR,
      }),
    ).toThrow(/already registered/);

    const record = registry.getPolicy(DEPLOYMENT_POLICY_ID, '1.0.0');
    expect(record.fingerprint).toHaveLength(64);
    expect(record.fingerprint).toBe(registry.getPolicy(DEPLOYMENT_POLICY_ID, '1.0.0').fingerprint);
  });

  it('validates environment configurations and rejects malformed definitions', () => {
    const configs = createDemoEnvironmentConfigurations();
    expect(configs.every((config) => validateEnvironmentConfiguration(config).valid)).toBe(true);

    const invalid = {
      ...configs[0],
      approval: { ...configs[0].approval, required: true, minimumApprovals: 0 },
    };
    expect(validateEnvironmentConfiguration(invalid).valid).toBe(false);
    expect(
      () => new EnvironmentConfigurationRegistry([configs[0], configs[0]]),
    ).toThrow(/Duplicate configuration/);
  });

  it('rejects invalid policies during pre-deployment validation', () => {
    const { manager } = createTestSystem();
    const request = manager.requestDeployment({
      policyId: DEPLOYMENT_POLICY_ID,
      version: '2.1.0-invalid',
      environment: 'development',
      actor: 'dev-deployer',
    });
    const result = manager.validateDeployment(request.deploymentId);

    expect(result.status).toBe('FAILED');
    expect(result.validationReport?.valid).toBe(false);
    expect(result.failureReason).toContain('Validation failed');
    expect(result.validationReport?.checks.some((check) => check.id === 'policy-schema' && !check.passed)).toBe(true);
  });

  it('enforces approval requirements and separation of duties', () => {
    const configs = createDemoEnvironmentConfigurations();
    const custom = configs.map((config) =>
      config.environment === 'staging'
        ? {
            ...config,
            approval: {
              ...config.approval,
              eligibleApprovers: [DEPLOYMENT_POLICY_AUTHOR, 'staging-approver'],
            },
          }
        : config,
    );
    const clock = createDeterministicDeploymentClock();
    const registry = new PolicyRegistry({ clock });
    registerDemoPolicies(registry);
    const environments = new EnvironmentConfigurationRegistry(custom);
    const validator = new DeploymentValidator(registry, environments, {
      regressionSuiteProvider: createDefaultRegressionSuiteProvider(),
      clock,
    });
    const approvals = new ApprovalManager(environments, clock);
    const store = new AtomicPolicyConfigurationStore();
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

    const request = manager.requestDeployment({
      policyId: DEPLOYMENT_POLICY_ID,
      version: '1.0.0',
      environment: 'staging',
      actor: 'staging-deployer',
    });
    manager.validateDeployment(request.deploymentId);

    expect(() =>
      manager.activateDeployment(request.deploymentId),
    ).toThrow(/approvals/i);
    expect(() =>
      manager.approveDeployment(request.deploymentId, {
        approverId: 'not-eligible',
        decision: 'approved',
      }),
    ).toThrow(/not authorized/);
    expect(() =>
      manager.approveDeployment(request.deploymentId, {
        approverId: DEPLOYMENT_POLICY_AUTHOR,
        decision: 'approved',
      }),
    ).toThrow(/cannot approve their own deployment/);

    const rejected = manager.approveDeployment(request.deploymentId, {
      approverId: 'staging-approver',
      decision: 'rejected',
      reason: 'Validation evidence incomplete.',
    });
    expect(rejected.status).toBe('FAILED');
    expect(rejected.failureReason).toContain('Validation evidence incomplete.');
  });

  it('supports idempotent requests, concurrency protection, and stale deployment detection', () => {
    const { manager } = createTestSystem();
    const request = manager.requestDeployment({
      policyId: DEPLOYMENT_POLICY_ID,
      version: '1.0.0',
      environment: 'development',
      actor: 'dev-deployer',
      idempotencyKey: 'dev-v1',
    });
    const replay = manager.requestDeployment({
      policyId: DEPLOYMENT_POLICY_ID,
      version: '1.0.0',
      environment: 'development',
      actor: 'dev-deployer',
      idempotencyKey: 'dev-v1',
    });
    expect(replay.deploymentId).toBe(request.deploymentId);

    expect(() =>
      manager.requestDeployment({
        policyId: DEPLOYMENT_POLICY_ID,
        version: '1.0.0',
        environment: 'development',
        actor: 'dev-deployer',
        idempotencyKey: 'dev-v1',
      }),
    ).not.toThrow();

    expect(() =>
      manager.requestDeployment({
        policyId: DEPLOYMENT_POLICY_ID,
        version: '2.0.0',
        environment: 'development',
        actor: 'dev-deployer',
      }),
    ).toThrow(/already in progress/);
    expect(() =>
      manager.requestDeployment({
        policyId: DEPLOYMENT_POLICY_ID,
        version: '1.0.0',
        environment: 'development',
        actor: 'unauthorized-actor',
      }),
    ).toThrow(/not authorized/);

    manager.validateDeployment(request.deploymentId);
    manager.activateDeployment(request.deploymentId);

    expect(() =>
      manager.requestDeployment({
        policyId: DEPLOYMENT_POLICY_ID,
        version: '2.0.0',
        environment: 'development',
        actor: 'dev-deployer',
        expectedActiveVersion: '0.9.0',
      }),
    ).toThrow(/stale/i);
  });

  it('detects stale activation attempts after another version becomes active', () => {
    const { manager, store, clock } = createTestSystem();
    const first = manager.requestDeployment({
      policyId: DEPLOYMENT_POLICY_ID,
      version: '1.0.0',
      environment: 'development',
      actor: 'dev-deployer',
    });
    manager.validateDeployment(first.deploymentId);
    manager.activateDeployment(first.deploymentId);

    const pending = manager.requestDeployment({
      policyId: DEPLOYMENT_POLICY_ID,
      version: '2.0.0',
      environment: 'development',
      actor: 'dev-deployer',
      expectedActiveVersion: '1.0.0',
    });
    manager.validateDeployment(pending.deploymentId);

    store.activate({
      environment: 'development',
      policyId: DEPLOYMENT_POLICY_ID,
      version: '9.9.9',
      fingerprint: 'external-configuration',
      deploymentId: 'external-deployment',
      activatedAt: clock(),
      previousVersion: '1.0.0',
    });

    expect(() => manager.activateDeployment(pending.deploymentId)).toThrow(/stale/i);
    expect(manager.getDeployment(pending.deploymentId).status).toBe('FAILED');

    expect(() =>
      manager.requestDeployment({
        policyId: DEPLOYMENT_POLICY_ID,
        version: '1.0.0',
        environment: 'development',
        actor: 'dev-deployer',
        expectedActiveVersion: '0.9.0',
      }),
    ).toThrow(/stale/i);
  });

  it('preserves the previous active policy after a simulated activation failure', () => {
    const system = createTestSystem();
    const { manager, store } = system;
    const request = manager.requestDeployment({
      policyId: DEPLOYMENT_POLICY_ID,
      version: '1.0.0',
      environment: 'development',
      actor: 'dev-deployer',
    });
    manager.validateDeployment(request.deploymentId);
    manager.activateDeployment(request.deploymentId);

    const next = manager.requestDeployment({
      policyId: DEPLOYMENT_POLICY_ID,
      version: '2.0.0',
      environment: 'development',
      actor: 'dev-deployer',
    });
    manager.validateDeployment(next.deploymentId);
    const failed = manager.activateDeployment(next.deploymentId, { simulateFailure: true });

    expect(failed.status).toBe('FAILED');
    expect(failed.failureReason).toContain('Activation failed');
    expect(store.getActive('development', DEPLOYMENT_POLICY_ID)?.version).toBe('1.0.0');
    expect(manager.getActiveConfiguration('development', DEPLOYMENT_POLICY_ID)?.version).toBe('1.0.0');
  });

  it('handles activation hook failures atomically without partial configuration', () => {
    const clock = createDeterministicDeploymentClock();
    const registry = new PolicyRegistry({ clock });
    registerDemoPolicies(registry);
    const environments = new EnvironmentConfigurationRegistry(createDemoEnvironmentConfigurations());
    const validator = new DeploymentValidator(registry, environments, {
      regressionSuiteProvider: createDefaultRegressionSuiteProvider(),
      clock,
    });
    const approvals = new ApprovalManager(environments, clock);
    let failNext = false;
    const store = new AtomicPolicyConfigurationStore({
      activationHook: () => {
        if (failNext) throw new Error('injected configuration failure');
      },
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

    const first = manager.requestDeployment({
      policyId: DEPLOYMENT_POLICY_ID,
      version: '1.0.0',
      environment: 'development',
      actor: 'dev-deployer',
    });
    manager.validateDeployment(first.deploymentId);
    manager.activateDeployment(first.deploymentId);

    const second = manager.requestDeployment({
      policyId: DEPLOYMENT_POLICY_ID,
      version: '2.0.0',
      environment: 'development',
      actor: 'dev-deployer',
    });
    manager.validateDeployment(second.deploymentId);
    failNext = true;
    const failed = manager.activateDeployment(second.deploymentId);

    expect(failed.status).toBe('FAILED');
    expect(failed.failureReason).toContain('injected configuration failure');
    expect(store.getActive('development', DEPLOYMENT_POLICY_ID)?.version).toBe('1.0.0');
  });

  it('supports confirmed rollback and rejects invalid or unauthorized rollback targets', () => {
    const { manager, store } = createTestSystem();
    const v1 = manager.requestDeployment({
      policyId: DEPLOYMENT_POLICY_ID,
      version: '1.0.0',
      environment: 'development',
      actor: 'dev-deployer',
    });
    manager.validateDeployment(v1.deploymentId);
    manager.activateDeployment(v1.deploymentId);

    const v2 = manager.requestDeployment({
      policyId: DEPLOYMENT_POLICY_ID,
      version: '2.0.0',
      environment: 'development',
      actor: 'dev-deployer',
    });
    manager.validateDeployment(v2.deploymentId);
    manager.activateDeployment(v2.deploymentId);

    expect(() =>
      manager.rollback({
        policyId: DEPLOYMENT_POLICY_ID,
        environment: 'development',
        targetVersion: '1.0.0',
        actor: 'someone-else',
        reason: 'Unauthorized attempt',
        confirmed: true,
      }),
    ).toThrow(/not authorized/);

    expect(() =>
      manager.rollback({
        policyId: DEPLOYMENT_POLICY_ID,
        environment: 'development',
        targetVersion: '2.0.0',
        actor: 'dev-deployer',
        reason: 'Already active',
        confirmed: true,
      }),
    ).toThrow(/already active/);

    const result = manager.rollback({
      policyId: DEPLOYMENT_POLICY_ID,
      environment: 'development',
      targetVersion: '1.0.0',
      actor: 'dev-deployer',
      reason: 'Restore validated baseline',
      confirmed: true,
    });

    expect(result.rollbackDeployment.status).toBe('ACTIVE');
    expect(result.rolledBackDeployment?.status).toBe('ROLLED_BACK');
    expect(result.activeConfiguration.version).toBe('1.0.0');
    expect(store.getActive('development', DEPLOYMENT_POLICY_ID)?.version).toBe('1.0.0');

    expect(() =>
      manager.rollback({
        policyId: DEPLOYMENT_POLICY_ID,
        environment: 'development',
        targetVersion: '9.9.9',
        actor: 'dev-deployer',
        reason: 'Unknown target',
        confirmed: true,
      }),
    ).toThrow(/not registered/);
  });

  it('records append-only audit and deployment history for the complete demonstration', () => {
    const scenario = runDeploymentDemoScenario();

    expect(scenario.activeVersions).toEqual({
      development: '2.0.0',
      staging: '2.0.0',
      production: '1.0.0',
    });
    expect(scenario.invalidPolicyDeployment.status).toBe('FAILED');
    expect(scenario.failedProductionDeployment.status).toBe('FAILED');
    expect(scenario.successfulProductionDeployment.status).toBe('ACTIVE');
    expect(scenario.rollbackResult.rollbackDeployment.status).toBe('ACTIVE');
    expect(scenario.rollbackResult.activeConfiguration.version).toBe('1.0.0');
    expect(scenario.idempotentReplayMatched).toBe(true);
    expect(scenario.concurrentDeploymentRejected).toBe(true);
    expect(scenario.approvalRequiredEnforced).toBe(true);
    expect(scenario.rollbackConfirmationEnforced).toBe(true);

    const eventTypes = scenario.auditEvents.map((event) => event.type);
    expect(eventTypes).toContain('DEPLOYMENT_REQUESTED');
    expect(eventTypes).toContain('VALIDATION_COMPLETED');
    expect(eventTypes).toContain('APPROVAL_RECORDED');
    expect(eventTypes).toContain('DEPLOYMENT_FAILED');
    expect(eventTypes).toContain('DEPLOYMENT_ACTIVATED');
    expect(eventTypes).toContain('ROLLBACK_COMPLETED');
    expect(new Set(scenario.auditEvents.map((event) => event.eventId)).size).toBe(
      scenario.auditEvents.length,
    );
    expect(scenario.history.some((record) => record.status === 'ROLLED_BACK')).toBe(true);
    expect(formatDeploymentDemoConsole(scenario)).toContain('Deployment History:');
  });

  it('rejects unknown deployments and invalid transitions', () => {
    const { manager } = createTestSystem();
    expect(() => manager.validateDeployment('missing')).toThrow(/not found/);
    expect(() => manager.getDeployment('missing')).toThrow(/not found/);

    const request = manager.requestDeployment({
      policyId: DEPLOYMENT_POLICY_ID,
      version: '1.0.0',
      environment: 'development',
      actor: 'dev-deployer',
    });
    expect(() => manager.activateDeployment(request.deploymentId)).toThrow(/while status is DRAFT/);
    expect(() => manager.approveDeployment(request.deploymentId, {
      approverId: 'staging-approver',
      decision: 'approved',
    })).toThrow(/while status is DRAFT/);
  });
});
