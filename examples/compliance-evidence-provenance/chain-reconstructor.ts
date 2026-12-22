import { EvidenceStore } from './evidence-store';
import { verifyEvidenceIntegrity } from './integrity-verifier';
import { ProvenanceChainNode, ProvenanceReport, VerificationResult } from './types';

/**
 * Reconstructs the provenance chain for a compliance decision using BFS in O(V + E).
 */
export function reconstructProvenanceChain(
  decisionId: string,
  store: EvidenceStore,
  verifiedAt: string
): ProvenanceReport {
  const decisionEvidence = store.getForDecision(decisionId);
  const visited = new Set<string>();
  const queue: string[] = decisionEvidence.map((e) => e.evidenceId);
  const nodes: ProvenanceChainNode[] = [];
  const verificationResults: VerificationResult[] = [];
  let chainComplete = true;

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    if (visited.has(currentId)) continue;
    visited.add(currentId);

    const verification = verifyEvidenceIntegrity(currentId, store, verifiedAt);
    verificationResults.push(verification);

    const record = store.get(currentId);
    if (!record) {
      chainComplete = false;
      continue;
    }

    nodes.push({
      evidenceId: record.evidenceId,
      version: record.version,
      category: record.category,
      derivedFrom: record.derivedFromEvidenceIds,
      verificationStatus: verification.status,
    });

    for (const parentId of record.derivedFromEvidenceIds) {
      if (!visited.has(parentId)) {
        queue.push(parentId);
      }
    }
  }

  const verifiedCount = verificationResults.filter((r) => r.status === 'VERIFIED').length;
  const tamperedCount = verificationResults.filter(
    (r) => r.status === 'TAMPERED_DIGEST_MISMATCH'
  ).length;
  const missingCount = verificationResults.filter((r) => r.status === 'MISSING_EVIDENCE').length;

  return {
    decisionId,
    generatedAt: verifiedAt,
    totalEvidenceItems: verificationResults.length,
    verifiedCount,
    tamperedCount,
    missingCount,
    chainComplete: chainComplete && missingCount === 0,
    nodes,
    verificationResults,
  };
}
