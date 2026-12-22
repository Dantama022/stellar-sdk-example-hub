/**
 * Core types for the Compliance Decision Evidence Provenance & Integrity Verification Engine (ISSUE-510).
 */

export type EvidenceCategory =
  | 'TRANSACTION_ENVELOPE_METADATA'
  | 'TRANSACTION_OPERATION_SUMMARY'
  | 'ACCOUNT_CONFIGURATION_SNAPSHOT'
  | 'ASSET_ISSUER_INFORMATION'
  | 'TRUSTLINE_AUTHORIZATION_INFORMATION'
  | 'SOROBAN_SIMULATION_RESULT'
  | 'POLICY_EVALUATION_RESULT'
  | 'EXTERNAL_VERIFICATION_RESPONSE';

export type DigestAlgorithm = 'SHA-256';

export type VerificationStatus =
  | 'VERIFIED'
  | 'TAMPERED_DIGEST_MISMATCH'
  | 'MISSING_EVIDENCE'
  | 'UNSUPPORTED_ALGORITHM'
  | 'INCOMPLETE_PROVENANCE';

export interface EvidenceRecord {
  readonly evidenceId: string;
  readonly version: number;
  readonly category: EvidenceCategory;
  readonly source: string;
  readonly sourceIdentifier: string;
  readonly collectionTimestamp: string;
  readonly collectionMethod: 'HORIZON_READ' | 'SOROBAN_RPC_SIMULATION' | 'INTERNAL_EVALUATOR' | 'EXTERNAL_API';
  readonly collectorIdentity: string;
  readonly network: 'PUBLIC' | 'TESTNET' | 'FUTURENET';
  readonly ledgerSequence: number;
  readonly associatedTransactionRef: string;
  readonly associatedAccountRef: string;
  readonly associatedDecisionId: string;
  readonly derivedFromEvidenceIds: readonly string[];
  readonly supersedesEvidenceId?: string;
  readonly active: boolean;
  readonly payload: Record<string, unknown>;
  readonly digestAlgorithm: DigestAlgorithm;
  readonly contentDigest: string;
}

export interface VerificationResult {
  readonly evidenceId: string;
  readonly version: number;
  readonly status: VerificationStatus;
  readonly expectedDigest: string;
  readonly actualDigest: string | null;
  readonly message: string;
  readonly verifiedAt: string;
}

export interface ProvenanceChainNode {
  readonly evidenceId: string;
  readonly version: number;
  readonly category: EvidenceCategory;
  readonly derivedFrom: readonly string[];
  readonly verificationStatus: VerificationStatus;
}

export interface ProvenanceReport {
  readonly decisionId: string;
  readonly generatedAt: string;
  readonly totalEvidenceItems: number;
  readonly verifiedCount: number;
  readonly tamperedCount: number;
  readonly missingCount: number;
  readonly chainComplete: boolean;
  readonly nodes: readonly ProvenanceChainNode[];
  readonly verificationResults: readonly VerificationResult[];
}
