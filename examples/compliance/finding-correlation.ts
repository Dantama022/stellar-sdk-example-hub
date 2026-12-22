import { QAFindingRecord } from './types';

export function groupFindingsByCategoryAndSeverity(
  findings: QAFindingRecord[],
): Map<string, QAFindingRecord[]> {
  if (!Array.isArray(findings)) {
    throw new Error('Findings must be an array');
  }
  const map = new Map<string, QAFindingRecord[]>();
  for (const f of findings) {
    const key = `${f.evidenceCategory}:${f.severity}`;
    const group = map.get(key) ?? [];
    group.push(f);
    map.set(key, group);
  }
  return map;
}

export function correlateFindingsWithPolicyVersions(
  findings: QAFindingRecord[],
): Map<string, QAFindingRecord[]> {
  const map = new Map<string, QAFindingRecord[]>();
  for (const f of findings) {
    const v = f.policyVersion ?? 'unspecified';
    const group = map.get(v) ?? [];
    group.push(f);
    map.set(v, group);
  }
  return map;
}

export function identifyWorkflowPatterns(findings: QAFindingRecord[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const f of findings) {
    const stage = f.workflowStage ?? 'unknown';
    counts.set(stage, (counts.get(stage) ?? 0) + 1);
  }
  return counts;
}

export function filterFindingsByTimeWindow(
  findings: QAFindingRecord[],
  windowStartMs: number,
  windowEndMs: number,
): QAFindingRecord[] {
  return findings.filter((f) => {
    const t = Date.parse(f.observedAt);
    return Number.isFinite(t) && t >= windowStartMs && t <= windowEndMs;
  });
}

export function compareFindingsBeforeAndAfter(
  findings: QAFindingRecord[],
  remediationTimestamp: string,
): { before: QAFindingRecord[]; after: QAFindingRecord[] } {
  const tRem = Date.parse(remediationTimestamp);
  if (!Number.isFinite(tRem)) {
    throw new Error('Invalid remediation timestamp');
  }
  const before: QAFindingRecord[] = [];
  const after: QAFindingRecord[] = [];
  for (const f of findings) {
    const t = Date.parse(f.observedAt);
    if (t < tRem) {
      before.push(f);
    } else {
      after.push(f);
    }
  }
  return { before, after };
}
