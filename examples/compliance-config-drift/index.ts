/**
 * Minimal configuration drift check (ISSUE-505).
 *
 * Compares an approved configuration baseline hash against an observed
 * snapshot hash and classifies the drift severity. A small, representative
 * slice of the full drift detection engine described in the issue.
 */
export type DriftSeverity = 'none' | 'unverified' | 'low' | 'high';

export interface ConfigBaseline {
  configId: string;
  baselineHash: string;
  approved: boolean;
}

export interface ConfigSnapshot {
  configId: string;
  observedHash: string;
}

export function detectDrift(baseline: ConfigBaseline, snapshot: ConfigSnapshot): DriftSeverity {
  if (baseline.configId !== snapshot.configId) {
    return 'unverified';
  }
  if (baseline.baselineHash === snapshot.observedHash) {
    return 'none';
  }
  return baseline.approved ? 'low' : 'high';
}
