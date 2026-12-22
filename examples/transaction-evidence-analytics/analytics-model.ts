import {
  AnalyticsReportId,
  EvidenceCategory,
  EvidenceRecord,
  MetricCategory,
  MetricDefinition,
  MetricResult,
  PolicyIdentifier,
  ReportingPeriod,
} from './types';

export class AnalyticsValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AnalyticsValidationError';
  }
}

const REPORT_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const MAX_REPORTING_WINDOW_DAYS = 366;

export const SUPPORTED_METRIC_CATEGORIES: readonly MetricCategory[] = [
  'policy_evaluation',
  'authorization',
  'transaction_submission',
  'ledger_outcome',
  'evidence_integrity',
  'evidence_retention',
  'access_activity',
] as const;

export const STANDARD_METRIC_DEFINITIONS: Record<string, MetricDefinition> = {
  total_workflows_evaluated: {
    id: 'total_workflows_evaluated',
    name: 'Total Workflows Evaluated',
    category: 'policy_evaluation',
    kind: 'count',
    description: 'Count of unique transaction workflows with at least one authorized evidence record.',
    calculationMethod: 'COUNT(DISTINCT workflowId)',
    unit: 'workflows',
    scope: 'application_compliance',
  },
  policy_approval_rate: {
    id: 'policy_approval_rate',
    name: 'Policy Approval Rate',
    category: 'policy_evaluation',
    kind: 'percentage',
    description: 'Percentage of evaluated policy decisions resulting in approval.',
    calculationMethod: '(approvedCount / evaluatedDecisionCount) * 100',
    numeratorDescription: 'Records with evaluationOutcome = approved',
    denominatorDescription: 'Records with a recorded evaluationOutcome (approved, rejected, manual_review, indeterminate)',
    unit: 'percent',
    scope: 'application_compliance',
  },
  policy_rejection_rate: {
    id: 'policy_rejection_rate',
    name: 'Policy Rejection Rate',
    category: 'policy_evaluation',
    kind: 'percentage',
    description: 'Percentage of evaluated policy decisions resulting in rejection.',
    calculationMethod: '(rejectedCount / evaluatedDecisionCount) * 100',
    numeratorDescription: 'Records with evaluationOutcome = rejected',
    denominatorDescription: 'Records with a recorded evaluationOutcome',
    unit: 'percent',
    scope: 'application_compliance',
  },
  policy_manual_review_rate: {
    id: 'policy_manual_review_rate',
    name: 'Manual Review Rate',
    category: 'policy_evaluation',
    kind: 'percentage',
    description: 'Percentage of evaluated policy decisions routed to manual review.',
    calculationMethod: '(manualReviewCount / evaluatedDecisionCount) * 100',
    numeratorDescription: 'Records with evaluationOutcome = manual_review',
    denominatorDescription: 'Records with a recorded evaluationOutcome',
    unit: 'percent',
    scope: 'application_compliance',
  },
  evaluation_duration_avg_ms: {
    id: 'evaluation_duration_avg_ms',
    name: 'Average Evaluation Duration',
    category: 'policy_evaluation',
    kind: 'average',
    description: 'Mean processing duration in milliseconds across records reporting duration.',
    calculationMethod: 'SUM(processingDurationMs) / COUNT(records with processingDurationMs)',
    unit: 'ms',
    scope: 'application_compliance',
  },
  authorization_completion_rate: {
    id: 'authorization_completion_rate',
    name: 'Authorization Completion Rate',
    category: 'authorization',
    kind: 'percentage',
    description: 'Percentage of unique workflows reaching authorized or later status.',
    calculationMethod: '(authorizedOrLaterWorkflows / totalUniqueWorkflows) * 100',
    numeratorDescription: 'Unique workflows in authorized, submitted, or confirmed status',
    denominatorDescription: 'All unique workflows in the filtered dataset',
    unit: 'percent',
    scope: 'application_compliance',
  },
  submission_rate: {
    id: 'submission_rate',
    name: 'Transaction Submission Rate',
    category: 'transaction_submission',
    kind: 'percentage',
    description: 'Percentage of unique workflows that reached transaction submission.',
    calculationMethod: '(submittedOrConfirmedWorkflows / totalUniqueWorkflows) * 100',
    numeratorDescription: 'Unique workflows in submitted or confirmed status',
    denominatorDescription: 'All unique workflows in the filtered dataset',
    unit: 'percent',
    scope: 'application_compliance',
  },
  ledger_confirmation_rate: {
    id: 'ledger_confirmation_rate',
    name: 'Ledger Confirmation Reference Rate',
    category: 'ledger_outcome',
    kind: 'percentage',
    description:
      'Percentage of submitted workflows with a recorded Stellar ledger confirmation reference. Distinct from application policy approval.',
    calculationMethod: '(confirmedWorkflows / submittedWorkflows) * 100',
    numeratorDescription: 'Submitted workflows with ledgerConfirmed = true',
    denominatorDescription: 'Workflows that reached submitted or confirmed status',
    unit: 'percent',
    scope: 'stellar_ledger_reference',
  },
  evidence_completeness_rate: {
    id: 'evidence_completeness_rate',
    name: 'Evidence Completeness Rate',
    category: 'evidence_integrity',
    kind: 'percentage',
    description: 'Average completeness score across deduplicated evidence records expressed as a percentage.',
    calculationMethod: 'AVG(completenessScore) * 100',
    numeratorDescription: 'Sum of completenessScore across deduplicated records',
    denominatorDescription: 'Total deduplicated evidence records',
    unit: 'percent',
    scope: 'application_compliance',
  },
  integrity_valid_rate: {
    id: 'integrity_valid_rate',
    name: 'Evidence Integrity Valid Rate',
    category: 'evidence_integrity',
    kind: 'percentage',
    description: 'Percentage of evidence records with a valid cryptographic integrity verification outcome.',
    calculationMethod: '(validCount / totalRecords) * 100',
    numeratorDescription: 'Records with integrityStatus = valid',
    denominatorDescription: 'Total deduplicated evidence records',
    unit: 'percent',
    scope: 'application_compliance',
  },
  integrity_failure_rate: {
    id: 'integrity_failure_rate',
    name: 'Evidence Integrity Failure Rate',
    category: 'evidence_integrity',
    kind: 'percentage',
    description: 'Percentage of evidence records that failed integrity verification (excludes missing/unverifiable).',
    calculationMethod: '(invalidCount / totalRecords) * 100',
    numeratorDescription: 'Records with integrityStatus = invalid',
    denominatorDescription: 'Total deduplicated evidence records',
    unit: 'percent',
    scope: 'application_compliance',
  },
  retention_preservation_hold_count: {
    id: 'retention_preservation_hold_count',
    name: 'Preservation Hold Count',
    category: 'evidence_retention',
    kind: 'count',
    description: 'Number of evidence records currently under an active preservation hold.',
    calculationMethod: 'COUNT(records where retentionStatus = preservation_hold or preservationHold = true)',
    unit: 'records',
    scope: 'application_compliance',
  },
  total_access_events: {
    id: 'total_access_events',
    name: 'Total Evidence Access Events',
    category: 'access_activity',
    kind: 'count',
    description: 'Total recorded evidence access events across authorized records.',
    calculationMethod: 'SUM(accessEventsCount)',
    unit: 'events',
    scope: 'application_compliance',
  },
  unauthorized_access_attempt_count: {
    id: 'unauthorized_access_attempt_count',
    name: 'Unauthorized Access Attempts',
    category: 'access_activity',
    kind: 'count',
    description: 'Total recorded unauthorized access attempts across authorized evidence records.',
    calculationMethod: 'SUM(unauthorizedAccessAttempts)',
    unit: 'attempts',
    scope: 'application_compliance',
  },
};

