import {
  APPLICATION_ONLY_DISCLAIMER,
  DEFAULT_QUALITY_CONFIG,
  EvidenceQualityInput,
  QualityModelError,
  assessEvidenceBatch,
  assessEvidenceQuality,
} from '../examples/compliance-evidence-quality-scoring';
import { assessCompleteness } from '../examples/compliance-evidence-quality-scoring/completeness-assessor';
import { assessConsistency } from '../examples/compliance-evidence-quality-scoring/consistency-assessor';
import { assessFreshness } from '../examples/compliance-evidence-quality-scoring/freshness-assessor';
import { verifyIntegrity } from '../examples/compliance-evidence-quality-scoring/integrity-verifier';
import {
  recommendedRequiredFields,
  validateEvidenceQualityInput,
} from '../examples/compliance-evidence-quality-scoring/quality-model';
import { deriveConsistencyFromEvidence } from '../examples/compliance-evidence-quality-scoring/quality-scorer';
import {
  formatQualityReportAsJson,
  formatQualityReportAsMarkdown,
  generateQualityReport,
} from '../examples/compliance-evidence-quality-scoring/report-generator';

const TX_HASH = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';

function makeInput(overrides: Partial<EvidenceQualityInput> = {}): EvidenceQualityInput {
  return {
    evidenceId: 'ev-tx-1',
    category: 'transaction_record',
    source: 'horizon-mainnet',
    sourceReliability: 'verified_on_chain_derived',
    createdAt: '2026-12-21T12:00:05.000Z',
    observedAt: '2026-12-21T12:00:00.000Z',
    retrievedAt: '2026-12-21T12:00:05.000Z',
    network: 'public',
    relatedTransactionHash: TX_HASH,
    requiredMetadataFields: recommendedRequiredFields('transaction_record'),
    metadata: {
      hash: TX_HASH,
      ledger: 51234567,
      successful: true,
      fee_charged: '100',
    },
    integrity: { result: 'verified', expectedHash: 'sha256:same', actualHash: 'sha256:same' },
    consistency: {
      result: 'consistent',
      relatedEvidenceIds: ['ev-tx-2'],
    },
    relevance: {
      workflowId: 'treasury-review',
      requiredCategories: ['transaction_record'],
    },
    traceability: {
      sourceRecordId: 'horizon-tx-1',
      collectionMethod: 'horizon-rest',
      sourceEndpoint: 'https://horizon.stellar.org/transactions/' + TX_HASH,
    },
    ...overrides,
  };
}

describe('evidence quality model validation', () => {
  test('validates timestamps, metadata, source, and integrity fields', () => {
    const input = makeInput();
    expect(() => validateEvidenceQualityInput(input)).not.toThrow();
    expect(() => validateEvidenceQualityInput({ ...input, evidenceId: '' })).toThrow(
      QualityModelError,
    );
    expect(() => validateEvidenceQualityInput({ ...input, createdAt: 'invalid' })).toThrow(
      QualityModelError,
    );
    expect(() =>
      validateEvidenceQualityInput({ ...input, metadata: [] as unknown as Record<string, unknown> }),
    ).toThrow(QualityModelError);
  });
});

describe('quality dimensions', () => {
  test('completeness distinguishes missing fields from explicit null and supports nested paths', () => {
    const complete = assessCompleteness(makeInput());
    expect(complete.score).toBe(100);
    expect(complete.missingFieldRefs).toEqual([]);

    const partial = assessCompleteness(
      makeInput({
        metadata: { hash: TX_HASH, nested: { ledger: null } },
        requiredMetadataFields: ['hash', 'nested.ledger', 'successful'],
      }),
    );
    expect(partial.score).toBeCloseTo(33.33, 1);
    expect(partial.missingFieldRefs).toEqual([
      'ev-tx-1.metadata.nested.ledger (explicit_null)',
      'ev-tx-1.metadata.successful',
    ]);
  });

  test('freshness decays with age, applies category overrides, and detects invalid timestamps', () => {
    const fresh = assessFreshness(makeInput(), DEFAULT_QUALITY_CONFIG.thresholds, '2026-12-21T12:10:00.000Z');
    expect(fresh.status).toBe('fresh');
    expect(fresh.score).toBe(100);

    const aging = assessFreshness(makeInput(), DEFAULT_QUALITY_CONFIG.thresholds, '2026-12-21T15:00:00.000Z');
    expect(aging.status).toBe('aging');
    expect(aging.score).toBeGreaterThan(0);
    expect(aging.score).toBeLessThan(100);

    const stale = assessFreshness(makeInput(), DEFAULT_QUALITY_CONFIG.thresholds, '2026-12-22T12:00:00.000Z');
    expect(stale.status).toBe('stale');
    expect(stale.score).toBe(0);

    const invalid = assessFreshness(
      makeInput({ observedAt: 'garbage' }),
      DEFAULT_QUALITY_CONFIG.thresholds,
      '2026-12-21T12:10:00.000Z',
    );
    expect(invalid.status).toBe('invalid');
    expect(invalid.score).toBe(0);
  });

  test('integrity verification overrides mismatched declared hashes', () => {
    expect(verifyIntegrity(makeInput()).result).toBe('verified');
    expect(
      verifyIntegrity(makeInput({ integrity: { result: 'verified', expectedHash: 'sha256:a', actualHash: 'sha256:b' } })),
    ).toMatchObject({ result: 'failed', score: 0 });
    expect(
      verifyIntegrity(makeInput({ integrity: { result: 'unavailable' } })).score,
    ).toBe(40);
    expect(
      verifyIntegrity(makeInput({ integrity: { result: 'not_applicable' } })).score,
    ).toBe(100);
  });

  test('consistency assessment reports all configurable results', () => {
    expect(assessConsistency(makeInput()).score).toBe(100);
    expect(
      assessConsistency(
        makeInput({
          consistency: {
            result: 'inconsistent',
            relatedEvidenceIds: ['ev-tx-2'],
            conflictingFields: ['network'],
          },
        }),
      ),
    ).toMatchObject({ result: 'inconsistent', score: 0 });
    expect(assessConsistency(makeInput({ consistency: undefined })).result).toBe('not_evaluated');
  });
});

