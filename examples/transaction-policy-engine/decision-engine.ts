import { FeeBumpTransaction, Transaction } from '@stellar/stellar-sdk';
import { inspectTransactionEnvelope } from './envelope-inspector';
import { loadPolicyFromObject } from './policy-loader';
import { evaluateRule } from './rule-evaluator';
import {
  InspectedEnvelope,
  PolicyEvaluationReport,
  PolicyOutcome,
  RuleEvaluationResult,
  TransactionPolicy,
} from './types';

export const POLICY_DISCLAIMER =
  'Technical policy evaluation only. This tool provides configurable application-level safeguards and does not perform legally sufficient AML, KYC, sanctions, or regulatory compliance screening. It does not cryptographically verify signatures or sign/submit transactions.';

export interface EvaluateTransactionOptions {
  evaluatedAt?: string;
}

export function evaluateEnvelopeAgainstPolicy(
  envelope: InspectedEnvelope,
  policy: TransactionPolicy,
  options: EvaluateTransactionOptions = {},
): PolicyEvaluationReport {
  const evaluatedAt = options.evaluatedAt ?? new Date().toISOString();
  const validatedPolicy = loadPolicyFromObject(policy);

  const ruleResults: RuleEvaluationResult[] = [];
  const errors: string[] = [];

  for (const rule of validatedPolicy.rules) {
    try {
      ruleResults.push(evaluateRule(rule, envelope));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      errors.push(`Rule "${rule.id}" failed during evaluation: ${message}`);
      ruleResults.push({
        ruleId: rule.id,
        ruleType: rule.type,
        severity: rule.severity ?? 'enforce',
        status: 'fail',
        outcome: 'deny',
        reason: `Evaluation error (fail-closed): ${message}`,
      });
    }
  }

  const failedChecks = ruleResults.filter((r) => r.status === 'fail');
  const warningChecks = ruleResults.filter((r) => r.status === 'warn');
  const manualReviewChecks = ruleResults.filter((r) => r.outcome === 'manual_review');

  let decision: PolicyOutcome = 'allow';
  let decisionReason = 'All enforced policy rules passed.';

  if (failedChecks.some((r) => r.outcome === 'deny')) {
    decision = 'deny';
    decisionReason = `Denied by rule(s): ${failedChecks
      .filter((r) => r.outcome === 'deny')
      .map((r) => r.ruleId)
      .join(', ')}.`;
  } else if (manualReviewChecks.length > 0) {
    decision = 'manual_review';
    decisionReason = `Manual review required by rule(s): ${manualReviewChecks
      .map((r) => r.ruleId)
      .join(', ')}.`;
  } else if (warningChecks.length > 0) {
    decision = 'allow';
    decisionReason = `Allowed with warning(s) from rule(s): ${warningChecks
      .map((r) => r.ruleId)
      .join(', ')}.`;
  }

  return {
    transactionHash: envelope.envelopeHash,
    envelopeFingerprint: envelope.envelopeFingerprint,
    networkId: envelope.networkId,
    sourceAccount: envelope.sourceAccount,
    policyVersion: validatedPolicy.version,
    policyName: validatedPolicy.name,
    evaluatedAt,
    decision,
    decisionReason,
    ruleResults,
    failedChecks,
    warningChecks,
    manualReviewChecks,
    errors,
    disclaimer: POLICY_DISCLAIMER,
  };
}

/**
 * Safe pre-signing / pre-submission gate. Any policy validation or envelope
 * parsing error fails closed with decision "deny" so errors never become approvals.
 */
export function evaluateTransactionBeforeSigning(
  envelopeOrXdr: string | Transaction | FeeBumpTransaction,
  networkPassphrase: string,
  policy: unknown,
  options: EvaluateTransactionOptions = {},
): PolicyEvaluationReport {
  const evaluatedAt = options.evaluatedAt ?? new Date().toISOString();
  try {
    const validatedPolicy = loadPolicyFromObject(policy);
    const envelope = inspectTransactionEnvelope(envelopeOrXdr, networkPassphrase);
    return evaluateEnvelopeAgainstPolicy(envelope, validatedPolicy, { evaluatedAt });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const policyRecord = policy && typeof policy === 'object' ? (policy as Partial<TransactionPolicy>) : {};
    return {
      transactionHash: null,
      envelopeFingerprint: null,
      networkId: null,
      sourceAccount: null,
      policyVersion: typeof policyRecord.version === 'string' ? policyRecord.version : 'unknown',
      policyName: typeof policyRecord.name === 'string' ? policyRecord.name : 'unknown',
      evaluatedAt,
      decision: 'deny',
      decisionReason: `Evaluation failed safely (fail-closed): ${message}`,
      ruleResults: [],
      failedChecks: [],
      warningChecks: [],
      manualReviewChecks: [],
      errors: [message],
      disclaimer: POLICY_DISCLAIMER,
    };
  }
}
