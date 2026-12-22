export interface GraphOperationRecord {
  id: string;
  transactionHash: string;
  ledger: number;
  createdAt: string;
  type: string;
  from?: string;
  to?: string;
  assetCanonical?: string;
  amount?: string;
}

export interface TransferRelationship {
  source: string;
  destination: string;
  assetCanonical: string;
  amount: string;
  transactionHash: string;
  operationId: string;
  ledger: number;
  createdAt: string;
  operationType: string;
}

export interface GraphNode {
  accountId: string;
  isOrigin: boolean;
  depth: number;
  discoveryPath: string[];
  inDegree: number;
  outDegree: number;
}

export interface GraphEdge {
  id: string;
  source: string;
  destination: string;
  assetCanonical: string;
  transferCount: number;
  totalAmount: string;
  transactionHashes: string[];
  operationTypes: string[];
}

export interface FundFlowGraph {
  originAccount: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  evidence: TransferRelationship[];
  cycles: string[][];
  coverageWarnings: string[];
}

export interface FundFlowSummary {
  accountId: string;
  incomingByAsset: Record<string, string>;
  outgoingByAsset: Record<string, string>;
  uniqueCounterparties: number;
  mostFrequentCounterparties: Array<{ accountId: string; count: number }>;
  largestTransfers: TransferRelationship[];
}
