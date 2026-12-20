import fs from 'fs';
import path from 'path';
import {
  Account,
  Asset,
  BASE_FEE,
  Keypair,
  Memo,
  Networks,
  Operation,
  Transaction,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import {
  assessFeeBumpPreSubmission,
  auditFeeBumpSignatures,
  constructFeeBumpTransaction,
  decodeFeeBumpEnvelope,
  formatStroopsToXlm,
  inspectFeeBumpEnvelope,
  run,
  validateFeeBumpConfiguration,
  verifyNestedEnvelopeRoundTrip,
} from '../src/examples/321-fee-bump-nested-envelope-auditor';

function makeStandardPaymentTx(
  source: Keypair,
  destination: Keypair,
  options: { fee?: string; amount?: string; memo?: string; sign?: boolean } = {},
): Transaction {
  const builder = new TransactionBuilder(new Account(source.publicKey(), '42'), {
    fee: options.fee ?? BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.payment({
        destination: destination.publicKey(),
        asset: Asset.native(),
        amount: options.amount ?? '10.0000000',
      }),
    )
    .setTimeout(600);

  if (options.memo) {
    builder.addMemo(Memo.text(options.memo));
  }

  const tx = builder.build();
  if (options.sign !== false) {
    tx.sign(source);
  }
  return tx;
}

describe('321-fee-bump-nested-envelope-auditor (ISSUE-455)', () => {
  it('constructs an unsigned fee-bump envelope around a standard payment without auto-signing or submitting', () => {
    const innerSource = Keypair.random();
    const destination = Keypair.random();
    const feePayer = Keypair.random();
    const innerTx = makeStandardPaymentTx(innerSource, destination, { memo: 'order-99' });

    const result = constructFeeBumpTransaction({
      innerTransaction: innerTx,
      feeSource: feePayer.publicKey(),
      maxFeeStroops: 2000n,
      networkPassphrase: Networks.TESTNET,
    });

    expect(result.signed).toBe(false);
    expect(result.submitted).toBe(false);
    expect(result.feeBumpTransaction.feeSource).toBe(feePayer.publicKey());
    expect(result.feeBumpTransaction.signatures).toHaveLength(0);
    expect(result.feeBumpTransaction.innerTransaction.source).toBe(innerSource.publicKey());
    expect(result.feeBumpTransaction.innerTransaction.signatures).toHaveLength(1);
    expect(result.outerHash).not.toBe(result.innerHash);
  });

  it('inspects outer and inner envelope layers separately and preserves distinct fee payer & fees', () => {
    const innerSource = Keypair.random();
    const destination = Keypair.random();
    const feePayer = Keypair.random();
    const innerTx = makeStandardPaymentTx(innerSource, destination, {
      fee: '100',
      memo: 'audit-memo',
    });

    const { feeBumpTransaction } = constructFeeBumpTransaction({
      innerTransaction: innerTx,
      feeSource: feePayer.publicKey(),
      maxFeeStroops: 4000n,
      networkPassphrase: Networks.TESTNET,
    });
    feeBumpTransaction.sign(feePayer);

    const inspection = inspectFeeBumpEnvelope(feeBumpTransaction.toXDR(), Networks.TESTNET);

    expect(inspection.outerEnvelopeType).toBe('envelopeTypeTxFeeBump');
    expect(inspection.feeSource).toBe(feePayer.publicKey());
    expect(inspection.feeSourceMatchesInnerSource).toBe(false);
    expect(inspection.outerFeeStroops).toBe('4000');
    expect(inspection.outerFeeXlm).toBe(formatStroopsToXlm(4000n));
    expect(inspection.outerSignatures).toHaveLength(1);

    expect(inspection.inner.envelopeType).toBe('envelopeTypeTx');
    expect(inspection.inner.source).toBe(innerSource.publicKey());
    expect(inspection.inner.sequence).toBe('43');
    expect(inspection.inner.feeStroops).toBe('100');
    expect(inspection.inner.feeXlm).toBe(formatStroopsToXlm(100n));
    expect(inspection.inner.operationCount).toBe(1);
    expect(inspection.inner.operationTypes).toEqual(['payment']);
    expect(inspection.inner.memo).toEqual({ type: 'text', value: 'audit-memo' });
    expect(inspection.inner.timeBounds).not.toBeNull();
    expect(inspection.inner.signatures).toHaveLength(1);
  });

  it('detects missing outer signatures even when inner signatures are cryptographically valid', () => {
    const innerSource = Keypair.random();
    const destination = Keypair.random();
    const feePayer = Keypair.random();
    const innerTx = makeStandardPaymentTx(innerSource, destination);

    const { feeBumpTransaction } = constructFeeBumpTransaction({
      innerTransaction: innerTx,
      feeSource: feePayer.publicKey(),
      maxFeeStroops: 1000n,
      networkPassphrase: Networks.TESTNET,
    });

    const sigAudit = auditFeeBumpSignatures(feeBumpTransaction, {
      expectedInnerSigners: [innerSource.publicKey()],
      expectedOuterSigners: [feePayer.publicKey()],
    });

    expect(sigAudit.inner.allExpectedSignersPresentAndValid).toBe(true);
    expect(sigAudit.outer.signatureCount).toBe(0);
    expect(sigAudit.outer.allExpectedSignersPresentAndValid).toBe(false);
    expect(
      sigAudit.blockingIssues.some((msg) =>
        msg.includes('Outer fee-bump envelope has no signatures'),
      ),
    ).toBe(true);
  });

  it('detects cryptographically corrupted outer signatures and unrecognized signers', () => {
    const innerSource = Keypair.random();
    const destination = Keypair.random();
    const feePayer = Keypair.random();
    const straySigner = Keypair.random();
    const innerTx = makeStandardPaymentTx(innerSource, destination);

    const { feeBumpTransaction } = constructFeeBumpTransaction({
      innerTransaction: innerTx,
      feeSource: feePayer.publicKey(),
      maxFeeStroops: 1000n,
      networkPassphrase: Networks.TESTNET,
    });

    // Attach a corrupted signature using feePayer's hint but wrong signature bytes
    const corruptedSig = new xdr.DecoratedSignature({
      hint: feePayer.signatureHint(),
      signature: Buffer.alloc(64, 0xaa),
    });
    feeBumpTransaction.signatures.push(corruptedSig);
    // Also attach a valid signature from an unexpected signer
    feeBumpTransaction.sign(straySigner);

    const sigAudit = auditFeeBumpSignatures(feeBumpTransaction, {
      expectedInnerSigners: [innerSource.publicKey()],
      expectedOuterSigners: [feePayer.publicKey()],
    });

    expect(sigAudit.outer.invalidCount).toBe(1);
    expect(sigAudit.outer.unknownSignerCount).toBe(1);
    expect(sigAudit.outer.allExpectedSignersPresentAndValid).toBe(false);
    expect(sigAudit.blockingIssues.some((m) => m.includes('invalid signature'))).toBe(true);
    expect(sigAudit.warnings.some((w) => w.includes('unrecognized signer'))).toBe(true);
  });

  it('validates outer fee policy limits, warning thresholds, and expected feeSource consistency', () => {
    const innerSource = Keypair.random();
    const destination = Keypair.random();
    const feePayer = Keypair.random();
    const otherFeePayer = Keypair.random();
    const innerTx = makeStandardPaymentTx(innerSource, destination);

    const { feeBumpTransaction } = constructFeeBumpTransaction({
      innerTransaction: innerTx,
      feeSource: feePayer.publicKey(),
      maxFeeStroops: 6000n,
      networkPassphrase: Networks.TESTNET,
    });

    const warningReport = validateFeeBumpConfiguration(feeBumpTransaction, {
      maxAllowedFeeStroops: 10_000n,
      warnFeeStroops: 5_000n,
      expectedFeeSource: feePayer.publicKey(),
    });
    expect(warningReport.valid).toBe(true);
    expect(warningReport.warnings).toHaveLength(1);
    expect(warningReport.reserveImplications.length).toBeGreaterThanOrEqual(2);

    const violationReport = validateFeeBumpConfiguration(feeBumpTransaction, {
      maxAllowedFeeStroops: 1_000n,
      expectedFeeSource: otherFeePayer.publicKey(),
    });
    expect(violationReport.valid).toBe(false);
    expect(violationReport.withinPolicyLimit).toBe(false);
    expect(violationReport.blockingIssues.some((b) => b.includes('exceeds policy limit'))).toBe(
      true,
    );
    expect(violationReport.blockingIssues.some((b) => b.includes('expected fee payer'))).toBe(true);
  });

  it('verifies XDR round-trip integrity and detects unexpected differences against a reference inner tx', () => {
    const innerSource = Keypair.random();
    const destination = Keypair.random();
    const feePayer = Keypair.random();
    const innerTx = makeStandardPaymentTx(innerSource, destination, { amount: '10.0000000' });
    const alteredInnerTx = makeStandardPaymentTx(innerSource, destination, {
      amount: '99.0000000',
    });

    const { feeBumpTransaction } = constructFeeBumpTransaction({
      innerTransaction: innerTx,
      feeSource: feePayer.publicKey(),
      maxFeeStroops: 2000n,
      networkPassphrase: Networks.TESTNET,
    });

    const intact = verifyNestedEnvelopeRoundTrip(feeBumpTransaction, Networks.TESTNET, innerTx);
    expect(intact.structuralIntegrityValid).toBe(true);
    expect(intact.innerOperationsPreserved).toBe(true);
    expect(intact.innerParametersPreserved).toBe(true);
    expect(intact.differences).toHaveLength(0);

    const mismatch = verifyNestedEnvelopeRoundTrip(
      feeBumpTransaction,
      Networks.TESTNET,
      alteredInnerTx,
    );
    expect(mismatch.structuralIntegrityValid).toBe(false);
    expect(mismatch.innerOperationsPreserved).toBe(false);
    expect(mismatch.differences.some((d) => d.field === 'inner.operations[0]')).toBe(true);
  });

  it('rejects malformed envelopes, non-fee-bump envelopes, nested fee-bumps, and invalid fee inputs', () => {
    const innerSource = Keypair.random();
    const destination = Keypair.random();
    const feePayer = Keypair.random();
    const innerTx = makeStandardPaymentTx(innerSource, destination);

    expect(() => decodeFeeBumpEnvelope('not-valid-xdr!!!', Networks.TESTNET)).toThrow(
      /Malformed transaction envelope XDR/,
    );
    expect(() => decodeFeeBumpEnvelope(innerTx.toXDR(), Networks.TESTNET)).toThrow(
      /Unsupported envelope type/,
    );
    expect(() =>
      constructFeeBumpTransaction({
        innerTransaction: innerTx,
        feeSource: 'NOT_A_STELLAR_KEY',
        maxFeeStroops: 1000n,
        networkPassphrase: Networks.TESTNET,
      }),
    ).toThrow(/Invalid fee-paying account/);
    expect(() =>
      constructFeeBumpTransaction({
        innerTransaction: innerTx,
        feeSource: feePayer.publicKey(),
        maxFeeStroops: 50n,
        networkPassphrase: Networks.TESTNET,
      }),
    ).toThrow(/below the required minimum/);

    const { feeBumpTransaction } = constructFeeBumpTransaction({
      innerTransaction: innerTx,
      feeSource: feePayer.publicKey(),
      maxFeeStroops: 1000n,
      networkPassphrase: Networks.TESTNET,
    });
    expect(() =>
      constructFeeBumpTransaction({
        innerTransaction: feeBumpTransaction.toXDR(),
        feeSource: feePayer.publicKey(),
        maxFeeStroops: 3000n,
        networkPassphrase: Networks.TESTNET,
      }),
    ).toThrow(/cannot wrap another FeeBumpTransaction/);
  });

  it('produces complete pre-submission assessments and runs the CLI demo cleanly in JSON mode', async () => {
    const innerSource = Keypair.random();
    const destination = Keypair.random();
    const feePayer = Keypair.random();
    const innerTx = makeStandardPaymentTx(innerSource, destination);

    const { feeBumpTransaction } = constructFeeBumpTransaction({
      innerTransaction: innerTx,
      feeSource: feePayer.publicKey(),
      maxFeeStroops: 2000n,
      networkPassphrase: Networks.TESTNET,
    });
    feeBumpTransaction.sign(feePayer);

    const assessment = assessFeeBumpPreSubmission(feeBumpTransaction.toXDR(), {
      networkPassphrase: Networks.TESTNET,
      feePolicy: { maxAllowedFeeStroops: 10_000n },
      expectedInnerSigners: [innerSource.publicKey()],
      expectedOuterSigners: [feePayer.publicKey()],
      referenceInnerTx: innerTx,
    });

    expect(assessment.readyForSubmission).toBe(true);
    expect(assessment.feePayerStatus).toBe('valid');
    expect(assessment.outerFeeStatus).toBe('valid');
    expect(assessment.innerSignatureStatus).toBe('verified');
    expect(assessment.outerSignatureStatus).toBe('verified');
    expect(assessment.nestedEnvelopeIntegrityStatus).toBe('intact');
    expect(assessment.disclaimer).toContain('does NOT guarantee ledger acceptance');

    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await run({ json: true });
      expect(logSpy).toHaveBeenCalledTimes(1);
      const parsed = JSON.parse(String(logSpy.mock.calls[0][0]));
      expect(parsed.mode).toBe('offline_audit_no_network_submission');
      expect(parsed.scenarios.missingOuterSignature.readyForSubmission).toBe(false);
      expect(parsed.scenarios.fullySignedAndRoundTripped.readyForSubmission).toBe(true);
      expect(parsed.scenarios.unsupportedNestedFeeBumpRejection.rejected).toBe(true);
    } finally {
      logSpy.mockRestore();
    }

    const catalogText = fs.readFileSync(path.join(__dirname, '../src/runner/catalog.ts'), 'utf8');
    expect(catalogText).toContain('321-fee-bump-nested-envelope-auditor');
  });
});
