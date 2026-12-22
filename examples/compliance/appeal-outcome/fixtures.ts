/** Synthetic finalized outcomes, produced through the real appeal workflow. */
import { AppealWorkflow } from '../appeals/appeal-workflow';
import {
  config as appealConfig,
  independent,
  lead,
  makeDecision,
  newEvidence,
  reviewers,
  submitter,
} from '../appeals/fixtures';
import { Actor, ReconsiderationInput } from '../appeals/types';
import { AppealOutcomeImplementer } from './appeal-outcome-implementation';
import { InMemoryComplianceStore } from './compliance-store';
import { DownstreamRecord, ImplementationConfig } from './types';

export const NOW = '2026-12-05T00:00:00.000Z';

export const implementationConfig: ImplementationConfig = {
  implementerRoles: ['decision_implementer'],
  recoveryRoles: ['compliance_lead'],
  stateMapping: {
    upheld: 'unchanged',
    overturned: 'pending_revalidation',
    modified: 'effective_outcome',
    returned_for_revalidation: 'pending_revalidation',
  },
  permittedTransitions: {
    approved: ['rejected', 'pending_revalidation'],
    rejected: ['approved', 'pending_revalidation'],
    additional_evidence_requested: ['approved', 'rejected', 'pending_revalidation'],
    pending_revalidation: ['approved', 'rejected'],
  },
};

export const implementer: Actor = { actorId: 'implementer-1', roles: ['decision_implementer'] };

export const inputs: Record<string, Partial<ReconsiderationInput>> = {
  upheld: { outcome: 'upheld' },
  overturned: { outcome: 'overturned', revisedOutcome: 'approved' },
  modified: {
    outcome: 'modified',
    revisedOutcome: 'approved',
    revisedConditions: ['Revalidate the destination.'],
    affectedVerificationIds: ['ver-destination'],
  },
  returned: { outcome: 'returned_for_verification' },
};

export function seedRecords(decisionId: string): DownstreamRecord[] {
  const record = (
    name: string,
    type: DownstreamRecord['type'],
    extra: Partial<DownstreamRecord> = {},
  ): DownstreamRecord => ({
    recordId: `${decisionId}:${name}`,
    type,
    decisionId,
    decisionRevisionId: `${decisionId}:r0`,
    status: 'current',
    ...extra,
  });
  return [
    record('req-destination', 'verification_requirement', { verificationId: 'ver-destination' }),
    record('req-amount', 'verification_requirement', { verificationId: 'ver-amount' }),
    record('finding', 'finding', { verificationId: 'ver-destination', status: 'open' }),
    record('remediation', 'remediation_action', { verificationId: 'ver-amount', status: 'open' }),
    record('evidence', 'evidence_reference', { evidenceId: newEvidence.evidenceId }),
    record('report-r0', 'decision_report'),
  ];
}

/** One decided appeal plus a seeded store, ready to implement. */
export function makeScenario(name: keyof typeof inputs, store = new InMemoryComplianceStore()) {
  const decision = makeDecision(`decision-${name}`);
  const workflow = new AppealWorkflow(appealConfig, [decision], reviewers, () => NOW);
  const { appealId } = workflow.submit({
    decisionId: decision.decisionId,
    grounds: ['new_information'],
    explanation: 'A further record shows the destination.',
    evidence: [newEvidence],
    submittedBy: submitter,
  });
  workflow.checkEligibility(appealId);
  workflow.assignReviewer(appealId, independent.actorId, lead);
  workflow.reconsider(appealId, independent, {
    outcome: 'upheld',
    reason: `Reconsideration: ${name}.`,
    evidence: [newEvidence],
    ...inputs[name],
  });
  const engine = new AppealOutcomeImplementer(workflow, store, implementationConfig, () => NOW);
  engine.register(decision);
  seedRecords(decision.decisionId).forEach((r) => store.putRecord(r));
  const request = {
    appealId,
    decisionId: decision.decisionId,
    expectedRevisionId: `${decision.decisionId}:r0`,
    actor: implementer,
  };
  return { decision, workflow, store, implementer: engine, request };
}

/** Store that fails one record write, to simulate an interrupted synchronization. */
export class FlakyStore extends InMemoryComplianceStore {
  private writes = 0;
  failOnWrite = 0;

  override putRecord(record: DownstreamRecord): void {
    this.writes += 1;
    if (this.writes === this.failOnWrite) throw new Error('downstream system unavailable');
    super.putRecord(record);
  }

  /** Fail the nth record write counted from now. */
  failAfter(n: number): void {
    this.failOnWrite = this.writes + n;
  }
}
