import {
  buildBehaviorBaseline,
  collectNormalizedActivity,
  detectBehaviorAnomalies,
  HistoricalTransaction,
} from '../index';

describe('account-behavior-anomaly-detection', () => {
  const account = 'GACCOUNT';
  const peer = 'GPEER';
  const unknownPeer = 'GUNKNOWN';

  function makeTx(hash: string, day: number, to: string, amount: string): HistoricalTransaction {
    const createdAt = `2026-01-${String(day).padStart(2, '0')}T12:00:00.000Z`;
    return {
      hash,
      ledger: 100 + day,
      createdAt,
      sourceAccount: account,
      operationCount: 1,
      operations: [
        {
          id: `op-${hash}`,
          transactionHash: hash,
          type: 'payment',
          createdAt,
          from: account,
          to,
          assetCanonical: 'native',
          amount,
        },
      ],
    };
  }

  it('deduplicates records and excludes incomplete entries', () => {
    const result = collectNormalizedActivity(account, 'testnet', [
      makeTx('h1', 1, peer, '10'),
      makeTx('h1', 1, peer, '10'),
      { hash: '', ledger: 0, createdAt: 'invalid', sourceAccount: account, operationCount: 0, operations: [] },
    ]);
    expect(result.transactions).toHaveLength(1);
    expect(result.duplicatesRemoved).toBe(1);
    expect(result.incompleteRecordsExcluded).toBe(1);
  });

  it('reports insufficient baseline history', () => {
    const baseline = buildBehaviorBaseline(account, [makeTx('h1', 1, peer, '10')], {
      minRequiredSamples: 5,
    });
    expect(baseline.sufficientData).toBe(false);
    expect(baseline.warnings.length).toBeGreaterThan(0);
  });

  it('detects amount outliers and new counterparties with evidence', () => {
    const baseTxs = [1, 2, 3, 4, 5].map((d) => makeTx(`b${d}`, d, peer, String(10 + d)));
    const baseline = buildBehaviorBaseline(account, baseTxs);
    const recent = [makeTx('r1', 10, unknownPeer, '500')];
    const { anomalies } = detectBehaviorAnomalies(account, baseline, recent);

    expect(anomalies.map((a) => a.ruleId)).toEqual(
      expect.arrayContaining(['amount_outlier', 'new_counterparty']),
    );
    expect(anomalies.every((a) => a.supportingTransactionHashes.includes('r1'))).toBe(true);
  });
});
