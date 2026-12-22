import {
  DEMO_ACCOUNT_A,
  DEMO_ACCOUNT_B,
  DEMO_BASE_TIME,
  DEMO_LEDGER,
  DEMO_TX_HASH,
} from './fixtures';
import { AdapterContext, EvidenceSourceAdapter, RawEvidenceRecord } from './types';

export interface HorizonFixtureOptions {
  includeDuplicate?: boolean;
  includeNetworkMismatch?: boolean;
  observedAt?: string;
}

export class HorizonEvidenceAdapter implements EvidenceSourceAdapter {
  public readonly sourceId = 'horizon-mainnet';
  public readonly sourceKind = 'horizon' as const;

  constructor(private readonly options: HorizonFixtureOptions = {}) {}

  async fetchEvidence(_context: AdapterContext): Promise<RawEvidenceRecord[]> {
    const observedAt = this.options.observedAt ?? DEMO_BASE_TIME;
    const hashUpper = DEMO_TX_HASH.toUpperCase();

    const records: RawEvidenceRecord[] = [
      {
        sourceRecordId: 'horizon-tx-001',
        category: 'transaction_record',
        network: 'https://horizon.stellar.org',
        transactionHash: hashUpper,
        ledgerSequence: String(DEMO_LEDGER),
        accountRef: DEMO_ACCOUNT_A,
        observedAt,
        retrievedAt: observedAt,
        payload: {
          hash: hashUpper,
          ledger: String(DEMO_LEDGER),
          source_account: DEMO_ACCOUNT_A,
          successful: true,
          result_code: 'op_inner',
          fee_charged: '100',
          operation_count: 2,
          created_at: observedAt,
        },
        sourceMetadata: {
          endpoint: '/transactions/{hash}',
          horizonVersion: 'v21.0.0',
          ledgerClosedAt: observedAt,
        },
      },
      {
        sourceRecordId: 'horizon-opres-001',
        category: 'transaction_operation_result',
        network: 'https://horizon.stellar.org',
        transactionHash: DEMO_TX_HASH,
        ledgerSequence: DEMO_LEDGER,
        accountRef: DEMO_ACCOUNT_A,
        observedAt,
        retrievedAt: observedAt,
        payload: {
          transaction_hash: DEMO_TX_HASH,
          ledger: DEMO_LEDGER,
          successful: true,
          operation_results: [{ type: 'payment', result_code: 'op_success' }],
        },
        sourceMetadata: { endpoint: '/transactions/{hash}/operations' },
      },
      {
        sourceRecordId: 'horizon-balance-001',
        category: 'account_balance',
        network: 'https://horizon.stellar.org',
        accountRef: DEMO_ACCOUNT_A,
        ledgerSequence: DEMO_LEDGER,
        observedAt,
        retrievedAt: observedAt,
        payload: {
          account: DEMO_ACCOUNT_A,
          asset: `USD:${DEMO_ACCOUNT_B}`,
          balance: '1250.5000000',
          ledger: DEMO_LEDGER,
        },
        sourceMetadata: { endpoint: '/accounts/{account_id}/balances' },
      },
    ];

    if (this.options.includeDuplicate) {
      records.push(JSON.parse(JSON.stringify(records[0])) as RawEvidenceRecord);
    }

    if (this.options.includeNetworkMismatch) {
      records.push({
        sourceRecordId: 'horizon-tx-002',
        category: 'transaction_record',
        network: 'testnet',
        transactionHash: DEMO_TX_HASH,
        ledgerSequence: DEMO_LEDGER + 1,
        accountRef: DEMO_ACCOUNT_A,
        observedAt,
        retrievedAt: observedAt,
        payload: {
          hash: DEMO_TX_HASH,
          ledger: DEMO_LEDGER + 1,
          source_account: DEMO_ACCOUNT_A,
          successful: false,
          result_code: 'tx_failed',
          fee_charged: '100',
          operation_count: 2,
          created_at: observedAt,
        },
        sourceMetadata: {
          endpoint: '/transactions/{hash}',
          note: 'Collected from misconfigured test Horizon endpoint',
        },
      });
    }

    return records;
  }
}
