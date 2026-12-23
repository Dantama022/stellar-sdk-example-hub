/**
 * Validates raw telemetry records against required fields, metric definitions,
 * value types, unit compatibility, service catalog, allowed ranges, timestamp
 * plausibility, and source metadata. Distinguishes rejected invalid records
 * from accepted incomplete or suspicious records (ISSUE-553).
 */
import {
  computeMeasurementFingerprint,
  normalizeMeasurementValue,
  normalizeServiceId,
  normalizeSourceMetadata,
  normalizeTags,
  normalizeTimestamp,
} from './telemetry-normalizer';
import {
  AcceptedQualityFlag,
  DataQualityFinding,
  MetricDefinition,
  MeasurementRecord,
  RawTelemetryEvent,
  RecordValidationResult,
  TelemetryCategory,
  TelemetryRegistryConfig,
  TelemetryTransformation,
} from './telemetry-types';

export interface ValidateRecordOptions {
  batchId: string;
  arrivalIndex: number;
  referenceIso: string;
  config: TelemetryRegistryConfig;
}

const VALID_CATEGORIES = new Set<TelemetryCategory>([
  'audit_event_ingestion',
  'transaction_processing',
  'evidence_storage',
  'evidence_retrieval',
  'service_availability',
  'request_latency',
  'queue_processing',
  'dependency_health',
]);

function makeFinding(
  recordId: string,
  partial: Omit<DataQualityFinding, 'findingId' | 'recordId'>,
  seq: number,
): DataQualityFinding {
  return {
    findingId: `tf-${recordId}-${seq}`,
    recordId,
    ...partial,
  };
}

/**
 * Validates and normalizes a single raw telemetry record.
 * Never mutates suspicious numeric values silently.
 */
