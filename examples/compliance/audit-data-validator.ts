/**
 * ISSUE-542: Audit data quality and referential integrity validator.
 * Application-level only. Syntactic Stellar validation != on-chain existence.
 */
import { validateStructure } from './structural-validator';
import { validateReferentialIntegrity } from './referential-integrity';
import { validateLifecycleConsistency } from './lifecycle-consistency';
import { validateStellarReferences } from './stellar-reference-validator';
import { detectDuplicatesAndConflicts } from './duplicate-conflict-detector';
import { buildValidationReport } from './validation-report';

import type { AuditDatasetInput, ValidationFinding, ValidationMode } from './audit-validation-types';
import type { ValidationReport } from './validation-report';
export type { ValidationReport };
export type { AuditDatasetInput, ValidationFinding, ValidationSeverity, ValidationMode } from './audit-validation-types';

export interface ValidatorOptions {
  mode?: ValidationMode; // 'strict' | 'warning'
  now?: string;
}

export function validateAuditDataset(dataset: AuditDatasetInput, options: ValidatorOptions = {}): ValidationReport {
  const mode = options.mode ?? 'strict';
  const findings: ValidationFinding[] = [];
  const push = (items: Array<{ recordId: string; ruleId: string; severity: 'error' | 'warning' | 'info'; description: string; relatedRecordIds?: string[]; suggestedRemediation: string }>) => {
    for (const item of items) {
      findings.push({
        id: `f:${item.ruleId}:${item.recordId}:${findings.length + 1}`,
        recordId: item.recordId,
        ruleId: item.ruleId,
        severity: mode === 'warning' && item.severity === 'error' ? 'warning' : item.severity,
        description: item.description,
        relatedRecordIds: item.relatedRecordIds ?? [],
        suggestedRemediation: item.suggestedRemediation,
      });
    }
  };

  push(validateStructure(dataset));
  push(validateReferentialIntegrity(dataset));
  push(validateLifecycleConsistency(dataset));
  push(validateStellarReferences(dataset));
  push(detectDuplicatesAndConflicts(dataset));

  return buildValidationReport(dataset, findings, mode, options.now ?? '1970-01-01T00:00:00.000Z');
}
