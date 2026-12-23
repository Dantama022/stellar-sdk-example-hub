/**
 * Normalizes raw incident alerts and ISSUE-554 AnomalyFinding records into
 * validated NormalizedIncidentSignal objects without losing original context,
 * and constructs IncidentRecord instances with audit history (ISSUE-555).
 */
import type { AnomalyFinding, AnomalyPattern } from './anomaly-types';
import {
  IncidentCategory,
  IncidentRecord,
  IncidentSeverity,
  NormalizedIncidentSignal,
  RawIncidentSignal,
  SignalNormalizationResult,
  SignalValidationError,
  higherSeverity,
  parseIncidentTimestampMs,
  uniqueSortedStrings,
} from './incident-types';

const SEVERITY_MAP: Record<string, IncidentSeverity> = {
  critical: 'critical',
  crit: 'critical',
  fatal: 'critical',
  sev1: 'critical',
  p1: 'critical',
  high: 'high',
  major: 'high',
  error: 'high',
  sev2: 'high',
  p2: 'high',
  medium: 'medium',
  moderate: 'medium',
  warn: 'medium',
  warning: 'medium',
  sev3: 'medium',
  p3: 'medium',
  low: 'low',
  minor: 'low',
  info: 'low',
  sev4: 'low',
  p4: 'low',
};

const CATEGORY_MAP: Record<string, IncidentCategory> = {
  audit_ingestion: 'audit_ingestion',
  audit_event_ingestion: 'audit_ingestion',
  processing_delay: 'audit_ingestion',
  processing_delay_spike: 'audit_ingestion',
  transaction_processing: 'transaction_processing',
  tx_processing: 'transaction_processing',
  failure_rate_increase: 'transaction_processing',
  evidence_storage: 'evidence_storage',
  evidence_retrieval: 'evidence_retrieval',
  retrieval_success_drop: 'evidence_retrieval',
  latency_performance: 'latency_performance',
  latency: 'latency_performance',
  latency_anomaly: 'latency_performance',
  queue_backlog: 'queue_backlog',
  queue_backlog_growth: 'queue_backlog',
  availability: 'availability',
  availability_change: 'availability',
  service_availability: 'availability',
  dependency_outage: 'dependency_outage',
  dependency_degradation: 'dependency_outage',
  dependency_health: 'dependency_outage',
  telemetry_gap: 'telemetry_gap',
  irregular_interval: 'telemetry_gap',
  compliance_integrity: 'compliance_integrity',
  integrity: 'compliance_integrity',
};

const PATTERN_TO_CATEGORY: Record<AnomalyPattern, IncidentCategory> = {
  processing_delay_spike: 'audit_ingestion',
  retrieval_success_drop: 'evidence_retrieval',
  latency_anomaly: 'latency_performance',
  queue_backlog_growth: 'queue_backlog',
  availability_change: 'availability',
  failure_rate_increase: 'transaction_processing',
  dependency_degradation: 'dependency_outage',
  irregular_interval: 'telemetry_gap',
  generic_anomaly: 'unknown',
};

function normalizeServiceToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/** Validates and normalizes an untrusted incident signal payload. */
export function normalizeIncidentSignal(rawInput: unknown): SignalNormalizationResult {
  const errors: SignalValidationError[] = [];
  const transformations: string[] = [];

  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    return {
      valid: false,
      errors: [
        {
          field: 'root',
          code: 'malformed_signal',
          message: 'Incident signal must be a non-null JSON object.',
          recommendedAction: 'Emit structured signal objects matching RawIncidentSignal.',
        },
      ],
      originalSignal: rawInput,
    };
  }

  const raw = rawInput as RawIncidentSignal;

  const signalId = typeof raw.signalId === 'string' && raw.signalId.trim() ? raw.signalId.trim() : '';
  if (!signalId) {
    errors.push({
      field: 'signalId',
      code: 'missing_signal_id',
      message: 'signalId must be a non-empty string.',
      recommendedAction: 'Assign a stable unique identifier to every incoming signal.',
    });
  }

  const sourceSystem =
    typeof raw.sourceSystem === 'string' && raw.sourceSystem.trim()
      ? raw.sourceSystem.trim()
      : '';
  if (!sourceSystem) {
    errors.push({
      field: 'sourceSystem',
      code: 'missing_source_system',
      message: 'sourceSystem must be a non-empty string.',
      recommendedAction: 'Include the emitting alert or telemetry system identifier.',
    });
  }

  const rawSeverity = typeof raw.severity === 'string' ? raw.severity.trim() : '';
  const severity = SEVERITY_MAP[rawSeverity.toLowerCase()];
  if (!severity) {
    errors.push({
      field: 'severity',
      code: 'invalid_severity',
      message: `Unrecognized severity "${String(raw.severity)}".`,
      recommendedAction: 'Map severity to critical, high, medium, or low (or P1-P4 / SEV1-SEV4).',
    });
  } else if (rawSeverity !== severity) {
    transformations.push(`severity "${rawSeverity}" -> "${severity}"`);
  }

  const rawCategory = typeof raw.category === 'string' ? raw.category.trim() : '';
  const categoryKey = rawCategory.toLowerCase().replace(/[\s-]+/g, '_');
  const category: IncidentCategory = rawCategory
    ? CATEGORY_MAP[categoryKey] ?? 'unknown'
    : 'unknown';
  if (!rawCategory) {
    errors.push({
      field: 'category',
      code: 'missing_category',
      message: 'category must be a non-empty string.',
      recommendedAction: 'Provide a recognized IncidentCategory value.',
    });
  } else if (rawCategory !== category) {
    transformations.push(`category "${rawCategory}" -> "${category}"`);
  }

  const rawServiceIds: string[] = [];
  const normalizedServiceIds: string[] = [];
  if (!Array.isArray(raw.serviceIds) || raw.serviceIds.length === 0) {
    errors.push({
      field: 'serviceIds',
      code: 'missing_service_ids',
      message: 'serviceIds must be a non-empty array of service identifiers.',
      recommendedAction: 'Specify at least one affected service identifier.',
    });
  } else {
    for (const item of raw.serviceIds) {
      if (typeof item !== 'string' || !item.trim()) {
        errors.push({
          field: 'serviceIds',
          code: 'invalid_service_id',
          message: `Service identifier "${String(item)}" must be a non-empty string.`,
          recommendedAction: 'Remove blank or non-string entries from serviceIds.',
        });
        continue;
      }
      rawServiceIds.push(item);
      const token = normalizeServiceToken(item);
      normalizedServiceIds.push(token);
      if (token !== item) {
        transformations.push(`serviceId "${item}" -> "${token}"`);
      }
    }
  }

  let timestampUtc = '';
  let timestampMs = 0;
  if (typeof raw.timestamp !== 'string' || !raw.timestamp.trim()) {
    errors.push({
      field: 'timestamp',
      code: 'missing_timestamp',
      message: 'timestamp must be a non-empty ISO-8601 string.',
      recommendedAction: 'Provide a UTC ISO-8601 timestamp ending with "Z".',
    });
  } else if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/i.test(
      raw.timestamp.trim(),
    )
  ) {
    errors.push({
      field: 'timestamp',
      code: 'invalid_timestamp',
      message: `timestamp "${raw.timestamp}" must be ISO-8601 with an explicit timezone offset or "Z".`,
      recommendedAction: 'Emit timestamps in UTC ISO-8601 format (e.g. 2026-12-22T12:00:00.000Z).',
    });
  } else {
    try {
      timestampMs = parseIncidentTimestampMs(raw.timestamp.trim());
      timestampUtc = new Date(timestampMs).toISOString();
      if (raw.timestamp.trim() !== timestampUtc) {
        transformations.push(`timestamp "${raw.timestamp}" -> "${timestampUtc}"`);
      }
    } catch {
      errors.push({
        field: 'timestamp',
        code: 'invalid_timestamp',
        message: `timestamp "${raw.timestamp}" could not be parsed.`,
        recommendedAction: 'Fix calendar date/time components.',
      });
    }
  }

  const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : '';
  if (!title) {
    errors.push({
      field: 'title',
      code: 'missing_title',
      message: 'title must be a non-empty string.',
      recommendedAction: 'Provide a concise summary title for the incident signal.',
    });
  }

  const description =
    typeof raw.description === 'string' && raw.description.trim()
      ? raw.description.trim()
      : title;

  const dependencies = Array.isArray(raw.dependencies)
    ? uniqueSortedStrings(
        raw.dependencies
          .filter((d): d is string => typeof d === 'string')
          .map(normalizeServiceToken),
      )
    : [];

  const metadata =
    raw.metadata && typeof raw.metadata === 'object' && !Array.isArray(raw.metadata)
      ? { ...(raw.metadata as Record<string, unknown>) }
      : {};

  if (errors.length > 0 || !severity) {
    return { valid: false, errors, originalSignal: rawInput };
  }

  return {
    valid: true,
    errors: [],
    originalSignal: rawInput,
    signal: {
      signalId,
      sourceSystem,
      severity,
      rawSeverity,
      category,
      rawCategory,
      serviceIds: uniqueSortedStrings(normalizedServiceIds),
      rawServiceIds,
      timestampUtc,
      timestampMs,
      title,
      description,
      dependencies,
      metadata,
      transformations,
      originalSignal: rawInput,
    },
  };
}

