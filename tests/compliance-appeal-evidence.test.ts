import { Keypair } from '@stellar/stellar-sdk';
import {
  buildDecisionSupportReport,
  compareEvidence,
  formatDecisionSupportReport,
  horizonObservationSource,
  normalizeEvidence,
  runEvidenceAssessmentDemo,
} from '../examples/compliance/appeal-evidence';
import {
  ASSESSED_AT,
  account,
  config,
  makeEvidence,
  makeInput,
  observations,
  otherHash,
  scenarios,
  txHash,
} from '../examples/compliance/appeal-evidence/fixtures';
import { AssessableEvidence } from '../examples/compliance/appeal-evidence/types';

const report = (evidence: AssessableEvidence[], overrides = {}) =>
  buildDecisionSupportReport(
    makeInput(evidence),
    { ...config, ...overrides },
    ASSESSED_AT,
    observations,
  );

const added = (overrides: Partial<AssessableEvidence>) =>
  makeEvidence({ evidenceId: 'ev-new', sourceRef: 'export-002', ...overrides });

const flagsFor = async (overrides: Partial<AssessableEvidence>) =>
  (await report([added(overrides)])).reliability[1].flags.map((f) => f.code);

describe('normalization', () => {
  it('normalizes references and preserves submitted values', () => {
    const raw = makeEvidence({
      transactionHash: ` ${txHash.toUpperCase()} `,
      accountId: account.toLowerCase(),
      network: 'https://horizon-testnet.stellar.org',
      collectedAt: '2026-11-20T01:00:00+01:00',
    });
    const result = normalizeEvidence(raw, 'original');
    expect(result).toMatchObject({
      transactionHash: txHash,
      accountId: account,
      network: 'testnet',
      collectedAt: '2026-11-20T00:00:00.000Z',
      issues: [],
    });
    expect(result.submitted).toEqual(raw);
  });

  it('reports malformed values', () => {
    const badChecksum = `${account.slice(0, -1)}${account.endsWith('A') ? 'B' : 'A'}`;
    const result = normalizeEvidence(
      makeEvidence({
        evidenceId: '',
        transactionHash: 'xyz',
        accountId: badChecksum,
        network: 'moon',
        collectedAt: '2026-11-20T01:00:00',
      }),
      'appeal',
    );
    expect(result.issues.map((i) => i.field)).toEqual([
      'evidenceId',
      'transactionHash',
      'accountId',
      'network',
      'collectedAt',
    ]);
  });
});

describe('comparison', () => {
  const compare = (records: AssessableEvidence[]) =>
    compareEvidence(
      [normalizeEvidence(makeEvidence(), 'original')],
      records.map((r) => normalizeEvidence(r, 'appeal')),
    );

  it.each([
    ['new_transaction_evidence', ['new']],
    ['corrected_evidence', ['corrected']],
    ['contradicting_evidence', ['contradictory']],
  ])('classifies %s', (name, kinds) => {
    expect(compare(scenarios[name])[0].kinds).toEqual(kinds);
  });

  it('detects duplicates and keeps references to both records', () => {
    expect(compare(scenarios.duplicate_submissions)[1]).toMatchObject({
      kinds: ['duplicate'],
      relatedKeys: ['ev-new@1'],
    });
  });

  it('explains revision differences and conflicting reuse of a revision', () => {
    expect(compare(scenarios.corrected_evidence)[0].differences.map((d) => d.field)).toContain(
      'claim:destination',
    );
    expect(compare([makeEvidence({ claims: [] })])[0].kinds).toEqual(['revision_conflict']);
  });
});

