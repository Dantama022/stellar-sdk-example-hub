/**
 * Worker registration and validation.
 * Manages eligible workers who can participate in quorum decisions.
 */
import { WorkerRegistration, WorkerRegistry, WorkerEligibilityResult } from './types';

export class InMemoryWorkerRegistry implements WorkerRegistry {
  private workers = new Map<string, WorkerRegistration>();
  private roleIndex = new Map<string, Set<string>>();

  async register(worker: WorkerRegistration): Promise<void> {
    if (this.workers.has(worker.workerId)) {
      throw new Error(`Worker ${worker.workerId} already registered`);
    }

    this.workers.set(worker.workerId, { ...worker });

    if (!this.roleIndex.has(worker.role)) {
      this.roleIndex.set(worker.role, new Set());
    }
    this.roleIndex.get(worker.role)!.add(worker.workerId);
  }

  async get(workerId: string): Promise<WorkerRegistration | null> {
    const worker = this.workers.get(workerId);
    return worker ? { ...worker } : null;
  }

  async updateStatus(
    workerId: string,
    status: WorkerRegistration['status']
  ): Promise<void> {
    const worker = this.workers.get(workerId);
    if (!worker) {
      throw new Error(`Worker ${workerId} not found`);
    }

    worker.status = status;
    this.workers.set(workerId, worker);
  }

  async updateActivity(workerId: string): Promise<void> {
    const worker = this.workers.get(workerId);
    if (!worker) {
      throw new Error(`Worker ${workerId} not found`);
    }

    worker.lastActivityAt = new Date().toISOString();
    this.workers.set(workerId, worker);
  }

  async listAll(): Promise<WorkerRegistration[]> {
    return Array.from(this.workers.values()).map((w) => ({ ...w }));
  }

  async listByStatus(status: WorkerRegistration['status']): Promise<WorkerRegistration[]> {
    return Array.from(this.workers.values())
      .filter((w) => w.status === status)
      .map((w) => ({ ...w }));
  }

  async listByRole(role: string): Promise<WorkerRegistration[]> {
    const workerIds = this.roleIndex.get(role) || new Set();
    const workers: WorkerRegistration[] = [];

    for (const id of workerIds) {
      const worker = this.workers.get(id);
      if (worker) {
        workers.push({ ...worker });
      }
    }

    return workers;
  }

  async exists(workerId: string): Promise<boolean> {
    return this.workers.has(workerId);
  }

  clear(): void {
    this.workers.clear();
    this.roleIndex.clear();
  }
}

/**
 * Check if a worker is eligible to participate in a quorum decision.
 */
export async function checkWorkerEligibility(
  registry: WorkerRegistry,
  workerId: string,
  eligibleWorkers?: string[],
  eligibleRoles?: string[],
  existingResponses?: Array<{ workerId: string }>
): Promise<WorkerEligibilityResult> {
  const worker = await registry.get(workerId);

  if (!worker) {
    return {
      eligible: false,
      reason: 'not_registered',
    };
  }

  if (worker.status === 'inactive') {
    return {
      eligible: false,
      reason: 'inactive',
    };
  }

  if (worker.status === 'suspended') {
    return {
      eligible: false,
      reason: 'suspended',
    };
  }

  // Check if worker is in eligible workers list (if specified)
  if (eligibleWorkers && eligibleWorkers.length > 0) {
    if (!eligibleWorkers.includes(workerId)) {
      return {
        eligible: false,
        reason: 'not_in_eligible_list',
      };
    }
  }

  // Check if worker role is eligible (if specified)
  if (eligibleRoles && eligibleRoles.length > 0) {
    if (!eligibleRoles.includes(worker.role)) {
      return {
        eligible: false,
        reason: 'role_not_eligible',
      };
    }
  }

  // Check if worker has already responded
  if (existingResponses) {
    const hasResponded = existingResponses.some((r) => r.workerId === workerId);
    if (hasResponded) {
      return {
        eligible: false,
        reason: 'already_responded',
      };
    }
  }

  return {
    eligible: true,
  };
}

/**
 * Find available workers for a quorum session.
 */
export async function findEligibleWorkers(
  registry: WorkerRegistry,
  eligibleWorkers?: string[],
  eligibleRoles?: string[]
): Promise<WorkerRegistration[]> {
  let candidates: WorkerRegistration[];

  if (eligibleRoles && eligibleRoles.length > 0) {
    // Get workers by roles
    candidates = [];
    for (const role of eligibleRoles) {
      const roleWorkers = await registry.listByRole(role);
      candidates.push(...roleWorkers);
    }
  } else if (eligibleWorkers && eligibleWorkers.length > 0) {
    // Get specific workers
    candidates = [];
    for (const workerId of eligibleWorkers) {
      const worker = await registry.get(workerId);
      if (worker) {
        candidates.push(worker);
      }
    }
  } else {
    // Get all workers
    candidates = await registry.listAll();
  }

  // Filter to active workers only
  return candidates.filter((w) => w.status === 'active');
}
