export type OriginalOutcome = 'confirmed_success' | 'confirmed_failure' | 'uncertain' | 'pending';
export type CompensationState = 'READY' | 'EXECUTING' | 'COMPLETED' | 'REQUIRES_REVIEW';

export interface OriginalAction {
  id: string;
  dependsOn: string[];
  outcome: OriginalOutcome;
  transactionHash?: string;
  compensationActionId: string;
}

export interface CompensationItem {
  originalActionId: string;
  compensationActionId: string;
  idempotencyKey: string;
}

function topologicalOrder(actions: OriginalAction[]): OriginalAction[] {
  const byId = new Map(actions.map((action) => [action.id, action]));
  if (byId.size !== actions.length) throw new Error('Duplicate workflow action identifier');
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const ordered: OriginalAction[] = [];
  const visit = (id: string): void => {
    const action = byId.get(id);
    if (!action) throw new Error(`Unknown workflow dependency: ${id}`);
    if (visiting.has(id)) throw new Error('Workflow dependency cycle');
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dependency of action.dependsOn) visit(dependency);
    visiting.delete(id);
    visited.add(id);
    ordered.push(action);
  };
  for (const action of actions) visit(action.id);
  return ordered;
}

/** Compensation order is reverse dependency order; uncertain actions are excluded. */
export function planCompensations(actions: OriginalAction[]): CompensationItem[] {
  return topologicalOrder(actions)
    .reverse()
    .filter((action) => action.outcome === 'confirmed_success')
    .map((action) => ({
      originalActionId: action.id,
      compensationActionId: action.compensationActionId,
      idempotencyKey: `${action.id}:${action.compensationActionId}`,
    }));
}

/** In-memory execution guard for the demo; durable idempotency storage is required in production. */
export class CompensationExecutor {
  private readonly states = new Map<string, CompensationState>();

  async execute(
    item: CompensationItem,
    submit: (item: CompensationItem) => Promise<void>,
    options: { authorized: boolean; dryRun?: boolean },
  ): Promise<CompensationState> {
    if (!options.authorized) throw new Error('Explicit compensation authorization required');
    const current = this.states.get(item.idempotencyKey);
    if (current === 'COMPLETED' || current === 'EXECUTING' || current === 'REQUIRES_REVIEW') {
      throw new Error(`Compensation cannot run from state ${current}`);
    }
    if (options.dryRun ?? true) return 'READY';
    this.states.set(item.idempotencyKey, 'EXECUTING');
    try {
      await submit(item);
      this.states.set(item.idempotencyKey, 'COMPLETED');
      return 'COMPLETED';
    } catch (error) {
      // A thrown submission may have reached the network; never automatically replay it.
      this.states.set(item.idempotencyKey, 'REQUIRES_REVIEW');
      throw error;
    }
  }

  status(item: CompensationItem): CompensationState {
    return this.states.get(item.idempotencyKey) ?? 'READY';
  }
}

export async function demonstrateCompensation(): Promise<void> {
  const plan = planCompensations([
    {
      id: 'payment',
      dependsOn: [],
      outcome: 'confirmed_success',
      transactionHash: 'mock-hash',
      compensationActionId: 'refund-payment',
    },
    {
      id: 'uncertain-payment',
      dependsOn: ['payment'],
      outcome: 'uncertain',
      compensationActionId: 'review-only',
    },
  ]);
  const executor = new CompensationExecutor();
  console.log('Dry-run compensation plan:', plan);
  if (plan[0]) {
  console.log(
    'Default execution:',
    await executor.execute(plan[0], async () => {}, { authorized: true }),
  );
  }
}

if (require.main === module) {
  void demonstrateCompensation().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