describe('explainable quality scoring and review statuses', () => {
  test('accepts high-quality complete consistent evidence with dimension explanations', () => {
    const assessment = assessEvidenceQuality(makeInput(), DEFAULT_QUALITY_CONFIG);
    expect(assessment.reviewStatus).toBe('accepted');
    expect(assessment.qualityScore).toBeGreaterThanOrEqual(80);
    expect(assessment.dimensions).toHaveLength(7);
    expect(assessment.dimensions.every((d) => d.explanation.length > 0)).toBe(true);
    expect(
      Math.abs(assessment.dimensions.reduce((sum, d) => sum + d.weightedContribution, 0) - assessment.qualityScore),
    ).toBeLessThan(0.2);
    expect(assessment.applicationOnlyDisclaimer).toBe(APPLICATION_ONLY_DISCLAIMER);
    expect(assessment.assessmentId).toContain('@1.0.0');
  });

  test('rejects integrity failures and low scores, and flags pending verification', () => {
    const failed = assessEvidenceQuality(
      makeInput({ integrity: { result: 'failed', reason: 'hash mismatch' } }),
      DEFAULT_QUALITY_CONFIG,
    );
    expect(failed.reviewStatus).toBe('rejected');
    expect(failed.reviewReasons.join(' ')).toContain('Integrity verification failed');
    expect(failed.recommendations.some((r) => r.requiresHumanReview)).toBe(true);

    const pending = assessEvidenceQuality(
      makeInput({ integrity: { result: 'unavailable' }, consistency: { result: 'unverifiable', relatedEvidenceIds: [] } }),
      DEFAULT_QUALITY_CONFIG,
    );
    expect(pending.reviewStatus).toBe('pending_verification');

    const review = assessEvidenceQuality(
      makeInput({ consistency: { result: 'inconsistent', relatedEvidenceIds: ['ev-tx-2'] } }),
      DEFAULT_QUALITY_CONFIG,
    );
    expect(review.reviewStatus).toBe('review_required');

    const strict = {
      ...DEFAULT_QUALITY_CONFIG,
      thresholds: { ...DEFAULT_QUALITY_CONFIG.thresholds, minAcceptScore: 99 },
    };
    expect(assessEvidenceQuality(makeInput(), strict).reviewStatus).toBe('review_required');
  });

  test('rejects zero-weight dimension configs', () => {
    expect(() =>
      assessEvidenceQuality(makeInput(), {
        ...DEFAULT_QUALITY_CONFIG,
        weights: DEFAULT_QUALITY_CONFIG.weights.map((w) => ({ ...w, enabled: false })),
      }),
    ).toThrow(/at least one enabled dimension/);
  });

  test('derives cross-source consistency from related evidence inputs', () => {
    const a = makeInput({ evidenceId: 'ev-a', source: 'horizon-mainnet', network: 'public' });
    const b = makeInput({
      evidenceId: 'ev-b',
      source: 'monitor',
      network: 'testnet',
      metadata: { ...a.metadata, successful: false },
    });
    const derived = deriveConsistencyFromEvidence([a, b]);
    expect(derived.get('ev-a')?.result).toBe('inconsistent');
    expect(derived.get('ev-a')?.conflictingFields).toEqual(['network', 'successful']);
    expect(derived.get('ev-b')?.relatedEvidenceIds).toEqual(['ev-a']);
  });
});

describe('batch summary and reports', () => {
  test('summarizes batch assessments and generates JSON and Markdown reports', () => {
    const good = makeInput();
    const incomplete = makeInput({
      evidenceId: 'ev-2',
      requiredMetadataFields: ['hash', 'fee_charged'],
      metadata: { hash: TX_HASH },
      traceability: undefined,
    });
    const { assessments, summary } = assessEvidenceBatch([good, incomplete], DEFAULT_QUALITY_CONFIG);
    expect(summary.totalRecords).toBe(2);
    expect(summary.byReviewStatus.accepted).toBe(1);
    expect(summary.commonMissingFields.map((f) => f.field)).toContain('fee_charged');
    expect(summary.recordsRequiringReview).toContain('ev-2');

    const report = generateQualityReport(assessments, summary);
    const json = formatQualityReportAsJson(report);
    expect(JSON.parse(json).assessments).toHaveLength(2);
    const markdown = formatQualityReportAsMarkdown(report);
    expect(markdown).toContain('# Stellar Compliance Evidence Quality & Reliability Assessment');
    expect(markdown).toContain('## Dimension Breakdown');
    expect(markdown).toContain('## Remediation Recommendations');
  });
});
