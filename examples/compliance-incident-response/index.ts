/**
 * Stellar Transaction Workflow Compliance Incident Response and Remediation Coordinator (ISSUE-502).
 *
 * Run: npx ts-node examples/compliance-incident-response/index.ts
 */
import { InMemoryEvidenceStore, correlateIncidentEvidence } from './evidence-correlator';
import { IncidentCreator } from './incident-creator';
import { IncidentLifecycleManager } from './incident-lifecycle';
import { formatIncidentReportAsTerminal, generateIncidentReport } from './incident-report';
import { InvestigationManager } from './investigation-manager';
import { RemediationApprovalManager } from './remediation-approval';
import {
  ControlledRemediationCoordinator,
  MockRemediationExecutor,
} from './remediation-executor';
import { RemediationPlanner } from './remediation-planner';
import { RemediationVerifier } from './remediation-verifier';
import { SourceAlertSummary } from './types';

export * from './types';
export * from './incident-model';
export * from './incident-classifier';
export * from './incident-creator';
export * from './investigation-manager';
export * from './evidence-correlator';
export * from './remediation-planner';
export * from './remediation-approval';
export * from './remediation-executor';
export * from './remediation-verifier';
export * from './incident-lifecycle';
export * from './incident-report';

export async function runDemo(): Promise<void> {
  const creator = new IncidentCreator();
  const investigations = new InvestigationManager();
  const evidenceStore = new InMemoryEvidenceStore();
  const planner = new RemediationPlanner();
  const approvals = new RemediationApprovalManager();
  const mockExecutor = new MockRemediationExecutor();
  const coordinator = new ControlledRemediationCoordinator(approvals, mockExecutor);
  const verifier = new RemediationVerifier();
  const lifecycle = new IncidentLifecycleManager(verifier);

  // Seed mock evidence store
  evidenceStore.put({
    evidenceId: 'ev-integrity-101',
    workflowId: 'wf-treasury-101',
    policyId: 'treasury-policy',
    txHash: 'a'.repeat(64),
    integrityStatus: 'invalid',
    payloadHash: 'sha256-deadbeef-101',
  });
  evidenceStore.put({
    evidenceId: 'ev-auth-102',
    workflowId: 'wf-treasury-101',
    policyId: 'treasury-policy',
    integrityStatus: 'valid',
    payloadHash: 'sha256-cafebabe-102',
  });

  const mockAlerts: SourceAlertSummary[] = [
    {
      alertId: 'alert-0001',
      fingerprint: 'fp-treasury-integrity',
      category: 'evidence_integrity_failure',
      severity: 'high',
      workflowId: 'wf-treasury-101',
      policyId: 'treasury-policy',
      environment: 'mainnet',
      evidenceRefs: ['ev-integrity-101'],
      createdAt: '2026-12-01T10:00:00.000Z',
      summary: 'Evidence integrity failure on wf-treasury-101',
    },
    {
      alertId: 'alert-0002',
      fingerprint: 'fp-treasury-integrity',
      category: 'evidence_integrity_failure',
      severity: 'high',
      workflowId: 'wf-treasury-101',
      policyId: 'treasury-policy',
      environment: 'mainnet',
      evidenceRefs: ['ev-auth-102'],
      createdAt: '2026-12-01T10:02:00.000Z',
      summary: 'Related integrity alert on wf-treasury-101',
    },
  ];

  // 1. Create incident from related alerts
  const { incident } = creator.createOrLinkFromAlerts(mockAlerts, {
    assignedTeam: 'compliance-secops',
    owner: 'responder-alice',
    actorId: 'system:incident-creator',
    now: '2026-12-01T10:03:00.000Z',
  });

  // 2. Assign investigation task & record findings
  const task = investigations.createTask(
    incident,
    {
      title: 'Verify hash-chain discrepancy on wf-treasury-101',
      description: 'Compare stored evidence against external checkpoint.',
      assignedTo: 'responder-alice',
    },
    'responder-alice',
    '2026-12-01T10:05:00.000Z',
  );

  // 3. Correlate evidence
  correlateIncidentEvidence(
    incident,
    evidenceStore,
    'responder-alice',
    'compliance_lead',
    '2026-12-01T10:07:00.000Z',
  );

  investigations.updateTaskStatus(
    incident,
    task.taskId,
    'completed',
    'responder-alice',
    'Confirmed transient storage corruption; workflow suspended pending re-verification.',
    '2026-12-01T10:10:00.000Z',
  );

  // 4. Create remediation plan
  planner.createPlan(
    incident,
    [
      {
        actionId: 'rem-suspend-wf',
        type: 'suspend_workflow',
        title: 'Suspend wf-treasury-101 application workflow',
        intendedOutcome: 'Workflow wf-treasury-101 is suspended until evidence is re-verified.',
        affectedResources: ['workflow:wf-treasury-101'],
        prerequisites: ['Investigation task completed'],
        requiredRoles: ['compliance_lead', 'security_officer'],
        approvalPolicy: {
          requiredCount: 1,
          allowedRoles: ['compliance_lead', 'security_officer'],
          expiresInMs: 60 * 60 * 1000,
        },
        expectedRisks: 'Delayed treasury settlement during suspension.',
        verificationCriteria: 'Workflow status reports suspended in application registry.',
        rollbackGuidance: 'Resume workflow via compliance_lead after verification passes.',
        highImpact: true,
        mandatory: true,
        parameters: { workflowId: 'wf-treasury-101', reason: 'integrity_investigation' },
      },
    ],
    'responder-alice',
    '2026-12-01T10:12:00.000Z',
  );

  // 5. Reject unauthorized execution attempt before approval
  try {
    await coordinator.execute(incident, 'rem-suspend-wf', {
      idempotencyKey: 'idem-1',
      executedBy: 'responder-alice',
      highImpactConfirmed: true,
      now: '2026-12-01T10:13:00.000Z',
    });
  } catch (err) {
    console.log('Blocked unapproved execution as expected:', (err as Error).message);
  }

  // 6. Approve and execute remediation
  approvals.recordDecision(
    incident,
    'rem-suspend-wf',
    'lead-carol',
    'compliance_lead',
    'approved',
    'Approved suspension pending checkpoint restoration.',
    '2026-12-01T10:14:00.000Z',
  );

  await coordinator.execute(incident, 'rem-suspend-wf', {
    idempotencyKey: 'idem-1',
    executedBy: 'responder-alice',
    highImpactConfirmed: true,
    now: '2026-12-01T10:15:00.000Z',
  });

  // 7. Verify remediation outcome & close incident
  verifier.recordVerification(
    incident,
    'rem-suspend-wf',
    'successful',
    'Workflow wf-treasury-101 confirmed suspended in application registry.',
    'auditor-dave',
    ['ev-suspension-proof-1'],
    'Verified suspension state.',
    '2026-12-01T10:18:00.000Z',
  );

  lifecycle.closeIncident(incident, {
    actorId: 'lead-carol',
    outcome: 'resolved',
    rationale: 'Workflow suspended, evidence re-verified, no unauthorized ledger activity.',
    now: '2026-12-01T10:20:00.000Z',
  });

  const report = generateIncidentReport(incident, '2026-12-01T10:21:00.000Z');
  console.log('\n' + formatIncidentReportAsTerminal(report));
}

if (require.main === module) {
  void runDemo();
}
