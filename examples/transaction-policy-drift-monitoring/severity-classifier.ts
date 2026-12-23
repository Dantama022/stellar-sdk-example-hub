import {
  DriftSeverity,
  DriftStatus,
  DriftFinding,
  RemediationRecommendation,
  DriftMonitoringConfig,
} from './types';

export function severityDisplayName(severity: DriftSeverity): string {
  const map: Record<DriftSeverity, string> = {
    INFO: 'Information',
    LOW: 'Low',
    MEDIUM: 'Medium',
    HIGH: 'High',
    CRITICAL: 'Critical',
  };
  return map[severity] ?? severity;
}

export function severityColor(severity: DriftSeverity): string {
  const map: Record<DriftSeverity, string> = {
    INFO: 'blue',
    LOW: 'green',
    MEDIUM: 'orange',
    HIGH: 'red',
    CRITICAL: 'darkred',
  };
  return map[severity] ?? 'inherit';
}

export function isCriticalSeverity(severity: DriftSeverity): boolean {
  return severity === 'CRITICAL';
}

export function isHighSeverity(severity: DriftSeverity): boolean {
  return severity === 'HIGH' || severity === 'CRITICAL';
}

export function isMediumSeverity(severity: DriftSeverity): boolean {
  return severity === 'MEDIUM';
}

export function statusDisplayName(status: DriftStatus): string {
  const map: Record<DriftStatus, string> = {
    COMPLIANT: 'Compliant',
    DRIFT_DETECTED: 'Drift Detected',
    UNKNOWN: 'Unknown',
    UNAVAILABLE: 'Unavailable',
  };
  return map[status] ?? status;
}

export function findingSummary(finding: DriftFinding): string {
  return `[${severityDisplayName(finding.severity)}] ${finding.driftType}: ${finding.description.substring(0, 80)}${finding.description.length > 80 ? '...' : ''}`;
}

export function findingAge(finding: DriftFinding, now?: string): string {
  const timestamp = finding.detectedAt;
  if (!now) {
    now = new Date().toISOString();
  }
  const detected = new Date(timestamp).getTime();
  const current = new Date(now).getTime();
  const diffMs = current - detected;
  const diffMinutes = Math.floor(diffMs / 60000);
  if (diffMinutes < 1) {
    return 'just now';
  }
  if (diffMinutes < 60) {
    return `${diffMinutes} minute${diffMinutes !== 1 ? 's' : ''} ago`;
  }
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) {
    return `${diffHours} hour${diffHours !== 1 ? 's' : ''} ago`;
  }
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) {
    return `${diffDays} day${diffDays !== 1 ? 's' : ''} ago`;
  }
  const diffMonths = Math.floor(diffDays / 30);
  if (diffMonths < 12) {
    return `${diffMonths} month${diffMonths !== 1 ? 's' : ''} ago`;
  }
  const diffYears = Math.floor(diffMonths / 12);
  return `${diffYears} year${diffYears !== 1 ? 's' : ''} ago`;
}

export function remediationStatusLabel(status: RemediationRecommendation['status']): string {
  const map: Record<RemediationRecommendation['status'], string> = {
    pending: 'Pending',
    approved: 'Approved',
    executed: 'Executed',
    rejected: 'Rejected',
  };
  return map[status] ?? status;
}

export function recommendationActionLabel(action: RemediationRecommendation['action']): string {
  const map: Record<RemediationRecommendation['action'], string> = {
    restore_baseline: 'Restore Baseline',
    re_validate_policy: 'Re-Validate Policy',
    reconcile_configuration: 'Reconcile Configuration',
    investigate_modification: 'Investigate Modification',
    pause_promotion: 'Pause Promotion',
  };
  return map[action] ?? action;
}
