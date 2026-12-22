import { assessEvidenceBatch, DEFAULT_QUALITY_CONFIG, deriveConsistencyFromEvidence } from './quality-scorer';
import { APPLICATION_ONLY_DISCLAIMER, recommendedRequiredFields } from './quality-model';
import {
  formatQualityReportAsJson,
  formatQualityReportAsMarkdown,
  generateQualityReport,
} from './report-generator';
import { EvidenceQualityInput } from './types';

export * from './types';
export * from './quality-model';
export * from './completeness-assessor';
export * from './freshness-assessor';
export * from './source-reliability';
export * from './integrity-verifier';
export * from './consistency-assessor';
export * from './relevance-traceability';
export * from './remediation-advisor';
export * from './quality-scorer';
export * from './report-generator';

const TX_HASH =
  'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
const ACCOUNT = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';

export function buildDemoInputs(): EvidenceQualityInput[] {
  return [
    {
      evidenceId: 'ev-horizon-tx-1',
      category: 'transaction_record',
      source: 'horizon-mainnet',
      sourceReliability: 'verified_on_chain_derived',
      createdAt: '2026-12-21T12:00:05.000Z',
      observedAt: '2026-12-21T12:00:00.000Z',
      retrievedAt: '2026-12-21T12:00:05.000Z',
      network: 'public',
      relatedTransactionHash: TX_HASH,
      relatedAccountRef: ACCOUNT,
      requiredMetadataFields: recommendedRequiredFields('transaction_record'),
      metadata: {
        hash: TX_HASH,
        ledger: 51234567,
        successful: true,
        fee_charged: '100',
      },
      integrity: { result: 'verified', expectedHash: 'sha256:abc123', actualHash: 'sha256:abc123' },
      relevance: { workflowId: 'treasury-review', requiredCategories: ['transaction_record', 'account_balance'] },
      traceability: {
        sourceRecordId: 'horizon-tx-1',
        collectionMethod: 'horizon-rest-api',
        sourceEndpoint: 'https://horizon.stellar.org/transactions/' + TX_HASH,
      },
    },
    {
      evidenceId: 'ev-monitor-tx-1',
      category: 'transaction_record',
      source: 'tx-monitoring-system',
      sourceReliability: 'external_attested',
      createdAt: '2026-12-21T12:00:10.000Z',
      observedAt: '2026-12-21T12:00:00.000Z',
      retrievedAt: '2026-12-21T12:00:10.000Z',
      network: 'testnet',
      relatedTransactionHash: TX_HASH,
      relatedAccountRef: ACCOUNT,
      requiredMetadataFields: recommendedRequiredFields('transaction_record'),
      metadata: {
        hash: TX_HASH,
        ledger: 51234568,
        successful: false,
      },
      integrity: { result: 'unavailable', reason: 'Provider hash chain endpoint returned 503' },
      relevance: { workflowId: 'treasury-review', requiredCategories: ['transaction_record', 'account_balance'] },
      traceability: { sourceRecordId: 'monitor-9981' },
    },
    {
      evidenceId: 'ev-app-balance-stale',
      category: 'account_balance',
      source: 'application-db',
      sourceReliability: 'trusted_internal',
      createdAt: '2026-12-19T12:00:00.000Z',
      observedAt: '2026-12-19T12:00:00.000Z',
      retrievedAt: '2026-12-19T12:00:02.000Z',
      network: 'public',
      relatedAccountRef: ACCOUNT,
      requiredMetadataFields: recommendedRequiredFields('account_balance'),
      metadata: {
        account: ACCOUNT,
        asset: 'XLM',
        balance: '4200.0000000',
        ledger: 51200000,
      },
      integrity: { result: 'not_applicable', reason: 'Application-generated snapshot' },
      relevance: { workflowId: 'treasury-review', requiredCategories: ['transaction_record', 'account_balance'] },
      traceability: {
        sourceRecordId: 'app-snapshot-42',
        collectionMethod: 'snapshotter',
      },
    },
    {
      evidenceId: 'ev-unverified-compliance',
      category: 'compliance_evaluation_record',
      source: 'external-screening-vendor',
      sourceReliability: 'unverified',
      createdAt: '2026-12-21T12:30:00.000Z',
      observedAt: '2026-12-21T12:30:00.000Z',
      retrievedAt: '2026-12-21T12:30:01.000Z',
      network: 'public',
      requiredMetadataFields: recommendedRequiredFields('compliance_evaluation_record'),
      metadata: {
        policy_id: 'screen-v2',
        decision: 'clear',
        evaluated_by: null,
      },
      integrity: { result: 'verified', expectedHash: 'sha256:AAA', actualHash: 'sha256:bbb' },
      relevance: { workflowId: 'treasury-review', requiredCategories: ['transaction_record', 'account_balance'] },
      traceability: {},
    },
  ];
}

export function runDemo(): void {
  const config = DEFAULT_QUALITY_CONFIG;
  const inputs = buildDemoInputs();
  const derivedConsistency = deriveConsistencyFromEvidence(inputs);
  for (const input of inputs) {
    input.consistency = derivedConsistency.get(input.evidenceId);
  }

  const { assessments, summary } = assessEvidenceBatch(inputs, config);
  const report = generateQualityReport(assessments, summary);
  console.log(formatQualityReportAsMarkdown(report));
  console.log(`\nJSON report bytes: ${formatQualityReportAsJson(report).length}`);
  console.log(`Disclaimer: ${APPLICATION_ONLY_DISCLAIMER}`);
}

if (require.main === module) {
  runDemo();
}
