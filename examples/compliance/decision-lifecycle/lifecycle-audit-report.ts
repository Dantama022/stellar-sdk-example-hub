import { IntegrityResult, verifyIntegrity } from './event-integrity';
import { HistoricalDecisionQuery } from './historical-decision-query';
import { ReconstructionPoint, Reconstruction, reconstructState } from './state-reconstructor';
import { EventReader, RejectedEvent, StateSnapshot, TransitionRule, TrustedAnchor } from './types';

export interface LifecycleAuditReport {
  generatedAt: string;
  decisionId: string;
  reconstructed: {
    currentState: Reconstruction['state'];
    lastSafeState: Reconstruction['lastSafeState'];
    requestedPoint: ReconstructionPoint | null;
    historicalState: Reconstruction['state'];
    timeline: Array<{ sequence: number; eventId: string; type: string; at: string; actor: string }>;
    transitions: Reconstruction['transitions'];
    evidence: Array<{ evidenceId: string; revisionId: string }>;
    appealIds: string[];
  };
  integrity: IntegrityResult;
  problems: Reconstruction['problems'];
  warnings: string[];
  unresolvedAssumptions: string[];
  rejectedAttempts: RejectedEvent[];
}

export function buildLifecycleAuditReport(
  reader: EventReader,
  decisionId: string,
  options: {
    generatedAt: string;
    at?: ReconstructionPoint;
    anchor?: TrustedAnchor;
    snapshots?: StateSnapshot[];
    rules?: TransitionRule[];
    rejections?: RejectedEvent[];
  },
): LifecycleAuditReport {
  const events = reader.events(decisionId);
  const query = new HistoricalDecisionQuery(reader, options.rules);
  const current = reconstructState(events, {}, options.rules);
  const historical = options.at ? reconstructState(events, options.at, options.rules) : current;
  const integrity = verifyIntegrity(events, options);
  const trace = query.trace(decisionId);

  const assumptions: string[] = [];
  if (!options.anchor) {
    assumptions.push(
      'No trusted anchor supplied: truncation of the newest events or a full rewrite would not be detected.',
    );
  }
  assumptions.push('Actor ids and timestamps are as recorded and are not independently verified.');
  if (!integrity.valid) {
    assumptions.push('Integrity checks failed: treat every reconstructed fact as unconfirmed.');
  }

  return {
    generatedAt: options.generatedAt,
    decisionId,
    reconstructed: {
      currentState: current.state,
      lastSafeState: current.lastSafeState,
      requestedPoint: options.at ?? null,
      historicalState: historical.state,
      timeline: query.lifecycle(decisionId).map((e) => ({
        sequence: e.sequence,
        eventId: e.eventId,
        type: e.type,
        at: e.timestamp,
        actor: e.actorId,
      })),
      transitions: current.transitions,
      evidence: trace.evidence,
      appealIds: trace.appealIds,
    },
    integrity,
    problems: [...current.problems, ...(options.at ? historical.problems : [])],
    warnings: current.warnings,
    unresolvedAssumptions: assumptions,
    rejectedAttempts: options.rejections ?? [],
  };
}

export function formatLifecycleAuditReport(report: LifecycleAuditReport): string {
  const list = (items: string[]): string[] =>
    items.length ? items.map((i) => `  - ${i}`) : ['  (none)'];
  const r = report.reconstructed;
  return [
    `Lifecycle audit: ${report.decisionId}`,
    '== Reconstructed facts ==',
    `Current state: ${r.currentState ?? `UNKNOWN (last safe: ${r.lastSafeState ?? 'none'})`}`,
    ...(r.requestedPoint
      ? [`State at ${JSON.stringify(r.requestedPoint)}: ${r.historicalState ?? 'UNKNOWN'}`]
      : []),
    'Timeline:',
    ...list(r.timeline.map((e) => `#${e.sequence} ${e.at} ${e.type} by ${e.actor} [${e.eventId}]`)),
    'Transitions:',
    ...list(r.transitions.map((t) => `${t.from ?? 'none'} -> ${t.to}`)),
    `Evidence: ${r.evidence.map((e) => `${e.evidenceId}@${e.revisionId}`).join(', ') || 'none'}`,
    `Appeals: ${r.appealIds.join(', ') || 'none'}`,
    '== Integrity and warnings ==',
    `Integrity: ${report.integrity.valid ? 'no problems detected' : 'FAILED'}`,
    ...list(report.integrity.issues.map((i) => `${i.code}: ${i.explanation}`)),
    'Invalid or missing transitions:',
    ...list(report.problems.map((p) => `${p.code} at #${p.sequence}: ${p.explanation}`)),
    'Warnings:',
    ...list(report.warnings),
    'Rejected attempts:',
    ...list(report.rejectedAttempts.map((x) => `${x.eventId}: ${x.reason}`)),
    'Unresolved assumptions:',
    ...list(report.unresolvedAssumptions),
  ].join('\n');
}
