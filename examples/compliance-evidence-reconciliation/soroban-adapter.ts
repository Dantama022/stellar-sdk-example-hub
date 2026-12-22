import {
  DEMO_ACCOUNT_A,
  DEMO_BASE_TIME,
  DEMO_CONTRACT_ID,
  DEMO_LEDGER,
  DEMO_TX_HASH,
} from './fixtures';
import { AdapterContext, EvidenceSourceAdapter, RawEvidenceRecord } from './types';

export interface SorobanFixtureOptions {
  includeDuplicate?: boolean;
  includeContractStateConflict?: boolean;
  observedAt?: string;
}

export class SorobanRpcEvidenceAdapter implements EvidenceSourceAdapter {
  public readonly sourceId = 'soroban-rpc-public';
  public readonly sourceKind = 'soroban_rpc' as const;

  constructor(private readonly options: SorobanFixtureOptions = {}) {}

  async fetchEvidence(_context: AdapterContext): Promise<RawEvidenceRecord[]> {
    const observedAt = this.options.observedAt ?? DEMO_BASE_TIME;

    const records: RawEvidenceRecord[] = [
      {
        sourceRecordId: 'soroban-invocation-001',
        category: 'contract_invocation_result',
        network: 'stellar:mainnet',
        transactionHash: DEMO_TX_HASH,
        ledgerSequence: DEMO_LEDGER,
        contractRef: DEMO_CONTRACT_ID,
        accountRef: DEMO_ACCOUNT_A,
        observedAt,
        retrievedAt: observedAt,
        payload: {
          transaction_hash: DEMO_TX_HASH.toUpperCase(),
          ledger: DEMO_LEDGER,
          contract_id: DEMO_CONTRACT_ID.toLowerCase(),
          status: 'SUCCESS',
          return_value: 'true',
        },
        sourceMetadata: { rpcMethod: 'getTransaction', rpcVersion: 'v21.4.0' },
      },
      {
        sourceRecordId: 'soroban-state-001',
        category: 'soroban_contract_state',
        network: 'stellar:mainnet',
        contractRef: DEMO_CONTRACT_ID,
        ledgerSequence: DEMO_LEDGER,
        observedAt,
        retrievedAt: observedAt,
        payload: {
          contract_id: DEMO_CONTRACT_ID,
          ledger: DEMO_LEDGER,
          key: 'policy_version',
          value: '3',
        },
        sourceMetadata: { rpcMethod: 'getLedgerEntries' },
      },
    ];

    if (this.options.includeDuplicate) {
      records.push(JSON.parse(JSON.stringify(records[1])) as RawEvidenceRecord);
    }

    if (this.options.includeContractStateConflict) {
      records.push({
        sourceRecordId: 'soroban-state-002',
        category: 'soroban_contract_state',
        network: 'stellar:mainnet',
        contractRef: DEMO_CONTRACT_ID,
        ledgerSequence: DEMO_LEDGER,
        observedAt,
        retrievedAt: observedAt,
        payload: {
          contract_id: DEMO_CONTRACT_ID,
          ledger: DEMO_LEDGER,
          key: 'policy_version',
          value: '4',
        },
        sourceMetadata: { rpcMethod: 'getLedgerEntries' },
      });
    }

    return records;
  }
}
