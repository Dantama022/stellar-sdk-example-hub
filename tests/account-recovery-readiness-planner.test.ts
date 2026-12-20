import fs from 'fs';
import path from 'path';
import {
  CurrentAccountAuthState,
  RecoveryPolicy,
  formatRecoveryReport,
  run,
  simulateRecoveryReadiness,
  validateRecoveryPolicy,
} from '../src/examples/332-account-recovery-readiness-planner';

const ACCOUNT = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
const PRIMARY_1 = 'GB6NVEN5HSUBKMYCE5ZOWSK5K23TBWRUQLZY3KNMXUZ3AQ2ESC4MY4AQ';
const PRIMARY_2 = 'GAIH3ULLFQ4DGSECF2AR555KZ4KNDGEKN4AFI4SU2M7B43MGK3QJZNSR';
const BACKUP_1 = 'GBDEVU63Y6NTHJQQZIKVTC23NWLQVP3WJ2RI2OTSJTNYOIGICST6DUXR';
const BACKUP_2 = 'GC5SXLNAM3C4NMGK2PXK4R34B5GNZ47FYQ24ZIBFDFOCU6D4KBN4POAE';
const REPLACEMENT = 'GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI';

function makePolicy(): RecoveryPolicy {
  return {
    policyVersion: '2026.12',
    accountId: ACCOUNT,
    network: 'testnet',
    masterWeight: 1,
    thresholds: { low: 1, medium: 2, high: 2 },
    signers: [
      { key: PRIMARY_1, weight: 1, role: 'primary' },
      { key: PRIMARY_2, weight: 1, role: 'primary' },
      { key: BACKUP_1, weight: 1, role: 'backup' },
      { key: BACKUP_2, weight: 1, role: 'backup' },
    ],
    minPrimarySigners: 2,
    minBackupSigners: 2,
    minRecoveryWeight: 2,
  };
}

function makeState(): CurrentAccountAuthState {
  return {
    accountId: ACCOUNT,
    network: 'testnet',
    capturedAt: '2026-12-20T08:45:00Z',
    available: true,
    masterWeight: 1,
    thresholds: { low: 1, medium: 2, high: 2 },
    signers: [
      { key: PRIMARY_1, weight: 1 },
      { key: PRIMARY_2, weight: 1 },
      { key: BACKUP_1, weight: 1 },
      { key: BACKUP_2, weight: 1 },
    ],
  };
}

