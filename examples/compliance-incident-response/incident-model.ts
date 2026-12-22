import { Incident, IncidentStatus, SourceAlertSummary } from './types';

export class IncidentValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IncidentValidationError';
  }
}

export const SAFEGUARD_NOTICE =
  'Application-level incident coordination only. Does NOT automatically execute irreversible Stellar ledger transactions or account changes without explicit authorization.';

const SENSITIVE_KEY =
  /(secret|seed|private|password|passwd|token|credential|apikey|api_key|mnemonic|signature|xdr)/i;
const STELLAR_SECRET_SEED = /\bS[A-Z2-7]{55}\b/g;

export function sanitizeString(value: string): string {
  return value.replace(STELLAR_SECRET_SEED, '[REDACTED_SECRET]');
}

export function sanitizeParameters(
  params?: Record<string, unknown>,
): Record<string, string | number | boolean> {
  if (!params) return {};
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(params)) {
    if (SENSITIVE_KEY.test(k)) {
      out[k] = '[REDACTED]';
    } else if (typeof v === 'string') {
      out[k] = sanitizeString(v);
    } else if (typeof v === 'number' || typeof v === 'boolean') {
      out[k] = v;
    }
  }
  return out;
}

export function validateSourceAlert(alert: SourceAlertSummary): void {
  if (!alert.alertId || !alert.alertId.trim()) {
    throw new IncidentValidationError('SourceAlertSummary requires non-empty alertId');
  }
  if (!alert.workflowId || !alert.workflowId.trim()) {
    throw new IncidentValidationError(`Alert "${alert.alertId}" requires workflowId`);
  }
  if (!Number.isFinite(Date.parse(alert.createdAt))) {
    throw new IncidentValidationError(
      `Alert "${alert.alertId}" has invalid timestamp "${alert.createdAt}"`,
    );
  }
}

export function appendTimeline(
  incident: Incident,
  actorId: string,
  action: string,
  details: string,
  timestamp: string,
  fromStatus?: IncidentStatus,
  toStatus?: IncidentStatus,
): void {
  incident.timeline.push({
    sequence: incident.timeline.length,
    timestamp,
    actorId,
    action,
    fromStatus,
    toStatus,
    details: sanitizeString(details),
  });
  incident.updatedAt = timestamp;
}
