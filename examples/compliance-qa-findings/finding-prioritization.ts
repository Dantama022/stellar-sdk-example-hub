import { Finding, FindingsConfig, PriorityFactor, PriorityResult } from './types';

const SEVERITY_POINTS = { low: 1, medium: 2, high: 3, critical: 4 };
const SENSITIVITY_POINTS = { low: 0, medium: 1, high: 2 };
const IMPACT_POINTS = { minimal: 0, internal: 1, regulatory: 3 };

/**
 * Additive, explainable priority. Each factor is listed with its points; the level comes from
 * fixed thresholds (P1 >= 10, P2 >= 7, P3 >= 4, else P4). Critical severity is never below P2.
 */
export function computePriority(
  finding: Finding,
  allFindings: Finding[],
  now: string,
  config: Pick<FindingsConfig, 'dueSoonDays'>,
): PriorityResult {
  const factors: PriorityFactor[] = [];
  const add = (factor: string, value: string, points: number) =>
    factors.push({ factor, value, points });

  add(
    'severity',
    finding.severity ?? 'unclassified',
    finding.severity ? SEVERITY_POINTS[finding.severity] : 0,
  );
  add(
    'evidence_sensitivity',
    finding.evidenceSensitivity,
    SENSITIVITY_POINTS[finding.evidenceSensitivity],
  );
  add('compliance_impact', finding.complianceImpact, IMPACT_POINTS[finding.complianceImpact]);
  add(
    'affected_records',
    String(finding.affectedRecords),
    finding.affectedRecords >= 50 ? 2 : finding.affectedRecords >= 10 ? 1 : 0,
  );
  const repeats = finding.category
    ? allFindings.filter(
        (o) => o.category === finding.category && o.policyVersion === finding.policyVersion,
      ).length
    : 1;
  add(
    'repeated_occurrence',
    `${repeats} with same category/policy`,
    repeats >= 3 ? 2 : repeats === 2 ? 1 : 0,
  );
  if (finding.targetDate) {
    const days = (Date.parse(finding.targetDate) - Date.parse(now)) / 86_400_000;
    add(
      'remediation_deadline',
      days < 0 ? 'overdue' : `${Math.ceil(days)} day(s) left`,
      days < 0 ? 2 : days <= config.dueSoonDays ? 1 : 0,
    );
  } else {
    add('remediation_deadline', 'not set', 0);
  }

  const points = factors.reduce((s, f) => s + f.points, 0);
  let level: PriorityResult['level'] =
    points >= 10 ? 'P1' : points >= 7 ? 'P2' : points >= 4 ? 'P3' : 'P4';
  const floor = finding.severity === 'critical' && (level === 'P3' || level === 'P4');
  if (floor) level = 'P2';
  const contributing = factors
    .filter((f) => f.points > 0)
    .map((f) => `${f.factor}=${f.value} (+${f.points})`);
  return {
    level,
    points,
    factors,
    explanation: `${level} from ${points} points: ${contributing.join(', ') || 'no contributing factors'}${floor ? '; raised to P2 because severity is critical' : ''}`,
  };
}
