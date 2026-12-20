import {
  analyzeAccountFundFlow,
  buildFundFlowGraph,
  deduplicateOperations,
  exportGraphAsMermaid,
  extractTransferRelationships,
  traverseTransferGraph,
} from '../index';

describe('transaction-fund-flow-graph', () => {
  it('groups repeated transfers per asset while preserving tx hashes and detecting cycles', () => {
    const { operations, duplicatesRemoved } = deduplicateOperations([
      { id: '1', transactionHash: 'tx1', ledger: 1, createdAt: '2026-01-01T00:00:00Z', type: 'payment', from: 'A', to: 'B', assetCanonical: 'native', amount: '10' },
      { id: '1', transactionHash: 'tx1', ledger: 1, createdAt: '2026-01-01T00:00:00Z', type: 'payment', from: 'A', to: 'B', assetCanonical: 'native', amount: '10' },
      { id: '2', transactionHash: 'tx2', ledger: 2, createdAt: '2026-01-01T00:01:00Z', type: 'payment', from: 'A', to: 'B', assetCanonical: 'native', amount: '15' },
      { id: '3', transactionHash: 'tx3', ledger: 3, createdAt: '2026-01-01T00:02:00Z', type: 'payment', from: 'B', to: 'A', assetCanonical: 'native', amount: '5' },
      { id: '4', transactionHash: 'tx4', ledger: 4, createdAt: '2026-01-01T00:03:00Z', type: 'manageData', from: 'A', to: 'B', assetCanonical: 'native', amount: '5' },
    ]);

    expect(duplicatesRemoved).toBe(1);
    const rels = extractTransferRelationships(operations);
    expect(rels).toHaveLength(3);

    const graph = buildFundFlowGraph('A', rels);
    const edgeAB = graph.edges.find((e) => e.source === 'A' && e.destination === 'B');
    expect(edgeAB?.transferCount).toBe(2);
    expect(edgeAB?.totalAmount).toBe('25.0000000');
    expect(edgeAB?.transactionHashes).toEqual(['tx1', 'tx2']);
    expect(graph.cycles.length).toBeGreaterThan(0);

    expect(exportGraphAsMermaid(graph)).toContain('flowchart LR');

    const flow = analyzeAccountFundFlow('A', rels);
    expect(flow.outgoingByAsset.native).toBe('25.0000000');
    expect(flow.incomingByAsset.native).toBe('5.0000000');

    const trav = traverseTransferGraph('A', rels, { maxDepth: 1, maxNodes: 2 });
    expect(trav.visitedAccounts).toEqual(['A', 'B']);
  });
});
