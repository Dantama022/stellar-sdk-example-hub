import {
  DeploymentAuditEvent,
  DeploymentAuditEventType,
  DeploymentEnvironment,
} from './types';

export interface DeploymentAuditFilter {
  policyId?: string;
  environment?: DeploymentEnvironment;
  deploymentId?: string;
  type?: DeploymentAuditEventType;
}

export interface RecordDeploymentAuditInput {
  type: DeploymentAuditEventType;
  policyId: string;
  policyVersion: string;
  environment: DeploymentEnvironment;
  deploymentId?: string;
  actor?: string;
  details?: Record<string, unknown>;
  timestamp?: string;
}

function cloneEvent(event: DeploymentAuditEvent): DeploymentAuditEvent {
  return {
    ...event,
    details: JSON.parse(JSON.stringify(event.details)) as Record<string, unknown>,
  };
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

/**
 * Append-only audit log for policy deployment and rollback lifecycle events.
 * Events are immutable once recorded and are never overwritten.
 */
export class DeploymentAuditLog {
  private readonly events: DeploymentAuditEvent[] = [];
  private sequence = 0;
  private readonly clock: () => string;

  constructor(clock?: () => string) {
    this.clock = clock ?? (() => new Date().toISOString());
  }

  record(input: RecordDeploymentAuditInput): DeploymentAuditEvent {
    this.sequence += 1;
    const event: DeploymentAuditEvent = {
      eventId: `evt-${String(this.sequence).padStart(4, '0')}`,
      type: input.type,
      timestamp: input.timestamp ?? this.clock(),
      policyId: input.policyId,
      policyVersion: input.policyVersion,
      environment: input.environment,
      ...(input.deploymentId ? { deploymentId: input.deploymentId } : {}),
      ...(input.actor ? { actor: input.actor } : {}),
      details: input.details ? JSON.parse(JSON.stringify(input.details)) : {},
    };
    const frozen = deepFreeze(event);
    this.events.push(frozen);
    return cloneEvent(frozen);
  }

  getEvents(filter: DeploymentAuditFilter = {}): DeploymentAuditEvent[] {
    return this.events
      .filter((event) => {
        if (filter.policyId && event.policyId !== filter.policyId) return false;
        if (filter.environment && event.environment !== filter.environment) return false;
        if (filter.deploymentId && event.deploymentId !== filter.deploymentId) return false;
        if (filter.type && event.type !== filter.type) return false;
        return true;
      })
      .map((event) => cloneEvent(event));
  }

  getEventsForDeployment(deploymentId: string): DeploymentAuditEvent[] {
    return this.getEvents({ deploymentId });
  }

  toJson(): string {
    return JSON.stringify({ events: this.getEvents() }, null, 2);
  }
}
