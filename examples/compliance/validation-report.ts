import type { AuditDatasetInput, ValidationFinding, ValidationSeverity, ValidationMode } from './audit-validation-types';


export interface ValidationReport {
  generatedAt: string;
  mode: ValidationMode;
  summary: {
    decisions: number;
    events: number;
    evidence: number;
    policies: number;
    reviewers: number;
    approvals: number;
    appeals: number;
  };
  recordsInspected: number;
  rulesExecuted: string[];
  findings: ValidationFinding[];
  findingsBySeverity: Record<ValidationSeverity, number>;
  referentialIntegrityFailures: number;
  lifecycleConsistencyFindings: number;
  stellarIdentifierFindings: number;
  ok: boolean;
}

export function buildValidationReport(
  dataset: AuditDatasetInput,
  findings: ValidationFinding[],
  mode: ValidationMode,
  generatedAt: string,
): ValidationReport {
  const sorted = [...findings].sort((a, b) => a.id.localeCompare(b.id));
  const bySeverity = { error: 0, warning: 0, info: 0 } as Record<ValidationSeverity, number>;
  for (const f of sorted) bySeverity[f.severity]++;

  const rulesExecuted = Array.from(new Set(sorted.map((f) => f.ruleId))).sort();
  // include base rules even when no findings so report is informative
  for (const r of ['STRUCT_REQUIRED_FIELD','REF_DECISION_EVENTS','LIFE_STATE_DISAGREEMENT','STELLAR_TX_HASH_FORMAT','DUP_EVENT_SEMANTIC']) {
    if (!rulesExecuted.includes(r)) rulesExecuted.push(r);
  }
  rulesExecuted.sort();

  const summary = {
    decisions: (dataset.decisions ?? []).length,
    events: (dataset.events ?? []).length,
    evidence: (dataset.evidence ?? []).length,
    policies: (dataset.policies ?? []).length,
    reviewers: (dataset.reviewers ?? []).length,
    approvals: (dataset.approvals ?? []).length,
    appeals: (dataset.appeals ?? []).length,
  };
  const recordsInspected = Object.values(summary).reduce((a, b) => a + b, 0);

  return {
    generatedAt,
    mode,
    summary,
    recordsInspected,
    rulesExecuted,
    findings: sorted,
    findingsBySeverity: bySeverity,
    referentialIntegrityFailures: sorted.filter((f) => f.ruleId.startsWith('REF_')).length,
    lifecycleConsistencyFindings: sorted.filter((f) => f.ruleId.startsWith('LIFE_')).length,
    stellarIdentifierFindings: sorted.filter((f) => f.ruleId.startsWith('STELLAR_')).length,
    ok: bySeverity.error === 0,
  };
}

export function renderValidationReportText(report: ValidationReport): string {
  const lines: string[] = [];
  lines.push('# Audit Data Validation Report');
  lines.push(`Generated: ${report.generatedAt}`);
  lines.push(`Mode: ${report.mode}`);
  lines.push(`OK: ${report.ok}`);
  lines.push(`Records inspected: ${report.recordsInspected}`);
  lines.push(`Errors: ${report.findingsBySeverity.error}, Warnings: ${report.findingsBySeverity.warning}, Info: ${report.findingsBySeverity.info}`);
  lines.push('');
  lines.push('## Findings');
  for (const f of report.findings) {
    lines.push(`- [${f.severity}] ${f.ruleId} ${f.recordId}: ${f.description} Remediation: ${f.suggestedRemediation}`);
  }
  if (report.findings.length === 0) lines.push('- none');
  return lines.join('\n');
}
