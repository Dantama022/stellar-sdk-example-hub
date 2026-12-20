import { PreflightRecord } from './types';

export function recordPreflightResult(
  envelopeFingerprint: string,
  passed: boolean,
  summary: string,
  issues: string[] = [],
  evaluatedAt: string = new Date().toISOString(),
): PreflightRecord {
  return {
    status: passed ? 'passed' : 'failed',
    evaluatedAt,
    envelopeFingerprint,
    summary,
    issues,
  };
}
