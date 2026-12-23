import { TransactionPolicy } from '../transaction-policy-engine/types';
import { PolicyVersionRecord } from '../transaction-policy-regression-testing/types';

export type DriftSeverity = 'INFO' | 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type DriftStatus = 'COMPLIANT' | 'DRIFT_DETECTED' | 'UNKNOWN' | 'UNAVAILABLE';

export interface PolicyBaseline {
  baselineId: string;
  policyId: string;
  version: string;
  fingerprint: string;
  environment: string;
  createdAt: string;
  createdBy: string;
  description?: string;
  metadata?: Record<string, unknown>;
}

export interface ObservedPolicyConfiguration {
  policyId: string;
  version: string;
  fingerprint: string;
  environment: string;
  instanceId: string;
  lastObservedAt: string;
  deploymentId?: string;
  metadata?: Record<string, unknown>;
}

export interface DriftFinding {
  findingId: string;
  baselineId: string;
  policyId: string;
  environment: string;
  instanceId: string;
  severity: DriftSeverity;
  status: DriftStatus;
  driftType: 'version_change' | 'rule_modification' | 'missing_rule' | 'unexpected_value' | 'incomplete_deployment' | 'unknown_policy';
  description: string;
  baselineFingerprint: string;
  observedFingerprint: string;
  baselineVersion: string;
  observedVersion: string;
  detectedAt: string;
  resolvedAt?: string;
  resolutionAction?: string;
  requiresOperatorAuthorization: boolean;
  operatorAuthorizationId?: string;
  evidence: Record<string, unknown>;
}

export interface DriftAuditEvent {
  eventId: string;
  type: 'BASELINE_CREATED' | 'BASELINE_UPDATED' | 'DRIFT_DETECTED' | 'DRIFT_RESOLVED' | 'MONITORING_STARTED' | 'MONITORING_STOPPED' | 'REMEDIATION_INITIATED' | 'REMEDIATION_COMPLETED';
  timestamp: string;
  baselineId?: string;
  policyId: string;
  environment: string;
  instanceId?: string;
  findingId?: string;
  actor?: string;
  details: Record<string, unknown>;
}

export interface DriftMonitoringConfig {
  monitoringIntervalMs: number;
  minimumObservationSamples: number;
  severityThresholds: {
    versionChange: DriftSeverity;
    ruleModification: DriftSeverity;
    missingRule: DriftSeverity;
    unexpectedValue: DriftSeverity;
    incompleteDeployment: DriftSeverity;
    unknownPolicy: DriftSeverity;
  };
  duplicateSuppressionWindowMs: number;
  remediationRequiresAuthorization: boolean;
}

export interface RemediationRecommendation {
  recommendationId: string;
  findingId: string;
  action: 'restore_baseline' | 're_validate_policy' | 'reconcile_configuration' | 'investigate_modification' | 'pause_promotion';
  description: string;
  requiresOperatorAuthorization: boolean;
  authorizedBy?: string;
  authorizedAt?: string;
  executedAt?: string;
  status: 'pending' | 'approved' | 'executed' | 'rejected';
  createdAt: string;
}

export interface DriftComplianceReport {
  reportId: string;
  generatedAt: string;
  environment: string;
  totalInstances: number;
  compliantInstances: number;
  driftDetectedInstances: number;
  unknownInstances: number;
  bySeverity: Record<DriftSeverity, number>;
  byDriftType: Record<string, number>;
  findings: DriftFinding[];
  recommendations: RemediationRecommendation[];
  summary: {
    complianceRate: number;
    criticalFindings: number;
    resolvedFindings: number;
    pendingRemediations: number;
  };
}

export interface DriftDetectionEngineOptions {
  approvedBaselines: Map<string, PolicyBaseline>;
  observedConfigurations: Map<string, ObservedPolicyConfiguration>;
  config: DriftMonitoringConfig;
  clock?: () => string;
}
