import {
  WorkflowAssignment,
  WorkflowAssignmentRequest,
  WorkflowAssignmentResult,
} from './types';
import { TransactionPolicy } from '../transaction-policy-engine/types';

export function deterministicWorkflowHash(
  workflowId: string,
  seed: number,
): number {
  let hash = 0;
  for (let i = 0; i < workflowId.length; i++) {
    const char = workflowId.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash = hash | 0; // Convert to 32-bit integer
  }
  // Combine with seed to get a deterministic base
  hash = (hash ^ seed) >>> 0;
  return hash;
}

export function assignWorkflowsToBuckets(
  request: WorkflowAssignmentRequest,
): WorkflowAssignmentResult {
  const { policyId, baselineVersion, targetVersion, allocationPercentage, workflowIds, excludedWorkflowIds } = request;

  const excludedSet = new Set(excludedWorkflowIds ?? []);
  const allWorkflowIds = workflowIds.filter((id) => !excludedSet.has(id));

  const assignments: WorkflowAssignment[] = [];
  const canaryWorkflowIds: string[] = [];
  const baselineWorkflowIds: string[] = [];

  // Calculate how many workflows go to canary
  const canaryCount = Math.floor(allWorkflowIds.length * allocationPercentage / 100);
  const baselineCount = allWorkflowIds.length - canaryCount;

  // Process each workflow deterministically
  for (let i = 0; i < allWorkflowIds.length; i++) {
    const workflowId = allWorkflowIds[i];
    const hash = deterministicWorkflowHash(workflowId, i);
    // Use top bits to determine bucket
    const bucket = hash % 100;

    let assignedTo: 'baseline' | 'canary';
    if (bucket < allocationPercentage) {
      assignedTo = 'canary';
      canaryWorkflowIds.push(workflowId);
    } else {
      assignedTo = 'baseline';
      baselineWorkflowIds.push(workflowId);
    }

    assignments.push({
      workflowId,
      policyId,
      policyVersion: assignedTo === 'canary' ? targetVersion : baselineVersion,
      assignedTo,
      bucket,
      allocationPercentage,
      excluded: excludedSet.has(workflowId),
      reason: assignedTo === 'canary'
        ? `Workflow assigned to canary allocation (bucket ${bucket} < ${allocationPercentage}%)`
        : `Workflow assigned to baseline (bucket ${bucket} >= ${allocationPercentage}%)`,
    });
  }

  return {
    policyId,
    baselineVersion,
    targetVersion,
    allocationPercentage,
    assignments,
    canaryWorkflowIds,
    baselineWorkflowIds,
    excludedWorkflowIds: excludedWorkflowIds ?? [],
  };
}

export function assignWorkflowsDeterministic(
  request: WorkflowAssignmentRequest,
): WorkflowAssignmentResult {
  // Same as assignWorkflowsToBuckets but with stable hash across evaluations
  return assignWorkflowsToBuckets(request);
}

export function canaryAllocationPercentage(
  totalWorkflows: number,
  allocationPercentage: number,
  canaryCount?: number,
): { baselineCount: number; canaryCount: number } {
  const calculatedCanaryCount = allocationPercentage > 0
    ? Math.floor(totalWorkflows * allocationPercentage / 100)
    : 0;
  const calculatedBaselineCount = totalWorkflows - calculatedCanaryCount;
  return {
    baselineCount: calculatedBaselineCount,
    canaryCount: canaryCount ?? calculatedCanaryCount,
  };
}
