import { reconstructProvenanceChain } from './chain-reconstructor';
import { createEvidenceRecord, EvidenceStore } from './evidence-store';
import { formatProvenanceReportMarkdown } from './report-generator';
import { ProvenanceReport } from './types';

export function runComplianceEvidenceProvenanceDemo(): ProvenanceReport {
  const store = new EvidenceStore();
  const ts = '2026-12-22T14:58:00.000Z';

  const txEvidence = createEvidenceRecord({
    evidenceId: 'EVD-TX-001',
    version: 1,
    category: 'TRANSACTION_ENVELOPE_METADATA',
    source: 'horizon-mainnet-mock',
    sourceIdentifier: 'TX-HASH-ABC123',
    collectionTimestamp: ts,
    collectionMethod: 'HORIZON_READ',
    collectorIdentity: 'compliance-collector-v1',
    network: 'PUBLIC',
    ledgerSequence: 54001234,
    associatedTransactionRef: 'TX-HASH-ABC123',
    associatedAccountRef: 'GABC...MOCK',
    associatedDecisionId: 'DEC-510-001',
    derivedFromEvidenceIds: [],
    active: true,
    payload: { feeStroops: 100, operationCount: 1, memoType: 'text' },
  });

  const policyEvidence = createEvidenceRecord({
    evidenceId: 'EVD-POL-002',
    version: 1,
    category: 'POLICY_EVALUATION_RESULT',
    source: 'policy-evaluator-v1',
    sourceIdentifier: 'EVAL-999',
    collectionTimestamp: ts,
    collectionMethod: 'INTERNAL_EVALUATOR',
    collectorIdentity: 'compliance-evaluator-v1',
    network: 'PUBLIC',
    ledgerSequence: 54001234,
    associatedTransactionRef: 'TX-HASH-ABC123',
    associatedAccountRef: 'GABC...MOCK',
    associatedDecisionId: 'DEC-510-001',
    derivedFromEvidenceIds: ['EVD-TX-001', 'EVD-MISSING-003'],
    active: true,
    payload: { outcome: 'ALLOWED', ruleCount: 3 },
  });

  store.save(txEvidence);
  store.save(policyEvidence);

  // Demonstrate tamper detection on EVD-TX-001
  store.simulateTamper('EVD-TX-001', { feeStroops: 999999, operationCount: 1, memoType: 'text' });

  return reconstructProvenanceChain('DEC-510-001', store, ts);
}

if (require.main === module) {
  const report = runComplianceEvidenceProvenanceDemo();
  console.log(formatProvenanceReportMarkdown(report));
}
