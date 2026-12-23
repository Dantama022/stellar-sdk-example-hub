import { buildDefaultDrPolicy } from '../../examples/compliance/dr-readiness-evaluator';
import {
  buildDefaultExercisePolicy,
  createExerciseDefinition,
  deriveObjectivesFromDrPolicy,
  validateExercisePolicy,
} from '../../examples/compliance/exercise-policy';

describe('ISSUE-550 Exercise Policy', () => {
  test('validates default policy backed by ISSUE-547 DR policy objectives', () => {
    const policy = buildDefaultExercisePolicy();
    const result = validateExercisePolicy(policy, {
      knownScenarioIds: ['scenario-full-restore-happy'],
    });

    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);

    const drPolicy = buildDefaultDrPolicy();
    const objectives = deriveObjectivesFromDrPolicy(drPolicy, 'critical');
    expect(objectives.maxRtoSeconds).toBe(drPolicy.tiers.critical.maxRtoSeconds);
    expect(objectives.maxRpoMinutes).toBe(drPolicy.tiers.critical.maxRpoMinutes);

    const ex = createExerciseDefinition({
      exerciseId: 'ex-1',
      title: 'Quarterly Drill',
      scenarioId: 'scenario-full-restore-happy',
      scopeDescription: 'Full audit backup test.',
      tier: 'critical',
      policy,
      drPolicy,
      owner: { ownerId: 'u1', name: 'Alice', role: 'dr_lead', contact: 'a@example.internal' },
    });
    expect(ex.requiredObjectives.sourceDrPolicyId).toBe(drPolicy.policyId);
    expect(ex.ownershipHistory).toHaveLength(1);
  });

  test('rejects contradictory approval, exception, and timezone configurations', () => {
    const badPolicy = buildDefaultExercisePolicy({
      timezone: 'Invalid/Nowhere',
      effectiveFrom: 'not-a-date',
      requiredScenarioIds: [],
      requiredDatasetIds: ['ds-a', 'ds-a'],
      minApprovals: 5,
      allowExceptions: false,
      maxScheduleExtensions: 2,
    });

    const result = validateExercisePolicy(badPolicy);
    expect(result.valid).toBe(false);
    const codes = result.errors.map((e) => e.code);
    expect(codes).toContain('invalid_timezone');
    expect(codes).toContain('invalid_effective_from');
    expect(codes).toContain('missing_required_scenarios');
    expect(codes).toContain('duplicate_required_dataset');
    expect(codes).toContain('contradictory_approval_count');
    expect(codes).toContain('contradictory_exception_policy');
  });
});