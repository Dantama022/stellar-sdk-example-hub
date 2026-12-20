import fs from 'fs';
import path from 'path';
import {
  AccountSecurityProfile,
  calculateSecurityPosture,
  createDefaultInstitutionalPolicy,
  exportComplianceEvidenceJson,
  formatSecurityPostureReport,
  run,
  validateSecurityPolicyProfile,
} from '../src/examples/331-security-posture-compliance-auditor';

const ACCOUNT = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
const SIGNER_A = 'GB6NVEN5HSUBKMYCE5ZOWSK5K23TBWRUQLZY3KNMXUZ3AQ2ESC4MY4AQ';
const SIGNER_B = 'GAIH3ULLFQ4DGSECF2AR555KZ4KNDGEKN4AFI4SU2M7B43MGK3QJZNSR';
const UNAPPROVED = 'GBDEVU63Y6NTHJQQZIKVTC23NWLQVP3WJ2RI2OTSJTNYOIGICST6DUXR';

function makeHealthyProfile(): AccountSecurityProfile {
  return {
    accountId: ACCOUNT,
    network: { network: 'testnet', horizonUrl: 'https://horizon-testnet.stellar.org' },
    collectedAt: '2026-12-20T08:40:00Z',
    masterWeight: 1,
    thresholds: { low: 1, medium: 2, high: 2 },
    signers: [
      { key: SIGNER_A, weight: 1, type: 'ed25519_public_key' },
      { key: SIGNER_B, weight: 1, type: 'ed25519_public_key' },
    ],
    flags: {
      authRequired: false,
      authRevocable: true,
      authImmutable: false,
      authClawbackEnabled: false,
    },
    homeDomain: 'treasury.example.org',
    trustlines: [
      {
        assetCode: 'USDC',
        assetIssuer: SIGNER_A,
        isAuthorized: true,
        isAuthorizedToMaintainLiabilities: true,
        isClawbackEnabled: false,
        balance: '5000.0000000',
      },
    ],
    numSponsoring: 0,
    numSponsored: 0,
    dataEntries: { custody_tier: 'tier1' },
  };
}

describe('331-security-posture-compliance-auditor (ISSUE-459)', () => {
  test('scores well-configured multisig account as STRONG deterministically', () => {
    const policy = createDefaultInstitutionalPolicy([SIGNER_A, SIGNER_B]);
    const profile = makeHealthyProfile();
    const r1 = calculateSecurityPosture(profile, policy);
    const r2 = calculateSecurityPosture(profile, policy);

    expect(r1).toEqual(r2);
    expect(r1.classification).toBe('STRONG');
    expect(r1.score.numericScore).toBe(100);
    expect(r1.score.failedCount).toBe(0);
    expect(r1.score.indeterminateCount).toBe(0);
    expect(exportComplianceEvidenceJson(r1)).toContain('MIN_SIGNER_COUNT');
  });

  test('prevents a high aggregate score from masking a CRITICAL failure', () => {
    const policy = createDefaultInstitutionalPolicy([SIGNER_A, SIGNER_B]);
    // Only masterKeyRestriction (15 pts, CRITICAL) fails -> score = 85/100 (above ACCEPTABLE 75)
    // but classification MUST still be CRITICAL!
    const profile: AccountSecurityProfile = {
      ...makeHealthyProfile(),
      masterWeight: 2,
      thresholds: { low: 1, medium: 2, high: 3 },
      signers: [
        { key: SIGNER_A, weight: 2, type: 'ed25519_public_key' },
        { key: SIGNER_B, weight: 2, type: 'ed25519_public_key' },
      ],
    };

    const report = calculateSecurityPosture(profile, policy);
    expect(report.score.numericScore).toBe(85);
    expect(report.score.criticalFailureIds).toEqual(['MASTER_KEY_WEIGHT_RESTRICTION']);
    expect(report.score.scoreMaskedCriticalFailure).toBe(true);
    expect(report.classification).toBe('CRITICAL');
    expect(formatSecurityPostureReport('HighScoreWithCritical', report)).toContain('CRITICAL FAIL');
  });

  test('handles multiple simultaneous violations and custom policies', () => {
    const policy = createDefaultInstitutionalPolicy([SIGNER_A, SIGNER_B]);
    const broken: AccountSecurityProfile = {
      ...makeHealthyProfile(),
      masterWeight: 4,
      thresholds: { low: 0, medium: 1, high: 1 },
      signers: [{ key: UNAPPROVED, weight: 2, type: 'ed25519_public_key' }],
      trustlines: [
        {
          assetCode: 'RISK',
          assetIssuer: UNAPPROVED,
          isAuthorized: false,
          isAuthorizedToMaintainLiabilities: false,
          isClawbackEnabled: true,
          balance: '10.0000000',
        },
      ],
      numSponsoring: 12,
      numSponsored: 8,
      homeDomain: '',
      dataEntries: {},
    };

    const report = calculateSecurityPosture(broken, policy);
    expect(report.classification).toBe('CRITICAL');
    expect(report.score.criticalFailureIds).toEqual(
      expect.arrayContaining([
        'REQUIRED_THRESHOLDS',
        'MASTER_KEY_WEIGHT_RESTRICTION',
        'APPROVED_SIGNER_IDENTITIES',
      ]),
    );

    const customPolicy = createDefaultInstitutionalPolicy([SIGNER_A, SIGNER_B]);
    customPolicy.checks.requiredMetadata.enabled = false;
    customPolicy.checks.accountAuthFlags.enabled = false;
    const customReport = calculateSecurityPosture(
      { ...makeHealthyProfile(), homeDomain: '', dataEntries: {} },
      customPolicy,
    );
    expect(customReport.classification).toBe('STRONG');
    expect(customReport.score.numericScore).toBe(100);
  });

  test('produces INDETERMINATE for incomplete data and rejects invalid policies', () => {
    const policy = createDefaultInstitutionalPolicy([SIGNER_A, SIGNER_B]);
    const incomplete: AccountSecurityProfile = {
      accountId: ACCOUNT,
      network: { network: 'testnet', horizonUrl: 'https://horizon-testnet.stellar.org' },
      collectedAt: '2026-12-20T08:40:00Z',
    };
    const report = calculateSecurityPosture(incomplete, policy);
    expect(report.classification).toBe('INDETERMINATE');
    expect(report.score.indeterminateCount).toBeGreaterThan(0);

    const badThresholds = createDefaultInstitutionalPolicy([SIGNER_A]);
    badThresholds.classificationThresholds = {
      strongMinScore: 60,
      acceptableMinScore: 80,
      needsReviewMinScore: 50,
    };
    expect(() => validateSecurityPolicyProfile(badThresholds)).toThrow(/classificationThresholds/);

    const secretInPolicy = createDefaultInstitutionalPolicy([
      'SAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    ]);
    expect(() => validateSecurityPolicyProfile(secretInPolicy)).toThrow(/Invalid or secret key/);
  });

  test('runs offline practical demo without modifying state and is registered in catalog', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const results = await run({ json: false });
      expect(results).toHaveLength(7);
      expect(results[0].report.classification).toBe('STRONG');
      expect(results[4].report.classification).toBe('INDETERMINATE');
      expect(results[5].report.classification).toBe('CRITICAL');
      expect(results[6].report.classification).toBe('STRONG');
    } finally {
      logSpy.mockRestore();
    }

    const catalogRaw = fs.readFileSync(path.join(__dirname, '../src/runner/catalog.ts'), 'utf8');
    expect(catalogRaw).toContain("'331-security-posture-compliance-auditor'");
  });
});
