import { BreachRecord } from './types';

export interface BreachReport {
  workflowId: string;
  workflowType: string;
  policyId: string;
  policyVersion: number;
  stage: string;
  expectedMs: number;
  actualMs: number;
  overByMs: number;
  severity: string;
  detectedAt: string;
  completionStatus: string;
  errorClass?: string;
}

/** Report fields only; no transaction XDR, keys or payloads are ever part of a breach. */
export function buildBreachReport(b: BreachRecord): BreachReport {
  return {
    workflowId: b.workflowId,
    workflowType: b.workflowType,
    policyId: b.policyId,
    policyVersion: b.policyVersion,
    stage: b.stage,
    expectedMs: b.expectedMs,
    actualMs: b.actualMs,
    overByMs: b.actualMs - b.expectedMs,
    severity: b.severity,
    detectedAt: new Date(b.detectedAt).toISOString(),
    completionStatus: b.completionStatus,
    ...(b.errorClass ? { errorClass: b.errorClass } : {}),
  };
}

export function formatBreachReport(r: BreachReport): string {
  return (
    `[${r.severity.toUpperCase()}] ${r.workflowType}/${r.workflowId} stage=${r.stage} policy=${r.policyId}@v${r.policyVersion}: ` +
    `${r.actualMs}ms vs ${r.expectedMs}ms allowed (+${r.overByMs}ms), ${r.completionStatus}${r.errorClass ? `, error=${r.errorClass}` : ''}`
  );
}
