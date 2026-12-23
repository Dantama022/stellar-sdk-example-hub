import {
  DriftFinding,
  RemediationRecommendation,
  DriftMonitoringConfig,
} from './types';
import { severityDisplayName, isCriticalSeverity, isHighSeverity } from './severity-classifier';

export class RemediationManager {
  private readonly config: DriftMonitoringConfig;
  private readonly authorizedOperators: Set<string>;
  private readonly recommendations = new Map<string, RemediationRecommendation>();

  constructor(config: DriftMonitoringConfig, authorizedOperators: Set<string>) {
    this.config = config;
    this.authorizedOperators = authorizedOperators;
  }

  /** Create a remediation recommendation */
  createRecommendation(finding: DriftFinding): RemediationRecommendation {
    return {
      recommendationId: `rec-${String(Math.random().toString(36).substr(2, 9)).padStart(9, '0')}`,
      findingId: finding.findingId,
      action: this.determineAction(finding),
      description: this.generateDescription(finding),
      requiresOperatorAuthorization: this.config.remediationRequiresAuthorization,
      createdAt: new Date().toISOString(),
    };
  }

  /** Authorize a remediation recommendation */
  authorizeRecommendation(
    recommendation: RemediationRecommendation,
    operatorId: string,
  ): RemediationRecommendation | null {
    if (!this.authorizedOperators.has(operatorId)) {
      return null;
    }

    const existing = this.recommendations.get(recommendation.recommendationId);
    if (existing) {
      return null; // Already authorized
    }

    const authorized: RemediationRecommendation = {
      ...recommendation,
      authorizedBy: operatorId,
      authorizedAt: new Date().toISOString(),
      status: 'approved',
    };

    this.recommendations.set(recommendation.recommendationId, authorized);
    return authorized;
  }

  /** Execute an approved remediation */
  executeRecommendation(
    recommendationId: string,
  ): RemediationRecommendation | null {
    const rec = this.recommendations.get(recommendationId);
    if (!rec) {
      return null;
    }
    if (rec.status !== 'approved') {
      return null;
    }

    const executed: RemediationRecommendation = {
      ...rec,
      executedAt: new Date().toISOString(),
      status: 'executed',
    };

    this.recommendations.set(recommendationId, executed);
    return executed;
  }

  /** Reject a remediation recommendation */
  rejectRecommendation(
    recommendationId: string,
    reason: string,
  ): RemediationRecommendation | null {
    const rec = this.recommendations.get(recommendationId);
    if (!rec) {
      return null;
    }

    const rejected: RemediationRecommendation = {
      ...rec,
      status: 'rejected',
    };

    this.recommendations.set(recommendationId, rejected);
    return rejected;
  }

  /** Get all recommendations for a finding */
  getRecommendations(findingId: string): RemediationRecommendation[] {
    return Array.from(this.recommendations.values()).filter(
      (r) => r.findingId === findingId,
    );
  }

  /** Get all recommendations */
  getAllRecommendations(): RemediationRecommendation[] {
    return Array.from(this.recommendations.values());
  }

  /** Determine the action for a finding */
  private determineAction(finding: DriftFinding): RemediationRecommendation['action'] {
    switch (finding.driftType) {
      case 'version_change':
        return 'restore_baseline';
      case 'rule_modification':
        return 'investigate_modification';
      case 'missing_rule':
        return 're_validate_policy';
      case 'unexpected_value':
        return 'reconcile_configuration';
      case 'incomplete_deployment':
        return 'reconcile_configuration';
      case 'unknown_policy':
        return 'investigate_modification';
      default:
        return 'investigate_modification';
    }
  }

  /** Generate description for a remediation recommendation */
  private generateDescription(finding: DriftFinding): string {
    const base = `Remediate ${finding.driftType} drift for policy "${finding.policyId}" in ${finding.environment}.`;
    const details = `Baseline: v${finding.baselineVersion} fingerprint ${finding.baselineFingerprint.substring(0, 16)}...${
      finding.observedFingerprint.substring(0, 16)
    }... Observed: v${finding.observedVersion}.`;

    return base + ' ' + details;
  }

  /** Check if a finding requires immediate operator attention */
  requiresOperatorUrgentAttention(finding: DriftFinding): boolean {
    return isCriticalSeverity(finding.severity) || isHighSeverity(finding.severity);
  }

  /** Get unresolved (pending/approved but not executed) recommendations */
  getUnresolvedRecommendations(): RemediationRecommendation[] {
    return Array.from(this.recommendations.values()).filter(
      (r) => r.status !== 'executed' && r.status !== 'rejected',
    );
  }
}

export function createRemediationManager(
  config: DriftMonitoringConfig,
  authorizedOperators: string[],
): RemediationManager {
  return new RemediationManager(config, new Set(authorizedOperators));
}
