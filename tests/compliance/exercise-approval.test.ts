import {
  ApprovalRequiredError,
  assertExerciseApprovedForExecution,
  evaluateExerciseApprovals,
  recordApprovalDecision,
} from '../../examples/compliance/exercise-approval';
import {
  assignExerciseOwner,
  findUnassignedExercises,
  transferExerciseOwnership,
} from '../../examples/compliance/exercise-ownership';
import {
  buildDefaultExercisePolicy,
  createExerciseDefinition,
} from '../../examples/compliance/exercise-policy';

describe('ISSUE-550 Exercise Ownership & Approvals', () => {
  test('tracks ownership changes, prevents self-approval, and blocks execution when missing', () => {
    const policy = buildDefaultExercisePolicy();
    let ex = createExerciseDefinition({
      exerciseId: 'ex-apr',
      title: 'Approval Exercise',
      scenarioId: 'scenario-full-restore-happy',
      scopeDescription: 'Approval flow',
      tier: 'critical',
      policy,
      owner: null,
    });

    expect(findUnassignedExercises([ex])).toHaveLength(1);

    ex = assignExerciseOwner(
      ex,
      { ownerId: 'alice', name: 'Alice', role: 'dr_lead', contact: 'alice@example.internal' },
      'admin',
      '2026-12-01T09:00:00.000Z',
      'Assign primary owner',
    );
    ex = transferExerciseOwnership(
      ex,
      { ownerId: 'bob', name: 'Bob', role: 'dr_lead', contact: 'bob@example.internal' },
      'admin',
      '2026-12-02T09:00:00.000Z',
      'Rotation handoff',
    );
    expect(ex.ownershipHistory).toHaveLength(2);
    expect(ex.owner?.ownerId).toBe('bob');

    let approvals = recordApprovalDecision([], {
      approvalId: 'a1',
      scheduleId: 'sch-1',
      exerciseId: 'ex-apr',
      approverId: 'bob',
      approverName: 'Bob',
      role: 'dr_lead',
      decision: 'approved',
      decidedAt: '2026-12-03T10:00:00.000Z',
      rationale: 'Attempt self-approval',
    });

    const selfEval = evaluateExerciseApprovals(ex, policy, approvals, 'sch-1');
    expect(selfEval.canExecute).toBe(false);
    expect(selfEval.selfApprovalViolations).toHaveLength(1);

    expect(() =>
      assertExerciseApprovedForExecution(ex, policy, approvals, 'sch-1'),
    ).toThrow(ApprovalRequiredError);

    approvals = recordApprovalDecision(approvals, {
      approvalId: 'a2',
      scheduleId: 'sch-1',
      exerciseId: 'ex-apr',
      approverId: 'alice',
      approverName: 'Alice',
      role: 'dr_lead',
      decision: 'approved',
      decidedAt: '2026-12-03T11:00:00.000Z',
      rationale: 'Independent DR review complete.',
    });
    approvals = recordApprovalDecision(approvals, {
      approvalId: 'a3',
      scheduleId: 'sch-1',
      exerciseId: 'ex-apr',
      approverId: 'carol',
      approverName: 'Carol',
      role: 'compliance_lead',
      decision: 'approved',
      decidedAt: '2026-12-03T12:00:00.000Z',
      rationale: 'Compliance scope approved.',
    });

    const approved = assertExerciseApprovedForExecution(ex, policy, approvals, 'sch-1');
    expect(approved.canExecute).toBe(true);
    expect(approved.history).toHaveLength(3);
  });
});