import fs from 'fs';
import path from 'path';
import {
  AuthorizationBaseline,
  BaselineVersionStore,
  DEFAULT_DRIFT_RISK_POLICY,
  DriftNetworkConfig,
  HorizonAccountClient,
  HorizonAccountPayload,
  detectAuthorizationDrift,
  formatDriftAuditReport,
  retrieveAccountAuthorizationState,
  run,
  validateAuthorizationBaseline,
} from '../src/examples/330-authorization-policy-drift-detector';

const ACCOUNT = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
const SIGNER_A = 'GB6NVEN5HSUBKMYCE5ZOWSK5K23TBWRUQLZY3KNMXUZ3AQ2ESC4MY4AQ';
const SIGNER_B = 'GAIH3ULLFQ4DGSECF2AR555KZ4KNDGEKN4AFI4SU2M7B43MGK3QJZNSR';
const SIGNER_C = 'GBDEVU63Y6NTHJQQZIKVTC23NWLQVP3WJ2RI2OTSJTNYOIGICST6DUXR';

const NET: DriftNetworkConfig = {
  network: 'testnet',
  horizonUrl: 'https://horizon-testnet.stellar.org',
};

function makeBaseline(): AuthorizationBaseline {
  return {
    baselineId: 'policy-01',
    version: 1,
    accountId: ACCOUNT,
    network: 'testnet',
    createdAt: '2026-12-01T00:00:00Z',
    approvedBy: 'sec-team',
    reason: 'Initial baseline',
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

function clientFor(payload?: HorizonAccountPayload): HorizonAccountClient {
  return {
    async fetchAccount() {
      if (!payload) return { found: false, error: 'Account not found (404).' };
      return { found: true, record: payload };
    },
  };
}

describe('330-authorization-policy-drift-detector (ISSUE-458)', () => {
  test('returns NO_DRIFT regardless of Horizon signer array ordering', async () => {
    const baseline = makeBaseline();
    const state = await retrieveAccountAuthorizationState(
      ACCOUNT,
      NET,
      clientFor({
        account_id: ACCOUNT,
        thresholds: { low_threshold: 1, med_threshold: 2, high_threshold: 2 },
        flags: {
          auth_required: false,
          auth_revocable: true,
          auth_immutable: false,
          auth_clawback_enabled: false,
        },
        signers: [
          { key: SIGNER_B, weight: 1, type: 'ed25519_public_key' },
          { key: ACCOUNT, weight: 1, type: 'ed25519_public_key' },
          { key: SIGNER_A, weight: 1, type: 'ed25519_public_key' },
        ],
      }),
    );

    const report = detectAuthorizationDrift(baseline, state);
    expect(report.classification).toBe('NO_DRIFT');
    expect(report.differences).toHaveLength(0);
    expect(report.baselineUpdateStatus).toBe('NOT_NEEDED');
    expect(report.feasibility.highAchievable).toBe(true);
  });

  test('detects unexpected signers, missing signers, modified weights, threshold, master weight, and flag drift', async () => {
    const baseline = makeBaseline();
    const state = await retrieveAccountAuthorizationState(
      ACCOUNT,
      NET,
      clientFor({
        account_id: ACCOUNT,
        thresholds: { low_threshold: 1, med_threshold: 1, high_threshold: 3 },
        flags: {
          auth_required: true,
          auth_revocable: true,
          auth_immutable: false,
          auth_clawback_enabled: false,
        },
        signers: [
          { key: ACCOUNT, weight: 2, type: 'ed25519_public_key' },
          { key: SIGNER_A, weight: 2, type: 'ed25519_public_key' },
          { key: SIGNER_C, weight: 1, type: 'ed25519_public_key' },
        ],
      }),
    );

    const report = detectAuthorizationDrift(baseline, state, DEFAULT_DRIFT_RISK_POLICY);
    expect(report.classification).toBe('CRITICAL_RISK');
    const categories = report.differences.map((d) => d.category);
    expect(categories).toEqual(
      expect.arrayContaining([
        'UNEXPECTED_SIGNER',
        'MISSING_SIGNER',
        'MODIFIED_SIGNER_WEIGHT',
        'MASTER_WEIGHT_CHANGED',
        'THRESHOLD_CHANGED',
        'FLAG_CHANGED',
      ]),
    );
    expect(report.baselineUpdateStatus).toBe('PENDING_EXPLICIT_APPROVAL');
    expect(report.proposedBaseline?.requiresExplicitApproval).toBe(true);
    expect(formatDriftAuditReport('Multi-drift', report)).toContain('CRITICAL_RISK');
  });

  test('classifies incomplete or unavailable Horizon responses as INDETERMINATE without inferring removal', async () => {
    const baseline = makeBaseline();
    const incompleteState = await retrieveAccountAuthorizationState(
      ACCOUNT,
      NET,
      clientFor({
        account_id: ACCOUNT,
        thresholds: { low_threshold: 1 },
      }),
    );
    const report = detectAuthorizationDrift(baseline, incompleteState);
    expect(report.classification).toBe('INDETERMINATE');
    expect(report.feasibility.evaluable).toBe(false);
    expect(report.baselineUpdateStatus).toBe('UNAVAILABLE_INCOMPLETE');
    expect(report.differences.every((d) => d.category === 'UNKNOWN_INCOMPLETE')).toBe(true);

    const missingState = await retrieveAccountAuthorizationState(
      ACCOUNT,
      NET,
      clientFor(undefined),
    );
    const missingReport = detectAuthorizationDrift(baseline, missingState);
    expect(missingReport.classification).toBe('INDETERMINATE');
    expect(missingReport.retrievalStatus).toBe('NOT_FOUND');
  });

  test('validates baseline structures and enforces explicit approval while preserving version history', async () => {
    const invalid = makeBaseline();
    invalid.signers = [
      { key: SIGNER_A, weight: 1, type: 'ed25519_public_key' },
      { key: SIGNER_A, weight: 2, type: 'ed25519_public_key' },
    ];
    expect(() => validateAuthorizationBaseline(invalid)).toThrow(/Duplicate signer/);

    const store = new BaselineVersionStore(makeBaseline());
    const drifted = await retrieveAccountAuthorizationState(
      ACCOUNT,
      NET,
      clientFor({
        account_id: ACCOUNT,
        thresholds: { low_threshold: 1, med_threshold: 2, high_threshold: 2 },
        flags: {
          auth_required: false,
          auth_revocable: true,
          auth_immutable: false,
          auth_clawback_enabled: false,
        },
        signers: [
          { key: ACCOUNT, weight: 1, type: 'ed25519_public_key' },
          { key: SIGNER_A, weight: 1, type: 'ed25519_public_key' },
          { key: SIGNER_B, weight: 1, type: 'ed25519_public_key' },
          { key: SIGNER_C, weight: 1, type: 'ed25519_public_key' },
        ],
      }),
    );

    const audit = detectAuthorizationDrift(store.getCurrent(), drifted);
    expect(audit.proposedBaseline).toBeDefined();

    // Never auto-replaces and rejects unapproved updates
    expect(store.getCurrent().version).toBe(1);
    expect(() =>
      store.approveAndStoreUpdate(audit.proposedBaseline!, {
        approved: false,
        approver: 'sec-lead',
        reason: 'Not approved yet',
      }),
    ).toThrow(/explicit approval/);

    const v2 = store.approveAndStoreUpdate(audit.proposedBaseline!, {
      approved: true,
      approver: 'sec-lead',
      reason: 'Approved cold backup addition',
    });
    expect(v2.version).toBe(2);
    expect(store.getHistory()).toHaveLength(2);
    expect(store.getHistory()[0].version).toBe(1);
    expect(store.getHistory()[0].signers).toHaveLength(2);
    expect(store.getHistory()[1].signers).toHaveLength(3);
  });

  test('runs offline practical demo and is registered in catalog', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const result = await run({ json: false });
      expect(result.reports).toHaveLength(7);
      expect(result.reports[0].report.classification).toBe('NO_DRIFT');
      expect(result.reports[6].report.classification).toBe('INDETERMINATE');
      expect(result.approvedVersionCount).toBe(2);
    } finally {
      logSpy.mockRestore();
    }

    const catalogRaw = fs.readFileSync(path.join(__dirname, '../src/runner/catalog.ts'), 'utf8');
    expect(catalogRaw).toContain("'330-authorization-policy-drift-detector'");
  });
});