export function validateReportId(reportId: AnalyticsReportId): void {
  if (typeof reportId !== 'string' || !REPORT_ID_PATTERN.test(reportId)) {
    throw new AnalyticsValidationError(
      `Invalid reportId "${String(reportId)}": must match ${REPORT_ID_PATTERN.source}`,
    );
  }
}

export function validateReportingPeriod(
  period: ReportingPeriod,
  maxWindowDays: number = MAX_REPORTING_WINDOW_DAYS,
): void {
  if (!period || typeof period.start !== 'string' || typeof period.end !== 'string') {
    throw new AnalyticsValidationError('ReportingPeriod must include start and end ISO timestamps');
  }
  const startMs = Date.parse(period.start);
  const endMs = Date.parse(period.end);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    throw new AnalyticsValidationError('ReportingPeriod start and end must be valid ISO-8601 dates');
  }
  if (startMs >= endMs) {
    throw new AnalyticsValidationError('ReportingPeriod start must be strictly before end');
  }
  const spanDays = (endMs - startMs) / (1000 * 60 * 60 * 24);
  if (spanDays > maxWindowDays) {
    throw new AnalyticsValidationError(
      `ReportingPeriod span (${spanDays.toFixed(1)} days) exceeds bounded window of ${maxWindowDays} days`,
    );
  }
}

