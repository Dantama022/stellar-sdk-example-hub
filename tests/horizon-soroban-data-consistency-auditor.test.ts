import { Networks } from '@stellar/stellar-sdk';

import {
  DataConsistencyConfig,
  runDataConsistencyAudit,
} from '../src/examples/320-horizon-soroban-data-consistency-auditor';
import type { HttpFetcher } from '../src/examples/263-network-endpoint-compatibility';
import { examples } from '../src/runner/catalog';

const LEDGER_HASH = 'a'.repeat(64);

function config(overrides: Partial<DataConsistencyConfig> = {}): DataConsistencyConfig {
  return {
    networkName: 'testnet',
    expectedPassphrase: Networks.TESTNET,
    horizonUrl: 'https://horizon-testnet.example',
    sorobanRpcUrl: 'https://soroban-testnet.example',
    maxLedgerLag: 5,
    timeoutMs: 100,
    ...overrides,
  };
}

function response(body: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    json: async () => body,
  };
}

function matchingServices(options: {
  horizonSequence?: number;
  rpcSequence?: number;
  horizonHash?: string;
  rpcHash?: string;
  horizonPassphrase?: string;
  rpcPassphrase?: string;
  failLatestLedger?: boolean;
} = {}): HttpFetcher {
  return async (url, init) => {
    if (init.method === 'POST') {
      const request = JSON.parse(init.body ?? '{}') as { method?: string };
      if (request.method === 'getNetwork') {
        return response({
          jsonrpc: '2.0',
          id: 1,
          result: { passphrase: options.rpcPassphrase ?? Networks.TESTNET },
        });
      }
      if (options.failLatestLedger) {
        return response({
          jsonrpc: '2.0',
          id: 2,
          error: { code: -32603, message: 'temporary RPC failure' },
        });
      }
      return response({
        jsonrpc: '2.0',
        id: 2,
        result: {
          sequence: options.rpcSequence ?? 100,
          id: options.rpcHash ?? LEDGER_HASH,
          protocolVersion: '22',
        },
      });
    }

    if (url.includes('/ledgers?')) {
      return response({
        _embedded: {
          records: [
            {
              sequence: options.horizonSequence ?? 100,
              hash: options.horizonHash ?? LEDGER_HASH,
            },
          ],
        },
      });
    }

    return response({
      network_passphrase: options.horizonPassphrase ?? Networks.TESTNET,
    });
  };
}

describe('ISSUE-445: Horizon and Soroban RPC data consistency auditor', () => {
  it('compares network identity, same-ledger sequence, and matching hashes', async () => {
    const fetcher = jest.fn(matchingServices());
    const report = await runDataConsistencyAudit(config(), fetcher);

    expect(report.overallStatus).toBe('consistent');
    expect(report.comparisons).toEqual({
      networkIdentity: 'match',
      ledgerSequence: 'same_ledger',
      sequenceDifference: 0,
      hash: 'match',
    });
    expect(report.horizon.latestLedger).toBe(100);
    expect(report.sorobanRpc.latestLedger).toBe(100);
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(fetcher.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(2);
  });

  it('reports a same-sequence hash mismatch as inconsistent', async () => {
    const report = await runDataConsistencyAudit(
      config(),
      matchingServices({ rpcHash: 'b'.repeat(64) }),
    );

    expect(report.overallStatus).toBe('inconsistent');
    expect(report.comparisons.hash).toBe('mismatch');
    expect(report.findings.some((finding) => finding.kind === 'confirmed_mismatch')).toBe(true);
  });

  it('reports tolerated sequence lag separately and does not compare unlike ledger hashes', async () => {
    const report = await runDataConsistencyAudit(
      config({ maxLedgerLag: 5 }),
      matchingServices({ horizonSequence: 105, rpcSequence: 102, rpcHash: 'b'.repeat(64) }),
    );

    expect(report.overallStatus).toBe('lagging');
    expect(report.comparisons.ledgerSequence).toBe('within_tolerance');
    expect(report.comparisons.sequenceDifference).toBe(3);
    expect(report.comparisons.hash).toBe('not_comparable');
  });

  it('reports excessive ledger lag and network passphrase mismatches', async () => {
    const ledgerLag = await runDataConsistencyAudit(
      config(),
      matchingServices({ horizonSequence: 110, rpcSequence: 100 }),
    );
    expect(ledgerLag.overallStatus).toBe('inconsistent');
    expect(ledgerLag.comparisons.ledgerSequence).toBe('lag_exceeded');

    const networkMismatch = await runDataConsistencyAudit(
      config(),
      matchingServices({ rpcPassphrase: Networks.PUBLIC }),
    );
    expect(networkMismatch.overallStatus).toBe('inconsistent');
    expect(networkMismatch.comparisons.networkIdentity).toBe('mismatch');
  });

  it('returns an incomplete report when one service cannot provide its latest ledger', async () => {
    const report = await runDataConsistencyAudit(
      config(),
      matchingServices({ failLatestLedger: true }),
    );

    expect(report.overallStatus).toBe('incomplete');
    expect(report.sorobanRpc.status).toBe('partial');
    expect(report.comparisons.ledgerSequence).toBe('unavailable');
    expect(report.sorobanRpc.errors.join(' ')).toContain('temporary RPC failure');
  });

  it('registers the runnable auditor in the example catalog', () => {
    expect(examples['320-horizon-soroban-data-consistency-auditor']).toBeDefined();
    expect(typeof examples['320-horizon-soroban-data-consistency-auditor'].run).toBe('function');
  });
});
