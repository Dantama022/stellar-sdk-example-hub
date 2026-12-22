import {
  AllowedAssetsRule,
  AllowedSourceAccountsRule,
  ApprovedDestinationsRule,
  InspectedEnvelope,
  InspectedOperation,
  MaxFeeRule,
  MaxPaymentAmountRule,
  NetworkRestrictionRule,
  PermittedOperationsRule,
  PolicyOutcome,
  PolicyRule,
  RequiredAuthThresholdRule,
  RuleEvaluationResult,
  RuleSeverity,
} from './types';

const STROOPS_PER_UNIT = 10_000_000n;

/**
 * Parses a non-negative decimal string (up to 7 fractional digits) into BigInt stroops
 * to avoid floating-point precision loss during amount comparisons.
 */
export function parseAmountToStroops(amount: string): bigint {
  const trimmed = amount.trim();
  if (!/^\d+(\.\d{1,7})?$/.test(trimmed)) {
    throw new Error(`Invalid Stellar decimal amount: "${amount}"`);
  }
  const [wholePart, fracPart = ''] = trimmed.split('.');
  const paddedFrac = fracPart.padEnd(7, '0');
  return BigInt(wholePart) * STROOPS_PER_UNIT + BigInt(paddedFrac);
}

function getFailureOutcome(severity: RuleSeverity, rule: PolicyRule): PolicyOutcome {
  if (severity === 'warn') {
    return 'allow';
  }
  return rule.onViolation ?? 'deny';
}

function filterApplicableOperations(
  operations: InspectedOperation[],
  rule: PolicyRule,
): InspectedOperation[] {
  if (!rule.operationTypes || rule.operationTypes.length === 0) {
    return operations;
  }
  const allowed = new Set(rule.operationTypes);
  return operations.filter((op) => allowed.has(op.type));
}

function makePass(rule: PolicyRule, reason: string, details?: Record<string, unknown>): RuleEvaluationResult {
  return {
    ruleId: rule.id,
    ruleType: rule.type,
    severity: rule.severity ?? 'enforce',
    status: 'pass',
    outcome: 'allow',
    reason,
    ...(details ? { details } : {}),
  };
}

function makeViolation(
  rule: PolicyRule,
  reason: string,
  operationIndices?: number[],
  details?: Record<string, unknown>,
): RuleEvaluationResult {
  const severity: RuleSeverity = rule.severity ?? 'enforce';
  return {
    ruleId: rule.id,
    ruleType: rule.type,
    severity,
    status: severity === 'warn' ? 'warn' : 'fail',
    outcome: getFailureOutcome(severity, rule),
    reason,
    ...(operationIndices && operationIndices.length > 0 ? { operationIndices } : {}),
    ...(details ? { details } : {}),
  };
}

function evaluateAllowedSourceAccounts(
  rule: AllowedSourceAccountsRule,
  envelope: InspectedEnvelope,
): RuleEvaluationResult {
  const allowed = new Set(rule.accounts);
  const sourcesToCheck = [envelope.sourceAccount];
  if (envelope.innerTransaction) {
    sourcesToCheck.push(envelope.innerTransaction.sourceAccount);
  }
  const disallowed = sourcesToCheck.filter((acc) => !allowed.has(acc));
  if (disallowed.length > 0) {
    return makeViolation(
      rule,
      `Source account(s) not allowed: ${disallowed.join(', ')}`,
      undefined,
      { disallowed },
    );
  }
  return makePass(rule, 'All transaction source accounts are in the allowed list.');
}

