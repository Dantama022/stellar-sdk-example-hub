import { IncidentValidationError, appendTimeline } from './incident-model';
import { Incident, RemediationActionPlan, RemediationPlan } from './types';

export function validateRemediationAction(action: RemediationActionPlan): void {
  if (!action.actionId.trim() || !action.title.trim()) {
    throw new IncidentValidationError('RemediationActionPlan requires actionId and title');
  }
  if (!action.intendedOutcome.trim()) {
    throw new IncidentValidationError(
      `RemediationActionPlan "${action.actionId}" requires intendedOutcome`,
    );
  }
  if (!action.affectedResources.length) {
    throw new IncidentValidationError(
      `RemediationActionPlan "${action.actionId}" requires at least one affectedResource`,
    );
  }
  if (!action.verificationCriteria.trim() || !action.rollbackGuidance.trim()) {
    throw new IncidentValidationError(
      `RemediationActionPlan "${action.actionId}" requires verificationCriteria and rollbackGuidance`,
    );
  }
  if (
    action.approvalPolicy.requiredCount < 1 ||
    !action.approvalPolicy.allowedRoles.length ||
    action.approvalPolicy.expiresInMs <= 0
  ) {
    throw new IncidentValidationError(
      `RemediationActionPlan "${action.actionId}" has invalid approvalPolicy`,
    );
  }
}

export class RemediationPlanner {
  private planSeq = 0;

  createPlan(
    incident: Incident,
    actions: RemediationActionPlan[],
    createdBy: string,
    now: string,
  ): RemediationPlan {
    if (!actions.length) {
      throw new IncidentValidationError('RemediationPlan requires at least one action');
    }
    const seenIds = new Set<string>();
    for (const a of actions) {
      validateRemediationAction(a);
      if (seenIds.has(a.actionId)) {
        throw new IncidentValidationError(`Duplicate actionId "${a.actionId}" in plan`);
      }
      seenIds.add(a.actionId);
    }

    this.planSeq += 1;
    const plan: RemediationPlan = {
      planId: `plan-${String(this.planSeq).padStart(4, '0')}`,
      incidentId: incident.incidentId,
      createdBy,
      createdAt: now,
      actions: actions.map((a) => ({ ...a })),
    };

    const prevStatus = incident.status;
    incident.remediationPlan = plan;
    incident.status = 'remediation_planned';

    appendTimeline(
      incident,
      createdBy,
      'remediation_planned',
      `Created remediation plan ${plan.planId} with ${actions.length} action(s)`,
      now,
      prevStatus,
      'remediation_planned',
    );
    return plan;
  }
}
