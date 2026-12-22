import * as crypto from 'crypto';
import {
  EvaluationInputSnapshot,
  HistoricalDecisionRecord,
  PolicySnapshot,
  ReplayDecisionOutcome,
} from './types';

export function computePolicyChecksum(snapshot: Omit<PolicySnapshot, 'checksum'>): string {
  return crypto.createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
}

export function validateHistoricalRecord(record: HistoricalDecisionRecord): readonly string[] {
  const errors: string[] = [];
  if (!record.decisionId) errors.push('Missing decisionId');
  if (!record.originalPolicyId || !record.originalPolicyVersion) {
    errors.push('Missing policy identifier or version');
  }
  if (!record.evaluatorVersion) errors.push('Missing evaluatorVersion');
  if (!record.originalTimestamp) errors.push('Missing originalTimestamp');
  return errors;
}

export function evaluateSnapshotDeterministically(
  input: EvaluationInputSnapshot,
  policy: PolicySnapshot
): { outcome: ReplayDecisionOutcome; triggeredRuleIds: string[]; explanation: string } {
  if (!input.complete) {
    return {
      outcome: 'INSUFFICIENT_INFORMATION',
      triggeredRuleIds: [],
      explanation: 'Evaluation input snapshot is incomplete.',
    };
  }

  const triggeredRuleIds: string[] = [];
  const reasons: string[] = [];

  if (input.signerCount < policy.minSignersRequired) {
    triggeredRuleIds.push('RULE-MIN-SIGNERS');
    reasons.push(
      `Signer count ${input.signerCount} < required ${policy.minSignersRequired}.`
    );
    return {
      outcome: 'DENIED',
      triggeredRuleIds,
      explanation: reasons.join(' '),
    };
  }

  const evidenceSet = new Set(input.evidenceReferences);
  const missingEvidence = policy.requiredEvidenceTypes.filter((e) => !evidenceSet.has(e));
  if (missingEvidence.length > 0) {
    triggeredRuleIds.push('RULE-EVIDENCE');
    reasons.push(`Missing evidence: ${missingEvidence.join(', ')}.`);
    return {
      outcome: 'REQUIRES_ADDITIONAL_APPROVAL',
      triggeredRuleIds,
      explanation: reasons.join(' '),
    };
  }

  if (input.amountXlm > policy.maxAmountWithoutApproval) {
    triggeredRuleIds.push('RULE-AMOUNT-LIMIT');
    reasons.push(
      `Amount ${input.amountXlm} XLM > limit ${policy.maxAmountWithoutApproval} XLM.`
    );
    return {
      outcome: 'REQUIRES_ADDITIONAL_APPROVAL',
      triggeredRuleIds,
      explanation: reasons.join(' '),
    };
  }

  return {
    outcome: 'ALLOWED',
    triggeredRuleIds: [],
    explanation: 'All historical policy checks passed.',
  };
}
