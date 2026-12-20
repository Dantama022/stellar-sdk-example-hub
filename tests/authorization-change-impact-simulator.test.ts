import fs from 'fs';
import path from 'path';
import {
  AccountAuthorizationSnapshot,
  DEFAULT_SECURITY_POLICY,
  evaluateSignerCombination,
  extractSnapshotFromHorizonAccount,
  formatImpactReport,
  run,
  simulateAuthorizationChangeImpact,
} from '../src/examples/329-authorization-change-impact-simulator';

const ACCOUNT = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
const SIGNER_A = 'GB6NVEN5HSUBKMYCE5ZOWSK5K23TBWRUQLZY3KNMXUZ3AQ2ESC4MY4AQ';
const SIGNER_B = 'GAIH3ULLFQ4DGSECF2AR555KZ4KNDGEKN4AFI4SU2M7B43MGK3QJZNSR';
const SIGNER_C = 'GBDEVU63Y6NTHJQQZIKVTC23NWLQVP3WJ2RI2OTSJTNYOIGICST6DUXR';

function makeBaseSnapshot(): AccountAuthorizationSnapshot {
  return {
    accountId: ACCOUNT,
    network: 'testnet',
    capturedAt: '2026-12-20T08:30:00Z',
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
  };
}

describe('329-authorization-change-impact-simulator (ISSUE-457)', () => {
  test('extracts Horizon account snapshot separating master key from additional signers', () => {
    const snap = extractSnapshotFromHorizonAccount(
      {
        account_id: ACCOUNT,
        thresholds: { low_threshold: 1, med_threshold: 2, high_threshold: 3 },
        flags: { auth_required: true, auth_revocable: true },
        signers: [
          { key: ACCOUNT, weight: 2, type: 'ed25519_public_key' },
          { key: SIGNER_A, weight: 1, type: 'ed25519_public_key' },
          { key: SIGNER_B, weight: 1, type: 'ed25519_public_key' },
        ],
      },
      'testnet',
    );
    expect(snap.masterWeight).toBe(2);
    expect(snap.signers).toHaveLength(2);
    expect(snap.thresholds).toEqual({ low: 1, medium: 2, high: 3 });
    expect(snap.flags.authRequired).toBe(true);
  });

  test('simulates adding, modifying, removing signers, and threshold/master weight updates without mutating input', () => {
    const base = makeBaseSnapshot();
    const baseClone = JSON.stringify(base);

    const report = simulateAuthorizationChangeImpact(base, {
      addSigners: [{ key: SIGNER_C, weight: 1, type: 'ed25519_public_key' }],
      updateSigners: [{ key: SIGNER_A, weight: 2 }],
      removeSigners: [SIGNER_B],
      masterWeight: 1,
      thresholds: { low: 1, medium: 2, high: 3 },
    });

    expect(JSON.stringify(base)).toBe(baseClone);
    expect(report.diff.addedSigners).toHaveLength(1);
    expect(report.diff.removedSigners).toHaveLength(1);
    expect(report.diff.modifiedSigners).toEqual([
      { key: SIGNER_A, beforeWeight: 1, afterWeight: 2 },
    ]);
    expect(report.thresholdAnalysis.high.totalAvailableWeight).toBe(4);
    expect(report.thresholdAnalysis.high.feasible).toBe(true);
    expect(report.thresholdAnalysis.high.criticalSigners).toEqual([SIGNER_A]);

    const comboYes = evaluateSignerCombination(report.proposed, [ACCOUNT, SIGNER_A], 'high');
    expect(comboYes.authorized).toBe(true);
    expect(comboYes.combinedWeight).toBe(3);

    const comboNo = evaluateSignerCombination(report.proposed, [ACCOUNT, SIGNER_C], 'high');
    expect(comboNo.authorized).toBe(false);
    expect(comboNo.combinedWeight).toBe(2);
  });

  test('detects impossible thresholds and account lockout conditions', () => {
    const base = makeBaseSnapshot();
    const report = simulateAuthorizationChangeImpact(base, {
      removeSigners: [SIGNER_A, SIGNER_B],
      thresholds: { low: 2, medium: 3, high: 4 },
    });

    expect(report.overallAssessment).toBe('BLOCKED_LOCKOUT');
    expect(report.thresholdAnalysis.high.feasible).toBe(false);
    expect(report.thresholdAnalysis.medium.feasible).toBe(false);
    expect(report.thresholdAnalysis.low.feasible).toBe(false);
    expect(report.risks.map((r) => r.code)).toEqual(
      expect.arrayContaining([
        'HIGH_THRESHOLD_LOCKOUT',
        'MEDIUM_THRESHOLD_LOCKOUT',
        'LOW_THRESHOLD_LOCKOUT',
      ]),
    );
  });

  test('detects master-key authority loss, security weakening, and supports custom policies', () => {
    const base = makeBaseSnapshot();
    const weakened = simulateAuthorizationChangeImpact(base, {
      masterWeight: 0,
      updateSigners: [{ key: SIGNER_A, weight: 3 }],
      thresholds: { medium: 1, high: 1 },
    });

    expect(weakened.diff.masterKeyLostAuthority).toBe(true);
    expect(weakened.risks.map((r) => r.code)).toEqual(
      expect.arrayContaining([
        'MASTER_KEY_AUTHORITY_REMOVED',
        'EXCESSIVELY_LOW_HIGH_THRESHOLD',
        'SIGNING_POWER_CONCENTRATION',
        'BROADENED_UNILATERAL_AUTHORITY',
      ]),
    );

    const relaxedPolicy = {
      ...DEFAULT_SECURITY_POLICY,
      minHighThreshold: 1,
      minMediumThreshold: 1,
      disallowSingleSignerHighThreshold: false,
      minViableSignersAfterAnySingleLoss: false,
    };
    const relaxedReport = simulateAuthorizationChangeImpact(
      base,
      { addSigners: [{ key: SIGNER_C, weight: 1, type: 'ed25519_public_key' }] },
      relaxedPolicy,
    );
    expect(relaxedReport.overallAssessment).toBe('SAFE_TO_REVIEW');
  });

  test('rejects duplicate signers and malformed signer identities', () => {
    const base = makeBaseSnapshot();
    expect(() =>
      simulateAuthorizationChangeImpact(base, {
        addSigners: [{ key: SIGNER_A, weight: 1, type: 'ed25519_public_key' }],
      }),
    ).toThrow(/Duplicate signer/);

    expect(() =>
      simulateAuthorizationChangeImpact(base, {
        addSigners: [{ key: 'NOT_A_STELLAR_KEY', weight: 1, type: 'ed25519_public_key' }],
      }),
    ).toThrow(/Malformed proposed signer key/);

    expect(() =>
      simulateAuthorizationChangeImpact(base, {
        thresholds: { high: 300 },
      }),
    ).toThrow(/between 0 and 255/);
  });

  test('runs offline practical demo without modifying state and is registered in catalog', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const outputs = await run({ json: false });
      expect(outputs).toHaveLength(7);
      expect(outputs[0].report.overallAssessment).toBe('SAFE_TO_REVIEW');
      expect(outputs[4].report.overallAssessment).toBe('BLOCKED_LOCKOUT');
      expect(formatImpactReport(outputs[0].scenario, outputs[0].report)).toContain(
        'SAFE_TO_REVIEW',
      );
    } finally {
      logSpy.mockRestore();
    }

    const catalogRaw = fs.readFileSync(path.join(__dirname, '../src/runner/catalog.ts'), 'utf8');
    expect(catalogRaw).toContain("'329-authorization-change-impact-simulator'");
  });
});
