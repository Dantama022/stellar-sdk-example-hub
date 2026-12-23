/**
 * Normalizes raw telemetry timestamps, service identifiers, metric names,
 * units, numeric values, and source metadata while recording every applied
 * transformation for auditability (ISSUE-553).
 */
import * as crypto from 'crypto';
import {
  DIMENSION_CANONICAL_UNIT,
  MetricDefinition,
  MetricUnit,
  ServiceIdentifierSpec,
  TelemetrySourceMetadata,
  TelemetryTransformation,
  UNIT_DIMENSIONS,
  UNIT_TO_CANONICAL_FACTOR,
  roundTelemetryNumber,
} from './telemetry-types';

const UNIT_ALIAS_MAP: Record<string, MetricUnit> = {
  count: 'count',
  cnt: 'count',
  item: 'count',
  items: 'count',
  event: 'count',
  events: 'count',
  req: 'count',
  request: 'count',
  requests: 'count',
  bytes: 'bytes',
  byte: 'bytes',
  b: 'bytes',
  kb: 'kb',
  kib: 'kb',
  kilobyte: 'kb',
  kilobytes: 'kb',
  mb: 'mb',
  mib: 'mb',
  megabyte: 'mb',
  megabytes: 'mb',
  ms: 'ms',
  msec: 'ms',
  millisecond: 'ms',
  milliseconds: 'ms',
  s: 's',
  sec: 's',
  secs: 's',
  second: 's',
  seconds: 's',
  us: 'us',
  usec: 'us',
  microsecond: 'us',
  microseconds: 'us',
  min: 'min',
  mins: 'min',
  minute: 'min',
  minutes: 'min',
  percent: 'percent',
  pct: 'percent',
  '%': 'percent',
  ratio: 'ratio',
  fraction: 'ratio',
  status: 'status',
  bool: 'status',
  up_down: 'status',
};

export interface TimestampNormalizationResult {
  ok: boolean;
  timestampUtc?: string;
  timestampMs?: number;
  rawTimestamp: string;
  assumedUtc: boolean;
  error?: string;
  transformations: TelemetryTransformation[];
}

/**
 * Normalizes ISO-8601 strings (with `Z` or timezone offsets), space-separated
 * timestamps, naive timestamps (explicitly marked `assumedUtc`), and numeric
 * Unix epochs (seconds >= 1e9 or milliseconds >= 1e12) into canonical UTC ISO-8601.
 */
export function normalizeTimestamp(raw: unknown): TimestampNormalizationResult {
  const transformations: TelemetryTransformation[] = [];

  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      return {
        ok: false,
        rawTimestamp: String(raw),
        assumedUtc: false,
        error: `Numeric timestamp "${String(raw)}" is not finite.`,
        transformations,
      };
    }
    const abs = Math.abs(raw);
    let ms: number;
    if (abs >= 1e12) {
      ms = Math.round(raw);
      transformations.push({
        field: 'timestamp',
        from: String(raw),
        to: new Date(ms).toISOString(),
        reason: 'Converted Unix epoch milliseconds to UTC ISO-8601.',
      });
    } else if (abs >= 1e9) {
      ms = Math.round(raw * 1000);
      transformations.push({
        field: 'timestamp',
        from: String(raw),
        to: new Date(ms).toISOString(),
        reason: 'Converted Unix epoch seconds to UTC ISO-8601.',
      });
    } else {
      return {
        ok: false,
        rawTimestamp: String(raw),
        assumedUtc: false,
        error: `Numeric timestamp "${raw}" is out of plausible Unix epoch range.`,
        transformations,
      };
    }
    const iso = new Date(ms).toISOString();
    return { ok: true, timestampUtc: iso, timestampMs: ms, rawTimestamp: String(raw), assumedUtc: false, transformations };
  }

  if (typeof raw !== 'string') {
    return {
      ok: false,
      rawTimestamp: String(raw),
      assumedUtc: false,
      error: `Timestamp must be an ISO string or numeric epoch, received ${typeof raw}.`,
      transformations,
    };
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      ok: false,
      rawTimestamp: raw,
      assumedUtc: false,
      error: 'Timestamp string is empty.',
      transformations,
    };
  }

  // Handle space-separated ISO-like format ("YYYY-MM-DD HH:MM:SS...")
  let candidate = trimmed;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(candidate)) {
    candidate = candidate.replace(' ', 'T');
  }

  // Require an explicit calendar date prefix to reject loose strings like "2026" or "123".
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2}|[+-]\d{4})?$/i.test(candidate)) {
    return {
      ok: false,
      rawTimestamp: raw,
      assumedUtc: false,
      error: `Timestamp "${raw}" does not match a valid ISO-8601 format.`,
      transformations,
    };
  }

  const hasTimezone = /(Z|[+-]\d{2}:\d{2}|[+-]\d{4})$/i.test(candidate);
  const assumedUtc = !hasTimezone;
  if (assumedUtc) {
    candidate = `${candidate}Z`;
  }

  const ms = Date.parse(candidate);
  if (Number.isNaN(ms)) {
    return {
      ok: false,
      rawTimestamp: raw,
      assumedUtc,
      error: `Timestamp "${raw}" could not be parsed as a valid calendar date/time.`,
      transformations,
    };
  }

  const iso = new Date(ms).toISOString();
  if (raw !== iso) {
    transformations.push({
      field: 'timestamp',
      from: raw,
      to: iso,
      reason: assumedUtc
        ? 'Assumed UTC for timezone-less timestamp and formatted to ISO-8601.'
        : 'Normalized timestamp offset/format to canonical UTC ISO-8601.',
    });
  }

  return {
    ok: true,
    timestampUtc: iso,
    timestampMs: ms,
    rawTimestamp: raw,
    assumedUtc,
    transformations,
  };
}