export function validateTelemetryRecord(
  rawInput: unknown,
  options: ValidateRecordOptions,
): RecordValidationResult {
  const recordId = `rec-${options.batchId}-${String(options.arrivalIndex + 1).padStart(4, '0')}`;
  const findings: DataQualityFinding[] = [];
  const transformations: TelemetryTransformation[] = [];
  let seq = 1;

  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    findings.push(
      makeFinding(
        recordId,
        {
          code: 'malformed_record_structure',
          dimension: 'validity',
          severity: 'critical',
          message: 'Telemetry record must be a non-null JSON object.',
          recommendedAction: 'Fix upstream serializer to emit structured JSON objects.',
        },
        seq++,
      ),
    );
    return {
      recordId,
      eventId: null,
      arrivalIndex: options.arrivalIndex,
      valid: false,
      disposition: 'rejected',
      findings,
      originalRecord: rawInput,
    };
  }

  const raw = rawInput as RawTelemetryEvent;
  const eventId =
    typeof raw.eventId === 'string' && raw.eventId.trim() ? raw.eventId.trim() : null;
  if (!eventId) {
    findings.push(
      makeFinding(
        recordId,
        {
          code: 'missing_event_id',
          dimension: 'validity',
          severity: 'error',
          message: 'Required field "eventId" is missing or empty.',
          recommendedAction: 'Assign a stable unique eventId to every telemetry record.',
        },
        seq++,
      ),
    );
  }

  // 1. Service identifier normalization & catalog check.
  const svcResult = normalizeServiceId(raw.serviceId, options.config.services);
  transformations.push(...svcResult.transformations);
  if (!svcResult.ok || !svcResult.serviceId) {
    findings.push(
      makeFinding(
        recordId,
        {
          code: 'invalid_service_id',
          dimension: 'validity',
          severity: 'error',
          eventId: eventId ?? undefined,
          message: svcResult.error ?? 'Missing or invalid serviceId.',
          recommendedAction: 'Provide a valid registered service identifier.',
        },
        seq++,
      ),
    );
  } else if (!svcResult.recognized) {
    findings.push(
      makeFinding(
        recordId,
        {
          code: 'unknown_service_identifier',
          dimension: 'consistency',
          severity: 'warning',
          eventId: eventId ?? undefined,
          serviceId: svcResult.serviceId,
          message: `Service identifier "${svcResult.serviceId}" is not registered in the service catalog.`,
          recommendedAction: 'Register the service identifier or map its alias in config.',
        },
        seq++,
      ),
    );
  }

  // 2. Metric name & definition compatibility check.
  const metricName =
    typeof raw.metricName === 'string' && raw.metricName.trim() ? raw.metricName.trim() : null;
  const metricDef: MetricDefinition | undefined = metricName
    ? options.config.metrics.find((m) => m.metricName === metricName)
    : undefined;

  if (!metricName) {
    findings.push(
      makeFinding(
        recordId,
        {
          code: 'missing_metric_name',
          dimension: 'validity',
          severity: 'error',
          eventId: eventId ?? undefined,
          serviceId: svcResult.serviceId,
          message: 'Required field "metricName" is missing or empty.',
          recommendedAction: 'Emit a documented metricName matching the telemetry catalog.',
        },
        seq++,
      ),
    );
  } else if (!metricDef) {
    findings.push(
      makeFinding(
        recordId,
        {
          code: 'unknown_metric_definition',
          dimension: 'validity',
          severity: 'error',
          eventId: eventId ?? undefined,
          serviceId: svcResult.serviceId,
          metricName,
          message: `Metric "${metricName}" is not defined in the telemetry registry.`,
          recommendedAction: 'Add a MetricDefinition or fix the misspelled metricName.',
        },
        seq++,
      ),
    );
  }

  // 3. Category validation (optional if inferred from metricDef, validated if present).
  let resolvedCategory: TelemetryCategory | undefined = metricDef?.category;
  if (raw.category !== undefined) {
    if (typeof raw.category !== 'string' || !VALID_CATEGORIES.has(raw.category as TelemetryCategory)) {
      findings.push(
        makeFinding(
          recordId,
          {
            code: 'invalid_category',
            dimension: 'validity',
            severity: 'error',
            eventId: eventId ?? undefined,
            serviceId: svcResult.serviceId,
            metricName: metricName ?? undefined,
            message: `Invalid telemetry category "${String(raw.category)}".`,
            recommendedAction: 'Use one of the documented TelemetryCategory values.',
          },
          seq++,
        ),
      );
    } else if (metricDef && raw.category !== metricDef.category) {
      findings.push(
        makeFinding(
          recordId,
          {
            code: 'metric_category_mismatch',
            dimension: 'validity',
            severity: 'error',
            eventId: eventId ?? undefined,
            serviceId: svcResult.serviceId,
            metricName: metricDef.metricName,
            message: `Category "${raw.category}" conflicts with metric "${metricDef.metricName}" category "${metricDef.category}".`,
            recommendedAction: 'Align telemetry category with the metric definition.',
          },
          seq++,
        ),
      );
    } else {
      resolvedCategory = raw.category as TelemetryCategory;
    }
  } else if (metricDef) {
    transformations.push({
      field: 'category',
      from: 'undefined',
      to: metricDef.category,
      reason: `Inferred category "${metricDef.category}" from metric definition.`,
    });
  }

  // 4. Timestamp normalization & plausibility checks.
  const tsResult = normalizeTimestamp(raw.timestamp);
  transformations.push(...tsResult.transformations);
  const referenceMs = Date.parse(options.referenceIso);
  let timestampSuspicious = false;

  if (!tsResult.ok || !tsResult.timestampUtc || tsResult.timestampMs === undefined) {
    findings.push(
      makeFinding(
        recordId,
        {
          code: 'invalid_timestamp',
          dimension: 'timestamp_reliability',
          severity: 'error',
          eventId: eventId ?? undefined,
          serviceId: svcResult.serviceId,
          metricName: metricName ?? undefined,
          message: tsResult.error ?? 'Invalid timestamp.',
          recommendedAction: 'Emit UTC ISO-8601 timestamps ending with "Z".',
        },
        seq++,
      ),
    );
  } else {
    if (tsResult.assumedUtc) {
      timestampSuspicious = true;
      findings.push(
        makeFinding(
          recordId,
          {
            code: 'assumed_utc_timezone',
            dimension: 'timestamp_reliability',
            severity: 'warning',
            eventId: eventId ?? undefined,
            serviceId: svcResult.serviceId,
            metricName: metricName ?? undefined,
            message: `Timestamp "${tsResult.rawTimestamp}" lacked timezone offset; UTC was assumed.`,
            recommendedAction: 'Include explicit "Z" or timezone offset on emitted timestamps.',
          },
          seq++,
        ),
      );
    }
    if (
      !Number.isNaN(referenceMs) &&
      tsResult.timestampMs > referenceMs + options.config.futureToleranceSeconds * 1000
    ) {
      timestampSuspicious = true;
      findings.push(
        makeFinding(
          recordId,
          {
            code: 'future_timestamp',
            dimension: 'timestamp_reliability',
            severity: 'warning',
            eventId: eventId ?? undefined,
            serviceId: svcResult.serviceId,
            metricName: metricName ?? undefined,
            message: `Timestamp "${tsResult.timestampUtc}" is ahead of ingestion clock "${options.referenceIso}".`,
            recommendedAction: 'Check NTP clock sync on the emitting host.',
          },
          seq++,
        ),
      );
    }
    if (
      !Number.isNaN(referenceMs) &&
      tsResult.timestampMs < referenceMs - options.config.maxRecordAgeDays * 86400 * 1000
    ) {
      timestampSuspicious = true;
      findings.push(
        makeFinding(
          recordId,
          {
            code: 'stale_timestamp',
            dimension: 'timestamp_reliability',
            severity: 'warning',
            eventId: eventId ?? undefined,
            serviceId: svcResult.serviceId,
            metricName: metricName ?? undefined,
            message: `Timestamp "${tsResult.timestampUtc}" exceeds max record age of ${options.config.maxRecordAgeDays} days.`,
            recommendedAction: 'Investigate delayed collector backlogs or stale fixture dates.',
          },
          seq++,
        ),
      );
    }
  }

  // 5. Value type, unit compatibility & allowed range checks.
  let normalizedValue: number | undefined;
  let normalizedUnit: MeasurementRecord['unit'] | undefined;
  let normalizedRawUnit: string = typeof raw.unit === 'string' ? raw.unit : String(raw.unit);
  let valueSuspicious = false;

  if (metricDef) {
    const valResult = normalizeMeasurementValue(raw.value, raw.unit, metricDef);
    transformations.push(...valResult.transformations);
    if (!valResult.ok || valResult.value === undefined || !valResult.unit) {
      const code =
        typeof raw.value !== 'number' || !Number.isFinite(raw.value)
          ? 'invalid_value_type'
          : 'incompatible_unit';
      findings.push(
        makeFinding(
          recordId,
          {
            code,
            dimension: 'validity',
            severity: 'error',
            eventId: eventId ?? undefined,
            serviceId: svcResult.serviceId,
            metricName: metricDef.metricName,
            message: valResult.error ?? 'Invalid metric value or unit.',
            recommendedAction:
              code === 'invalid_value_type'
                ? 'Emit finite numeric measurement values.'
                : `Emit unit compatible with ${metricDef.allowedUnits.join(', ')}.`,
          },
          seq++,
        ),
      );
    } else {
      normalizedValue = valResult.value;
      normalizedUnit = valResult.unit;
      normalizedRawUnit = valResult.normalizedRawUnit ?? normalizedRawUnit;

      if (normalizedValue < metricDef.minValue || normalizedValue > metricDef.maxValue) {
        findings.push(
          makeFinding(
            recordId,
            {
              code: 'value_out_of_range',
              dimension: 'validity',
              severity: 'error',
              eventId: eventId ?? undefined,
              serviceId: svcResult.serviceId,
              metricName: metricDef.metricName,
              message:
                `Normalized value ${normalizedValue} ${normalizedUnit} is outside valid range ` +
                `[${metricDef.minValue}, ${metricDef.maxValue}].`,
              recommendedAction: 'Fix instrumentation scaling or reject corrupted metric payload.',
            },
            seq++,
          ),
        );
      } else {
        if (metricDef.integerExpected && !Number.isInteger(normalizedValue)) {
          valueSuspicious = true;
          findings.push(
            makeFinding(
              recordId,
              {
                code: 'non_integer_expected_value',
                dimension: 'consistency',
                severity: 'warning',
                eventId: eventId ?? undefined,
                serviceId: svcResult.serviceId,
                metricName: metricDef.metricName,
                message: `Metric "${metricDef.metricName}" expects integer values, received ${normalizedValue}.`,
                recommendedAction: 'Verify counter/status emitter does not emit fractional readings.',
              },
              seq++,
            ),
          );
        }
        if (
          metricDef.suspiciousAbove !== undefined &&
          normalizedValue > metricDef.suspiciousAbove
        ) {
          valueSuspicious = true;
          findings.push(
            makeFinding(
              recordId,
              {
                code: 'suspicious_value',
                dimension: 'consistency',
                severity: 'warning',
                eventId: eventId ?? undefined,
                serviceId: svcResult.serviceId,
                metricName: metricDef.metricName,
                message:
                  `Value ${normalizedValue} ${normalizedUnit} exceeds suspicious threshold ` +
                  `${metricDef.suspiciousAbove} ${normalizedUnit} (preserved unmodified).`,
                recommendedAction: 'Investigate spike or sensor miscalibration without deleting raw sample.',
              },
              seq++,
            ),
          );
        }
        if (
          metricDef.suspiciousBelow !== undefined &&
          normalizedValue < metricDef.suspiciousBelow
        ) {
          valueSuspicious = true;
          findings.push(
            makeFinding(
              recordId,
              {
                code: 'suspicious_value',
                dimension: 'consistency',
                severity: 'warning',
                eventId: eventId ?? undefined,
                serviceId: svcResult.serviceId,
                metricName: metricDef.metricName,
                message:
                  `Value ${normalizedValue} ${normalizedUnit} is below suspicious threshold ` +
                  `${metricDef.suspiciousBelow} ${normalizedUnit} (preserved unmodified).`,
                recommendedAction: 'Review service degradation or verify measurement accuracy.',
              },
              seq++,
            ),
          );
        }
      }
    }
  }

  // 6. Source metadata required vs recommended fields.
  const srcResult = normalizeSourceMetadata(raw.source, options.batchId);
  let sourceIncomplete = false;
  if (!srcResult.ok || !srcResult.source) {
    findings.push(
      makeFinding(
        recordId,
        {
          code: 'missing_source_metadata',
          dimension: 'source_traceability',
          severity: 'error',
          eventId: eventId ?? undefined,
          serviceId: svcResult.serviceId,
          metricName: metricName ?? undefined,
          message: srcResult.error ?? 'Required source metadata object is missing.',
          recommendedAction: 'Include sourceSystem and collectorId metadata on every event.',
        },
        seq++,
      ),
    );
  } else {
    for (const reqField of options.config.requiredSourceFields) {
      if (!srcResult.source[reqField]?.trim()) {
        findings.push(
          makeFinding(
            recordId,
            {
              code: 'missing_required_source_field',
              dimension: 'source_traceability',
              severity: 'error',
              eventId: eventId ?? undefined,
              serviceId: svcResult.serviceId,
              metricName: metricName ?? undefined,
              message: `Required source metadata field "${reqField}" is missing.`,
              recommendedAction: `Populate source.${reqField} in telemetry collector configuration.`,
            },
            seq++,
          ),
        );
      }
    }
    const missingRecommended: string[] = [];
    for (const recField of options.config.recommendedSourceFields) {
      if (!srcResult.source[recField]?.trim()) {
        missingRecommended.push(recField);
      }
    }
    if (missingRecommended.length > 0) {
      sourceIncomplete = true;
      findings.push(
        makeFinding(
          recordId,
          {
            code: 'incomplete_source_metadata',
            dimension: 'completeness',
            severity: 'warning',
            eventId: eventId ?? undefined,
            serviceId: svcResult.serviceId,
            metricName: metricName ?? undefined,
            message: `Missing recommended source metadata field(s): ${missingRecommended.join(', ')}.`,
            recommendedAction: `Add ${missingRecommended.join(', ')} to improve traceability.`,
          },
          seq++,
        ),
      );
    }
  }

  const hasErrors = findings.some((f) => f.severity === 'error' || f.severity === 'critical');
  if (
    hasErrors ||
    !eventId ||
    !svcResult.serviceId ||
    !metricDef ||
    !resolvedCategory ||
    !tsResult.timestampUtc ||
    tsResult.timestampMs === undefined ||
    normalizedValue === undefined ||
    !normalizedUnit ||
    !srcResult.source
  ) {
    return {
      recordId,
      eventId,
      arrivalIndex: options.arrivalIndex,
      valid: false,
      disposition: 'rejected',
      findings,
      originalRecord: rawInput,
    };
  }

  let qualityFlag: AcceptedQualityFlag = 'clean';
  if (valueSuspicious || timestampSuspicious || !svcResult.recognized) {
    qualityFlag = 'suspicious';
  } else if (sourceIncomplete) {
    qualityFlag = 'incomplete';
  }

  const fingerprint = computeMeasurementFingerprint({
    eventId,
    serviceId: svcResult.serviceId,
    metricName: metricDef.metricName,
    timestampUtc: tsResult.timestampUtc,
    value: normalizedValue,
    unit: normalizedUnit,
  });

  const normalized: MeasurementRecord = {
    recordId,
    eventId,
    serviceId: svcResult.serviceId,
    rawServiceId: svcResult.rawServiceId,
    serviceRecognized: svcResult.recognized,
    category: resolvedCategory,
    metricName: metricDef.metricName,
    timestampUtc: tsResult.timestampUtc,
    timestampMs: tsResult.timestampMs,
    rawTimestamp: tsResult.rawTimestamp,
    source: srcResult.source,
    sourceMetadataComplete: !sourceIncomplete,
    tags: normalizeTags(raw.tags),
    batchId: options.batchId,
    arrivalIndex: options.arrivalIndex,
    value: normalizedValue,
    rawValue: raw.value as number,
    unit: normalizedUnit,
    rawUnit: typeof raw.unit === 'string' ? raw.unit : String(raw.unit),
    normalizedRawUnit,
    disposition: 'accepted',
    qualityFlag,
    transformations,
    originalRecord: rawInput,
    fingerprint,
  };

  return {
    recordId,
    eventId,
    arrivalIndex: options.arrivalIndex,
    valid: true,
    disposition: 'accepted',
    qualityFlag,
    findings,
    normalized,
    originalRecord: rawInput,
  };
}