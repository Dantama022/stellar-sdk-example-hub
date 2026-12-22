import {
  AlertDeduplicator,
  AlertHistoryLog,
  AlertRule,
  AlertRuleRegistry,
  AlertValidationError,
  ConsoleNotificationAdapter,
  EscalationEngine,
  EscalationPolicy,
  EventEvaluationEngine,
  IncidentManager,
  MockEmailNotificationAdapter,
  MockWebhookNotificationAdapter,
  NotificationDispatcher,
  WorkflowEvent,
  buildSafeNotificationPayload,
  classifySeverity,
  computeAlertFingerprint,
  createDefaultComplianceRules,
  overrideAlertSeverity,
} from '../examples/transaction-compliance-alerting';

function makeEvent(overrides: Partial<WorkflowEvent> = {}): WorkflowEvent {
  return {
    eventId: 'evt-1',
    workflowId: 'wf-1',
    workflowType: 'payment',
    environment: 'testnet',
    policyId: 'treasury-policy',
    policyVersion: '1.0.0',
    eventType: 'integrity.failed',
    timestamp: '2026-12-01T10:00:00.000Z',
    evidenceRefs: ['ev-1'],
    ...overrides,
  };
}

describe('alert rule validation', () => {
  test('rejects invalid or contradictory rule configurations', () => {
    const registry = new AlertRuleRegistry();
    expect(() =>
      registry.registerRule({
        ruleId: 'bad-threshold',
        name: 'Bad Threshold',
        description: 'Missing evaluationWindowMs',
        category: 'repeated_workflow_failure',
        kind: 'threshold',
        enabled: true,
        defaultSeverity: 'high',
        condition: { requireSubmissionFailure: true },
        thresholdCount: 1,
        suppressionWindowMs: 1000,
      }),
    ).toThrow(AlertValidationError);

    expect(() =>
      registry.registerRule({
        ruleId: 'no-cond',
        name: 'No Condition',
        description: 'Empty condition',
        category: 'evidence_integrity_failure',
        kind: 'event_match',
        enabled: true,
        defaultSeverity: 'high',
        condition: {},
        suppressionWindowMs: 1000,
      }),
    ).toThrow(AlertValidationError);
  });
});

describe('event evaluation, threshold detection, and severity classification', () => {
  test('detects integrity failures, threshold failures, and classifies routine rejections safely', () => {
    const now = '2026-12-01T10:05:00.000Z';
    const history = new AlertHistoryLog();
    const registry = new AlertRuleRegistry();
    for (const r of createDefaultComplianceRules()) registry.registerRule(r);

    const deduplicator = new AlertDeduplicator();
    const engine = new EventEvaluationEngine(registry, deduplicator, history, () => now);

    // 1. Integrity failure -> high severity
    const integrityRes = engine.evaluateEvent(
      makeEvent({ eventId: 'evt-int', integrityStatus: 'invalid', evidenceRefs: ['ev-int'] }),
    );
    expect(integrityRes.createdAlerts).toHaveLength(1);
    expect(integrityRes.createdAlerts[0].severity).toBe('high');

    // 2. Routine policy rejection -> low severity (not a security incident)
    const rejectionRes = engine.evaluateEvent(
      makeEvent({
        eventId: 'evt-rej',
        workflowId: 'wf-rej',
        eventType: 'policy.rejected',
        evaluationOutcome: 'rejected',
      }),
    );
    expect(rejectionRes.createdAlerts).toHaveLength(1);
    expect(rejectionRes.createdAlerts[0].severity).toBe('low');

    // 3. Threshold rule: 3 submission failures within 10 minutes
    const sub1 = engine.evaluateEvent(
      makeEvent({
        eventId: 'evt-s1',
        workflowId: 'wf-sub',
        eventType: 'submission.failed',
        submissionFailed: true,
        timestamp: '2026-12-01T10:00:00.000Z',
        evidenceRefs: ['ev-s1'],
      }),
    );
    const sub2 = engine.evaluateEvent(
      makeEvent({
        eventId: 'evt-s2',
        workflowId: 'wf-sub',
        eventType: 'submission.failed',
        submissionFailed: true,
        timestamp: '2026-12-01T10:01:00.000Z',
        evidenceRefs: ['ev-s2'],
      }),
    );
    expect(sub1.createdAlerts).toHaveLength(0);
    expect(sub2.createdAlerts).toHaveLength(0);

    const sub3 = engine.evaluateEvent(
      makeEvent({
        eventId: 'evt-s3',
        workflowId: 'wf-sub',
        eventType: 'submission.failed',
        submissionFailed: true,
        timestamp: '2026-12-01T10:02:00.000Z',
        evidenceRefs: ['ev-s3'],
      }),
    );
    expect(sub3.createdAlerts).toHaveLength(1);
    expect(sub3.createdAlerts[0].occurrenceCount).toBe(3);
    expect(sub3.createdAlerts[0].evidenceRefs).toEqual(['ev-s1', 'ev-s2', 'ev-s3']);
  });

  test('supports audited severity overrides', () => {
    const history = new AlertHistoryLog();
    const rule = createDefaultComplianceRules()[3]; // policy rejection (low)
    const event = makeEvent({ evaluationOutcome: 'rejected' });
    const cls = classifySeverity(rule, event);
    expect(cls.severity).toBe('low');

    const registry = new AlertRuleRegistry();
    registry.registerRule(rule);
    const dedup = new AlertDeduplicator();
    const engine = new EventEvaluationEngine(registry, dedup, history, () => '2026-12-01T10:00:00.000Z');
    const alert = engine.evaluateEvent(event).createdAlerts[0];

    overrideAlertSeverity(
      alert,
      'high',
      'secops-lead',
      'Correlated with anomalous destination',
      history,
      '2026-12-01T10:05:00.000Z',
    );
    expect(alert.severity).toBe('high');
    expect(alert.severityClassification.overridden).toBe(true);
    expect(history.getForAlert(alert.alertId).some((h) => h.action === 'severity_overridden')).toBe(
      true,
    );
  });
});

