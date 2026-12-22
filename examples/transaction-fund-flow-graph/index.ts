import { Keypair } from '@stellar/stellar-sdk';
import { analyzeAccountFundFlow } from './fund-flow-analyzer';
import { buildFundFlowGraph } from './graph-builder';
import { formatGraphSummaryAsConsole } from './graph-exporter';
import { extractTransferRelationships } from './relationship-extractor';
import { deduplicateOperations } from './transaction-collector';

export * from './types';
export * from './transaction-collector';
export * from './relationship-extractor';
export * from './graph-builder';
export * from './graph-traversal';
export * from './fund-flow-analyzer';
export * from './graph-exporter';

export function runDemo(): void {
  const a = Keypair.random().publicKey();
  const b = Keypair.random().publicKey();
  const c = Keypair.random().publicKey();

  const { operations } = deduplicateOperations([
    { id: '1', transactionHash: 'tx1', ledger: 100, createdAt: '2026-01-01T00:00:00Z', type: 'payment', from: a, to: b, assetCanonical: 'native', amount: '50.0000000' },
    { id: '2', transactionHash: 'tx2', ledger: 101, createdAt: '2026-01-01T01:00:00Z', type: 'payment', from: b, to: c, assetCanonical: 'native', amount: '30.0000000' },
    { id: '3', transactionHash: 'tx3', ledger: 102, createdAt: '2026-01-01T02:00:00Z', type: 'payment', from: c, to: a, assetCanonical: 'native', amount: '10.0000000' },
  ]);

  const rels = extractTransferRelationships(operations);
  const graph = buildFundFlowGraph(a, rels);
  const summary = analyzeAccountFundFlow(a, rels);
  console.log(formatGraphSummaryAsConsole(graph));
  console.log('Origin flow summary:', JSON.stringify(summary, null, 2));
}

if (require.main === module) {
  runDemo();
}
