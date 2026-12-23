import {
  DriftDetectionEngine,
  DriftMonitoringConfig,
  ObservedPolicyConfiguration,
  PolicyBaseline,
  DriftFinding,
  DriftSeverity,
  DriftStatus,
  RemediationRecommendation,
  DriftComplianceReport,
  createDriftDetectionEngine,
  createInstanceMonitor,
  createRemediationManager,
  createReportGenerator,
  defaultClock,
} from './';

import { createDriftAuditLog } from './audit-log';

// ============================================================
// Demo Data: Approved Baselines
// ============================================================

function createBaseline(
  policyId: string,
  version: string,
  environment: string,
  description: string,
): PolicyBaseline {
  const fingerprint = computeNormalizedPolicyFingerprint({
    version,
    name: policyId,
    description,
    rules: [],
    metadata: { schemaVersion: '1' },
  });

  return {
    baselineId: generateBaselineId(policyId, version, environment),
    policyId,
    version,
    fingerprint,
    environment,
    createdAt: defaultClock(),
    createdBy: 'policy-admin',
    description,
  };
}

// ============================================================
// Demo: Create drift detection engine
// ============================================================

function createEngine(): DriftDetectionEngine {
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

  const approvedBaselines = new Map<string, PolicyBaseline>();

  // Register baselines for three environments
  approvedBaselines.set(
    createBaseline('treasury-payments', '1.0.0', 'production',
      'Approved baseline for production treasury payments').baselineId,
    createBaseline('treasury-payments', '1.0.0', 'production',
      'Approved baseline for production treasury payments'),
  );
  approvedBaselines.set(
    createBaseline('treasury-payments', '2.0.0', 'staging',
      'Approved baseline for staging with EURC addition').baselineId,
    createBaseline('treasury-payments', '2.0.0', 'staging',
      'Approved baseline for staging with EURC addition'),
  );
  approvedBaselines.set(
    createBaseline('treasury-payments', '1.0.0', 'development',
      'Approved baseline for development instances').baselineId,
    createBaseline('treasury-payments', '1.0.0', 'development',
      'Approved baseline for development instances'),
  );

  // Note: No baseline for 'unknown-policy-payments' - will trigger unknown_policy drift

  return createDriftDetectionEngine({
    approvedBaselines,
    observedConfigurations: new Map(),
    config,
    clock: defaultClock,
  });
}

// ============================================================
// Demo: Observed configurations (some with drift)
// ============================================================

function createObservedConfig(
  policyId: string,
  version: string,
  environment: string,
  instanceId: string,
  fingerprintsMatch: boolean,
  versionMatches: boolean,
): ObservedPolicyConfiguration {
  const fingerprint = fingerprintsMatch
    ? computeNormalizedPolicyFingerprint({
        version,
        name: policyId,
        description: 'observed policy',
        rules: [],
        metadata: { schemaVersion: '1' },
      })
    : computeNormalizedPolicyFingerprint({
        version: version === '2.0.0' ? '1.0.0' : '2.0.0',
        name: policyId,
        description: 'observed policy with drift',
        rules: [],
        metadata: { schemaVersion: '1' },
      });

  return {
    policyId,
    version,
    fingerprint,
    environment,
    instanceId,
    lastObservedAt: defaultClock(),
    deploymentId: fingerprintsMatch ? 'dep-001' : undefined,
    metadata: { lastDeployedBy: 'auto-deploy' },
  };
}

// ============================================================
// Run the drift monitoring demonstration
// ============================================================

