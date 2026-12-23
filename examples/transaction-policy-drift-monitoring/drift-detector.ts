import {
  DriftSeverity,
  DriftStatus,
  DriftFinding,
  DriftDetectionEngineOptions,
  ObservedPolicyConfiguration,
  PolicyBaseline,
  DriftMonitoringConfig,
} from './types';
import { detectPolicyDrift, classifyDriftSeverity, generateFindingId, generateBaselineId } from './fingerprint';

export class DriftDetectionEngine {
  private readonly approvedBaselines: Map<string, PolicyBaseline>;
  private readonly observedConfigurations: Map<string, ObservedPolicyConfiguration>;
  private readonly config: DriftMonitoringConfig;
  private readonly clock: () => string;
  private readonly lastFindings = new Map<string, string>(); // instanceId -> last findingId for duplicate suppression
  private readonly duplicateSuppressor = new Map<string, number>(); // findingId -> timestamp for dedup window

  constructor(options: DriftDetectionEngineOptions) {
    this.approvedBaselines = options.approvedBaselines;
    this.observedConfigurations = options.observedConfigurations;
    this.config = options.config;
    this.clock = options.clock ?? (() => new Date().toISOString());
  }

  /** Register an observed policy configuration for monitoring */
  registerObservedConfiguration(config: ObservedPolicyConfiguration): void {
    const key = `${config.policyId}@${config.environment}@${config.instanceId}`;
    this.observedConfigurations.set(key, config);
  }

  /** Get an observed configuration */
  getObservedConfiguration(
    policyId: string,
    environment: string,
    instanceId: string,
  ): ObservedPolicyConfiguration | null {
    const key = `${policyId}@${environment}@${instanceId}`;
    return this.observedConfigurations.get(key) ?? null;
  }

  /** Detect drift for a single observed configuration against approved baselines */
  detectDriftForConfiguration(
    observed: ObservedPolicyConfiguration,
  ): DriftFinding | null {
    // Find approved baselines for this policy/environment
    const baselineKeys = Array.from(this.approvedBaselines.keys()).filter(
      (key) => key.startsWith(`${observed.policyId}@`),
    );

    if (baselineKeys.length === 0) {
      // No baseline exists - this is drift (unknown policy)
      const finding: DriftFinding = {
        findingId: generateFindingId(),
        baselineId: 'none',
        policyId: observed.policyId,
        environment: observed.environment,
        instanceId: observed.instanceId,
        severity: 'CRITICAL',
        status: 'DRIFT_DETECTED',
        driftType: 'unknown_policy',
        description: `No approved baseline found for policy "${observed.policyId}" in environment "${observed.environment}".`,
        baselineFingerprint: '',
        observedFingerprint: observed.fingerprint,
        baselineVersion: '',
        observedVersion: observed.version,
        detectedAt: this.clock(),
        requiresOperatorAuthorization: this.config.remediationRequiresAuthorization,
        evidence: {
          observedPolicyId: observed.policyId,
          observedVersion: observed.version,
          observedFingerprint: observed.fingerprint,
          note: 'No approved baseline configured.',
        },
      };

      return finding;
    }

    // Check each baseline
    for (const baselineKey of baselineKeys) {
      const baseline = this.approvedBaselines.get(baselineKey)!;
      const driftResult = detectPolicyDrift(baseline, observed);

      if (driftResult.driftDetected) {
        const finding: DriftFinding = {
          findingId: generateFindingId(),
          baselineId: baseline.baselineId,
          policyId: observed.policyId,
          environment: observed.environment,
          instanceId: observed.instanceId,
          severity: driftResult.severity,
          status: 'DRIFT_DETECTED',
          driftType: driftResult.driftType!,
          description: driftResult.description,
          baselineFingerprint: baseline.fingerprint,
          observedFingerprint: observed.fingerprint,
          baselineVersion: baseline.version,
          observedVersion: observed.version,
          detectedAt: this.clock(),
          requiresOperatorAuthorization: this.config.remediationRequiresAuthorization,
          evidence: {
            baselineId: baseline.baselineId,
            baselineVersion: baseline.version,
            baselineFingerprint: baseline.fingerprint,
            observedPolicyId: observed.policyId,
            observedVersion: observed.version,
            observedFingerprint: observed.fingerprint,
            observedInstance: observed.instanceId,
          },
        };

        // Check duplicate suppression
        const dedupKey = `${observed.policyId}@${observed.environment}@${observed.instanceId}`;
        const lastFindingId = this.lastFindings.get(dedupKey);
        const lastFindingTimestamp = this.duplicateSuppressor.get(lastFindingId ?? '');
        const now = this.clock();

        if (lastFindingId && lastFindingTimestamp) {
          // Check if we're within the duplicate suppression window
          const windowMs = this.config.duplicateSuppressionWindowMs || 300_000; // 5 min default
          // We need to compare timestamps - simplify: if same drift type recently, suppress
          const isDuplicate = lastFindingId.includes(driftResult.driftType!);
          if (!isDuplicate) {
            this.lastFindings.set(dedupKey, finding.findingId);
            this.duplicateSuppressor.set(finding.findingId, Date.now());
            return finding;
          }
        } else {
          this.lastFindings.set(dedupKey, finding.findingId);
          this.duplicateSuppressor.set(finding.findingId, Date.now());
          return finding;
        }
      }
    }

    // No drift detected across any baseline - compliant
    return null;
  }