describe('reliability', () => {
  it('separates observed claims from supplied claims', async () => {
    const result = (await report(scenarios.new_transaction_evidence)).reliability[1];
    expect(result.verification).toBe('matches_network_observation');
    expect(result.claims.map((c) => c.basis)).toEqual(['network_observed', 'externally_supplied']);
  });

  it('flags provenance, network, transaction and reference problems', async () => {
    expect(await flagsFor({ provenance: undefined })).toEqual([
      'missing_provenance',
      'unverifiable_source',
    ]);
    expect(await flagsFor({ network: 'public' })).toEqual(['wrong_network']);
    expect(await flagsFor({ transactionHash: otherHash })).toEqual(['inconsistent_transaction']);
    expect(await flagsFor({ sourceRef: 'export-001' })).toEqual(['suspicious_duplicate_reference']);
  });

  it('marks contradicted, missing and unavailable observations', async () => {
    const contradicted = await report(scenarios.contradicting_evidence);
    expect(contradicted.reliability[1].verification).toBe('contradicted_by_network_observation');
    const missing = await report([added({ transactionHash: otherHash })]);
    expect(missing.reliability[1].verification).toBe('not_found_on_network');
    const down = await buildDecisionSupportReport(makeInput([added({})]), config, ASSESSED_AT, {
      lookupTransaction: () => Promise.reject(new Error('offline')),
    });
    expect(down.reliability[1].verification).toBe('observation_unavailable');
    expect(down.manualReviewRequired).toBe(true);
  });

  it('maps Horizon responses without a live network', async () => {
    const server = (call: () => Promise<unknown>) =>
      ({ transactions: () => ({ transaction: () => ({ call }) }) }) as never;
    const source = horizonObservationSource({
      testnet: server(async () => ({ source_account: account, successful: true, ledger_attr: 7 })),
      public: server(() => Promise.reject({ response: { status: 404 } })),
    });
    expect(await source.lookupTransaction('testnet', txHash)).toMatchObject({ ledger: 7 });
    expect(await source.lookupTransaction('public', txHash)).toEqual({ status: 'not_found' });
    expect(await source.lookupTransaction('futurenet', txHash)).toEqual({ status: 'unavailable' });
  });
});

describe('criteria and report', () => {
  const resultsFor = async (overrides: Partial<AssessableEvidence>, settings = {}) =>
    Object.fromEntries(
      (await report([added(overrides)], settings)).assessments[1].results.map((r) => [
        r.criterion,
        r.result,
      ]),
    );

  it('applies only the configured criteria', async () => {
    expect(await resultsFor({}, { criteria: ['freshness'] })).toEqual({ freshness: 'met' });
    expect(await resultsFor({}, { criteria: ['freshness'], maxAgeDays: 1 })).toEqual({
      freshness: 'not_met',
    });
  });

  it('reports incomplete and inconclusive assessments', async () => {
    expect(
      await resultsFor({ collectedAt: undefined, addressesGrounds: [], network: undefined }),
    ).toMatchObject({
      ground_relevance: 'not_met',
      completeness: 'not_met',
      freshness: 'inconclusive',
      network_consistency: 'inconclusive',
    });
  });

  it('lists gaps and never recommends an outcome', async () => {
    const input = makeInput([]);
    input.appeal.evidence = [{ evidenceId: 'ev-lost', revisionId: '1', kind: 'supporting' }];
    const result = await buildDecisionSupportReport(input, config, ASSESSED_AT);
    expect(result.evidenceGaps).toEqual([
      'ev-lost@1 was cited but not supplied.',
      'No new evidence speaks to concern concern-destination.',
    ]);
    expect(Object.keys(result)).not.toContain('recommendation');
    expect(formatDecisionSupportReport(result)).toContain('Manual review required: yes');
  });

  it('masks sensitive values and secret seeds', async () => {
    const seed = Keypair.random().secret();
    const result = await report([
      added({
        claims: [
          { field: 'beneficiary_name', value: 'Ada Example' },
          { field: 'note', value: seed },
        ],
      }),
    ]);
    const output = JSON.stringify(result) + formatDecisionSupportReport(result);
    expect(output).not.toContain('Ada Example');
    expect(output).not.toContain(seed);
  });

  it('rejects an appeal that does not reference the decision', async () => {
    const input = makeInput([]);
    input.appeal.decisionId = 'other';
    await expect(buildDecisionSupportReport(input, config, ASSESSED_AT)).rejects.toThrow(
      'does not reference',
    );
  });

  it('is deterministic', async () => {
    expect(await runEvidenceAssessmentDemo()).toEqual(await runEvidenceAssessmentDemo());
  });
});