function runDriftDemo() {
  const engine = createEngine();
  const auditLog = createDriftAuditLog();
  const remediationManager = createRemediationManager(
    engine['config'],
    ['policy-admin', 'ops-team'],
  );
  const instanceMonitor = createInstanceMonitor(engine, ['instance-prod-1', 'instance-staging-1', 'instance-dev-1']);

  // Register observed configurations
  const configs: ObservedPolicyConfiguration[] = [
    // Production: matching baseline v1.0.0 - should be compliant
    createObservedConfig('treasury-payments', '1.0.0', 'production', 'instance-prod-1', true, true),

    // Staging: matching baseline v2.0.0 - should be compliant
    createObservedConfig('treasury-payments', '2.0.0', 'staging', 'instance-staging-1', true, true),

    // Development: matching baseline v1.0.0 - should be compliant
    createObservedConfig('treasury-payments', '1.0.0', 'development', 'instance-dev-1', true, true),

    // Production with outdated version - should detect version_change drift
    createObservedConfig('treasury-payments', '0.9.0', 'production', 'instance-prod-outdated', false, false),

    // Unknown policy - should detect unknown_policy drift
    createObservedConfig('unknown-policy-payments', '1.0.0', 'production', 'instance-prod-unknown', true, true),
  ];

  // Register all configurations
  for (const config of configs) {
    engine.registerObservedConfiguration(config);
    auditLog.record({
      type: 'MONITORING_STARTED',
      policyId: config.policyId,
      environment: config.environment,
      instanceId: config.instanceId,
      actor: 'monitoring-system',
    });
  }

  // Detect drift
  const findings = engine.detectAllDrift();

  // Generate remediation recommendations for each finding
  for (const finding of findings) {
    const rec = remediationManager.generateRemediationRecommendation(finding);
    const authorized = remediationManager.authorizeRecommendation(rec, 'policy-admin');
    remediationManager.executeRecommendation(authorized!.recommendationId);
    auditLog.record({
      type: 'DRIFT_DETECTED',
      policyId: finding.policyId,
      environment: finding.environment,
      instanceId: finding.instanceId,
      findingId: finding.findingId,
      actor: 'monitoring-system',
      details: { driftType: finding.driftType, severity: finding.severity },
    });
  }

  // Generate compliance report
  const report = engine.generateComplianceReport('production');

  // Output results
  const { formatDriftFindingConsole, formatRemediationRecommendationConsole, formatComplianceReportConsole } = createReportGenerator();

  console.log('=== Policy Drift Monitoring Demonstration ===\n');

  console.log('--- Detected Drift Findings ---');
  for (const finding of findings) {
    console.log(formatDriftFindingConsole(finding));
    console.log('');
  }

  console.log('--- Remediation Recommendations ---');
  for (const finding of findings) {
    const rec = remediationManager.generateRemediationRecommendation(finding);
    const authorized = remediationManager.authorizeRecommendation(rec, 'policy-admin');
    if (authorized) {
      remediationManager.executeRecommendation(authorized.recommendationId);
      console.log(formatRemediationRecommendationConsole(authorized));
    }
    console.log('');
  }

  console.log('--- Production Compliance Report ---');
  console.log(formatComplianceReportConsole(report));
  console.log('');

  // Audit summary
  const auditSummary = auditLog.countByType();
  console.log('--- Audit Event Summary ---');
  for (const [type, count] of Object.entries(auditSummary)) {
    console.log(`  ${type}: ${count}`);
  }
  console.log('');

  // Final compliance status
  console.log('--- Final Compliance Status ---');
  console.log(`Production compliance rate: ${report.summary.complianceRate.toFixed(2)}`);
  console.log(`Critical findings: ${report.summary.criticalFindings}`);
  console.log(`Resolved findings: ${report.summary.resolvedFindings}`);
  console.log(`Pending remediations: ${report.summary.pendingRemediations}`);
  console.log('');

  console.log('Disclaimer: Policy drift monitoring is application-level configuration monitoring only.');
  console.log('Detecting drift does not prove a transaction was executed or authorized on the Stellar ledger.');
  console.log('This demonstration uses deterministic offline fingerprinting and does not require live network access.');
}

// ============================================================
// Run if executed directly
// ============================================================

if (require.main === module) {
  runDriftDemo();
}

export { runDriftDemo, createEngine, createObservedConfig };