function slugifyServiceToken(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

export interface ServiceNormalizationResult {
  ok: boolean;
  serviceId?: string;
  rawServiceId: string;
  recognized: boolean;
  error?: string;
  transformations: TelemetryTransformation[];
}

/** Normalizes casing, separators, and registered aliases to a canonical service ID. */
export function normalizeServiceId(
  raw: unknown,
  catalog: readonly ServiceIdentifierSpec[],
): ServiceNormalizationResult {
  const transformations: TelemetryTransformation[] = [];
  if (typeof raw !== 'string') {
    return {
      ok: false,
      rawServiceId: String(raw),
      recognized: false,
      error: `serviceId must be a string, received ${typeof raw}.`,
      transformations,
    };
  }

  const rawServiceId = raw;
  const slug = slugifyServiceToken(raw);
  if (!slug) {
    return {
      ok: false,
      rawServiceId,
      recognized: false,
      error: 'serviceId is empty after trimming whitespace.',
      transformations,
    };
  }

  let matchedCanonical: string | undefined;
  for (const spec of catalog) {
    const canonicalSlug = slugifyServiceToken(spec.canonicalId);
    const aliasSlugs = spec.aliases.map(slugifyServiceToken);
    if (slug === canonicalSlug || aliasSlugs.includes(slug)) {
      matchedCanonical = spec.canonicalId;
      break;
    }
  }

  const resolved = matchedCanonical ?? slug;
  if (resolved !== rawServiceId) {
    transformations.push({
      field: 'serviceId',
      from: rawServiceId,
      to: resolved,
      reason: matchedCanonical
        ? `Resolved service identifier/alias to canonical "${matchedCanonical}".`
        : 'Normalized service identifier casing and separators.',
    });
  }

  return {
    ok: true,
    serviceId: resolved,
    rawServiceId,
    recognized: Boolean(matchedCanonical),
    transformations,
  };
}

/** Normalizes a raw unit token (e.g., "%", "sec", "MiB") to a known MetricUnit. */
export function normalizeUnitToken(raw: unknown): {
  ok: boolean;
  unit?: MetricUnit;
  rawUnit: string;
  error?: string;
} {
  if (typeof raw !== 'string') {
    return {
      ok: false,
      rawUnit: String(raw),
      error: `unit must be a string, received ${typeof raw}.`,
    };
  }
  const key = raw.trim().toLowerCase();
  if (!key) {
    return { ok: false, rawUnit: raw, error: 'unit string is empty.' };
  }
  const mapped = UNIT_ALIAS_MAP[key];
  if (!mapped) {
    return {
      ok: false,
      rawUnit: raw,
      error: `Unsupported or unrecognized metric unit "${raw}".`,
    };
  }
  return { ok: true, unit: mapped, rawUnit: raw };
}

export interface UnitValueNormalizationResult {
  ok: boolean;
  value?: number;
  unit?: MetricUnit;
  normalizedRawUnit?: MetricUnit;
  error?: string;
  transformations: TelemetryTransformation[];
}

/**
 * Validates unit compatibility against `metricDef` and converts the numeric
 * value to `metricDef.canonicalUnit` with explicit transformation records.
 */
export function normalizeMeasurementValue(
  rawValue: unknown,
  rawUnit: unknown,
  metricDef: MetricDefinition,
): UnitValueNormalizationResult {
  const transformations: TelemetryTransformation[] = [];

  if (typeof rawValue !== 'number' || !Number.isFinite(rawValue)) {
    return {
      ok: false,
      error: `Metric value must be a finite number, received ${typeof rawValue} (${String(rawValue)}).`,
      transformations,
    };
  }

  const unitResult = normalizeUnitToken(rawUnit);
  if (!unitResult.ok || !unitResult.unit) {
    return {
      ok: false,
      error: unitResult.error ?? 'Invalid metric unit.',
      transformations,
    };
  }

  const sourceUnit = unitResult.unit;
  const sourceDim = UNIT_DIMENSIONS[sourceUnit];
  if (sourceDim !== metricDef.dimension || !metricDef.allowedUnits.includes(sourceUnit)) {
    return {
      ok: false,
      normalizedRawUnit: sourceUnit,
      error:
        `Unit "${unitResult.rawUnit}" (${sourceUnit}/${sourceDim}) is incompatible with metric ` +
        `"${metricDef.metricName}" (expects ${metricDef.allowedUnits.join(', ')} in dimension ${metricDef.dimension}).`,
      transformations,
    };
  }

  const targetUnit = DIMENSION_CANONICAL_UNIT[metricDef.dimension];
  const sourceFactor = UNIT_TO_CANONICAL_FACTOR[sourceUnit];
  const targetFactor = UNIT_TO_CANONICAL_FACTOR[targetUnit];
  const converted = roundTelemetryNumber((rawValue * sourceFactor) / targetFactor, 6);

  if (unitResult.rawUnit !== targetUnit) {
    transformations.push({
      field: 'unit',
      from: unitResult.rawUnit,
      to: targetUnit,
      reason:
        sourceUnit === targetUnit
          ? `Standardized unit alias "${unitResult.rawUnit}" to "${targetUnit}".`
          : `Converted unit "${sourceUnit}" to canonical unit "${targetUnit}".`,
    });
  }
  if (sourceUnit !== targetUnit && converted !== rawValue) {
    transformations.push({
      field: 'value',
      from: `${rawValue} ${sourceUnit}`,
      to: `${converted} ${targetUnit}`,
      reason: `Scaled numeric value during ${sourceUnit} -> ${targetUnit} unit conversion.`,
    });
  }

  return {
    ok: true,
    value: converted,
    unit: targetUnit,
    normalizedRawUnit: sourceUnit,
    transformations,
  };
}

/** Normalizes source metadata keys without dropping custom fields. */
export function normalizeSourceMetadata(
  raw: unknown,
  batchIdFallback: string,
): { ok: boolean; source?: TelemetrySourceMetadata; error?: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'source metadata must be a non-null JSON object.' };
  }
  const obj = raw as Record<string, unknown>;
  const str = (v: unknown): string | undefined =>
    typeof v === 'string' && v.trim() ? v.trim() : undefined;

  return {
    ok: true,
    source: {
      sourceSystem: str(obj.sourceSystem) ?? '',
      collectorId: str(obj.collectorId) ?? '',
      environment: str(obj.environment),
      ingestionChannel: str(obj.ingestionChannel),
      region: str(obj.region),
      schemaVersion: str(obj.schemaVersion),
      batchId: str(obj.batchId) ?? batchIdFallback,
    },
  };
}

/** Normalizes tags into a sorted flat string-to-string record. */
export function normalizeTags(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const key of Object.keys(raw as Record<string, unknown>).sort()) {
    const val = (raw as Record<string, unknown>)[key];
    if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
      out[key.trim()] = String(val);
    }
  }
  return out;
}

/**
 * Deterministic SHA-256 fingerprint over the normalized measurement payload
 * (including eventId) used for exact duplicate detection.
 */
export function computeMeasurementFingerprint(fields: {
  eventId: string;
  serviceId: string;
  metricName: string;
  timestampUtc: string;
  value: number;
  unit: MetricUnit;
}): string {
  const canonical = JSON.stringify({
    eventId: fields.eventId,
    metricName: fields.metricName,
    serviceId: fields.serviceId,
    timestampUtc: fields.timestampUtc,
    unit: fields.unit,
    value: fields.value,
  });
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}