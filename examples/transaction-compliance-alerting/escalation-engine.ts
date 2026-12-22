import { AlertHistoryLog } from './alert-history';
import { AlertValidationError, validateEscalationPolicy } from './alert-model';
import {
  Alert,
  EscalationAction,
  EscalationPolicy,
  NotificationChannel,
} from './types';

/**
 * Application-level escalation engine supporting multi-stage delayed
 * escalations, manual escalations, pause/cancel controls, and duplicate
 * escalation prevention.
 */
export class EscalationEngine {
  private readonly policies = new Map<string, EscalationPolicy>();

  registerPolicy(policy: EscalationPolicy): void {
    validateEscalationPolicy(policy);
    this.policies.set(policy.policyId, {
      ...policy,
      stages: policy.stages.map((s) => ({ ...s })),
    });
  }

  /**
   * Evaluates unacknowledged, active alerts against the given policy using a
   * controlled `now` timestamp. Never re-escalates an already-reached stage.
   */
  evaluateEscalations(
    alerts: Alert[],
    policyId: string,
    now: string,
    history: AlertHistoryLog,
  ): EscalationAction[] {
    const policy = this.policies.get(policyId);
    if (!policy) {
      throw new AlertValidationError(`Unknown EscalationPolicy "${policyId}"`);
    }
    const nowMs = Date.parse(now);
    if (!Number.isFinite(nowMs)) {
      throw new AlertValidationError(`Invalid clock timestamp "${now}"`);
    }

    const actions: EscalationAction[] = [];

    for (const alert of alerts) {
      if (
        alert.status === 'acknowledged' ||
        alert.status === 'resolved' ||
        alert.status === 'suppressed' ||
        alert.escalationPaused ||
        alert.escalationCancelled
      ) {
        continue;
      }
      if (!policy.escalateSeverities.includes(alert.severity)) {
        continue;
      }

      const elapsedMs = nowMs - Date.parse(alert.createdAt);
      // Find the next unreached stage whose delay has elapsed
      const nextStage = policy.stages.find(
        (stage) => stage.level > alert.escalationLevel && elapsedMs >= stage.delayMs,
      );
      if (!nextStage) {
        continue;
      }

      const prevStatus = alert.status;
      alert.escalationLevel = nextStage.level;
      alert.status = 'escalated';
      alert.updatedAt = now;
      const reason = `Unacknowledged ${alert.severity} alert exceeded stage ${nextStage.level} delay (${nextStage.delayMs}ms)`;

      alert.escalationHistory.push({
        level: nextStage.level,
        escalatedAt: now,
        targets: [...nextStage.targets],
        channels: [...nextStage.channels],
        reason,
        manual: false,
      });

      history.append({
        alertId: alert.alertId,
        timestamp: now,
        actorId: 'system:escalation-engine',
        action: 'escalated',
        fromStatus: prevStatus,
        toStatus: 'escalated',
        details: `Escalated to level ${nextStage.level} -> [${nextStage.targets.join(', ')}]`,
      });

      actions.push({
        alertId: alert.alertId,
        level: nextStage.level,
        targets: [...nextStage.targets],
        channels: [...nextStage.channels],
        reason,
        escalatedAt: now,
      });
    }

    return actions;
  }

  manualEscalate(
    alert: Alert,
    targetLevel: number,
    targets: string[],
    channels: NotificationChannel[],
    actorId: string,
    reason: string,
    history: AlertHistoryLog,
    now: string,
  ): EscalationAction {
    if (alert.status === 'resolved') {
      throw new AlertValidationError(`Cannot escalate resolved alert "${alert.alertId}"`);
    }
    if (targetLevel <= alert.escalationLevel) {
      throw new AlertValidationError(
        `Manual escalation targetLevel (${targetLevel}) must exceed current level (${alert.escalationLevel})`,
      );
    }
    if (!actorId.trim() || !reason.trim()) {
      throw new AlertValidationError('Manual escalation requires actorId and reason');
    }

    const prevStatus = alert.status;
    alert.escalationLevel = targetLevel;
    alert.status = 'escalated';
    alert.updatedAt = now;
    alert.escalationHistory.push({
      level: targetLevel,
      escalatedAt: now,
      targets: [...targets],
      channels: [...channels],
      reason,
      manual: true,
    });

    history.append({
      alertId: alert.alertId,
      timestamp: now,
      actorId,
      action: 'escalated',
      fromStatus: prevStatus,
      toStatus: 'escalated',
      details: `Manual escalation to level ${targetLevel}: ${reason}`,
    });

    return {
      alertId: alert.alertId,
      level: targetLevel,
      targets: [...targets],
      channels: [...channels],
      reason,
      escalatedAt: now,
    };
  }

  pauseEscalation(
    alert: Alert,
    actorId: string,
    reason: string,
    history: AlertHistoryLog,
    now: string,
  ): Alert {
    alert.escalationPaused = true;
    alert.updatedAt = now;
    history.append({
      alertId: alert.alertId,
      timestamp: now,
      actorId,
      action: 'escalation_paused',
      fromStatus: alert.status,
      toStatus: alert.status,
      details: `Escalation paused: ${reason}`,
    });
    return alert;
  }

  cancelEscalation(
    alert: Alert,
    actorId: string,
    reason: string,
    history: AlertHistoryLog,
    now: string,
  ): Alert {
    alert.escalationCancelled = true;
    alert.updatedAt = now;
    history.append({
      alertId: alert.alertId,
      timestamp: now,
      actorId,
      action: 'escalation_cancelled',
      fromStatus: alert.status,
      toStatus: alert.status,
      details: `Escalation cancelled: ${reason}`,
    });
    return alert;
  }
}
