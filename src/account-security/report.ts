import { Snapshot } from './model';
import { Profile, posture } from './posture';
import { RecoveryPolicy, Scenario, recover } from './recovery';
import { incident } from './incident';
import { timeline } from './timeline';

export function assess(
  s: Snapshot,
  p: Profile,
  policy: RecoveryPolicy,
  scenarios: Scenario[],
  history?: ReturnType<typeof timeline>,
) {
  return {
    posture: posture(s, p),
    recovery: scenarios.map((scenario) => recover(s, policy, scenario)),
    incident: incident(s, p, history),
    history,
  };
}

export function format(report: ReturnType<typeof assess>, json = false) {
  const { posture: score, recovery, incident: response, history } = report;
  const lines = [
    [response.network, response.account, response.at].join(' | '),
    'Internal posture ' + score.classification + ' (' + (score.score ?? 'unknown') + '/100)',
    ...score.evidence.map((c) =>
      [c.id, c.result, c.earned + '/' + c.weight, c.remediation].join(' | '),
    ),
    ...recovery.map((r) => [r.scenario.kind, r.status, r.reason].join(' | ')),
    ...response.findings.map((f) => [f.severity, f.observation, f.impact, f.action].join(' | ')),
    ...response.verify,
    response.limitations,
    history ? 'History ' + history.coverage : 'History unavailable',
    ...(history?.groups ?? []).map((g) =>
      [
        g.ledger,
        g.hash,
        g.successful ? 'applied' : 'failed',
        g.events.map((e) => e.id + ' ' + e.tags.join(',')).join(' / '),
      ].join(' | '),
    ),
    ...(history?.hints ?? []),
    ...(history?.gaps ?? []),
  ];
  const output = json ? JSON.stringify(report, null, 2) : lines.join('\n');
  if (/S[A-Z2-7]{55}/.test(output)) throw Error('Refusing to export possible secret material');
  return output;
}
