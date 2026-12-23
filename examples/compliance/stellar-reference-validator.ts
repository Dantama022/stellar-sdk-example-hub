import type { AuditDatasetInput } from './audit-validation-types';
import type { ValidationSeverity } from './audit-validation-types';
import { StrKey } from '@stellar/stellar-sdk';

export interface StellarRefIssue { recordId: string; ruleId: string; severity: ValidationSeverity; description: string; relatedRecordIds?: string[]; suggestedRemediation: string; }

function isValidPublicKey(value: string): boolean {
  try { return StrKey.isValidEd25519PublicKey(value); } catch { return false; }
}

function isValidTxHash(value: string): boolean {
  // Stellar transaction hashes are 32-byte hex strings (64 chars). Syntactic check only.
  return /^[a-fA-F0-9]{64}$/.test(value);
}

function validAssetCode(code: string): boolean {
  return /^[a-zA-Z0-9]{1,12}$/.test(code);
}

export function validateStellarReferences(dataset: AuditDatasetInput): StellarRefIssue[] {
  const issues: StellarRefIssue[] = [];

  for (const d of dataset.decisions ?? []) {
    const id = d.decisionId;
    const tx = d.transactionRef;
    if (tx) {
      if (!isValidTxHash(tx.transactionHash)) {
        issues.push({ recordId: id, ruleId: 'STELLAR_TX_HASH_FORMAT', severity: 'error', description: `Decision ${id} has invalid transaction hash format '${tx.transactionHash}'. (Syntactic validation only; not on-chain existence.)`, suggestedRemediation: 'Provide a 64-character hexadecimal Stellar transaction hash.' });
      }
      if (!tx.network || !tx.network.trim()) {
        issues.push({ recordId: id, ruleId: 'STELLAR_NETWORK_CONTEXT', severity: 'warning', description: `Decision ${id} transaction reference is missing network context.`, suggestedRemediation: 'Specify the Stellar network (e.g., public, testnet) for the transaction reference.' });
      }
      if (tx.account && !isValidPublicKey(tx.account)) {
        issues.push({ recordId: id, ruleId: 'STELLAR_ACCOUNT_FORMAT', severity: 'error', description: `Decision ${id} has invalid Stellar account public key format '${tx.account}'. (Syntactic validation only.)`, suggestedRemediation: 'Provide a valid StrKey-encoded ed25519 public key (G...).' });
      }
      if (tx.asset) {
        if (!validAssetCode(tx.asset.code)) {
          issues.push({ recordId: id, ruleId: 'STELLAR_ASSET_CODE', severity: 'error', description: `Decision ${id} has invalid asset code '${tx.asset.code}'.`, suggestedRemediation: 'Use an alphanumeric asset code of 1-12 characters.' });
        }
        if (tx.asset.code !== 'XLM' && !tx.asset.issuer) {
          issues.push({ recordId: id, ruleId: 'STELLAR_ASSET_ISSUER', severity: 'error', description: `Decision ${id} asset ${tx.asset.code} is missing issuer.`, suggestedRemediation: 'Provide the issuer account for non-native assets.' });
        }
        if (tx.asset.issuer && !isValidPublicKey(tx.asset.issuer)) {
          issues.push({ recordId: id, ruleId: 'STELLAR_ASSET_ISSUER_FORMAT', severity: 'error', description: `Decision ${id} has invalid asset issuer public key format.`, suggestedRemediation: 'Provide a valid issuer public key.' });
        }
      }
      // network context mismatch: decision.network vs tx.network
      if (d.network && tx.network && d.network !== tx.network) {
        issues.push({ recordId: id, ruleId: 'STELLAR_NETWORK_MISMATCH', severity: 'error', description: `Decision ${id} network '${d.network}' conflicts with transaction reference network '${tx.network}'.`, suggestedRemediation: 'Align network context across decision and transaction reference.' });
      }
    }

    for (const acct of d.accountRefs ?? []) {
      if (!isValidPublicKey(acct)) {
        issues.push({ recordId: id, ruleId: 'STELLAR_ACCOUNT_FORMAT', severity: 'error', description: `Decision ${id} has invalid account reference '${acct}'. (Syntactic validation only.)`, suggestedRemediation: 'Provide a valid StrKey-encoded ed25519 public key (G...).' });
      }
    }
    for (const assetRef of d.assetRefs ?? []) {
      // format CODE:ISSUER or XLM
      if (assetRef === 'XLM' || assetRef === 'native') continue;
      const parts = assetRef.split(':');
      if (parts.length === 2) {
        if (!validAssetCode(parts[0])) issues.push({ recordId: id, ruleId: 'STELLAR_ASSET_CODE', severity: 'error', description: `Decision ${id} has invalid asset code in '${assetRef}'.`, suggestedRemediation: 'Use CODE:ISSUER format with a valid code.' });
        if (!isValidPublicKey(parts[1])) issues.push({ recordId: id, ruleId: 'STELLAR_ASSET_ISSUER_FORMAT', severity: 'error', description: `Decision ${id} has invalid issuer in asset ref '${assetRef}'.`, suggestedRemediation: 'Use a valid issuer public key.' });
      } else {
        issues.push({ recordId: id, ruleId: 'STELLAR_ASSET_FORMAT', severity: 'warning', description: `Decision ${id} has unrecognized asset reference format '${assetRef}'.`, suggestedRemediation: 'Use XLM or CODE:ISSUER format.' });
      }
    }
  }

  return issues;
}
