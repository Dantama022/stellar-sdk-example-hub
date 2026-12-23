import { EvidenceRecord } from './evidence-requirements';

export type ConsistencyIssueType =
  | 'mismatched_transaction_reference'
  | 'mismatched_account_reference'
  | 'mismatched_network_context'
  | 'inconsistent_timestamp'
  | 'duplicate_conflicting_metadata'
  | 'unverifiable_source'
  | 'missing_reference'
  | 'technical_validation_failure';

export interface ConsistencyIssue {
  issueId: string;
  type: ConsistencyIssueType;
  severity: 'low' | 'medium' | 'high';
  evidenceIds: string[];
  message: string;
  technical: boolean;
}

export interface ConsistencyCheckInput {
  expectedTransactionHash?: string;
  expectedAccountId?: string;
  expectedNetwork?: string;
  nowIso?: string;
}

function normalizeHash(value?: string): string | undefined {
  return value?.trim().toLowerCase();
}

export function checkEvidenceConsistency(
  evidence: EvidenceRecord[],
  input: ConsistencyCheckInput = {},
): ConsistencyIssue[] {
  const issues: ConsistencyIssue[] = [];
  const expectedHash = normalizeHash(input.expectedTransactionHash);
  const expectedAccount = input.expectedAccountId?.trim();
  const expectedNetwork = input.expectedNetwork?.trim().toLowerCase();

  for (const e of evidence) {
    if (expectedHash && e.associatedTransactionHash && normalizeHash(e.associatedTransactionHash) !== expectedHash) {
      issues.push({
        issueId: `consistency:${e.evidenceId}:tx`,
        type: 'mismatched_transaction_reference',
        severity: 'high',
        evidenceIds: [e.evidenceId],
        message: `Evidence ${e.evidenceId} references tx ${e.associatedTransactionHash} but expected ${input.expectedTransactionHash}.`,
        technical: false,
      });
    }
    if (expectedAccount && e.associatedAccountId && e.associatedAccountId !== expectedAccount) {
      issues.push({
        issueId: `consistency:${e.evidenceId}:acct`,
        type: 'mismatched_account_reference',
        severity: 'high',
        evidenceIds: [e.evidenceId],
        message: `Evidence ${e.evidenceId} references account ${e.associatedAccountId} but expected ${expectedAccount}.`,
        technical: false,
      });
    }
    if (expectedNetwork && e.network && e.network.trim().toLowerCase() !== expectedNetwork) {
      issues.push({
        issueId: `consistency:${e.evidenceId}:network`,
        type: 'mismatched_network_context',
        severity: 'high',
        evidenceIds: [e.evidenceId],
        message: `Evidence ${e.evidenceId} network ${e.network} does not match expected ${input.expectedNetwork}.`,
        technical: false,
      });
    }
    if (!e.sourceReference || e.sourceReference.trim() === '') {
      issues.push({
        issueId: `consistency:${e.evidenceId}:source`,
        type: 'unverifiable_source',
        severity: 'medium',
        evidenceIds: [e.evidenceId],
        message: `Evidence ${e.evidenceId} has no verifiable source reference.`,
        technical: false,
      });
    }
    if (e.verificationStatus === 'invalid') {
      issues.push({
        issueId: `consistency:${e.evidenceId}:invalid`,
        type: 'technical_validation_failure',
        severity: 'high',
        evidenceIds: [e.evidenceId],
        message: `Evidence ${e.evidenceId} failed technical validation.`,
        technical: true,
      });
    }
    if (!e.associatedTransactionHash && !e.associatedAccountId) {
      issues.push({
        issueId: `consistency:${e.evidenceId}:missing-ref`,
        type: 'missing_reference',
        severity: 'medium',
        evidenceIds: [e.evidenceId],
        message: `Evidence ${e.evidenceId} has no associated transaction or account reference.`,
        technical: false,
      });
    }
    const collected = Date.parse(e.collectedAt);
    if (Number.isNaN(collected)) {
      issues.push({
        issueId: `consistency:${e.evidenceId}:timestamp`,
        type: 'inconsistent_timestamp',
        severity: 'medium',
        evidenceIds: [e.evidenceId],
        message: `Evidence ${e.evidenceId} has an invalid collectedAt timestamp.`,
        technical: true,
      });
    } else if (input.nowIso) {
      const now = Date.parse(input.nowIso);
      if (!Number.isNaN(now) && collected > now) {
        issues.push({
          issueId: `consistency:${e.evidenceId}:future`,
          type: 'inconsistent_timestamp',
          severity: 'medium',
          evidenceIds: [e.evidenceId],
          message: `Evidence ${e.evidenceId} has a collection timestamp in the future.`,
          technical: false,
        });
      }
    }
  }

  // Duplicate records with conflicting metadata.
  const byKey = new Map<string, EvidenceRecord[]>();
  for (const e of evidence) {
    const key = `${e.evidenceType}|${normalizeHash(e.associatedTransactionHash) || ''}|${e.associatedAccountId || ''}|${e.sourceReference}`;
    const group = byKey.get(key) || [];
    group.push(e);
    byKey.set(key, group);
  }
  for (const [key, group] of byKey.entries()) {
    if (group.length < 2) continue;
    const fingerprints = new Set(group.map((g) => JSON.stringify(g.metadata || {})));
    if (fingerprints.size > 1) {
      issues.push({
        issueId: `consistency:duplicate:${key}`,
        type: 'duplicate_conflicting_metadata',
        severity: 'high',
        evidenceIds: group.map((g) => g.evidenceId),
        message: `Duplicate evidence records share the same source/reference but have conflicting metadata.`,
        technical: false,
      });
    }
  }

  return issues;
}
