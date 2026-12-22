import * as fs from 'fs';
import { validatePolicy } from './policy-validator';
import { TransactionPolicy } from './types';

export class PolicyConfigurationError extends Error {
  public readonly validationErrors: string[];

  constructor(message: string, validationErrors: string[] = []) {
    super(message);
    this.name = 'PolicyConfigurationError';
    this.validationErrors = validationErrors;
  }
}

export function loadPolicyFromObject(input: unknown): TransactionPolicy {
  const validation = validatePolicy(input);
  if (!validation.valid) {
    throw new PolicyConfigurationError(
      `Invalid transaction policy: ${validation.errors.join('; ')}`,
      validation.errors,
    );
  }
  return input as TransactionPolicy;
}

export function loadPolicyFromJson(jsonContent: string): TransactionPolicy {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonContent);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new PolicyConfigurationError(`Failed to parse policy JSON: ${message}`);
  }
  return loadPolicyFromObject(parsed);
}

export function loadPolicyFromFile(filePath: string): TransactionPolicy {
  const content = fs.readFileSync(filePath, 'utf8');
  return loadPolicyFromJson(content);
}