function evaluateApprovedDestinations(
  rule: ApprovedDestinationsRule,
  envelope: InspectedEnvelope,
): RuleEvaluationResult {
  const allowed = new Set(rule.accounts);
  const ops = filterApplicableOperations(envelope.operations, rule).filter(
    (op) => op.destination !== undefined,
  );
  if (ops.length === 0) {
    return makePass(rule, 'No applicable operations with destination accounts.');
  }
  const unapproved = ops.filter((op) => !allowed.has(op.destination as string));
  if (unapproved.length > 0) {
    return makeViolation(
      rule,
      `Unapproved destination account(s): ${unapproved
        .map((op) => `${op.destination} (op #${op.index})`)
        .join(', ')}`,
      unapproved.map((op) => op.index),
    );
  }
  return makePass(rule, 'All destination accounts are approved.');
}

function evaluateAllowedAssets(
  rule: AllowedAssetsRule,
  envelope: InspectedEnvelope,
): RuleEvaluationResult {
  const allowed = new Set(rule.assets);
  const ops = filterApplicableOperations(envelope.operations, rule).filter(
    (op) => op.asset !== undefined,
  );
  if (ops.length === 0) {
    return makePass(rule, 'No applicable operations referencing assets.');
  }
  const disallowed = ops.filter((op) => !allowed.has(op.asset!.canonical));
  if (disallowed.length > 0) {
    return makeViolation(
      rule,
      `Disallowed asset(s): ${disallowed
        .map((op) => `${op.asset!.canonical} (op #${op.index})`)
        .join(', ')}`,
      disallowed.map((op) => op.index),
    );
  }
  return makePass(rule, 'All referenced assets are allowed.');
}

function evaluateMaxPaymentAmount(
  rule: MaxPaymentAmountRule,
  envelope: InspectedEnvelope,
): RuleEvaluationResult {
  const limitStroops = parseAmountToStroops(rule.maxAmount);
  const ops = filterApplicableOperations(envelope.operations, rule).filter((op) => {
    if (op.amount === undefined || op.asset === undefined) {
      return false;
    }
    if (op.asset.canonical !== rule.asset) {
      return false;
    }
    if (rule.destination && op.destination !== rule.destination) {
      return false;
    }
    return true;
  });

  if (ops.length === 0) {
    return makePass(
      rule,
      `No operations matched asset "${rule.asset}"${rule.destination ? ` and destination "${rule.destination}"` : ''}.`,
    );
  }

  const exceeding: number[] = [];
  let cumulative = 0n;
  for (const op of ops) {
    const amountStroops = parseAmountToStroops(op.amount as string);
    cumulative += amountStroops;
    if (amountStroops > limitStroops) {
      exceeding.push(op.index);
    }
  }

  if (exceeding.length > 0 || cumulative > limitStroops) {
    return makeViolation(
      rule,
      `Payment amount for ${rule.asset} exceeds configured maximum of ${rule.maxAmount}`,
      exceeding.length > 0 ? exceeding : ops.map((op) => op.index),
      {
        asset: rule.asset,
        maxAmount: rule.maxAmount,
        cumulativeStroops: cumulative.toString(),
        limitStroops: limitStroops.toString(),
      },
    );
  }

  return makePass(rule, `All payments in ${rule.asset} are within limit ${rule.maxAmount}.`);
}

function evaluatePermittedOperations(
  rule: PermittedOperationsRule,
  envelope: InspectedEnvelope,
): RuleEvaluationResult {
  const allowed = new Set(rule.operations);
  const disallowed = envelope.operations.filter((op) => !allowed.has(op.type));
  if (disallowed.length > 0) {
    return makeViolation(
      rule,
      `Disallowed operation type(s): ${disallowed
        .map((op) => `${op.type} (op #${op.index})`)
        .join(', ')}`,
      disallowed.map((op) => op.index),
    );
  }
  return makePass(rule, 'All operation types are permitted.');
}

function evaluateMaxFee(rule: MaxFeeRule, envelope: InspectedEnvelope): RuleEvaluationResult {
  const maxFee = BigInt(rule.maxFeeStroops);
  const txFee = BigInt(envelope.feeStroops);
  if (txFee > maxFee) {
    return makeViolation(
      rule,
      `Transaction fee (${txFee.toString()} stroops) exceeds maximum (${maxFee.toString()} stroops).`,
      undefined,
      { feeStroops: txFee.toString(), maxFeeStroops: maxFee.toString() },
    );
  }
  return makePass(
    rule,
    `Transaction fee (${txFee.toString()} stroops) is within maximum (${maxFee.toString()} stroops).`,
  );
}

function evaluateRequiredAuthThreshold(
  rule: RequiredAuthThresholdRule,
  envelope: InspectedEnvelope,
): RuleEvaluationResult {
  const attachedCount = envelope.signatureCount;
  if (attachedCount < rule.minSignatures) {
    return makeViolation(
      rule,
      `Attached signature count (${attachedCount}) is below required policy threshold (${rule.minSignatures}). Note: envelope inspection counts attached signatures only and does not cryptographically verify them.`,
      undefined,
      { attachedCount, minSignatures: rule.minSignatures, signaturesVerified: false },
    );
  }
  return makePass(
    rule,
    `Attached signature count (${attachedCount}) meets policy threshold (${rule.minSignatures}). Cryptographic verification must be performed separately.`,
    { attachedCount, minSignatures: rule.minSignatures, signaturesVerified: false },
  );
}

function evaluateNetworkRestriction(
  rule: NetworkRestrictionRule,
  envelope: InspectedEnvelope,
): RuleEvaluationResult {
  if (!rule.allowedNetworks.includes(envelope.networkId)) {
    return makeViolation(
      rule,
      `Transaction targets network "${envelope.networkId}", which is not in allowed networks: ${rule.allowedNetworks.join(', ')}.`,
      undefined,
      { networkId: envelope.networkId, allowedNetworks: rule.allowedNetworks },
    );
  }
  return makePass(rule, `Transaction network "${envelope.networkId}" is allowed.`);
}

export function evaluateRule(rule: PolicyRule, envelope: InspectedEnvelope): RuleEvaluationResult {
  if (rule.enabled === false) {
    return {
      ruleId: rule.id,
      ruleType: rule.type,
      severity: rule.severity ?? 'enforce',
      status: 'skipped',
      outcome: 'allow',
      reason: 'Rule is disabled.',
    };
  }

  switch (rule.type) {
    case 'allowed_source_accounts':
      return evaluateAllowedSourceAccounts(rule, envelope);
    case 'approved_destinations':
      return evaluateApprovedDestinations(rule, envelope);
    case 'allowed_assets':
      return evaluateAllowedAssets(rule, envelope);
    case 'max_payment_amount':
      return evaluateMaxPaymentAmount(rule, envelope);
    case 'permitted_operations':
      return evaluatePermittedOperations(rule, envelope);
    case 'max_fee':
      return evaluateMaxFee(rule, envelope);
    case 'required_auth_threshold':
      return evaluateRequiredAuthThreshold(rule, envelope);
    case 'network_restriction':
      return evaluateNetworkRestriction(rule, envelope);
  }
}