  /** Run drift detection across all observed configurations */
  detectAllDrift(): DriftFinding[] {
    const findings: DriftFinding[] = [];

    for (const [key, observed] of this.observedConfigurations.entries()) {
      const finding = this.detectDriftForConfiguration(observed);
      if (finding) {
        findings.push(finding);
      }
    }

    return findings;
  }

  /** Classify severity for a drift type */
  classifySeverity(driftType: string, hasCriticalRulesChanged: boolean = false, affectsAuthorization: boolean = false): DriftSeverity {
    return classifyDriftSeverity(driftType, hasCriticalRulesChanged, affectsAuthorization);
  }

  /** Generate remediation recommendations for a finding */
  generateRemediationRecommendation(finding: DriftFinding): RemediationRecommendation {
    let action: 'restore_baseline' | 're_validate_policy' | 'reconcile_configuration' | 'investigate_modification' | 'pause_promotion';
    let description: string;

    switch (finding.driftType) {
      case 'version_change':
        action = 'restore_baseline';
        description = `Restore policy "${finding.policyId}" to approved version "${finding.baselineVersion}" in ${finding.environment}.`;
        break;
      case 'rule_modification':
        action = 'investigate_modification';
        description = `Investigate and potentially restore rule definitions for "${finding.policyId}" in ${finding.environment}. Fingerprint changed from "${finding.baselineFingerprint}" to "${finding.observedFingerprint}".`;
        break;
      case 'missing_rule':
        action = 're_validate_policy';
        description = `Re-validate policy "${finding.policyId}" rules in ${finding.environment}. Missing mandatory rule(s) detected.`;
        break;
      case 'unexpected_value':
        action = 'reconcile_configuration';
        description = `Reconcile unexpected configuration values for "${finding.policyId}" in ${finding.environment}.`;
        break;
      case 'incomplete_deployment':
        action = 'reconcile_configuration';
        description = `Complete policy deployment for "${finding.policyId}" in ${finding.environment}. Deployment is incomplete.`;
        break;
      case 'unknown_policy':
        action = 'investigate_modification';
        description = `Investigate unknown policy "${finding.policyId}" in ${finding.environment}. No approved baseline exists.`;
        break;
      default:
        action = 'investigate_modification';
        description = `Investigate drift for "${finding.policyId}" in ${finding.environment}.`;
    }

    return {
      recommendationId: generateFindingId(),
      findingId: finding.findingId,
      action,
      description,
      requiresOperatorAuthorization: this.config.remediationRequiresAuthorization,
      createdAt: this.clock(),
    };
  }

  /** Generate compliance report for an environment */
  generateComplianceReport(environment: string): DriftComplianceReport {
    const relevantFindings = this.detectAllDrift().filter(
      (f) => f.environment === environment,
    );

    const allObserved = Array.from(this.observedConfigurations.values()).filter(
      (c) => c.environment === environment,
    );

    const totalInstances = allObserved.length;
    const compliantInstances = allObserved.length - relevantFindings.length;
    const driftDetectedInstances = relevantFindings.length;
    const unknownInstances = relevantFindings.filter(
      (f) => f.driftType === 'unknown_policy',
    ).length;

    // Count by severity
    const bySeverity: Record<DriftSeverity, number> = {
      INFO: 0,
      LOW: 0,
      MEDIUM: 0,
      HIGH: 0,
      CRITICAL: 0,
    };
    for (const finding of relevantFindings) {
      bySeverity[finding.severity] = (bySeverity[finding.severity] ?? 0) + 1;
    }

    // Count by drift type
    const byDriftType: Record<string, number> = {};
    for (const finding of relevantFindings) {
      byDriftType[finding.driftType] = (byDriftType[finding.driftType] ?? 0) + 1;
    }

    // Generate recommendations
    const recommendations: RemediationRecommendation[] = [];
    for (const finding of relevantFindings) {
      const rec = this.generateRemediationRecommendation(finding);
      recommendations.push(rec);
    }

    const resolvedFindings = relevantFindings.filter(
      (f) => f.resolvedAt !== undefined,
    ).length;
    const pendingRemediations = recommendations.filter(
      (r) => r.status === 'pending',
    ).length;

    const complianceRate = totalInstances > 0
      ? compliantInstances / totalInstances
      : 1;

    return {
      reportId: generateFindingId(),
      generatedAt: this.clock(),
      environment,
      totalInstances,
      compliantInstances,
      driftDetectedInstances,
      unknownInstances,
      bySeverity,
      byDriftType,
      findings: relevantFindings,
      recommendations,
      summary: {
        complianceRate,
        criticalFindings: bySeverity.CRITICAL,
        resolvedFindings: resolvedFindings,
        pendingRemediations,
      },
    };
  }
}

export function createDriftDetectionEngine(
  options: DriftDetectionEngineOptions,
): DriftDetectionEngine {
  return new DriftDetectionEngine(options);
}
