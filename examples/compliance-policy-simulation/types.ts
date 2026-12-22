/**
 * Core types for the Compliance Policy Simulation & What-If Impact Analysis Engine (ISSUE-508).
 */

export type DecisionOutcome =
  | 'ALLOWED'
  | 'DENIED'
  | 'REQUIRES_ADDITIONAL_APPROVAL'
  | 'REQUIRES_MANUAL_REVIEW'
  | 'INSUFFICIENT_INFORMATION';

export type ImpactCategory =
  | 'NO_IMPACT'
  | 'NEWLY_DENIED'
  | 'NEWLY_PERMITTED'
  | 'APPROVAL_INCREASED'
  | 'APPROVAL_DECREASED'
  | 'MANUAL_REVIEW_ADDED'
  | 'MANUAL_REVIEW_REMOVED'
  | 'NEWLY_UNRESOLVED';

export type DatasetSourceType = 'HISTORICAL_SANITIZED' | 'SYNTHETIC';

export type StellarOperationCategory =
  | 'PAYMENT'
  | 'PATH_PAYMENT'
  | 'MANAGE_OFFER'
  | 'CREATE_ACCOUNT'
  | 'ACCOUNT_MERGE'
  | 'CHANGE_TRUST'
  | 'SET_OPTIONS'
  | 'INVOKE_HOST_FUNCTION';

export interface PolicyRule {
  readonly id: string;
  readonly description: string;
  readonly enabled: boolean;
  readonly priority: number;
  readonly condition: {
    readonly maxAmountWithoutApproval?: number;
    readonly minSignersRequired?: number;
    readonly restrictedOperations?: readonly StellarOperationCategory[];
    readonly requiredEvidenceTypes?: readonly string[];
    readonly requiresManualReviewAboveAmount?: number;
    readonly allowedNetworks?: readonly ('TESTNET' | 'PUBLIC' | 'FUTURENET')[];
  };
  readonly outcomeOnMatch: DecisionOutcome;
}

export interface PolicyConfiguration {
  readonly policyId: string;
  readonly version: string;
  readonly evaluatorVersion: string;
  readonly rules: readonly PolicyRule[];
  readonly defaultOutcome: DecisionOutcome;
}

export interface ScenarioInput {
  readonly scenarioId: string;
  readonly datasetVersion: string;
  readonly sourceType: DatasetSourceType;
  readonly operationCategory: StellarOperationCategory;
  readonly network: 'TESTNET' | 'PUBLIC' | 'FUTURENET';
  readonly environment: 'SANDBOX' | 'STAGING' | 'PRODUCTION_SHADOW';
  readonly amountXlm: number;
  readonly signerCount: number;
  readonly providedEvidenceTypes: readonly string[];
  readonly metadataComplete: boolean;
}

export interface EvaluationContext {
  readonly policyVersion: string;
  readonly evaluatorVersion: string;
  readonly simulationTimestamp: string;
}

export interface PolicyDecision {
  readonly scenarioId: string;
  readonly policyVersion: string;
  readonly outcome: DecisionOutcome;
  readonly triggeredRuleIds: readonly string[];
  readonly explanations: readonly string[];
  readonly incomplete: boolean;
  readonly missingFields: readonly string[];
}

export interface DecisionDifference {
  readonly scenarioId: string;
  readonly baselineOutcome: DecisionOutcome;
  readonly proposedOutcome: DecisionOutcome;
  readonly impactCategory: ImpactCategory;
  readonly affectedRuleIds: readonly string[];
  readonly reason: string;
}

export interface ImpactMetrics {
  readonly totalScenarios: number;
  readonly historicalCount: number;
  readonly syntheticCount: number;
  readonly affectedCount: number;
  readonly unchangedCount: number;
  readonly newlyDeniedCount: number;
  readonly newlyPermittedCount: number;
  readonly approvalWorkloadDelta: number;
  readonly denialRateDelta: number;
  readonly manualReviewDelta: number;
  readonly evidenceRequirementDelta: number;
  readonly potentiallyWeakenedCount: number;
  readonly coverageWarning: string | null;
}

export interface RegressionFinding {
  readonly scenarioId: string;
  readonly severity: 'CRITICAL' | 'WARNING';
  readonly code: string;
  readonly message: string;
}

export interface ReproducibilityMetadata {
  readonly simulationId: string;
  readonly baselinePolicyVersion: string;
  readonly proposedPolicyVersion: string;
  readonly datasetVersion: string;
  readonly evaluatorVersion: string;
  readonly inputFingerprint: string;
  readonly outputFingerprint: string;
}

export interface SimulationReport {
  readonly simulationId: string;
  readonly simulationTimestamp: string;
  readonly disclaimer: string;
  readonly baselineConfig: PolicyConfiguration;
  readonly proposedConfig: PolicyConfiguration;
  readonly baselineDecisions: readonly PolicyDecision[];
  readonly proposedDecisions: readonly PolicyDecision[];
  readonly differences: readonly DecisionDifference[];
  readonly impactMetrics: ImpactMetrics;
  readonly regressionFindings: readonly RegressionFinding[];
  readonly safetyWarnings: readonly string[];
  readonly reproducibility: ReproducibilityMetadata;
}
