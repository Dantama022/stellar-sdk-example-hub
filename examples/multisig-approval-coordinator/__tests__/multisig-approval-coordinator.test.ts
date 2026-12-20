import {
  Account,
  Asset,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import {
  ApprovalManager,
  ApprovalWorkflowConfig,
  ApprovalWorkflowError,
  evaluateAuthorizationReadiness,
  inspectTransactionForAuthorization,
  validateSubmittedSignatures,
  validateWorkflowConfig,
} from '../index';

describe('multisig-approval-coordinator', () => {
  const s1 = Keypair.random();
  const s2 = Keypair.random();
  const unauthorized = Keypair.random();
  const dst = Keypair.random();

  const authConfig = {
    accountId: s1.publicKey(),
    signers: [
      { publicKey: s1.publicKey(), weight: 1 },
      { publicKey: s2.publicKey(), weight: 1 },
    ],
    thresholds: { low: 1, med: 2, high: 2 },
  };

  const workflow: ApprovalWorkflowConfig = validateWorkflowConfig({
    version: '1.0.0',
    name: '2-of-2',
    sourceAccounts: [s1.publicKey()],
    participants: [
      { id: 'alice', role: 'approver', canApprove: true },
      { id: 'bob', role: 'approver', canApprove: true },
    ],
    requiredApprovals: 2,
    expirationSeconds: 600,
    allowedNetworks: ['testnet'],
  });

  function makeTx() {
    return new TransactionBuilder(new Account(s1.publicKey(), '1'), {
      fee: '100',
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.payment({
          destination: dst.publicKey(),
          asset: Asset.native(),
          amount: '10.0000000',
        }),
      )
      .setTimeout(300)
      .build();
  }

  it('requires both application approval and cryptographic signer weights', () => {
    const tx = makeTx();
    const inspected = inspectTransactionForAuthorization(tx.toXDR(), Networks.TESTNET, authConfig);
    const mgr = new ApprovalManager(workflow);
    let req = mgr.createRequest(inspected, 'Payment');
    req = mgr.recordDecision(req, 'alice', 'approve', inspected.envelopeFingerprint);
    req = mgr.recordDecision(req, 'bob', 'approve', inspected.envelopeFingerprint);

    // No signatures yet -> approval_complete
    const emptySigs = validateSubmittedSignatures(tx.toXDR(), Networks.TESTNET, [], authConfig, 2);
    expect(
      evaluateAuthorizationReadiness(
        workflow,
        req,
        emptySigs,
        inspected.envelopeFingerprint,
        Networks.TESTNET,
      ).state,
    ).toBe('approval_complete');

    // Only unauthorized + 1 valid signature -> awaiting_signatures
    const txHash = tx.hash();
    const partialSigs = validateSubmittedSignatures(
      tx.toXDR(),
      Networks.TESTNET,
      [
        { signerPublicKey: s1.publicKey(), signatureBase64: s1.sign(txHash).toString('base64') },
        {
          signerPublicKey: unauthorized.publicKey(),
          signatureBase64: unauthorized.sign(txHash).toString('base64'),
        },
      ],
      authConfig,
      2,
    );
    expect(
      evaluateAuthorizationReadiness(
        workflow,
        req,
        partialSigs,
        inspected.envelopeFingerprint,
        Networks.TESTNET,
      ).state,
    ).toBe('awaiting_signatures');

    // Both valid signatures -> ready_for_submission
    const fullSigs = validateSubmittedSignatures(
      tx.toXDR(),
      Networks.TESTNET,
      [
        { signerPublicKey: s1.publicKey(), signatureBase64: s1.sign(txHash).toString('base64') },
        { signerPublicKey: s2.publicKey(), signatureBase64: s2.sign(txHash).toString('base64') },
      ],
      authConfig,
      2,
    );
    expect(
      evaluateAuthorizationReadiness(
        workflow,
        req,
        fullSigs,
        inspected.envelopeFingerprint,
        Networks.TESTNET,
      ).state,
    ).toBe('ready_for_submission');
  });

  it('rejects duplicate decisions and envelope mismatches', () => {
    const tx = makeTx();
    const inspected = inspectTransactionForAuthorization(tx.toXDR(), Networks.TESTNET, authConfig);
    const mgr = new ApprovalManager(workflow);
    let req = mgr.createRequest(inspected, 'Payment');
    req = mgr.recordDecision(req, 'alice', 'approve', inspected.envelopeFingerprint);
    expect(() =>
      mgr.recordDecision(req, 'alice', 'approve', inspected.envelopeFingerprint),
    ).toThrow(ApprovalWorkflowError);
    expect(() => mgr.recordDecision(req, 'bob', 'approve', 'wrong-fingerprint')).toThrow(
      ApprovalWorkflowError,
    );
  });

  it('marks rejected and expired requests accordingly', () => {
    const tx = makeTx();
    const inspected = inspectTransactionForAuthorization(tx.toXDR(), Networks.TESTNET, authConfig);
    const mgr = new ApprovalManager(workflow);
    const createdAt = new Date('2026-01-01T00:00:00.000Z');
    let req = mgr.createRequest(inspected, 'Payment', createdAt);
    req = mgr.recordDecision(req, 'alice', 'reject', inspected.envelopeFingerprint, {
      decidedAt: createdAt,
    });

    const emptySigs = validateSubmittedSignatures(tx.toXDR(), Networks.TESTNET, [], authConfig, 2);
    expect(
      evaluateAuthorizationReadiness(
        workflow,
        req,
        emptySigs,
        inspected.envelopeFingerprint,
        Networks.TESTNET,
        createdAt,
      ).state,
    ).toBe('rejected');

    const afterExpiry = new Date('2026-01-01T02:00:00.000Z');
    expect(
      evaluateAuthorizationReadiness(
        workflow,
        req,
        emptySigs,
        inspected.envelopeFingerprint,
        Networks.TESTNET,
        afterExpiry,
      ).state,
    ).toBe('expired');
  });
});
