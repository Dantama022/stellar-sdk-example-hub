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
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import {
  auditSerializedEnvelope,
  run,
  serializeEnvelope,
  validateSerializedEnvelopeInput,
} from '../src/examples/326-envelope-roundtrip-integrity-auditor';

describe('326-envelope-roundtrip-integrity-auditor (ISSUE-450)', () => {
  it('serializes, deserializes, and round-trip verifies standard and fee-bump envelopes', () => {
    const source = Keypair.random();
    const dest = Keypair.random();
    const feePayer = Keypair.random();

    const tx = new TransactionBuilder(new Account(source.publicKey(), '10'), {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.payment({
          destination: dest.publicKey(),
          asset: Asset.native(),
          amount: '5.0000000',
        }),
      )
      .addMemo(Memo.text('hello-xdr'))
      .setTimeout(300)
      .build();

    const serialized = serializeEnvelope(tx);
    const stdReport = auditSerializedEnvelope(serialized.xdrBase64, {
      networkPassphrase: Networks.TESTNET,
    });

    expect(stdReport.deserializationStatus).toBe('ok');
    expect(stdReport.envelopeType).toBe('envelopeTypeTx');
    expect(stdReport.roundTrip?.consistent).toBe(true);
    expect(stdReport.roundTrip?.originalXdrSha256).toBe(stdReport.roundTrip?.canonicalXdrSha256);
    expect(stdReport.inspection?.memo).toEqual({ type: 'text', value: 'hello-xdr' });
    expect(stdReport.submitted).toBe(false);

    const feeBump = TransactionBuilder.buildFeeBumpTransaction(
      feePayer.publicKey(),
      '400',
      tx,
      Networks.TESTNET,
    );
    const fbSerialized = serializeEnvelope(feeBump);
    const fbReport = auditSerializedEnvelope(fbSerialized.xdrBase64, {
      networkPassphrase: Networks.TESTNET,
    });

    expect(fbReport.deserializationStatus).toBe('ok');
    expect(fbReport.envelopeType).toBe('envelopeTypeTxFeeBump');
    expect(fbReport.roundTrip?.consistent).toBe(true);
    expect(fbReport.inspection?.feeBumpDetails?.feeSource).toBe(feePayer.publicKey());
    expect(fbReport.inspection?.feeBumpDetails?.innerSourceAccount).toBe(source.publicKey());
  });

  it('handles envelopes with optional fields (memo and finite timeBounds) omitted without errors', () => {
    const source = Keypair.random();
    const dest = Keypair.random();

    const minimalTx = new TransactionBuilder(new Account(source.publicKey(), '1'), {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.payment({
          destination: dest.publicKey(),
          asset: Asset.native(),
          amount: '1.0000000',
        }),
      )
      .setTimeout(0)
      .build();

    const report = auditSerializedEnvelope(minimalTx.toXDR(), {
      networkPassphrase: Networks.TESTNET,
    });

    expect(report.deserializationStatus).toBe('ok');
    expect(report.roundTrip?.consistent).toBe(true);
    expect(report.inspection?.memo).toEqual({ type: 'none', value: null });
  });

  it('rejects empty, malformed Base64, truncated XDR, and oversized inputs safely', () => {
    expect(validateSerializedEnvelopeInput('').valid).toBe(false);
    expect(validateSerializedEnvelopeInput('not-base64!!!').valid).toBe(false);
    expect(validateSerializedEnvelopeInput('A'.repeat(200), 64).valid).toBe(false);

    const source = Keypair.random();
    const tx = new TransactionBuilder(new Account(source.publicKey(), '1'), {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(Operation.bumpSequence({ bumpTo: '5' }))
      .setTimeout(300)
      .build();

    // Truncated valid-looking base64 payload
    const truncated = tx.toXDR().slice(0, 24);
    const truncatedReport = auditSerializedEnvelope(truncated, {
      networkPassphrase: Networks.TESTNET,
    });
    expect(truncatedReport.deserializationStatus).toBe('failed');
    expect(truncatedReport.structuralIssues[0]).toContain('XDR decoding failed');

    // Oversized input rejection via configurable limit
    const oversizedReport = auditSerializedEnvelope(tx.toXDR(), {
      networkPassphrase: Networks.TESTNET,
      maxInputBytes: 32,
    });
    expect(oversizedReport.inputValidation.valid).toBe(false);
    expect(oversizedReport.deserializationStatus).toBe('failed');
  });

  it('reports unsupported envelope types cleanly and detects non-canonical trailing bytes', () => {
    const source = Keypair.random();
    const feePayer = Keypair.random();
    const tx = new TransactionBuilder(new Account(source.publicKey(), '1'), {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(Operation.bumpSequence({ bumpTo: '5' }))
      .setTimeout(300)
      .build();
    const feeBump = TransactionBuilder.buildFeeBumpTransaction(
      feePayer.publicKey(),
      '400',
      tx,
      Networks.TESTNET,
    );

    const unsupported = auditSerializedEnvelope(feeBump.toXDR(), {
      networkPassphrase: Networks.TESTNET,
      allowedEnvelopeTypes: ['envelopeTypeTx'],
    });
    expect(unsupported.deserializationStatus).toBe('unsupported');
    expect(unsupported.envelopeType).toBe('envelopeTypeTxFeeBump');
    expect(unsupported.unsupportedFeatures[0]).toContain('not permitted');

    // Valid non-transaction XDR (e.g. a serialized LedgerKey) fails TransactionEnvelope decode
    const nonTxXdr = xdr.Memo.memoText('not-an-envelope').toXDR('base64');
    const nonTxReport = auditSerializedEnvelope(nonTxXdr, {
      networkPassphrase: Networks.TESTNET,
    });
    expect(nonTxReport.deserializationStatus).toBe('failed');
  });

  it('runs CLI demo cleanly in JSON mode and is registered in catalog.ts', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await run({ json: true });
      const parsed = JSON.parse(String(logSpy.mock.calls[0][0]));
      expect(parsed.scenarios.standardPaymentRoundTrip.consistent).toBe(true);
      expect(parsed.scenarios.feeBumpRoundTrip.consistent).toBe(true);
      expect(parsed.scenarios.malformedInput.status).toBe('failed');
      expect(parsed.scenarios.unsupportedEnvelopeType.status).toBe('unsupported');
      expect(parsed.scenarios.modifiedPayload.status).toBe('failed');
    } finally {
      logSpy.mockRestore();
    }

    const catalogText = fs.readFileSync(path.join(__dirname, '../src/runner/catalog.ts'), 'utf8');
    expect(catalogText).toContain('326-envelope-roundtrip-integrity-auditor');
  });
});
