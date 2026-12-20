import fs from 'fs';
import path from 'path';
import { Keypair, Networks } from '@stellar/stellar-sdk';
import {
  IntendedOperation,
  checkOperationCompatibility,
  planBatchExecution,
  run,
} from '../src/examples/324-batch-transaction-atomic-planner';

describe('324-batch-transaction-atomic-planner (ISSUE-452)', () => {
  it('constructs a valid atomic multi-operation transaction preserving requested operation order without signing', () => {
    const source = Keypair.random().publicKey();
    const destA = Keypair.random().publicKey();
    const destB = Keypair.random().publicKey();

    const plan = planBatchExecution({
      sourceAccount: source,
      startingSequence: '100',
      networkPassphrase: Networks.TESTNET,
      memoText: 'batch-1',
      operations: [
        { type: 'payment', destination: destA, asset: { code: 'XLM' }, amount: '10.0000000' },
        { type: 'manageData', name: 'batch_ref', value: 'ref-452' },
        { type: 'payment', destination: destB, asset: { code: 'XLM' }, amount: '20.0000000' },
      ],
    });

    expect(plan.valid).toBe(true);
    expect(plan.atomicity.atomicAcrossEntireBatch).toBe(true);
    expect(plan.transactions).toHaveLength(1);
    expect(plan.constructedTransactions).toHaveLength(1);
    expect(plan.transactions[0].operationTypes).toEqual(['payment', 'manageData', 'payment']);
    expect(plan.transactions[0].signed).toBe(false);
    expect(plan.transactions[0].submitted).toBe(false);
    expect(plan.constructedTransactions[0].signatures).toHaveLength(0);
    expect(plan.constructedTransactions[0].operations.map((o) => o.type)).toEqual([
      'payment',
      'manageData',
      'payment',
    ]);
  });

  it('supports operation-level source accounts and validates trustline -> payment ordering', () => {
    const treasury = Keypair.random().publicKey();
    const issuer = Keypair.random().publicKey();
    const recipient = Keypair.random().publicKey();

    // Valid order: changeTrust BEFORE payment
    const validPlan = planBatchExecution({
      sourceAccount: treasury,
      startingSequence: '50',
      networkPassphrase: Networks.TESTNET,
      operations: [
        { type: 'changeTrust', source: recipient, asset: { code: 'USDC', issuer } },
        {
          type: 'payment',
          source: treasury,
          destination: recipient,
          asset: { code: 'USDC', issuer },
          amount: '100.0000000',
        },
      ],
    });
    expect(validPlan.valid).toBe(true);
    expect(validPlan.constructedTransactions[0].operations[0].source).toBe(recipient);
    expect(validPlan.transactions[0].requiresConfirmationBeforeSigning[0]).toContain(
      'Multi-source transaction',
    );

    // Invalid order: payment BEFORE changeTrust
    const badOrder = checkOperationCompatibility({
      sourceAccount: treasury,
      startingSequence: '50',
      networkPassphrase: Networks.TESTNET,
      operations: [
        {
          type: 'payment',
          destination: recipient,
          asset: { code: 'USDC', issuer },
          amount: '100.0000000',
        },
        { type: 'changeTrust', source: recipient, asset: { code: 'USDC', issuer } },
      ],
    });
    expect(badOrder.valid).toBe(false);
    expect(badOrder.issues.some((i) => i.code === 'TRUSTLINE_ORDERING_VIOLATION')).toBe(true);
  });

  it('rejects empty batches, unsupported operations, post-merge operations, and missing parameters', () => {
    const source = Keypair.random().publicKey();
    const dest = Keypair.random().publicKey();

    expect(
      planBatchExecution({
        sourceAccount: source,
        startingSequence: '1',
        networkPassphrase: Networks.TESTNET,
        operations: [],
      }).valid,
    ).toBe(false);

    const unsupported = checkOperationCompatibility({
      sourceAccount: source,
      startingSequence: '1',
      networkPassphrase: Networks.TESTNET,
      operations: [{ type: 'clawbackUnknown' } as unknown as IntendedOperation],
    });
    expect(unsupported.valid).toBe(false);
    expect(unsupported.issues.some((i) => i.code === 'UNSUPPORTED_OPERATION')).toBe(true);

    const postMerge = checkOperationCompatibility({
      sourceAccount: source,
      startingSequence: '1',
      networkPassphrase: Networks.TESTNET,
      operations: [
        { type: 'accountMerge', destination: dest },
        { type: 'payment', destination: dest, asset: { code: 'XLM' }, amount: '1.0000000' },
      ],
    });
    expect(postMerge.valid).toBe(false);
    expect(postMerge.issues.some((i) => i.code === 'POST_MERGE_OPERATION')).toBe(true);

    const invalidParams = checkOperationCompatibility({
      sourceAccount: source,
      startingSequence: '1',
      networkPassphrase: Networks.TESTNET,
      operations: [
        { type: 'payment', destination: 'INVALID', asset: { code: 'XLM' }, amount: '0' },
      ],
    });
    expect(invalidParams.valid).toBe(false);
    expect(invalidParams.issues.some((i) => i.code === 'INVALID_DESTINATION')).toBe(true);
    expect(invalidParams.issues.some((i) => i.code === 'INVALID_AMOUNT')).toBe(true);
  });

  it('splits workflows exceeding per-tx caps or mixing Soroban calls into separate non-atomic transactions', () => {
    const source = Keypair.random().publicKey();
    const dest = Keypair.random().publicKey();

    const splitByCap = planBatchExecution({
      sourceAccount: source,
      startingSequence: '10',
      networkPassphrase: Networks.TESTNET,
      maxOperationsPerTransaction: 2,
      operations: [
        { type: 'payment', destination: dest, asset: { code: 'XLM' }, amount: '1.0000000' },
        { type: 'payment', destination: dest, asset: { code: 'XLM' }, amount: '2.0000000' },
        { type: 'payment', destination: dest, asset: { code: 'XLM' }, amount: '3.0000000' },
      ],
    });
    expect(splitByCap.valid).toBe(true);
    expect(splitByCap.atomicity.atomicAcrossEntireBatch).toBe(false);
    expect(splitByCap.transactions).toHaveLength(2);
    expect(splitByCap.transactions[0].sequenceNumber).toBe('11');
    expect(splitByCap.transactions[1].sequenceNumber).toBe('12');
    expect(splitByCap.transactions[1].dependsOnTransactionIndices).toEqual([0]);

    const mixedSoroban = planBatchExecution({
      sourceAccount: source,
      startingSequence: '20',
      networkPassphrase: Networks.TESTNET,
      operations: [
        { type: 'payment', destination: dest, asset: { code: 'XLM' }, amount: '1.0000000' },
        { type: 'sorobanCall', contractId: 'CEXAMPLECONTRACT', functionName: 'transfer' },
      ],
    });
    expect(mixedSoroban.valid).toBe(true);
    expect(mixedSoroban.atomicity.atomicAcrossEntireBatch).toBe(false);
    expect(mixedSoroban.transactions).toHaveLength(2);
    expect(mixedSoroban.compatibility.splitReasons[0]).toContain('Soroban');
  });

  it('supports custom network passphrases and executes CLI demo cleanly in JSON mode', async () => {
    const source = Keypair.random().publicKey();
    const dest = Keypair.random().publicKey();
    const customPassphrase = 'My Private Stellar Network ; 2026';

    const customPlan = planBatchExecution({
      sourceAccount: source,
      startingSequence: '1',
      networkPassphrase: customPassphrase,
      operations: [
        { type: 'payment', destination: dest, asset: { code: 'XLM' }, amount: '5.0000000' },
      ],
    });
    expect(customPlan.valid).toBe(true);
    expect(customPlan.networkPassphrase).toBe(customPassphrase);
    expect(customPlan.constructedTransactions[0].networkPassphrase).toBe(customPassphrase);

    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await run({ json: true });
      const parsed = JSON.parse(String(logSpy.mock.calls[0][0]));
      expect(parsed.mode).toBe('offline_planning_stops_before_signing');
      expect(parsed.scenarios.multiPaymentAtomic.atomic).toBe(true);
      expect(parsed.scenarios.multiTransactionSplit.atomicAcrossEntireBatch).toBe(false);
      expect(parsed.scenarios.invalidBatchRejected.valid).toBe(false);
    } finally {
      logSpy.mockRestore();
    }

    const catalogText = fs.readFileSync(path.join(__dirname, '../src/runner/catalog.ts'), 'utf8');
    expect(catalogText).toContain('324-batch-transaction-atomic-planner');
  });
});
