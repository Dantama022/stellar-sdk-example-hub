import {
  createDriftDetectionEngine,
  createInstanceMonitor,
  createRemediationManager,
  createDriftAuditLog,
  defaultClock,
  generateBaselineId,
  createObservedConfig,
  computeNormalizedPolicyFingerprint,
  DriftDetectionEngine,
  DriftMonitoringConfig,
  ObservedPolicyConfiguration,
  PolicyBaseline,
  DriftFinding,
  DriftSeverity,
  DriftStatus,
  RemediationRecommendation,
  DriftComplianceReport,
} from '../examples/transaction-policy-drift-monitoring';

import { PolicyBaseline } from '../examples/transaction-policy-drift-monitoring/types';

const clock = defaultClock;

describe('transaction-policy-drift-monitoring', () => {
  const config: DriftMonitoringConfig = {
    monitoringIntervalMs: 60_000,
    minimumObservationSamples: 10,
    severityThresholds: {
      versionChange: 'CRITICAL',
      ruleModification: 'HIGH',
      missingRule: 'HIGH',
      unexpectedValue: 'MEDIUM',
      incompleteDeployment: 'LOW',
      unknownPolicy: 'CRITICAL',
    },
    duplicateSuppressionWindowMs: 300_000,
    remediationRequiresAuthorization: true,
  };

  let engine: DriftDetectionEngine;
  let auditLog: ReturnType<typeof createDriftAuditLog>;
  let remediationManager: ReturnType<typeof createRemediationManager>;

  beforeEach(() => {
    engine = createDriftDetectionEngine({
      approvedBaselines: new Map(),
      observedConfigurations: new Map(),
      config,
      clock,
    });
    auditLog = createDriftAuditLog();
    remediationManager = createRemediationManager(config, ['policy-admin', 'ops-team']);
  });

  it('creates drift detection engine with configured settings', () => {
    expect(engine).toBeDefined();
    expect(engine['config'].monitoringIntervalMs).toBe(60_000);
    expect(engine['config'].remediationRequiresAuthorization).toBe(true);
  });

  it('detects unknown policy drift when no baseline exists', () => {
    const finding = engine.detectDriftForConfiguration({
      policyId: 'unknown-policy',
      version: '1.0.0',
      fingerprint: 'abc123',
      environment: 'production',
      instanceId: 'instance-1',
      lastObservedAt: clock(),
      deploymentId: undefined,
    });

    expect(finding).not.toBeNull();
    expect(finding!.driftType).toBe('unknown_policy');
    expect(finding!.severity).toBe('CRITICAL');
    expect(finding!.description).toContain('No approved baseline');
  });

  it('detects version change drift', () => {
    // Register a baseline
    const baselineId = generateBaselineId('treasury-payments', '1.0.0', 'production');
    engine['approvedBaselines'].set(baselineId, {
      baselineId,
      policyId: 'treasury-payments',
      version: '1.0.0',
      fingerprint: computeNormalizedPolicyFingerprint({
        version: '1.0.0',
        name: 'treasury-payments',
        description: 'Baseline policy',
        rules: [],
        metadata: { schemaVersion: '1' },
      }),
      environment: 'production',
      createdAt: clock(),
      createdBy: 'admin',
    });

    const finding = engine.detectDriftForConfiguration({
      policyId: 'treasury-payments',
      version: '2.0.0', // Different version
      fingerprint: computeNormalizedPolicyFingerprint({
        version: '2.0.0',
        name: 'treasury-payments',
        description: 'Observed policy',
        rules: [],
        metadata: { schemaVersion: '1' },
      }),
      environment: 'production',
      instanceId: 'instance-1',
      lastObservedAt: clock(),
      deploymentId: undefined,
    });

    expect(finding).not.toBeNull();
    expect(finding!.driftType).toBe('version_change');
    expect(finding!.severity).toBe('CRITICAL');
  });

  it('detects rule modification drift (fingerprint mismatch same version)', () => {
    const baselineId = generateBaselineId('treasury-payments', '1.0.0', 'production');
    engine['approvedBaselines'].set(baselineId, {
      baselineId,
      policyId: 'treasury-payments',
      version: '1.0.0',
      fingerprint: 'baseline-fingerprint-abc123',
      environment: 'production',
      createdAt: clock(),
      createdBy: 'admin',
    });

    const finding = engine.detectDriftForConfiguration({
      policyId: 'treasury-payments',
      version: '1.0.0', // Same version
      fingerprint: 'observed-fingerprint-def456', // Different fingerprint
      environment: 'production',
      instanceId: 'instance-1',
      lastObservedAt: clock(),
      deploymentId: undefined,
    });

    expect(finding).not.toBeNull();
    expect(finding!.driftType).toBe('rule_modification');
    expect(finding!.severity).toBe('HIGH');
  });

  it('marks compliant configurations when fingerprints match', () => {
    const baselineId = generateBaselineId('treasury-payments', '1.0.0', 'production');
    engine['approvedBaselines'].set(baselineId, {
      baselineId,
      policyId: 'treasury-payments',
      version: '1.0.0',
      fingerprint: 'abc123def456',
      environment: 'production',
      createdAt: clock(),
      createdBy: 'admin',
    });

    const finding = engine.detectDriftForConfiguration({
      policyId: 'treasury-payments',
      version: '1.0.0',
      fingerprint: 'abc123def456', // Same fingerprint
      environment: 'production',
      instanceId: 'instance-1',
      lastObservedAt: clock(),
      deploymentId: 'dep-001',
    });

    expect(finding).toBeNull(); // No drift = null
  });

  it('generates remediation recommendations', () => {
    const finding: DriftFinding = {
      findingId: 'finding-001',
      baselineId: 'baseline-001',
      policyId: 'treasury-payments',
      environment: 'production',
      instanceId: 'instance-1',
      severity: 'HIGH',
      status: 'DRIFT_DETECTED',
      driftType: 'version_change',
      description: 'Policy version changed',
      baselineFingerprint: 'baseline-fp',
      observedFingerprint: 'observed-fp',
      baselineVersion: '1.0.0',
      observedVersion: '2.0.0',
      detectedAt: clock(),
      resolvedAt: undefined,
      resolutionAction: undefined,
      requiresOperatorAuthorization: true,
      evidence: {},
    };

    const rec = remediationManager.createRecommendation(finding);
    expect(rec.action).toBe('restore_baseline');
    expect(rec.requiresOperatorAuthorization).toBe(true);
    expect(rec.description).toContain('treasury-payments');
    expect(rec.createdAt).toBeDefined();
  });

  it('authorizes remediation for authorized operator', () => {
    const finding: DriftFinding = {
      findingId: 'finding-001',
      baselineId: 'baseline-001',
      policyId: 'treasury-payments',
      environment: 'production',
      instanceId: 'instance-1',
      severity: 'HIGH',
      status: 'DRIFT_DETECTED',
      driftType: 'version_change',
      description: 'Policy version changed',
      baselineFingerprint: 'baseline-fp',
      observedFingerprint: 'observed-fp',
      baselineVersion: '1.0.0',
      observedVersion: '2.0.0',
      detectedAt: clock(),
      resolvedAt: undefined,
      resolutionAction: undefined,
      requiresOperatorAuthorization: true,
      evidence: {},
    };

    const rec = remediationManager.createRecommendation(finding);
    const authorized = remediationManager.authorizeRecommendation(rec, 'policy-admin');
    expect(authorized).not.toBeNull();
    expect(authorized!.authorizedBy).toBe('policy-admin');
    expect(authorized!.status).toBe('approved');
    expect(authorized!.authorizedAt).toBeDefined();
  });

  it('rejects unauthorized operator from authorizing remediation', () => {
    const finding: DriftFinding = {
      findingId: 'finding-001',
      baselineId: 'baseline-001',
      policyId: 'treasury-payments',
      environment: 'production',
      instanceId: 'instance-1',
      severity: 'HIGH',
      status: 'DRIFT_DETECTED',
      driftType: 'version_change',
      description: 'Policy version changed',
      baselineFingerprint: 'baseline-fp',
      observedFingerprint: 'observed-fp',
      baselineVersion: '1.0.0',
      observedVersion: '2.0.0',
      detectedAt: clock(),
      resolvedAt: undefined,
      resolutionAction: undefined,
      requiresOperatorAuthorization: true,
      evidence: {},
    };

    const rec = remediationManager.createRecommendation(finding);
    const unauthorized = remediationManager.authorizeRecommendation(rec, 'unauthorized-user');
    expect(unauthorized).toBeNull();
  });

  it('executes approved remediation', () => {
    const finding: DriftFinding = {
      findingId: 'finding-001',
      baselineId: 'baseline-001',
      policyId: 'treasury-payments',
      environment: 'production',
      instanceId: 'instance-1',
      severity: 'HIGH',
      status: 'DRIFT_DETECTED',
      driftType: 'version_change',
      description: 'Policy version changed',
      baselineFingerprint: 'baseline-fp',
      observedFingerprint: 'observed-fp',
      baselineVersion: '1.0.0',
      observedVersion: '2.0.0',
      detectedAt: clock(),
      resolvedAt: undefined,
      resolutionAction: undefined,
      requiresOperatorAuthorization: true,
      evidence: {},
    };

    const rec = remediationManager.createRecommendation(finding);
    remediationManager.authorizeRecommendation(rec, 'policy-admin');
    const executed = remediationManager.executeRecommendation(rec.recommendationId);
    expect(executed).not.toBeNull();
    expect(executed!.status).toBe('executed');
    expect(executed!.executedAt).toBeDefined();
  });

  it('generates compliance report', () => {
    // Register a baseline and an observed config with drift
    const baselineId = generateBaselineId('treasury-payments', '1.0.0', 'production');
    engine['approvedBaselines'].set(baselineId, {
      baselineId,
      policyId: 'treasury-payments',
      version: '1.0.0',
      fingerprint: 'abc123',
      environment: 'production',
      createdAt: clock(),
      createdBy: 'admin',
    });

    const finding = engine.detectDriftForConfiguration({
      policyId: 'treasury-payments',
      version: '2.0.0',
      fingerprint: 'def456',
      environment: 'production',
      instanceId: 'instance-1',
      lastObservedAt: clock(),
    });

    if (finding) {
      remediationManager.createRecommendation(finding);
    }

    const report = engine.generateComplianceReport('production');
    expect(report).toBeDefined();
    expect(report.environment).toBe('production');
    expect(report.totalInstances).toBeGreaterThanOrEqual(0);
    expect(report.bySeverity).toBeDefined();
    expect(report.byDriftType).toBeDefined();
    expect(report.findings).toBeDefined();
    expect(report.recommendations).toBeDefined();
    expect(report.summary).toBeDefined();
    expect(report.summary.complianceRate).toBeDefined();
  });

  it('instance monitor detects drift across instances', () => {
    const monitor = createInstanceMonitor(engine, ['instance-1', 'instance-2']);

    const configs: ObservedPolicyConfiguration[] = [
      createObservedConfig('treasury-payments', '1.0.0', 'production', 'instance-1', true, true),
      createObservedConfig('treasury-payments', '2.0.0', 'production', 'instance-2', false, false),
    ];

    const findings = monitor.monitorAll(configs);
    expect(findings.length).toBeGreaterThan(0);
    // instance-1 should be compliant, instance-2 should have drift
    const instance1Findings = findings.filter((f) => f.instanceId === 'instance-1');
    const instance2Findings = findings.filter((f) => f.instanceId === 'instance-2');
    expect(instance1Findings.length).toBe(0); // compliant
    expect(instance2Findings.length).toBeGreaterThan(0); // drift detected
  });

  it('generates report with correct severity counts', () => {
    // Register baseline
    const baselineId = generateBaselineId('treasury-payments', '1.0.0', 'production');
    engine['approvedBaselines'].set(baselineId, {
      baselineId,
      policyId: 'treasury-payments',
      version: '1.0.0',
      fingerprint: 'abc123',
      environment: 'production',
      createdAt: clock(),
      createdBy: 'admin',
    });

    // Create observations with different drift types
    const configs: ObservedPolicyConfiguration[] = [
      // Compliant
      createObservedConfig('treasury-payments', '1.0.0', 'production', 'instance-1', true, true),
      // Version change - CRITICAL
      createObservedConfig('treasury-payments', '2.0.0', 'production', 'instance-2', false, false),
      // Rule modification - HIGH
      createObservedConfig('treasury-payments', '1.0.0', 'production', 'instance-3', false, true),
    ];

    monitorAllDrift = () => engine.detectAllDrift();
    // Override to use our configs
    const originalDetect = engine.detectAllDrift;
    engine.detectAllDrift = () => {
      const results: DriftFinding[] = [];
      for (const config of configs) {
        const finding = engine.detectDriftForConfiguration(config);
        if (finding) results.push(finding);
      }
      return results;
    };

    const findings = engine.detectAllDrift();
    const report = engine.generateComplianceReport('production');

    expect(report.bySeverity.CRITICAL).toBeGreaterThanOrEqual(1);
    expect(report.bySeverity.HIGH).toBeGreaterThanOrEqual(1);
  });

  it('audit log records events', () => {
    auditLog.record({
      type: 'MONITORING_STARTED',
      policyId: 'treasury-payments',
      environment: 'production',
      instanceId: 'instance-1',
      actor: 'monitoring-system',
    });

    auditLog.record({
      type: 'DRIFT_DETECTED',
      policyId: 'treasury-payments',
      environment: 'production',
      instanceId: 'instance-1',
      findingId: 'finding-001',
      actor: 'monitoring-system',
      details: { driftType: 'version_change' },
    });

    const events = auditLog.getAllEvents();
    expect(events.length).toBe(2);
    expect(auditLog.hasEventType('MONITORING_STARTED')).toBe(true);
    expect(auditLog.hasEventType('DRIFT_DETECTED')).toBe(true);
  });

  it('audit log filters by policy and environment', () => {
    auditLog.record({
      type: 'MONITORING_STARTED',
      policyId: 'treasury-payments',
      environment: 'production',
      instanceId: 'instance-1',
    });

    auditLog.record({
      type: 'MONITORING_STARTED',
      policyId: 'treasury-payments',
      environment: 'staging',
      instanceId: 'instance-2',
    });

    const productionEvents = auditLog.getEventsForEnvironment('production');
    expect(productionEvents.length).toBe(1);
    expect(productionEvents[0].environment).toBe('production');

    const treasuryEvents = auditLog.getEventsForPolicy('treasury-payments');
    expect(treasuryEvents.length).toBe(2);
  });

  it('remediation manager tracks unresolved recommendations', () => {
    const finding: DriftFinding = {
      findingId: 'finding-001',
      baselineId: 'baseline-001',
      policyId: 'treasury-payments',
      environment: 'production',
      instanceId: 'instance-1',
      severity: 'HIGH',
      status: 'DRIFT_DETECTED',
      driftType: 'version_change',
      description: 'Policy version changed',
      baselineFingerprint: 'baseline-fp',
      observedFingerprint: 'observed-fp',
      baselineVersion: '1.0.0',
      observedVersion: '2.0.0',
      detectedAt: clock(),
      resolvedAt: undefined,
      resolutionAction: undefined,
      requiresOperatorAuthorization: true,
      evidence: {},
    };

    const rec = remediationManager.createRecommendation(finding);
    remediationManager.authorizeRecommendation(rec, 'policy-admin');

    const unresolved = remediationManager.getUnresolvedRecommendations();
    expect(unresolved.length).toBe(1);
    expect(unresolved[0].status).toBe('approved');
  });

  it('severity classifier functions work correctly', () => {
    expect(severityDisplayName('CRITICAL')).toBe('Critical');
    expect(severityDisplayName('LOW')).toBe('Low');
    expect(severityDisplayName('INFO')).toBe('Information');
    expect(isCriticalSeverity('CRITICAL')).toBe(true);
    expect(isCriticalSeverity('HIGH')).toBe(false);
    expect(isHighSeverity('HIGH')).toBe(true);
    expect(isHighSeverity('MEDIUM')).toBe(false);
    expect(isMediumSeverity('MEDIUM')).toBe(true);
    expect(isMediumSeverity('LOW')).toBe(false);
  });
});