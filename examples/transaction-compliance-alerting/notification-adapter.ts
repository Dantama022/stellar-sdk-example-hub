import { AlertHistoryLog } from './alert-history';
import { AlertValidationError, sanitizeNotificationText } from './alert-model';
import {
  Alert,
  Clock,
  NotificationAttempt,
  NotificationChannel,
  NotificationPayload,
  NotificationRecord,
} from './types';

export interface NotificationSendResult {
  success: boolean;
  error?: string;
}

export interface NotificationAdapter {
  readonly channel: NotificationChannel;
  send(payload: NotificationPayload, target: string): Promise<NotificationSendResult>;
}

/**
 * Builds a minimal, provider-independent notification payload that excludes
 * restricted evidence fields, secret keys, and raw transaction payloads.
 */
export function buildSafeNotificationPayload(
  alert: Alert,
  notificationId: string,
  createdAt: string,
): NotificationPayload {
  return {
    notificationId,
    alertId: alert.alertId,
    ruleId: alert.ruleId,
    category: alert.category,
    severity: alert.severity,
    title: sanitizeNotificationText(alert.title),
    summary: sanitizeNotificationText(
      `[${alert.severity.toUpperCase()}] ${alert.category} on workflow "${alert.workflowId}" (${alert.environment}), occurrences=${alert.occurrenceCount}.`,
    ),
    environment: alert.environment,
    workflowId: alert.workflowId,
    evidenceRefs: [...alert.evidenceRefs],
    authorizedRetrievalHint: `Retrieve full evidence via authorized compliance store for alert ${alert.alertId}.`,
    createdAt,
    sourceNote: 'application_compliance_alert',
  };
}

export class ConsoleNotificationAdapter implements NotificationAdapter {
  readonly channel: NotificationChannel = 'console';
  readonly deliveredPayloads: Array<{ target: string; payload: NotificationPayload }> = [];

  constructor(private readonly logToStdout: boolean = false) {}

  async send(payload: NotificationPayload, target: string): Promise<NotificationSendResult> {
    this.deliveredPayloads.push({ target, payload });
    if (this.logToStdout) {
      console.log(
        `[CONSOLE NOTIFY -> ${target}] ${payload.title} | ${payload.summary} | refs=${payload.evidenceRefs.join(',')}`,
      );
    }
    return { success: true };
  }
}

export class MockEmailNotificationAdapter implements NotificationAdapter {
  readonly channel: NotificationChannel = 'email';
  readonly sentEmails: Array<{ to: string; payload: NotificationPayload }> = [];
  private attemptCounter = 0;

  constructor(private readonly failFirstNAttempts: number = 0) {}

  async send(payload: NotificationPayload, target: string): Promise<NotificationSendResult> {
    this.attemptCounter += 1;
    if (this.attemptCounter <= this.failFirstNAttempts) {
      return {
        success: false,
        error: `SMTP temporary failure (attempt ${this.attemptCounter})`,
      };
    }
    this.sentEmails.push({ to: target, payload });
    return { success: true };
  }
}

export class MockWebhookNotificationAdapter implements NotificationAdapter {
  readonly channel: NotificationChannel = 'webhook';
  readonly postedWebhooks: Array<{ url: string; payload: NotificationPayload }> = [];
  private attemptCounter = 0;

  constructor(private readonly failFirstNAttempts: number = 0) {}

  async send(payload: NotificationPayload, target: string): Promise<NotificationSendResult> {
    this.attemptCounter += 1;
    if (this.attemptCounter <= this.failFirstNAttempts) {
      return {
        success: false,
        error: `HTTP 503 Service Unavailable from ${target} (attempt ${this.attemptCounter})`,
      };
    }
    this.postedWebhooks.push({ url: target, payload });
    return { success: true };
  }
}

/**
 * Dispatches notifications through registered adapters with bounded retries
 * and full delivery attempt tracking.
 */
export class NotificationDispatcher {
  private readonly adapters = new Map<NotificationChannel, NotificationAdapter>();
  private readonly records: NotificationRecord[] = [];
  private sequence = 0;

  registerAdapter(adapter: NotificationAdapter): void {
    this.adapters.set(adapter.channel, adapter);
  }

  async dispatchWithRetry(
    alert: Alert,
    channel: NotificationChannel,
    target: string,
    options: {
      maxRetries?: number;
      history?: AlertHistoryLog;
      clock?: Clock;
    } = {},
  ): Promise<NotificationRecord> {
    const adapter = this.adapters.get(channel);
    if (!adapter) {
      throw new AlertValidationError(`No NotificationAdapter registered for channel "${channel}"`);
    }
    const maxRetries = options.maxRetries ?? 2;
    if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 10) {
      throw new AlertValidationError('maxRetries must be an integer between 0 and 10');
    }

    const clock: Clock = options.clock ?? (() => new Date().toISOString());
    this.sequence += 1;
    const notificationId = `notif-${String(this.sequence).padStart(4, '0')}`;
    const createdAt = clock();
    const payload = buildSafeNotificationPayload(alert, notificationId, createdAt);

    const attempts: NotificationAttempt[] = [];
    let delivered = false;
    const maxAttempts = maxRetries + 1;

    for (let attemptNum = 1; attemptNum <= maxAttempts; attemptNum += 1) {
      const attemptTime = clock();
      let result: NotificationSendResult;
      try {
        result = await adapter.send(payload, target);
      } catch (err) {
        result = {
          success: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }

      attempts.push({
        attemptNumber: attemptNum,
        channel,
        target,
        timestamp: attemptTime,
        success: result.success,
        error: result.error,
      });

      options.history?.append({
        alertId: alert.alertId,
        timestamp: attemptTime,
        actorId: `system:notifier:${channel}`,
        action: 'notification_attempted',
        fromStatus: alert.status,
        toStatus: alert.status,
        details: result.success
          ? `Notification ${notificationId} delivered to ${target} on attempt ${attemptNum}`
          : `Notification ${notificationId} failed to ${target} on attempt ${attemptNum}: ${result.error ?? 'unknown error'}`,
      });

      if (result.success) {
        delivered = true;
        break;
      }
    }

    const record: NotificationRecord = {
      notificationId,
      alertId: alert.alertId,
      channel,
      target,
      status: delivered ? 'delivered' : 'exhausted',
      attempts,
      maxRetries,
      lastAttemptAt: attempts[attempts.length - 1].timestamp,
      payload,
    };
    this.records.push(record);
    return record;
  }

  getRecordsForAlert(alertId: string): NotificationRecord[] {
    return this.records.filter((r) => r.alertId === alertId);
  }

  getAllRecords(): NotificationRecord[] {
    return [...this.records];
  }
}
