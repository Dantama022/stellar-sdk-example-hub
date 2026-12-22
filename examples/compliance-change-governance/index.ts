/**
 * Minimal change approval check (ISSUE-506).
 *
 * Checks whether a proposed configuration change request has met its
 * role-based approval requirements, including separation of duties
 * (requester cannot also be the approver). A small, representative slice
 * of the full change governance engine described in the issue.
 */
export interface ChangeRequest {
  changeId: string;
  requesterId: string;
  requiredApprovalRoles: string[];
}

export interface ApprovalRecord {
  changeId: string;
  approverId: string;
  role: string;
}

export function canExecuteChange(
  request: ChangeRequest,
  approvals: ApprovalRecord[],
): boolean {
  if (request.requiredApprovalRoles.length === 0) {
    return false;
  }
  const validApprovals = approvals.filter(
    (a) => a.changeId === request.changeId && a.approverId !== request.requesterId,
  );
  const approvedRoles = new Set(validApprovals.map((a) => a.role));
  return request.requiredApprovalRoles.every((role) => approvedRoles.has(role));
}
