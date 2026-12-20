import { GraphOperationRecord, TransferRelationship } from './types';

const TRANSFER_OP_TYPES = new Set([
  'payment',
  'createAccount',
  'pathPaymentStrictSend',
  'pathPaymentStrictReceive',
  'accountMerge',
]);

export function extractTransferRelationships(
  operations: GraphOperationRecord[],
): TransferRelationship[] {
  const relationships: TransferRelationship[] = [];

  for (const op of operations) {
    if (!TRANSFER_OP_TYPES.has(op.type)) {
      continue;
    }
    if (!op.from || !op.to || !op.assetCanonical) {
      continue;
    }
    relationships.push({
      source: op.from,
      destination: op.to,
      assetCanonical: op.assetCanonical,
      amount: op.amount ?? '0',
      transactionHash: op.transactionHash,
      operationId: op.id,
      ledger: op.ledger,
      createdAt: op.createdAt,
      operationType: op.type,
    });
  }

  return relationships;
}
