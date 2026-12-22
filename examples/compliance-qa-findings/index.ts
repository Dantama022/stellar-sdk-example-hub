/**
 * Stellar Transaction Compliance Evidence QA Findings Classification and Remediation
 * Tracking Engine (ISSUE-527).
 *
 * Run: npx ts-node examples/compliance-qa-findings/index.ts
 */
import { FindingsRegistry } from './qa-findings';
import { classifyByRules } from './finding-classification';
import {
  approveRemediation,
  assignOwner,
  completeAction,
  markImplemented,
  proposeRemediation,
  setTargetDate,
  startInvestigation,
} from './finding-remediation';
import { closeFinding, verifyRemediation } from './remediation-verification';
import { generateFindingsReport } from './qa-findings-report';
import { Actor, FindingInput } from './types';

export * from './types';
export * from './qa-findings';
export * from './finding-classification';
export * from './finding-prioritization';
export * from './finding-remediation';
export * from './remediation-verification';
export * from './qa-findings-report';

export const DEMO_ACTORS: Record<string, Actor> = {
  qa: { actorId: 'qa-ana', roles: ['qa_reviewer'] },
  manager: { actorId: 'mgr-ben', roles: ['compliance_manager'] },
  owner: { actorId: 'own-cy', roles: ['remediation_owner'] },
  verifier: { actorId: 'ver-dee', roles: ['verifier'] },
};

export function syntheticFinding(overrides: Partial<FindingInput> = {}): FindingInput {
  return {
    findingId: 'fnd-1',
    samplingRunId: 'qa-2026-11-risk',
    qaReviewId: 'qa-rv-007',
    evidenceId: 'ev-synthetic-7',
    transactionHash: '7'.repeat(64),
    networkId: 'testnet',
    workflowId: 'wf-retention-sweep',
    policyId: 'retention-policy',
    policyVersion: '3',
    signals: ['hash_mismatch'],
    impactDescription: 'Recomputed evidence hash differs from the stored hash.',
    evidenceSensitivity: 'high',
    complianceImpact: 'regulatory',
    affectedRecords: 12,
    ...overrides,
  };
}

export function runDemo(): void {
  let t = Date.parse('2026-12-01T09:00:00.000Z');
  const reg = new FindingsRegistry({}, () => new Date((t += 60_000)).toISOString());
  const { qa, manager, owner, verifier } = DEMO_ACTORS;
  const id = reg.create(syntheticFinding(), qa).findingId;
  classifyByRules(reg, id, qa);
  assignOwner(reg, id, owner.actorId, manager);
  setTargetDate(reg, id, '2026-12-08T00:00:00.000Z', manager);
  startInvestigation(reg, id, owner);
  proposeRemediation(
    reg,
    id,
    [{ actionId: 'act-rehash', description: 'Re-ingest evidence and recompute hash' }],
    owner,
  );
  approveRemediation(reg, id, manager);
  completeAction(reg, id, 'act-rehash', ['ticket-synthetic-42'], owner);
  markImplemented(reg, id, owner);
  verifyRemediation(
    reg,
    id,
    {
      expectedOutcome: 'hash matches',
      actualOutcome: 'hash matches',
      evidenceRefs: ['verify-log-1'],
    },
    verifier,
  );
  closeFinding(reg, id, manager);
  console.log(JSON.stringify(generateFindingsReport(reg, new Date(t).toISOString()), null, 2));
}

if (require.main === module) {
  runDemo();
}
