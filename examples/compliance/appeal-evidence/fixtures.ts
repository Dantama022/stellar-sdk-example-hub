/** Synthetic fixtures. Keys and hashes are made up and exist on no network. */
import { StrKey } from '@stellar/stellar-sdk';
import { makeDecision, submitter } from '../appeals/fixtures';
import { Appeal, ReviewDecision } from '../appeals/types';
import {
  AssessableEvidence,
  AssessmentConfig,
  AssessmentInput,
  NetworkObservationSource,
  ReviewerConcern,
} from './types';

export const account = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 1));
export const txHash = 'a'.repeat(64);
export const otherHash = 'b'.repeat(64);
export const ASSESSED_AT = '2026-12-10T00:00:00.000Z';

export const config: AssessmentConfig = {
  criteria: [
    'ground_relevance',
    'completeness',
    'source_traceability',
    'network_consistency',
    'freshness',
    'disputed_finding',
    'reviewer_concerns',
  ],
  requiredFields: ['sourceRef', 'transactionHash', 'network', 'collectedAt', 'provenance'],
  maxAgeDays: 90,
  trustedSourceSystems: ['ledger-export'],
  sensitiveClaimFields: ['beneficiary_name'],
};

export function makeEvidence(overrides: Partial<AssessableEvidence> = {}): AssessableEvidence {
  return {
    evidenceId: 'ev-original',
    revisionId: '1',
    sourceRef: 'export-001',
    evidenceType: 'transaction_record',
    transactionHash: txHash,
    accountId: account,
    network: 'testnet',
    collectedAt: '2026-11-20T00:00:00.000Z',
    provenance: {
      submittedBy: 'analyst-1',
      sourceSystem: 'ledger-export',
      collectionMethod: 'api_export',
    },
    claims: [{ field: 'source_account', value: account }],
    addressesGrounds: ['new_information'],
    addressesConcernIds: ['concern-destination'],
    ...overrides,
  };
}

export const concerns: ReviewerConcern[] = [
  {
    concernId: 'concern-destination',
    description: 'The payment destination was not shown.',
    claimFields: ['destination'],
  },
];

const newRecord = (overrides: Partial<AssessableEvidence>): AssessableEvidence =>
  makeEvidence({
    evidenceId: 'ev-new',
    sourceRef: 'export-002',
    claims: [
      { field: 'source_account', value: account },
      { field: 'destination', value: 'treasury' },
    ],
    ...overrides,
  });

export const scenarios: Record<string, AssessableEvidence[]> = {
  new_transaction_evidence: [newRecord({})],
  corrected_evidence: [
    makeEvidence({
      revisionId: '2',
      supersedesRevisionId: '1',
      claims: [{ field: 'destination', value: 'treasury' }],
    }),
  ],
  contradicting_evidence: [
    newRecord({ claims: [{ field: 'source_account', value: 'another-account' }] }),
  ],
  duplicate_submissions: [newRecord({}), newRecord({ evidenceId: 'ev-copy' })],
  incomplete_provenance: [newRecord({ provenance: { submittedBy: 'subject-1' } })],
  unverifiable_evidence: [
    newRecord({ transactionHash: undefined, provenance: { sourceSystem: 'screenshot' } }),
  ],
};

export const decision: ReviewDecision = makeDecision('decision-1', {
  transactionHash: txHash,
});

export function makeInput(appealEvidence: AssessableEvidence[]): AssessmentInput {
  const appeal: Appeal = {
    appealId: 'apl-fixture',
    decisionId: decision.decisionId,
    grounds: ['new_information'],
    explanation: 'A further record shows the destination.',
    evidence: appealEvidence.map((e) => ({
      evidenceId: e.evidenceId,
      revisionId: e.revisionId,
      kind: e.supersedesRevisionId ? 'corrected' : 'supporting',
      supersedesRevisionId: e.supersedesRevisionId,
    })),
    submittedBy: submitter.actorId,
    submittedAt: '2026-12-05T00:00:00.000Z',
    status: 'under_review',
    history: [],
    assignments: [],
    reconsiderations: [],
    downstreamTasks: [],
  };
  return { appeal, decision, concerns, originalEvidence: [makeEvidence()], appealEvidence };
}

export const observations: NetworkObservationSource = {
  async lookupTransaction(network, hash) {
    return network === 'testnet' && hash === txHash
      ? { status: 'found', sourceAccount: account, successful: true, ledger: 100 }
      : { status: 'not_found' };
  },
};
