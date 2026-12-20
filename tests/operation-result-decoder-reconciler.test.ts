import fs from 'fs';
import path from 'path';
import { xdr } from '@stellar/stellar-sdk';
import {
  ExplicitNetworkConfig,
  buildSampleTransactionResultXdr,
  createFixtureHorizonClient,
  decodeOperationResult,
  decodeTransactionResultXdr,
  formatReconciliationReport,
  reconcileLedgerOutcome,
  retrieveTransactionAndOperations,
  run,
} from '../src/examples/328-operation-result-decoder-reconciler';

const TESTNET: ExplicitNetworkConfig = {
  network: 'testnet',
  horizonUrl: 'https://horizon-testnet.stellar.org',
  networkPassphrase: 'Test SDF Network ; September 2015',
};

describe('328-operation-result-decoder-reconciler (ISSUE-456)', () => {
  test('reconciles successful single-operation and multi-operation transactions', async () => {
    const singleHash = 'a'.repeat(64);
    const multiHash = 'c'.repeat(64);
    const client = createFixtureHorizonClient({
      [singleHash]: {
        transaction: {
          id: singleHash,
          hash: singleHash,
          ledger: 5001,
          successful: true,
          operation_count: 1,
          fee_charged: '100',
          result_xdr: buildSampleTransactionResultXdr('single-payment-ok'),
        },
        operations: [{ id: '1', type: 'payment', transaction_hash: singleHash }],
      },
      [multiHash]: {
        transaction: {
          id: multiHash,
          hash: multiHash,
          ledger: 5002,
          successful: true,
          operation_count: 3,
          fee_charged: '300',
          result_xdr: buildSampleTransactionResultXdr('multi-op-ok'),
        },
        operations: [
          { id: '2', type: 'change_trust', transaction_hash: multiHash },
          { id: '3', type: 'payment', transaction_hash: multiHash },
          { id: '4', type: 'set_options', transaction_hash: multiHash },
        ],
      },
    });

    const singleRet = await retrieveTransactionAndOperations(singleHash, TESTNET, client);
    const singleReport = reconcileLedgerOutcome(singleRet, { includeRawXdr: true });
    expect(singleReport.reconciliationStatus).toBe('RECONCILED');
    expect(singleReport.transactionClassification).toBe('TRANSACTION_SUCCESS');
    expect(singleReport.operations).toHaveLength(1);
    expect(singleReport.operations[0].classification).toBe('OPERATION_SUCCESS');
    expect(singleReport.operations[0].innerCode).toBe('paymentSuccess');
    expect(singleReport.rawResultXdr).toBeDefined();

    const multiRet = await retrieveTransactionAndOperations(multiHash, TESTNET, client);
    const multiReport = reconcileLedgerOutcome(multiRet);
    expect(multiReport.reconciliationStatus).toBe('RECONCILED');
    expect(multiReport.operations.map((o) => o.index)).toEqual([0, 1, 2]);
    expect(multiReport.operations.map((o) => o.innerCode)).toEqual([
      'changeTrustSuccess',
      'paymentSuccess',
      'setOptionsSuccess',
    ]);
  });

  test('distinguishes transaction-level failure from per-operation success and failure', async () => {
    const failedHash = 'd'.repeat(64);
    const badAuthHash = 'e'.repeat(64);
    const client = createFixtureHorizonClient({
      [failedHash]: {
        transaction: {
          id: failedHash,
          hash: failedHash,
          ledger: 6001,
          successful: false,
          operation_count: 2,
          fee_charged: '200',
          result_xdr: buildSampleTransactionResultXdr('failed-payment'),
        },
        operations: [
          { id: '10', type: 'payment', transaction_hash: failedHash },
          { id: '11', type: 'payment', transaction_hash: failedHash },
        ],
      },
      [badAuthHash]: {
        transaction: {
          id: badAuthHash,
          hash: badAuthHash,
          ledger: 6002,
          successful: false,
          operation_count: 1,
          fee_charged: '100',
          result_xdr: buildSampleTransactionResultXdr('bad-auth-op'),
        },
        operations: [{ id: '12', type: 'payment', transaction_hash: badAuthHash }],
      },
    });

    const failedReport = reconcileLedgerOutcome(
      await retrieveTransactionAndOperations(failedHash, TESTNET, client),
    );
    expect(failedReport.transactionClassification).toBe('TRANSACTION_FAILED');
    expect(failedReport.reconciliationStatus).toBe('RECONCILED');
    expect(failedReport.operations[0].classification).toBe('OPERATION_SUCCESS');
    expect(failedReport.operations[1].classification).toBe('OPERATION_FAILURE');
    expect(failedReport.operations[1].innerCode).toBe('paymentUnderfunded');
    expect(failedReport.recommendedActions[0]).toContain('index 1');

    const badAuthReport = reconcileLedgerOutcome(
      await retrieveTransactionAndOperations(badAuthHash, TESTNET, client),
    );
    expect(badAuthReport.operations[0].outerCode).toBe('opBadAuth');
    expect(badAuthReport.operations[0].classification).toBe('OPERATION_FAILURE');
  });

  test('decodes nested fee-bump results and flags malformed or unsupported XDR safely', () => {
    const feeBumpDecoded = decodeTransactionResultXdr(
      buildSampleTransactionResultXdr('fee-bump-ok'),
      { includeRawXdr: true },
    );
    expect(feeBumpDecoded.decoded).toBe(true);
    expect(feeBumpDecoded.isFeeBump).toBe(true);
    expect(feeBumpDecoded.classification).toBe('TRANSACTION_SUCCESS');
    expect(feeBumpDecoded.innerTransactionHash).toBe('b'.repeat(64));
    expect(feeBumpDecoded.operationResults).toHaveLength(2);

    const malformed = decodeTransactionResultXdr('%%%invalid%%%');
    expect(malformed.decoded).toBe(false);
    expect(malformed.classification).toBe('UNSUPPORTED_RESULT');

    const wrongStruct = decodeTransactionResultXdr(Buffer.from('hello').toString('base64'), {
      includeRawXdr: true,
    });
    expect(wrongStruct.decoded).toBe(false);
    expect(wrongStruct.classification).toBe('UNSUPPORTED_RESULT');
    expect(wrongStruct.rawXdr).toBeDefined();

    // Synthetic unsupported outer discriminant
    const fakeOp = {
      switch: () => ({ name: 'opFutureProtocolCode' }),
      toXDR: () => 'AAAA',
    } as unknown as xdr.OperationResult;
    const unsupportedOp = decodeOperationResult(fakeOp, 0, { includeRawXdr: true });
    expect(unsupportedOp.classification).toBe('UNSUPPORTED_RESULT');
    expect(unsupportedOp.rawXdr).toBe('AAAA');
  });

  test('handles missing records, network errors, and incomplete data without inferring success', async () => {
    const missingHash = 'f'.repeat(64);
    const incompleteHash = '1'.repeat(64);
    const networkErrHash = '2'.repeat(64);

    const client = createFixtureHorizonClient({
      [incompleteHash]: {
        transaction: {
          id: incompleteHash,
          hash: incompleteHash,
          ledger: 7001,
          successful: true,
          operation_count: 2,
          fee_charged: '200',
          // result_xdr intentionally omitted
        },
        operations: [{ id: '20', type: 'payment', transaction_hash: incompleteHash }],
      },
      [networkErrHash]: {
        txError: 'ECONNRESET while connecting to Horizon',
      },
    });

    const missingReport = reconcileLedgerOutcome(
      await retrieveTransactionAndOperations(missingHash, TESTNET, client),
    );
    expect(missingReport.retrievalStatus).toBe('NOT_FOUND');
    expect(missingReport.reconciliationStatus).toBe('INCOMPLETE');

    const netErrReport = reconcileLedgerOutcome(
      await retrieveTransactionAndOperations(networkErrHash, TESTNET, client),
    );
    expect(netErrReport.retrievalStatus).toBe('NETWORK_ERROR');
    expect(netErrReport.reconciliationStatus).toBe('INCOMPLETE');

    const incompleteReport = reconcileLedgerOutcome(
      await retrieveTransactionAndOperations(incompleteHash, TESTNET, client),
    );
    expect(incompleteReport.reconciliationStatus).toBe('INCOMPLETE');
    expect(incompleteReport.transactionClassification).toBe('INCOMPLETE_RESULT');
    expect(incompleteReport.operations[0].classification).toBe('INCOMPLETE_RESULT');
    expect(incompleteReport.operations[0].warnings[0]).toContain('refusing to infer');
  });

  test('detects hash mismatch, status contradiction, duplicate op IDs, and type mismatch', async () => {
    const targetHash = '9'.repeat(64);
    const wrongHash = '8'.repeat(64);

    const client = createFixtureHorizonClient({
      [targetHash]: {
        transaction: {
          id: wrongHash,
          hash: wrongHash,
          ledger: 8001,
          successful: true, // contradicts failed-payment XDR
          operation_count: 2,
          fee_charged: '999', // contradicts 200 stroops in XDR
          result_xdr: buildSampleTransactionResultXdr('failed-payment'),
        },
        operations: [
          { id: 'dup-1', type: 'create_account', transaction_hash: targetHash },
          { id: 'dup-1', type: 'payment', transaction_hash: wrongHash },
        ],
      },
    });

    const report = reconcileLedgerOutcome(
      await retrieveTransactionAndOperations(targetHash, TESTNET, client),
    );
    expect(report.reconciliationStatus).toBe('INCONSISTENT');
    expect(report.warnings.some((w) => w.includes('Hash mismatch'))).toBe(true);
    expect(report.warnings.some((w) => w.includes('Transaction status mismatch'))).toBe(true);
    expect(report.warnings.some((w) => w.includes('Fee charged mismatch'))).toBe(true);
    expect(report.warnings.some((w) => w.includes('Duplicate Horizon operation'))).toBe(true);
    expect(report.operations[0].warnings.some((w) => w.includes('Operation type mismatch'))).toBe(
      true,
    );

    const formatted = formatReconciliationReport(report);
    expect(formatted).toContain('INCONSISTENT');
    expect(formatted).toContain(targetHash);
  });

  test('runs offline practical demo without submitting transactions and is registered in catalog', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const reports = await run({ json: false });
      expect(reports).toHaveLength(7);
      expect(reports.map((r) => r.reconciliationStatus)).toEqual([
        'RECONCILED',
        'RECONCILED',
        'RECONCILED',
        'RECONCILED',
        'INCOMPLETE',
        'INCOMPLETE',
        'INCOMPLETE',
      ]);
    } finally {
      logSpy.mockRestore();
    }

    const catalogRaw = fs.readFileSync(path.join(__dirname, '../src/runner/catalog.ts'), 'utf8');
    expect(catalogRaw).toContain("'328-operation-result-decoder-reconciler'");
  });
});
