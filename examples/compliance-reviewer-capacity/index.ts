/**
 * Stellar Transaction Compliance Evidence Retention Review Workload Balancing and
 * Reviewer Capacity Planner (ISSUE-524).
 *
 * Run: npx ts-node examples/compliance-reviewer-capacity/index.ts
 */
import { ReviewAssignmentEngine } from './review-assignment';
import { generateCapacityReport } from './reviewer-capacity-report';

export * from './types';
export * from './reviewer-capacity';
export * from './reviewer-eligibility';
export * from './review-workload-balancing';
export * from './review-assignment';
export * from './reviewer-capacity-report';

export function runDemo(): void {
  const now = '2026-12-01T09:00:00.000Z';
  const engine = new ReviewAssignmentEngine(
    {
      categoryRequirements: { sanctions: { qualifications: ['sanctions-cert'] } },
      requireApproval: true,
      approvers: ['lead-ops'],
    },
    () => now,
  );
  engine.addReviewer({
    reviewerId: 'rev-ana',
    role: 'analyst',
    categories: ['retention', 'archival'],
    qualifications: [],
    capacityPoints: 10,
    maxActiveTasks: 4,
    availability: 'available',
  });
  engine.addReviewer({
    reviewerId: 'rev-ben',
    role: 'analyst',
    categories: ['retention'],
    qualifications: [],
    capacityPoints: 8,
    maxActiveTasks: 3,
    availability: 'available',
  });
  engine.addReviewer({
    reviewerId: 'rev-cy',
    role: 'specialist',
    categories: ['sanctions', 'retention'],
    qualifications: ['sanctions-cert'],
    capacityPoints: 6,
    maxActiveTasks: 2,
    availability: 'available',
  });

  const tasks = [
    {
      taskId: 'task-1',
      category: 'retention',
      priority: 'high' as const,
      complexity: 3,
      effort: 3,
      deadline: '2026-12-02T09:00:00.000Z',
    },
    {
      taskId: 'task-2',
      category: 'retention',
      priority: 'low' as const,
      complexity: 1,
      effort: 2,
      deadline: '2026-12-10T09:00:00.000Z',
    },
    {
      taskId: 'task-3',
      category: 'sanctions',
      priority: 'critical' as const,
      complexity: 4,
      effort: 3,
      deadline: '2026-12-01T18:00:00.000Z',
    },
    {
      taskId: 'task-4',
      category: 'sanctions',
      priority: 'medium' as const,
      complexity: 2,
      effort: 4,
      deadline: '2026-12-05T09:00:00.000Z',
    },
  ];
  for (const t of tasks) {
    engine.addTask({
      taskId: t.taskId,
      evidenceId: `ev-synthetic-${t.taskId}`,
      category: t.category,
      priority: t.priority,
      complexity: t.complexity,
      estimatedEffortPoints: t.effort,
      requiredQualifications: [],
      deadline: t.deadline,
    });
  }

  const plan = engine.plan('priority_aware');
  for (const rec of plan.recommendations) {
    console.log(`${rec.taskId} -> ${rec.reviewerId}: ${rec.explanation[0]}`);
    engine.commit(rec, { actorId: 'scheduler', approverId: 'lead-ops' });
  }
  for (const u of plan.unassignable)
    console.log(`UNASSIGNABLE ${u.taskId}: ${u.reasons.join(' | ')}`);

  engine.updateReviewer('rev-ben', { availability: 'unavailable' });
  console.log('Recovery:', JSON.stringify(engine.recoverCapacity('scheduler')));
  console.log(JSON.stringify(generateCapacityReport(engine, now), null, 2));
}

if (require.main === module) {
  runDemo();
}
