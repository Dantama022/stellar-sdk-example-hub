import { IncidentValidationError, appendTimeline } from './incident-model';
import {
  Incident,
  RemediationVerificationResult,
  VerificationOutcome,
} from './types';

export class RemediationVerifier {
  private verifySeq = 0;

  recordVerification(
    incident: Incident,
    actionId: string,
    outcome: VerificationOutcome,
    observedOutcome: string,
    verifiedBy: string,
    evidenceRefs: string[],
    notes: string,
    now: string,
  ): RemediationVerificationResult {
    const action = incident.remediationPlan?.actions.find((a) => a.actionId === actionId);
    if (!action) {
      throw new IncidentValidationError(
        `Remediation action "${actionId}" not found in incident "${incident.incidentId}"`,
      );
    }
    if (!observedOutcome.trim() || !verifiedBy.trim()) {
      throw new IncidentValidationError('Verification requires observedOutcome and verifiedBy');
    }

    this.verifySeq += 1;
    const result: RemediationVerificationResult = {
      verificationId: `ver-${String(this.verifySeq).padStart(4, '0')}`,
      actionId,
      outcome,
      expectedOutcome: action.intendedOutcome,
      observedOutcome,
      verifiedBy,
      verifiedAt: now,
      evidenceRefs: [...evidenceRefs],
      notes,
    };

    const prevStatus = incident.status;
    incident.status = 'verifying';
    incident.verifications.push(result);

    appendTimeline(
      incident,
      verifiedBy,
      'remediation_verified',
      `Verification ${result.verificationId} for ${actionId}: outcome=${outcome}`,
      now,
      prevStatus,
      'verifying',
    );

    return result;
  }

  /**
   * Returns whether every mandatory remediation action has a latest
   * verification with `outcome === 'successful'`.
   */
  checkMandatoryVerifications(incident: Incident): {
    allPassed: boolean;
    unresolvedMandatoryActionIds: string[];
  } {
    const actions = incident.remediationPlan?.actions ?? [];
    const unresolved: string[] = [];

    for (const action of actions) {
      if (!action.mandatory) continue;
      const verifications = incident.verifications.filter((v) => v.actionId === action.actionId);
      const latest = verifications[verifications.length - 1];
      if (!latest || latest.outcome !== 'successful') {
        unresolved.push(action.actionId);
      }
    }

    return {
      allPassed: unresolved.length === 0,
      unresolvedMandatoryActionIds: unresolved,
    };
  }
}