describe('332-account-recovery-readiness-planner (ISSUE-460)', () => {
  test('classifies healthy multisig and single-signer loss as RECOVERY_READY with backup authorization', () => {
    const policy = makePolicy();
    const state = makeState();

    const baseline = simulateRecoveryReadiness(policy, state, {
      type: 'BASELINE_READINESS',
      description: 'Baseline readiness',
    });
    expect(baseline.classification).toBe('RECOVERY_READY');
    expect(baseline.canAuthorizeRecoveryTransaction).toBe(true);
    expect(baseline.backupSignersSufficientAlone).toBe(true);
    expect(baseline.criticalDependencies).toEqual([]);
    expect(baseline.actionPlan).toHaveLength(6);

    const singleLoss = simulateRecoveryReadiness(policy, state, {
      type: 'LOSS_OF_ONE_PRIMARY',
      description: 'Single primary loss',
      lostSignerKeys: [PRIMARY_1],
    });
    expect(singleLoss.classification).toBe('RECOVERY_READY');
    expect(singleLoss.remainingTrustedWeight).toBe(4);
  });

  test('detects LIMITED_RECOVERY and RECOVERY_BLOCKED on multiple-signer and insufficient-weight loss', () => {
    const policy = makePolicy();
    const state = makeState();

    const limited = simulateRecoveryReadiness(policy, state, {
      type: 'LOSS_OF_MULTIPLE_SIGNERS',
      description: 'Lose 2 primaries and 1 backup',
      lostSignerKeys: [PRIMARY_1, PRIMARY_2, BACKUP_1],
    });
    expect(limited.classification).toBe('LIMITED_RECOVERY');
    expect(limited.remainingTrustedWeight).toBe(2);
    expect(limited.criticalDependencies).toEqual(expect.arrayContaining([ACCOUNT, BACKUP_2]));

    const blocked = simulateRecoveryReadiness(policy, state, {
      type: 'LOSS_OF_MULTIPLE_SIGNERS',
      description: 'Lose all external signers leaving only master weight 1',
      lostSignerKeys: [PRIMARY_1, PRIMARY_2, BACKUP_1, BACKUP_2],
    });
    expect(blocked.classification).toBe('RECOVERY_BLOCKED');
    expect(blocked.canAuthorizeRecoveryTransaction).toBe(false);
    expect(blocked.requiresUnavailableSigner).toBe(true);
  });

  test('distinguishes key compromise from loss, evaluates replacement feasibility, and handles master-key loss', () => {
    const policy = makePolicy();
    const state = makeState();

    const compromise = simulateRecoveryReadiness(policy, state, {
      type: 'COMPROMISE_OF_PRIMARY',
      description: 'Primary key compromised with proposed replacement',
      compromisedSignerKeys: [PRIMARY_1],
      proposedReplacement: {
        removeKey: PRIMARY_1,
        addSigner: { key: REPLACEMENT, weight: 1, role: 'primary' },
      },
    });
    expect(compromise.classification).toBe('RECOVERY_REVIEW_REQUIRED');
    expect(compromise.replacementFeasible).toBe(true);
    expect(compromise.warnings.some((w) => w.includes('Compromised key weight'))).toBe(true);
    expect(formatRecoveryReport(compromise)).toContain('RECOVERY_REVIEW_REQUIRED');

    const masterLost = simulateRecoveryReadiness(policy, state, {
      type: 'LOSS_OF_MASTER_KEY',
      description: 'Master key unavailable',
      masterKeyUnavailable: true,
    });
    expect(masterLost.classification).toBe('RECOVERY_READY');
    expect(masterLost.remainingTrustedWeight).toBe(4);
    expect(masterLost.backupSignersSufficientAlone).toBe(true);
  });

  test('rejects malformed policies and returns INDETERMINATE on incomplete account state', () => {
    const dupPolicy = makePolicy();
    dupPolicy.signers.push({ key: PRIMARY_1, weight: 1, role: 'backup' });
    expect(() => validateRecoveryPolicy(dupPolicy)).toThrow(/Duplicate signer/);

    const secretPolicy = makePolicy();
    secretPolicy.signers[0].key = 'SAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    expect(() => validateRecoveryPolicy(secretPolicy)).toThrow(/never a secret seed/);

    const incomplete: CurrentAccountAuthState = {
      accountId: ACCOUNT,
      network: 'testnet',
      capturedAt: '2026-12-20T08:45:00Z',
      available: false,
      errorMessage: 'Horizon timeout',
    };
    const report = simulateRecoveryReadiness(makePolicy(), incomplete, {
      type: 'LOSS_OF_ONE_PRIMARY',
      description: 'Incomplete data',
      lostSignerKeys: [PRIMARY_1],
    });
    expect(report.classification).toBe('INDETERMINATE');
    expect(report.canAuthorizeRecoveryTransaction).toBe(false);
  });

  test('runs offline practical demo without modifying live accounts and is registered in catalog', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const reports = await run({ json: false });
      expect(reports).toHaveLength(7);
      expect(reports[0].classification).toBe('RECOVERY_READY');
      expect(reports[3].classification).toBe('RECOVERY_BLOCKED');
      expect(reports[4].classification).toBe('RECOVERY_REVIEW_REQUIRED');
      expect(reports[6].classification).toBe('INDETERMINATE');
    } finally {
      logSpy.mockRestore();
    }

    const catalogRaw = fs.readFileSync(path.join(__dirname, '../src/runner/catalog.ts'), 'utf8');
    expect(catalogRaw).toContain("'332-account-recovery-readiness-planner'");
  });
});