/**
 * Converts an ISSUE-554 AnomalyFinding directly into a NormalizedIncidentSignal
 * while preserving original evidence and source references.
 */
export function signalFromAnomalyFinding(
  finding: AnomalyFinding,
  options: { dependencies?: readonly string[]; sourceSystem?: string } = {},
): NormalizedIncidentSignal {
  const category = PATTERN_TO_CATEGORY[finding.pattern] ?? 'unknown';
  return {
    signalId: finding.findingId,
    sourceSystem: options.sourceSystem ?? 'issue-554-anomaly-detector',
    severity: finding.severity,
    rawSeverity: finding.severity,
    category,
    rawCategory: finding.pattern,
    serviceIds: [normalizeServiceToken(finding.serviceId)],
    rawServiceIds: [finding.serviceId],
    timestampUtc: finding.windowStartUtc,
    timestampMs: finding.timestampMs,
    title: `${finding.pattern} on ${finding.serviceId}`,
    description: finding.summary,
    dependencies: uniqueSortedStrings((options.dependencies ?? []).map(normalizeServiceToken)),
    metadata: {
      ruleId: finding.ruleId,
      metricName: finding.metricName,
      detectionMethod: finding.detectionMethod,
      evidence: [...finding.evidence],
      sourceRefs: [...finding.sourceRefs],
    },
    transformations: [`anomalyPattern "${finding.pattern}" -> category "${category}"`],
    originalSignal: finding,
  };
}

export interface CreateIncidentInput {
  incidentId: string;
  title: string;
  description?: string;
  signals: readonly NormalizedIncidentSignal[];
  owner?: string | null;
  createdBy: string;
  createdAtUtc?: string;
  explicitDependencies?: readonly string[];
}

/** Creates an IncidentRecord from one or more validated NormalizedIncidentSignal items. */
export function createIncidentFromSignals(input: CreateIncidentInput): IncidentRecord {
  if (!input.incidentId?.trim()) {
    throw new Error('incidentId must be a non-empty string.');
  }
  if (input.signals.length === 0) {
    throw new Error(`Incident "${input.incidentId}" requires at least one normalized signal.`);
  }

  const ordered = [...input.signals].sort(
    (a, b) => a.timestampMs - b.timestampMs || a.signalId.localeCompare(b.signalId),
  );
  const severity = ordered.reduce(
    (acc, sig) => higherSeverity(acc, sig.severity),
    ordered[0].severity,
  );
  const primaryCategory = ordered[0].category;
  const secondaryCategories = [
    ...new Set(ordered.slice(1).map((s) => s.category).filter((c) => c !== primaryCategory)),
  ].sort();

  const createdAtUtc = input.createdAtUtc ?? ordered[0].timestampUtc;
  parseIncidentTimestampMs(createdAtUtc);

  const affectedServices = uniqueSortedStrings(ordered.flatMap((s) => s.serviceIds));
  const dependencyRefs = uniqueSortedStrings([
    ...ordered.flatMap((s) => s.dependencies),
    ...(input.explicitDependencies ?? []).map(normalizeServiceToken),
  ]);
  const signalRefs = uniqueSortedStrings(ordered.map((s) => s.signalId));

  return {
    incidentId: input.incidentId,
    title: input.title,
    description:
      input.description ??
      ordered.map((s) => s.description).join(' | '),
    severity,
    category: primaryCategory,
    secondaryCategories,
    status: 'open',
    affectedServices,
    dependencyRefs,
    detectedAtUtc: ordered[0].timestampUtc,
    detectedAtMs: ordered[0].timestampMs,
    signalRefs,
    owner: input.owner ?? null,
    relatedIncidentIds: [],
    consolidatedFromIncidentIds: [],
    consolidatedIntoIncidentId: null,
    history: [
      {
        entryId: `hist-${input.incidentId}-001`,
        incidentId: input.incidentId,
        timestampUtc: createdAtUtc,
        actor: input.createdBy,
        action: 'created',
        toStatus: 'open',
        detail: `Incident created from signal(s): ${signalRefs.join(', ')}.`,
      },
    ],
    preservedSourceHistory: {},
  };
}