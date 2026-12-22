import {
  ControlledRemediationCoordinator,
  InMemoryEvidenceStore,
  IncidentCreator,
  IncidentLifecycleManager,
  IncidentValidationError,
  InvestigationManager,
  MockRemediationExecutor,
  RemediationActionPlan,
  RemediationApprovalManager,
  RemediationPlanner,
  RemediationVerifier,
  SourceAlertSummary,
  changeIncidentPriority,
  correlateIncidentEvidence,
  formatIncidentReportAsTerminal,
  generateIncidentReport,
  sanitizeParameters,
} from '../examples/compliance-incident-response';

function makeAlert(overrides: Partial<SourceAlertSummary> = {}): SourceAlertSummary {
  return {
    alertId: 'alert-1',
    fingerprint: 'fp-1',
    category: 'evidence_integrity_failure',
    severity: 'high',
    workflowId: 'wf-1',
    policyId: 'treasury-policy',
    environment: 'mainnet',
    evidenceRefs: ['ev-1'],
    createdAt: '2026-12-01T10:00:00.000Z',
    summary: 'Integrity failure on wf-1',
    ...overrides,
  };
}

function makeAction(overrides: Partial<RemediationActionPlan> = {}): RemediationActionPlan {
  return {
    actionId: 'act-1',
    type: 'suspend_workflow',
    title: 'Suspend workflow wf-1',
    intendedOutcome: 'Workflow wf-1 suspended',
    affectedResources: ['workflow:wf-1', 'queue:wf-1'],
    prerequisites: ['Investigation complete'],
    requiredRoles: ['compliance_lead'],
    approvalPolicy: {
      requiredCount: 1,
      allowedRoles: ['compliance_lead', 'security_officer'],
      expiresInMs: 60 * 60 * 1000,
    },
    expectedRisks: 'Delayed settlement',
    verificationCriteria: 'Status is suspended',
    rollbackGuidance: 'Resume after verification',
    highImpact: true,
    mandatory: true,
    parameters: { workflowId: 'wf-1' },
    ...overrides,
  };
}

describe('incident creation, duplicate prevention, and classification', () => {
  test('creates incidents from alerts, links related alerts without duplication, and classifies severity/priority', () => {
    const creator = new IncidentCreator();
    const res1 = creator.createOrLinkFromAlerts([makeAlert()], {
      assignedTeam: 'secops',
      owner: 'alice',
      actorId: 'system',
      now: '2026-12-01T10:01:00.000Z',
    });
    expect(res1.createdNew).toBe(true);
    expect(res1.incident.category).toBe('evidence_integrity_failure');
    expect(res1.incident.priority).toBe('P2');

    // Second alert with same fingerprint links to existing open incident
    const res2 = creator.createOrLinkFromAlerts(
      [makeAlert({ alertId: 'alert-2', evidenceRefs: ['ev-2'] })],
      {
        assignedTeam: 'secops',
        owner: 'alice',
        actorId: 'system',
        now: '2026-12-01T10:02:00.000Z',
      },
    );
    expect(res2.createdNew).toBe(false);
    expect(res2.incident.incidentId).toBe(res1.incident.incidentId);
    expect(res2.incident.sourceAlertIds).toEqual(['alert-1', 'alert-2']);

    changeIncidentPriority(
      res1.incident,
      'P1',
      'lead-1',
      'compliance_lead',
      'Mainnet treasury impact',
      '2026-12-01T10:03:00.000Z',
    );
    expect(res1.incident.priority).toBe('P1');
  });
});

describe('investigation workflow and evidence correlation', () => {
  test('supports task assignment/reassignment and correlates evidence with provenance and missing/inaccessible detection', () => {
    const creator = new IncidentCreator();
    const { incident } = creator.createOrLinkFromAlerts(
      [makeAlert({ evidenceRefs: ['ev-ok', 'ev-missing', 'ev-restricted'] })],
      {
        assignedTeam: 'secops',
        owner: 'alice',
        actorId: 'system',
        now: '2026-12-01T10:00:00.000Z',
      },
    );

    const inv = new InvestigationManager();
    const task = inv.createTask(
      incident,
      { title: 'Inspect evidence', description: 'Check hashes', assignedTo: 'alice' },
      'alice',
      '2026-12-01T10:01:00.000Z',
    );
    inv.reassignTask(incident, task.taskId, 'bob', 'alice', 'Escalated', '2026-12-01T10:02:00.000Z');
    expect(task.assignedTo).toBe('bob');

    inv.addFinding(
      incident,
      task.taskId,
      'bob',
      'Found secondary log',
      ['ev-finding-1'],
      ['Was key rotated?'],
      '2026-12-01T10:03:00.000Z',
    );

    const store = new InMemoryEvidenceStore();
    store.put({
      evidenceId: 'ev-ok',
      workflowId: 'wf-1',
      policyId: 'treasury-policy',
      txHash: 'b'.repeat(64),
      integrityStatus: 'valid',
      payloadHash: 'hash-1',
    });
    store.put({
      evidenceId: 'ev-restricted',
      workflowId: 'wf-1',
      policyId: 'treasury-policy',
      integrityStatus: 'valid',
      restrictedToRoles: ['security_officer'],
      payloadHash: 'hash-2',
    });
    store.put({
      evidenceId: 'ev-finding-1',
      workflowId: 'wf-1',
      policyId: 'treasury-policy',
      integrityStatus: 'valid',
      payloadHash: 'hash-3',
    });

    const corr = correlateIncidentEvidence(
      incident,
      store,
      'bob',
      'compliance_lead',
      '2026-12-01T10:04:00.000Z',
    );
    expect(corr.missingOrInaccessibleIds).toEqual(['ev-missing', 'ev-restricted']);
    expect(
      corr.items.find((i) => i.evidenceId === 'ev-ok')?.provenance,
    ).toBe('original_alert_evidence');
    expect(
      corr.items.find((i) => i.evidenceId === 'ev-finding-1')?.provenance,
    ).toBe('investigator_finding');
  });
});

