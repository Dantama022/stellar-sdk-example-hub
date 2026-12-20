import fs from 'fs';
import path from 'path';
import {
  Account,
  Asset,
  BASE_FEE,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import {
  AccountAuthorizationConfig,
  analyzeOperationRequirements,
  classifyOperationThreshold,
  normalizeAccountAuthorization,
  run,
  simulateAuthorizationReadiness,
} from '../src/examples/322-authorization-multisig-readiness-simulator';

describe('322-authorization-multisig-readiness-simulator (ISSUE-454)', () => {
  it('evaluates single-signer authorization accurately', () => {
    const master = Keypair.random();
    const recipient = Keypair.random();
    const tx = new TransactionBuilder(new Account(master.publicKey(), '1'), {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.payment({
          destination: recipient.publicKey(),
          asset: Asset.native(),
          amount: '10.0000000',
        }),
      )
      .setTimeout(300)
      .build();
    tx.sign(master);

    const report = simulateAuthorizationReadiness(tx, {
      networkPassphrase: Networks.TESTNET,
      accounts: {
        [master.publicKey()]: {
          accountId: master.publicKey(),
          masterWeight: 1,
          thresholds: { low: 1, med: 1, high: 1 },
          signers: [],
        },
      },
    });

    expect(report.overallReadiness).toBe('ready');
    expect(report.accountReports[0].availableVerifiedWeight).toBe(1);
    expect(report.accountReports[0].requiredWeight).toBe(1);
    expect(report.missingAuthorizationRequirements).toHaveLength(0);
  });

  it('distinguishes sufficient vs insufficient multi-signer weights and builds coordination plans', () => {
    const master = Keypair.random();
    const signerA = Keypair.random();
    const signerB = Keypair.random();
    const recipient = Keypair.random();

    const accountConfig: AccountAuthorizationConfig = {
      accountId: master.publicKey(),
      masterWeight: 1,
      thresholds: { low: 1, med: 3, high: 4 },
      signers: [
        { key: signerA.publicKey(), weight: 2 },
        { key: signerB.publicKey(), weight: 2 },
      ],
    };

    const tx = new TransactionBuilder(new Account(master.publicKey(), '5'), {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.payment({
          destination: recipient.publicKey(),
          asset: Asset.native(),
          amount: '25.0000000',
        }),
      )
      .setTimeout(300)
      .build();

    tx.sign(master);
    const shortReport = simulateAuthorizationReadiness(tx, {
      networkPassphrase: Networks.TESTNET,
      accounts: { [master.publicKey()]: accountConfig },
      coordinationStrategy: 'highest_weight_first',
    });

    expect(shortReport.overallReadiness).toBe('not_ready');
    expect(shortReport.accountReports[0].status).toBe('insufficient_weight');
    expect(shortReport.accountReports[0].remainingWeight).toBe(2);
    expect(shortReport.accountReports[0].coordinationPlan?.achievableWithKnownEd25519Signers).toBe(
      true,
    );
    expect(shortReport.accountReports[0].coordinationPlan?.recommendedNextSigners).toHaveLength(1);

    tx.sign(signerA);
    const readyReport = simulateAuthorizationReadiness(tx, {
      networkPassphrase: Networks.TESTNET,
      accounts: { [master.publicKey()]: accountConfig },
    });
    expect(readyReport.overallReadiness).toBe('ready');
    expect(readyReport.accountReports[0].availableVerifiedWeight).toBe(3);
  });

  it('classifies low, medium, and high thresholds accurately including setOptions variants', () => {
    const dest = Keypair.random().publicKey();
    const bumpOp = Operation.fromXDRObject(Operation.bumpSequence({ bumpTo: '100' }));
    const payOp = Operation.fromXDRObject(
      Operation.payment({ destination: dest, asset: Asset.native(), amount: '1.0000000' }),
    );
    const mergeOp = Operation.fromXDRObject(Operation.accountMerge({ destination: dest }));
    const setDomainOp = Operation.fromXDRObject(
      Operation.setOptions({ homeDomain: 'example.com' }),
    );
    const setSignerOp = Operation.fromXDRObject(Operation.setOptions({ highThreshold: 3 }));

    expect(classifyOperationThreshold(bumpOp).level).toBe('low');
    expect(classifyOperationThreshold(payOp).level).toBe('medium');
    expect(classifyOperationThreshold(mergeOp).level).toBe('high');
    expect(classifyOperationThreshold(setDomainOp).level).toBe('medium');
    expect(classifyOperationThreshold(setSignerOp).level).toBe('high');
  });

  it('evaluates transaction source and operation-level source accounts independently', () => {
    const txSource = Keypair.random();
    const opSource = Keypair.random();
    const recipient = Keypair.random();

    const tx = new TransactionBuilder(new Account(txSource.publicKey(), '10'), {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.payment({
          source: opSource.publicKey(),
          destination: recipient.publicKey(),
          asset: Asset.native(),
          amount: '5.0000000',
        }),
      )
      .setTimeout(300)
      .build();

    // Only sign with txSource (weight 10) — MUST NOT satisfy opSource's requirement!
    tx.sign(txSource);
    const report = simulateAuthorizationReadiness(tx, {
      networkPassphrase: Networks.TESTNET,
      accounts: {
        [txSource.publicKey()]: {
          accountId: txSource.publicKey(),
          masterWeight: 10,
          thresholds: { low: 1, med: 5, high: 10 },
          signers: [],
        },
        [opSource.publicKey()]: {
          accountId: opSource.publicKey(),
          masterWeight: 2,
          thresholds: { low: 1, med: 2, high: 2 },
          signers: [],
        },
      },
    });

    expect(report.affectedAccounts).toEqual([txSource.publicKey(), opSource.publicKey()]);
    expect(report.accountReports[0].requiredThresholdLevel).toBe('low');
    expect(report.accountReports[0].status).toBe('ready');
    expect(report.accountReports[1].requiredThresholdLevel).toBe('medium');
    expect(report.accountReports[1].status).toBe('insufficient_weight');
    expect(report.overallReadiness).toBe('not_ready');

    // Now add opSource signature -> both accounts ready
    tx.sign(opSource);
    const bothReady = simulateAuthorizationReadiness(tx, {
      networkPassphrase: Networks.TESTNET,
      accounts: {
        [txSource.publicKey()]: {
          accountId: txSource.publicKey(),
          masterWeight: 10,
          thresholds: { low: 1, med: 5, high: 10 },
          signers: [],
        },
        [opSource.publicKey()]: {
          accountId: opSource.publicKey(),
          masterWeight: 2,
          thresholds: { low: 1, med: 2, high: 2 },
          signers: [],
        },
      },
    });
    expect(bothReady.overallReadiness).toBe('ready');
    expect(analyzeOperationRequirements(tx)[0].usesTransactionSource).toBe(false);
  });

  it('prevents duplicate signatures from double-counting signer weight', () => {
    const master = Keypair.random();
    const cosigner = Keypair.random();
    const recipient = Keypair.random();

    const tx = new TransactionBuilder(new Account(master.publicKey(), '12'), {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.payment({
          destination: recipient.publicKey(),
          asset: Asset.native(),
          amount: '1.0000000',
        }),
      )
      .setTimeout(300)
      .build();

    // Sign twice with the exact same keypair (weight 1 vs threshold 2)
    tx.sign(cosigner);
    tx.sign(cosigner);

    const report = simulateAuthorizationReadiness(tx, {
      networkPassphrase: Networks.TESTNET,
      accounts: {
        [master.publicKey()]: {
          accountId: master.publicKey(),
          masterWeight: 1,
          thresholds: { low: 1, med: 2, high: 2 },
          signers: [{ key: cosigner.publicKey(), weight: 1 }],
        },
      },
    });

    expect(report.signatureInspection.totalSignaturesPresent).toBe(2);
    expect(report.signatureInspection.cryptographicallyValidCount).toBe(1);
    expect(report.signatureInspection.duplicateCount).toBe(1);
    expect(report.accountReports[0].availableVerifiedWeight).toBe(1);
    expect(report.overallReadiness).toBe('not_ready');
  });

  it('flags invalid signatures and unknown signers without granting weight', () => {
    const master = Keypair.random();
    const stranger = Keypair.random();
    const recipient = Keypair.random();

    const tx = new TransactionBuilder(new Account(master.publicKey(), '20'), {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.payment({
          destination: recipient.publicKey(),
          asset: Asset.native(),
          amount: '1.0000000',
        }),
      )
      .setTimeout(300)
      .build();

    tx.signatures.push(
      new xdr.DecoratedSignature({
        hint: master.signatureHint(),
        signature: Buffer.alloc(64, 0x55),
      }),
    );
    tx.sign(stranger);

    const report = simulateAuthorizationReadiness(tx, {
      networkPassphrase: Networks.TESTNET,
      accounts: {
        [master.publicKey()]: {
          accountId: master.publicKey(),
          masterWeight: 1,
          thresholds: { low: 1, med: 1, high: 1 },
          signers: [],
        },
      },
    });

    expect(report.signatureInspection.invalidCount).toBe(1);
    expect(report.signatureInspection.unknownSignerCount).toBe(1);
    expect(report.accountReports[0].status).toBe('invalid_signature');
    expect(report.accountReports[0].availableVerifiedWeight).toBe(0);
    expect(report.overallReadiness).toBe('not_ready');
  });

  it('returns indeterminate (never false approval) when account configuration is missing or relies on non-Ed25519 signers', () => {
    const master = Keypair.random();
    const recipient = Keypair.random();
    const tx = new TransactionBuilder(new Account(master.publicKey(), '30'), {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.payment({
          destination: recipient.publicKey(),
          asset: Asset.native(),
          amount: '1.0000000',
        }),
      )
      .setTimeout(300)
      .build();
    tx.sign(master);

    const missingConfigReport = simulateAuthorizationReadiness(tx, {
      networkPassphrase: Networks.TESTNET,
      accounts: {},
    });
    expect(missingConfigReport.overallReadiness).toBe('indeterminate');
    expect(missingConfigReport.accountReports[0].status).toBe('indeterminate');

    const nonEd25519Report = simulateAuthorizationReadiness(tx, {
      networkPassphrase: Networks.TESTNET,
      accounts: {
        [master.publicKey()]: {
          accountId: master.publicKey(),
          masterWeight: 1,
          thresholds: { low: 1, med: 2, high: 2 },
          signers: [{ key: 'X'.repeat(56), weight: 2, type: 'sha256_hash' }],
        },
      },
    });
    expect(nonEd25519Report.overallReadiness).toBe('indeterminate');
    expect(nonEd25519Report.accountReports[0].warnings[0]).toContain('non-Ed25519');
  });

  it('validates invalid signer configurations and executes CLI demo cleanly in JSON mode', async () => {
    expect(() =>
      normalizeAccountAuthorization({
        accountId: 'INVALID',
        masterWeight: 1,
        thresholds: { low: 1, med: 1, high: 1 },
        signers: [],
      }),
    ).toThrow(/Invalid Stellar accountId/);

    const master = Keypair.random();
    expect(() =>
      normalizeAccountAuthorization({
        accountId: master.publicKey(),
        masterWeight: 300,
        thresholds: { low: 1, med: 1, high: 1 },
        signers: [],
      }),
    ).toThrow(/Invalid masterWeight/);

    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await run({ json: true });
      const parsed = JSON.parse(String(logSpy.mock.calls[0][0]));
      expect(parsed.mode).toBe('offline_simulation_no_network_submission');
      expect(parsed.scenarios.singleSigner).toBe('ready');
      expect(parsed.scenarios.multiSignerInsufficient.readiness).toBe('not_ready');
      expect(parsed.scenarios.multiSignerSufficient).toBe('ready');
      expect(parsed.scenarios.missingAccountConfig).toBe('indeterminate');
    } finally {
      logSpy.mockRestore();
    }

    const catalogText = fs.readFileSync(path.join(__dirname, '../src/runner/catalog.ts'), 'utf8');
    expect(catalogText).toContain('322-authorization-multisig-readiness-simulator');
  });
});
