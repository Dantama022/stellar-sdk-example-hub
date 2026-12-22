/**
 * Stellar Transaction Workflow Compliance Alerting and Incident Escalation Engine (ISSUE-501).
 *
 * Run: npx ts-node examples/transaction-compliance-alerting/index.ts
 */
import { AlertDeduplicator } from './alert-deduplicator';
import { AlertHistoryLog } from './alert-history';
import { AlertRuleRegistry, createDefaultComplianceRules } from './alert-rules';
import { EscalationEngine } from './escalation-engine';
import { EventEvaluationEngine } from './event-evaluator';
import { IncidentManager } from './incident-manager';
import {
  ConsoleNotificationAdapter,
  MockEmailNotificationAdapter,
  MockWebhookNotificationAdapter,
  NotificationDispatcher,
} from './notification-adapter';
import { EscalationPolicy, WorkflowEvent } from './types';

export * from './types';
export * from './alert-model';
export * from './alert-rules';
export * from './severity-classifier';
export * from './alert-deduplicator';
export * from './event-evaluator';
export * from './escalation-engine';
export * from './notification-adapter';
export * from './incident-manager';
export * from './alert-history';

export async function runDemo(): Promise<void> {
  let currentTime = '2026-12-01T10:00:00.000Z';
  const clock = () => currentTime;

  const history = new AlertHistoryLog();
  const registry = new AlertRuleRegistry();
  for (const rule of createDefaultComplianceRules()) {
    registry.registerRule(rule);
  }

  const deduplicator = new AlertDeduplicator();
  const evaluator = new EventEvaluationEngine(registry, deduplicator, history, clock);
  const escalationEngine = new EscalationEngine();
  const incidents = new IncidentManager();

  const escalationPolicy: EscalationPolicy = {
    policyId: 'esc-high-priority',
    name: 'High-Severity Compliance Escalation',
    escalateSeverities: ['high', 'critical'],
    stages: [
      {
        level: 1,
        delayMs: 5 * 60 * 1000,
        targets: ['compliance-oncall@example.org'],
        channels: ['email'],
      },
      {
        level: 2,
        delayMs: 15 * 60 * 1000,
        targets: ['https://hooks.example.org/secops-escalation'],
        channels: ['webhook'],
      },
    ],
  };
  escalationEngine.registerPolicy(escalationPolicy);

  const dispatcher = new NotificationDispatcher();
  dispatcher.registerAdapter(new ConsoleNotificationAdapter(true));
  // Simulate transient email failure on first attempt, succeeding on retry
  dispatcher.registerAdapter(new MockEmailNotificationAdapter(1));
  dispatcher.registerAdapter(new MockWebhookNotificationAdapter(0));

  const mockEvents: WorkflowEvent[] = [
    {
      eventId: 'evt-1',
      workflowId: 'wf-treasury-101',
      workflowType: 'payment',
      environment: 'mainnet',
      policyId: 'treasury-policy',
      policyVersion: '2.0.0',
      eventType: 'integrity.failed',
      timestamp: '2026-12-01T10:00:00.000Z',
      integrityStatus: 'invalid',
      evidenceRefs: ['ev-hash-broken-101'],
      restrictedPayload: { rawSignedXdr: 'AAAA_SENSITIVE_DO_NOT_NOTIFY' },
    },
    // Repeated integrity event for same workflow within suppression window -> deduplicated
    {
      eventId: 'evt-2',
      workflowId: 'wf-treasury-101',
      workflowType: 'payment',
      environment: 'mainnet',
      policyId: 'treasury-policy',
      policyVersion: '2.0.0',
      eventType: 'integrity.failed',
      timestamp: '2026-12-01T10:02:00.000Z',
      integrityStatus: 'invalid',
      evidenceRefs: ['ev-hash-broken-102'],
    },
    // Three submission failures within 10 minutes -> threshold alert
    {
      eventId: 'evt-3',
      workflowId: 'wf-payment-202',
      workflowType: 'payment',
      environment: 'testnet',
      policyId: 'treasury-policy',
      policyVersion: '2.0.0',
      eventType: 'submission.failed',
      timestamp: '2026-12-01T10:01:00.000Z',
      submissionFailed: true,
      evidenceRefs: ['ev-sub-fail-1'],
    },
    {
      eventId: 'evt-4',
      workflowId: 'wf-payment-202',
      workflowType: 'payment',
      environment: 'testnet',
      policyId: 'treasury-policy',
      policyVersion: '2.0.0',
      eventType: 'submission.failed',
      timestamp: '2026-12-01T10:02:00.000Z',
      submissionFailed: true,
      evidenceRefs: ['ev-sub-fail-2'],
    },
    {
      eventId: 'evt-5',
      workflowId: 'wf-payment-202',
      workflowType: 'payment',
      environment: 'testnet',
      policyId: 'treasury-policy',
      policyVersion: '2.0.0',
      eventType: 'submission.failed',
      timestamp: '2026-12-01T10:03:00.000Z',
      submissionFailed: true,
      evidenceRefs: ['ev-sub-fail-3'],
    },
  ];

  console.log('=== Evaluating Workflow Events ===');
  const batch = evaluator.evaluateBatch(mockEvents);
  console.log(
    `Processed=${batch.processedEvents}, CreatedAlerts=${batch.createdAlerts.length}, Deduplicated=${batch.deduplicatedAlerts.length}`,
  );

  // Advance clock by 6 minutes -> triggers stage 1 escalation on unacknowledged high-severity alerts
  currentTime = '2026-12-01T10:06:00.000Z';
  const escalations = escalationEngine.evaluateEscalations(
    deduplicator.getAllAlerts(),
    'esc-high-priority',
    currentTime,
    history,
  );
  console.log(`\n=== Escalations Triggered: ${escalations.length} ===`);

  for (const action of escalations) {
    const alert = deduplicator.getAlert(action.alertId);
    if (!alert) continue;
    for (const channel of action.channels) {
      for (const target of action.targets) {
        const record = await dispatcher.dispatchWithRetry(alert, channel, target, {
          maxRetries: 2,
          history,
          clock,
        });
        console.log(
          `  Notification ${record.notificationId} (${channel} -> ${target}): status=${record.status}, attempts=${record.attempts.length}`,
        );
      }
    }
  }

  // Acknowledge and resolve the first alert
  const integrityAlert = batch.createdAlerts[0];
  if (integrityAlert) {
    currentTime = '2026-12-01T10:08:00.000Z';
    incidents.acknowledgeAlert(
      integrityAlert,
      'responder-bob',
      'Investigating hash mismatch on wf-treasury-101',
      history,
      currentTime,
    );
    currentTime = '2026-12-01T10:20:00.000Z';
    incidents.resolveAlert(
      integrityAlert,
      'responder-bob',
      'Verified corrupted archive restored from checkpoint; no unauthorized ledger impact.',
      ['ev-checkpoint-verify-101'],
      history,
      currentTime,
    );
  }

  console.log('\n=== Complete Auditable Incident History ===');
  for (const entry of history.getAll()) {
    console.log(
      `  #${entry.sequence} [${entry.timestamp}] ${entry.alertId} (${entry.action}) by ${entry.actorId}: ${entry.details}`,
    );
  }
  console.log('\nHistory hash-chain valid?', history.verifyIntegrity().valid);
}

if (require.main === module) {
  void runDemo();
}
