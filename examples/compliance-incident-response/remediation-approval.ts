import { IncidentValidationError, appendTimeline } from './incident-model';
import {
  ApprovalRecord,
  ApproverRole,
  Incident,
  RemediationActionPlan,
} from './types';

export class RemediationApprovalManager {
  private approvalSeq = 0;

  private findAction(incident: Incident, actionId: string): RemediationActionPlan {
    const action = incident.remediationPlan?.actions.find((a) => a.actionId === actionId);
    if (!action) {
      throw new IncidentValidationError(
        `Remediation action "${actionId}" not found in incident "${incident.incidentId}"`,
      );
    }
    return action;
  }

  recordDecision(
    incident: Incident,
    actionId: string,
    approverId: string,
    approverRole: ApproverRole,
    decision: 'approved' | 'rejected' | 'withdrawn',
    reason: string,
    now: string,
  ): ApprovalRecord {
    const action = this.findAction(incident, actionId);
    if (!approverId.trim() || !reason.trim()) {
      throw new IncidentValidationError('Approval decision requires approverId and reason');
    }
    if (!action.approvalPolicy.allowedRoles.includes(approverRole)) {
      throw new IncidentValidationError(
        `Role "${approverRole}" is not authorized to approve/decide action "${actionId}" (allowed: ${action.approvalPolicy.allowedRoles.join(', ')})`,
      );
    }

    const nowMs = Date.parse(now);
    const expiresAt = new Date(nowMs + action.approvalPolicy.expiresInMs).toISOString();

    this.approvalSeq += 1;
    const record: ApprovalRecord = {
      approvalId: `appr-${String(this.approvalSeq).padStart(4, '0')}`,
      actionId,
      approverId,
      approverRole,
      decision,
      reason,
      decidedAt: now,
      expiresAt,
    };

    incident.approvals.push(record);
    appendTimeline(
      incident,
      approverId,
      `remediation_approval_${decision}`,
      `Approval ${record.approvalId} (${decision}) by ${approverId} [${approverRole}] for ${actionId}: ${reason}`,
      now,
      incident.status,
      incident.status,
    );
    return record;
  }

  /**
   * Checks whether `actionId` currently has sufficient active (non-expired,
   * non-withdrawn) approvals and no active rejection.
   */
  evaluateApprovalStatus(
    incident: Incident,
    actionId: string,
    now: string,
  ): { authorized: boolean; activeApprovals: number; requiredCount: number; reason: string } {
    const action = this.findAction(incident, actionId);
    const nowMs = Date.parse(now);
    const actionRecords = incident.approvals.filter((a) => a.actionId === actionId);

    // Track latest decision per approverId
    const latestByApprover = new Map<string, ApprovalRecord>();
    for (const r of actionRecords) {
      latestByApprover.set(r.approverId, r);
    }

    let activeApprovals = 0;
    for (const r of latestByApprover.values()) {
      if (r.decision === 'rejected') {
        return {
          authorized: false,
          activeApprovals: 0,
          requiredCount: action.approvalPolicy.requiredCount,
          reason: `Action "${actionId}" was rejected by ${r.approverId}: ${r.reason}`,
        };
      }
      if (r.decision === 'approved') {
        if (Date.parse(r.expiresAt) <= nowMs) {
          continue; // expired
        }
        activeApprovals += 1;
      }
    }

    if (activeApprovals < action.approvalPolicy.requiredCount) {
      return {
        authorized: false,
        activeApprovals,
        requiredCount: action.approvalPolicy.requiredCount,
        reason: `Insufficient active approvals (${activeApprovals}/${action.approvalPolicy.requiredCount}) for action "${actionId}"`,
      };
    }

    return {
      authorized: true,
      activeApprovals,
      requiredCount: action.approvalPolicy.requiredCount,
      reason: `Authorized (${activeApprovals}/${action.approvalPolicy.requiredCount} active approvals)`,
    };
  }
}