describe('fingerprinting, deduplication, suppression, and out-of-order events', () => {
  test('generates stable fingerprints, suppresses duplicates, and handles out-of-order & duplicate eventIds', () => {
    const rule: AlertRule = createDefaultComplianceRules()[0];
    const e1 = makeEvent({ eventId: 'e1', timestamp: '2026-12-01T10:05:00.000Z', integrityStatus: 'invalid', evidenceRefs: ['ev-1'] });
    const e2 = makeEvent({ eventId: 'e2', timestamp: '2026-12-01T10:02:00.000Z', integrityStatus: 'invalid', evidenceRefs: ['ev-2'] });

    expect(computeAlertFingerprint(rule, e1)).toBe(computeAlertFingerprint(rule, e2));

    const history = new AlertHistoryLog();
    const registry = new AlertRuleRegistry();
    registry.registerRule(rule);
    const dedup = new AlertDeduplicator();
    const engine = new EventEvaluationEngine(registry, dedup, history, () => '2026-12-01T10:06:00.000Z');

    const first = engine.evaluateEvent(e1);
    expect(first.createdAlerts).toHaveLength(1);

    // Duplicate eventId is ignored idempotently
    const dupEventId = engine.evaluateEvent(e1);
    expect(dupEventId.ignoredDuplicate).toBe(true);

    // Out-of-order earlier event within suppression window merges without creating a second alert
    const second = engine.evaluateEvent(e2);
    expect(second.createdAlerts).toHaveLength(0);
    expect(second.deduplicatedAlerts).toHaveLength(1);
    expect(second.deduplicatedAlerts[0].occurrenceCount).toBe(2);
    expect(second.deduplicatedAlerts[0].firstSeenAt).toBe('2026-12-01T10:02:00.000Z');
    expect(second.deduplicatedAlerts[0].lastSeenAt).toBe('2026-12-01T10:05:00.000Z');

    // Operator suppression preserves underlying triggeringEventIds and evidenceRefs
    const alert = second.deduplicatedAlerts[0];
    dedup.suppressAlert(
      alert.alertId,
      'operator-1',
      '2026-12-01T12:00:00.000Z',
      'Known maintenance window',
      history,
      '2026-12-01T10:07:00.000Z',
    );
    expect(alert.status).toBe('suppressed');
    expect(alert.triggeringEventIds).toEqual(['e1', 'e2']);
    expect(alert.evidenceRefs).toEqual(['ev-1', 'ev-2']);
  });
});

describe('escalation engine with controlled clocks', () => {
  test('escalates unacknowledged high-severity alerts by stage delay without duplicate stage notifications', () => {
    const history = new AlertHistoryLog();
    const registry = new AlertRuleRegistry();
    registry.registerRule(createDefaultComplianceRules()[0]);
    const dedup = new AlertDeduplicator();
    const engine = new EventEvaluationEngine(
      registry,
      dedup,
      history,
      () => '2026-12-01T10:00:00.000Z',
    );

    const alert = engine.evaluateEvent(makeEvent({ integrityStatus: 'invalid' })).createdAlerts[0];

    const escEngine = new EscalationEngine();
    const policy: EscalationPolicy = {
      policyId: 'esc-1',
      name: 'Two-Stage Escalation',
      escalateSeverities: ['high', 'critical'],
      stages: [
        { level: 1, delayMs: 5 * 60 * 1000, targets: ['oncall@example.org'], channels: ['email'] },
        { level: 2, delayMs: 15 * 60 * 1000, targets: ['secops@example.org'], channels: ['webhook'] },
      ],
    };
    escEngine.registerPolicy(policy);

    // At +2 minutes: no escalation
    expect(
      escEngine.evaluateEscalations([alert], 'esc-1', '2026-12-01T10:02:00.000Z', history),
    ).toHaveLength(0);

    // At +6 minutes: stage 1 triggers once
    const s1 = escEngine.evaluateEscalations([alert], 'esc-1', '2026-12-01T10:06:00.000Z', history);
    expect(s1).toHaveLength(1);
    expect(s1[0].level).toBe(1);

    // Re-evaluating at +7 minutes does not re-trigger stage 1
    expect(
      escEngine.evaluateEscalations([alert], 'esc-1', '2026-12-01T10:07:00.000Z', history),
    ).toHaveLength(0);

    // Pausing prevents stage 2 even at +20 minutes
    escEngine.pauseEscalation(alert, 'responder-1', 'Investigating', history, '2026-12-01T10:08:00.000Z');
    expect(
      escEngine.evaluateEscalations([alert], 'esc-1', '2026-12-01T10:20:00.000Z', history),
    ).toHaveLength(0);
  });
});

