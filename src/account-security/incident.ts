import { Snapshot, keys, validThresholds } from './model';
import { Profile, posture, Check } from './posture';
import { timeline } from './timeline';

export interface Finding {
  severity: Check['severity'];
  observation: string;
  evidence: unknown;
  impact: string;
  action: string;
}

export function incident(s: Snapshot, p: Profile, history?: ReturnType<typeof timeline>) {
  const report = posture(s, p);
  const findings: Finding[] = [];
  const verify = [
    'Verify key custody and outstanding signing requests with wallet operators',
    'Check affected assets, trustlines and authorization changes against independent records',
  ];
  for (const c of report.evidence) {
    if (c.result === 'UNKNOWN') verify.push('Obtain missing evidence for ' + c.id);
    if (c.result === 'WARNING' || c.result === 'FAIL')
      findings.push({
        severity: c.severity,
        observation: c.description,
        evidence: { observed: c.observed, expected: c.expected },
        impact:
          c.id === 'feasible'
            ? 'Account control may be lost'
            : 'Configured control is outside the approved profile: ' + c.id,
        action: c.remediation,
      });
  }
  const active = keys(s);
  if (active && validThresholds(s.thresholds)) {
    const required = Math.max(1, s.thresholds.high, s.thresholds.low);
    for (const k of active)
      if (k.weight >= required) {
        const approved = p.approved.includes(k.key);
        findings.push({
          severity: approved ? 'High' : 'Critical',
          observation: 'Single signer meets the modeled account-change requirement',
          evidence: { key: k.key, weight: k.weight, required, approved },
          impact: 'One key may change account control',
          action:
            'Verify ownership urgently. Coordinate rotation with custodians if compromise is confirmed',
        });
      }
  }
  if (history && (history.account !== s.account || history.network !== s.network))
    throw Error('Mismatched history');
  if (!history || history.coverage === 'PARTIAL' || !history.groups.length)
    verify.push('History incomplete or unavailable. Retrieve missing ledger records');
  for (const group of history?.groups ?? []) {
    if (!group.successful) continue;
    const changes = group.events.filter(
      (e) =>
        e.source === s.account &&
        e.tags.some((tag) => ['signer', 'threshold', 'flags'].includes(tag)),
    );
    if (changes.length)
      findings.push({
        severity: 'Medium',
        observation: 'Authorization activity recorded',
        evidence: {
          hash: group.hash,
          ledger: group.ledger,
          operationIds: changes.map((e) => e.id),
        },
        impact: 'Authority may have changed since the approved baseline',
        action: 'Match these operations to approved change requests',
      });
  }
  if (!findings.length)
    findings.push({
      severity: 'Informational',
      observation: 'No rule triggered on available evidence',
      evidence: report.classification,
      impact: 'Unknown activity and off-chain compromise remain possible',
      action: 'Maintain independent monitoring',
    });
  const severity = (['Critical', 'High', 'Medium', 'Informational'] as const).find((level) =>
    findings.some((f) => f.severity === level),
  );
  return {
    account: s.account,
    network: s.network,
    at: s.at,
    configuration: s,
    severity,
    findings,
    verify,
    containment: [...new Set(findings.map((f) => f.action))],
    actionsPerformed: [],
    limitations:
      'Advisory only. Signer changes require an authorized Stellar transaction. Confirm custody and ledger history independently.',
  };
}