export function validatePolicyIdentifier(policy: PolicyIdentifier): void {
  if (!policy.policyId.trim() || !policy.version.trim()) {
    throw new AnalyticsValidationError('PolicyIdentifier requires non-empty policyId and version');
  }
}

export function validateMetricDefinition(def: MetricDefinition): void {
  if (!def.id.trim() || !def.name.trim()) {
    throw new AnalyticsValidationError('MetricDefinition requires non-empty id and name');
  }
  if (!SUPPORTED_METRIC_CATEGORIES.includes(def.category)) {
    throw new AnalyticsValidationError(`Unsupported metric category: ${def.category}`);
  }
  if (!def.description.trim() || !def.calculationMethod.trim()) {
    throw new AnalyticsValidationError(
      `MetricDefinition "${def.id}" must include description and calculationMethod`,
    );
  }
}

export function validateMetricResult(result: MetricResult): void {
  if (!result.definitionId.trim()) {
    throw new AnalyticsValidationError('MetricResult requires definitionId');
  }
  if (result.sampleSize < 0 || !Number.isInteger(result.sampleSize)) {
    throw new AnalyticsValidationError('MetricResult sampleSize must be a non-negative integer');
  }
  if (result.value !== null && !Number.isFinite(result.value)) {
    throw new AnalyticsValidationError('MetricResult value must be finite or null');
  }
}

const VALID_CATEGORIES = new Set<EvidenceCategory>(SUPPORTED_METRIC_CATEGORIES);

export function validateEvidenceRecord(record: EvidenceRecord): void {
  if (!record.evidenceId.trim()) {
    throw new AnalyticsValidationError('EvidenceRecord requires non-empty evidenceId');
  }
  if (!record.workflowId.trim()) {
    throw new AnalyticsValidationError(`EvidenceRecord "${record.evidenceId}" requires workflowId`);
  }
  if (!VALID_CATEGORIES.has(record.category)) {
    throw new AnalyticsValidationError(
      `EvidenceRecord "${record.evidenceId}" has invalid category "${record.category}"`,
    );
  }
  if (!Number.isFinite(Date.parse(record.timestamp))) {
    throw new AnalyticsValidationError(
      `EvidenceRecord "${record.evidenceId}" has invalid timestamp "${record.timestamp}"`,
    );
  }
  if (
    typeof record.completenessScore !== 'number' ||
    !Number.isFinite(record.completenessScore) ||
    record.completenessScore < 0 ||
    record.completenessScore > 1
  ) {
    throw new AnalyticsValidationError(
      `EvidenceRecord "${record.evidenceId}" completenessScore must be between 0 and 1`,
    );
  }
}