describe('notification adapters, retries, and payload safety', () => {
  test('retries transient failures up to maxRetries and excludes restricted evidence fields', async () => {
    const history = new AlertHistoryLog();
    const registry = new AlertRuleRegistry();
    registry.registerRule(createDefaultComplianceRules()[0]);
    const dedup = new AlertDeduplicator();
    const engine = new EventEvaluationEngine(
      registry,
      dedup,
      history,
      () => '2026-12-01T10:00:00.000Z',
    );

    const alert = engine.evaluateEvent(
      makeEvent({
        integrityStatus: 'invalid',
        restrictedPayload: { secretSeed: 'SAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' },
      }),
    ).createdAlerts[0];

    const safePayload = buildSafeNotificationPayload(alert, 'notif-check', '2026-12-01T10:00:00.000Z');
    const serialized = JSON.stringify(safePayload);
    expect(serialized).not.toContain('SAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
    expect(serialized).not.toContain('restrictedPayload');

    const dispatcher = new NotificationDispatcher();
    dispatcher.registerAdapter(new ConsoleNotificationAdapter(false));
    dispatcher.registerAdapter(new MockEmailNotificationAdapter(2)); // fails first 2, succeeds on 3rd
    dispatcher.registerAdapter(new MockWebhookNotificationAdapter(5)); // always fails within 2 retries

    const emailRec = await dispatcher.dispatchWithRetry(alert, 'email', 'oncall@example.org', {
      maxRetries: 2,
      history,
      clock: () => '2026-12-01T10:01:00.000Z',
    });
    expect(emailRec.status).toBe('delivered');
    expect(emailRec.attempts).toHaveLength(3);

    const webhookRec = await dispatcher.dispatchWithRetry(
      alert,
      'webhook',
      'https://hooks.example.org/fail',
      { maxRetries: 1, history, clock: () => '2026-12-01T10:02:00.000Z' },
    );
    expect(webhookRec.status).toBe('exhausted');
    expect(webhookRec.attempts).toHaveLength(2);
  });
});

describe('incident lifecycle and alert history integrity', () => {
  test('supports acknowledge, assign, resolve, reopen, and verifiable hash-chained history', () => {
    const history = new AlertHistoryLog();
    const registry = new AlertRuleRegistry();
    registry.registerRule(createDefaultComplianceRules()[0]);
    const dedup = new AlertDeduplicator();
    const engine = new EventEvaluationEngine(
      registry,
      dedup,
      history,
      () => '2026-12-01T10:00:00.000Z',
    );
    const alert = engine.evaluateEvent(makeEvent({ integrityStatus: 'invalid' })).createdAlerts[0];

    const mgr = new IncidentManager();
    mgr.acknowledgeAlert(alert, 'alice', 'Triaging', history, '2026-12-01T10:05:00.000Z');
    mgr.assignAlert(alert, 'bob', 'alice', 'Handing off to specialist', history, '2026-12-01T10:06:00.000Z');
    expect(alert.assignedResponder).toBe('bob');

    expect(() =>
      mgr.resolveAlert(alert, 'bob', '   ', [], history, '2026-12-01T10:10:00.000Z'),
    ).toThrow(AlertValidationError);

    mgr.resolveAlert(
      alert,
      'bob',
      'Re-verified from external checkpoint',
      ['ev-checkpoint-1'],
      history,
      '2026-12-01T10:10:00.000Z',
    );
    expect(alert.status).toBe('resolved');

    mgr.reopenAlert(alert, 'alice', 'Follow-up mismatch detected', history, '2026-12-01T10:15:00.000Z');
    expect(alert.status).toBe('reopened');

    expect(history.verifyIntegrity().valid).toBe(true);
    expect(history.getForAlert(alert.alertId).map((e) => e.action)).toEqual([
      'created',
      'acknowledged',
      'assigned',
      'resolved',
      'reopened',
    ]);
  });
});