describe('remediation planning, approval, execution, verification, and closure', () => {
  test('enforces approvals, expiration, high-impact confirmation, idempotency, partial failure, and closure rules', async () => {
    const creator = new IncidentCreator();
    const { incident } = creator.createOrLinkFromAlerts([makeAlert()], {
      assignedTeam: 'secops',
      owner: 'alice',
      actorId: 'system',
      now: '2026-12-01T10:00:00.000Z',
    });

    const inv = new InvestigationManager();
    const task = inv.createTask(
      incident,
      { title: 'Investigate', description: 'Check', assignedTo: 'alice' },
      'alice',
      '2026-12-01T10:01:00.000Z',
    );

    const planner = new RemediationPlanner();
    expect(() =>
      planner.createPlan(
        incident,
        [makeAction({ intendedOutcome: '' })],
        'alice',
        '2026-12-01T10:02:00.000Z',
      ),
    ).toThrow(IncidentValidationError);

    planner.createPlan(incident, [makeAction()], 'alice', '2026-12-01T10:02:00.000Z');

    const approvals = new RemediationApprovalManager();
    const executor = new MockRemediationExecutor();
    const coordinator = new ControlledRemediationCoordinator(approvals, executor);
    const verifier = new RemediationVerifier();
    const lifecycle = new IncidentLifecycleManager(verifier);

    // Unauthorized role cannot approve
    expect(() =>
      approvals.recordDecision(
        incident,
        'act-1',
        'intern-1',
        'treasury_admin',
        'approved',
        'Trying to approve',
        '2026-12-01T10:03:00.000Z',
      ),
    ).toThrow(IncidentValidationError);

    // Unapproved execution is rejected
    await expect(
      coordinator.execute(incident, 'act-1', {
        idempotencyKey: 'k1',
        executedBy: 'alice',
        highImpactConfirmed: true,
        now: '2026-12-01T10:03:00.000Z',
      }),
    ).rejects.toThrow(IncidentValidationError);

    // Approval that expires after 1 hour
    approvals.recordDecision(
      incident,
      'act-1',
      'lead-1',
      'compliance_lead',
      'approved',
      'Approved for 1h',
      '2026-12-01T10:04:00.000Z',
    );

    // Expired at 11:05:00Z -> rejected
    await expect(
      coordinator.execute(incident, 'act-1', {
        idempotencyKey: 'k-expired',
        executedBy: 'alice',
        highImpactConfirmed: true,
        now: '2026-12-01T11:05:00.000Z',
      }),
    ).rejects.toThrow(IncidentValidationError);

    // Partial failure simulation at 10:05:00Z
    executor.simulatePartialFailure('act-1');
    const partial = await coordinator.execute(incident, 'act-1', {
      idempotencyKey: 'k-partial',
      executedBy: 'alice',
      highImpactConfirmed: true,
      now: '2026-12-01T10:05:00.000Z',
    });
    expect(partial.status).toBe('partial_failure');

    // Retry with new idempotencyKey after clearing simulation
    executor.clearSimulation('act-1');
    const succeeded = await coordinator.execute(incident, 'act-1', {
      idempotencyKey: 'k-retry',
      executedBy: 'alice',
      highImpactConfirmed: true,
      now: '2026-12-01T10:06:00.000Z',
    });
    expect(succeeded.status).toBe('succeeded');

    // Idempotent replay with same key returns same executionId
    const replay = await coordinator.execute(incident, 'act-1', {
      idempotencyKey: 'k-retry',
      executedBy: 'alice',
      highImpactConfirmed: true,
      now: '2026-12-01T10:07:00.000Z',
    });
    expect(replay.executionId).toBe(succeeded.executionId);

    // Closure blocked while task is open and verification is missing
    expect(() =>
      lifecycle.closeIncident(incident, {
        actorId: 'lead-1',
        outcome: 'resolved',
        rationale: 'Done',
        now: '2026-12-01T10:08:00.000Z',
      }),
    ).toThrow(IncidentValidationError);

    inv.updateTaskStatus(incident, task.taskId, 'completed', 'alice', 'Done', '2026-12-01T10:09:00.000Z');
    verifier.recordVerification(
      incident,
      'act-1',
      'successful',
      'Suspended',
      'auditor-1',
      ['ev-proof'],
      'Verified',
      '2026-12-01T10:10:00.000Z',
    );

    lifecycle.closeIncident(incident, {
      actorId: 'lead-1',
      outcome: 'resolved',
      rationale: 'All remediation verified.',
      now: '2026-12-01T10:11:00.000Z',
    });
    expect(incident.status).toBe('closed_resolved');

    // Reopen preserves history
    lifecycle.reopenIncident(
      incident,
      'auditor-1',
      'auditor',
      'New anomaly found',
      '2026-12-01T10:12:00.000Z',
    );
    expect(incident.status).toBe('reopened');

    const report = generateIncidentReport(incident, '2026-12-01T10:13:00.000Z');
    const terminal = formatIncidentReportAsTerminal(report);
    expect(terminal).toContain('COMPLIANCE INCIDENT RESPONSE & REMEDIATION REPORT');
    expect(report.timeline.length).toBeGreaterThanOrEqual(8);

    // Secrets are excluded by parameter sanitization
    const sanitized = sanitizeParameters({
      workflowId: 'wf-1',
      secretKey: 'SAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      note: 'Seed SAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA leaked',
    });
    expect(sanitized.secretKey).toBe('[REDACTED]');
    expect(sanitized.note).not.toContain('SAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
  });
});
