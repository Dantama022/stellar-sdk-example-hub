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
} from '@stellar/stellar-sdk';
import {
  auditSignatureDomain,
  computeNetworkIdHashHex,
  run,
  runSafeSigningPreflight,
  validateNetworkConfiguration,
} from '../src/examples/327-network-passphrase-domain-separation-auditor';

describe('327-network-passphrase-domain-separation-auditor (ISSUE-449)', () => {
  function makeSignedTx(source: Keypair, passphrase: string) {
    const tx = new TransactionBuilder(new Account(source.publicKey(), '10'), {
      fee: BASE_FEE,
      networkPassphrase: passphrase,
    })
      .addOperation(
        Operation.payment({
          destination: Keypair.random().publicKey(),
          asset: Asset.native(),
          amount: '5.0000000',
        }),
      )
      .setTimeout(300)
      .build();
    tx.sign(source);
    return tx;
  }

  it('approves correctly configured Testnet and Public Network transactions offline', () => {
    const source = Keypair.random();

    const testnetTx = makeSignedTx(source, Networks.TESTNET);
    const testnetReport = runSafeSigningPreflight({
      envelopeOrXdr: testnetTx.toXDR(),
      intendedNetwork: 'testnet',
      signingContext: {
        environment: 'testnet',
        networkPassphrase: Networks.TESTNET,
        endpointUrl: 'https://horizon-testnet.stellar.org',
      },
      expectedSigners: [source.publicKey()],
    });
    expect(testnetReport.approvedForSigning).toBe(true);
    expect(testnetReport.signatureAudit?.verifiedCount).toBe(1);
    expect(testnetReport.submitted).toBe(false);

    const publicTx = makeSignedTx(source, Networks.PUBLIC);
    const publicReport = runSafeSigningPreflight({
      envelopeOrXdr: publicTx.toXDR(),
      intendedNetwork: 'public',
      signingContext: {
        environment: 'public',
        networkPassphrase: Networks.PUBLIC,
        endpointUrl: 'https://horizon.stellar.org',
      },
      expectedSigners: [source.publicKey()],
    });
    expect(publicReport.approvedForSigning).toBe(true);
    expect(publicReport.signatureAudit?.verifiedCount).toBe(1);
    expect(publicReport.signatureAudit?.networkIdHashHex).not.toBe(
      testnetReport.signatureAudit?.networkIdHashHex,
    );
  });

  it('detects deliberate Testnet vs Public Network configuration and signature-domain mismatches', () => {
    const source = Keypair.random();
    const testnetSigned = makeSignedTx(source, Networks.TESTNET);

    // 1. Endpoint & environment conflict
    const configConflict = validateNetworkConfiguration({
      intendedNetwork: 'testnet',
      signingContext: {
        environment: 'public',
        networkPassphrase: Networks.TESTNET,
        endpointUrl: 'https://horizon.stellar.org',
      },
    });
    expect(configConflict.valid).toBe(false);
    expect(configConflict.conflicts.some((c) => c.code === 'INTENDED_VS_CONFIGURED_MISMATCH')).toBe(
      true,
    );
    expect(configConflict.conflicts.some((c) => c.code === 'PASSPHRASE_ENVIRONMENT_MISMATCH')).toBe(
      true,
    );

    // 2. Testnet-signed envelope audited against Public Network catches cross-network signature
    const crossDomain = runSafeSigningPreflight({
      envelopeOrXdr: testnetSigned.toXDR(),
      intendedNetwork: 'public',
      signingContext: {
        environment: 'public',
        networkPassphrase: Networks.PUBLIC,
        endpointUrl: 'https://horizon.stellar.org',
      },
      expectedSigners: [source.publicKey()],
    });
    expect(crossDomain.approvedForSigning).toBe(false);
    expect(crossDomain.signatureAudit?.wrongDomainCount).toBe(1);
    expect(crossDomain.signatureAudit?.entries[0].validInAlternateNetwork).toBe('testnet');
    expect(crossDomain.conflicts.some((c) => c.code === 'CROSS_NETWORK_SIGNATURE_DETECTED')).toBe(
      true,
    );
  });

  it('rejects missing network configuration without silently defaulting', () => {
    const res = validateNetworkConfiguration({});
    expect(res.valid).toBe(false);
    expect(res.conflicts.some((c) => c.code === 'MISSING_INTENDED_NETWORK')).toBe(true);
    expect(res.conflicts.some((c) => c.code === 'MISSING_NETWORK_PASSPHRASE')).toBe(true);
    expect(res.conflicts.some((c) => c.code === 'MISSING_ENDPOINT_URL')).toBe(true);
  });

  it('supports custom network passphrases and rejects malformed envelopes', () => {
    const source = Keypair.random();
    const customPassphrase = 'Custom Sandbox Chain ; 2026';
    const customTx = makeSignedTx(source, customPassphrase);

    const customReport = runSafeSigningPreflight({
      envelopeOrXdr: customTx.toXDR(),
      intendedNetwork: 'custom',
      signingContext: {
        environment: 'custom',
        networkPassphrase: customPassphrase,
        endpointUrl: 'https://rpc.custom-chain.local',
      },
      expectedSigners: [source.publicKey()],
    });
    expect(customReport.approvedForSigning).toBe(true);
    expect(customReport.signatureAudit?.networkIdHashHex).toBe(
      computeNetworkIdHashHex(customPassphrase),
    );

    const malformed = runSafeSigningPreflight({
      envelopeOrXdr: 'not-valid-xdr',
      intendedNetwork: 'testnet',
      signingContext: {
        environment: 'testnet',
        networkPassphrase: Networks.TESTNET,
        endpointUrl: 'https://horizon-testnet.stellar.org',
      },
    });
    expect(malformed.approvedForSigning).toBe(false);
    expect(malformed.conflicts.some((c) => c.code === 'ENVELOPE_DECODE_ERROR')).toBe(true);
  });

  it('never leaks secret seeds in reports or CLI output and is registered in catalog.ts', async () => {
    const source = Keypair.random();
    const secretSeed = source.secret();
    const tx = makeSignedTx(source, Networks.TESTNET);

    const audit = auditSignatureDomain(tx, {
      networkPassphrase: Networks.TESTNET,
      expectedSigners: [source.publicKey()],
    });
    expect(JSON.stringify(audit)).not.toContain(secretSeed);

    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await run({ json: true });
      const rawOutput = String(logSpy.mock.calls[0][0]);
      expect(rawOutput).not.toMatch(/\bS[A-Z2-7]{55}\b/);
      const parsed = JSON.parse(rawOutput);
      expect(parsed.scenarios.testnetValid.approved).toBe(true);
      expect(parsed.scenarios.publicValidOfflineAudit.approved).toBe(true);
      expect(parsed.scenarios.testnetVsPublicMismatch.approved).toBe(false);
      expect(parsed.scenarios.customNetworkValid.approved).toBe(true);
    } finally {
      logSpy.mockRestore();
    }

    const catalogText = fs.readFileSync(path.join(__dirname, '../src/runner/catalog.ts'), 'utf8');
    expect(catalogText).toContain('327-network-passphrase-domain-separation-auditor');
  });
});
