import { StrKey } from '@stellar/stellar-sdk';
import { ApprovalWorkflowConfig } from './types';

export class WorkflowConfigError extends Error {
  public readonly validationErrors: string[];

  constructor(message: string, validationErrors: string[] = []) {
    super(message);
    this.name = 'WorkflowConfigError';
    this.validationErrors = validationErrors;
  }
}

export function validateWorkflowConfig(input: unknown): ApprovalWorkflowConfig {
  const errors: string[] = [];
  if (!input || typeof input !== 'object') {
    throw new WorkflowConfigError('Workflow config must be a non-null object.');
  }

  const cfg = input as Partial<ApprovalWorkflowConfig>;
  if (!cfg.version || typeof cfg.version !== 'string') {
    errors.push('version: non-empty string required');
  }
  if (!cfg.name || typeof cfg.name !== 'string') {
    errors.push('name: non-empty string required');
  }
  if (!Array.isArray(cfg.sourceAccounts) || cfg.sourceAccounts.length === 0) {
    errors.push('sourceAccounts: must be a non-empty array of Stellar account IDs');
  } else {
    cfg.sourceAccounts.forEach((acc, i) => {
      if (typeof acc !== 'string' || !StrKey.isValidEd25519PublicKey(acc)) {
        errors.push(`sourceAccounts[${i}]: invalid Ed25519 public key`);
      }
    });
  }

  if (!Array.isArray(cfg.participants) || cfg.participants.length === 0) {
    errors.push('participants: must be a non-empty array');
  } else {
    const ids = new Set<string>();
    cfg.participants.forEach((p, i) => {
      if (!p?.id || typeof p.id !== 'string') {
        errors.push(`participants[${i}].id: non-empty string required`);
      } else if (ids.has(p.id)) {
        errors.push(`participants[${i}].id: duplicate participant "${p.id}"`);
      } else {
        ids.add(p.id);
      }
    });
  }

  if (
    typeof cfg.requiredApprovals !== 'number' ||
    !Number.isInteger(cfg.requiredApprovals) ||
    cfg.requiredApprovals < 1
  ) {
    errors.push('requiredApprovals: must be an integer >= 1');
  }

  if (!Array.isArray(cfg.allowedNetworks) || cfg.allowedNetworks.length === 0) {
    errors.push('allowedNetworks: must be a non-empty array');
  }

  if (errors.length > 0) {
    throw new WorkflowConfigError(`Invalid workflow configuration: ${errors.join('; ')}`, errors);
  }

  const approverCount = (cfg.participants ?? []).filter((p) => p.canApprove).length;
  if ((cfg.requiredApprovals as number) > approverCount) {
    throw new WorkflowConfigError(
      `requiredApprovals (${cfg.requiredApprovals}) exceeds eligible approvers (${approverCount}).`,
    );
  }

  return cfg as ApprovalWorkflowConfig;
}
