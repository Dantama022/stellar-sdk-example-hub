import {
  DriftAuditEvent,
  DriftAuditEventType,
  DriftFinding,
  RemediationRecommendation,
  DriftComplianceReport,
  DriftMonitoringConfig,
  PolicyBaseline,
  ObservedPolicyConfiguration,
  DriftSeverity,
} from './types';

export class DriftAuditLog {
  private readonly events: DriftAuditEvent[] = [];
  private sequence = 0;
  private readonly clock: () => string;

  constructor(clock?: () => string) {
    this.clock = clock ?? (() => new Date().toISOString());
  }

  /** Record an audit event */
  record(input: {
    type: DriftAuditEventType;
    baselineId?: string;
    policyId: string;
    environment: string;
    instanceId?: string;
    findingId?: string;
    actor?: string;
    details?: Record<string, unknown>;
    timestamp?: string;
  }): DriftAuditEvent {
    this.sequence += 1;
    const event: DriftAuditEvent = {
      eventId: `evt-${String(this.sequence).padStart(4, '0')}`,
      type: input.type,
      timestamp: input.timestamp ?? this.clock(),
      baselineId: input.baselineId,
      policyId: input.policyId,
      environment: input.environment,
      instanceId: input.instanceId,
      findingId: input.findingId,
      actor: input.actor,
      details: input.details ?? {},
    };
    const frozen = Object.freeze({ ...event });
    this.events.push(frozen);
    return { ...event };
  }

  /** Get events filtered by criteria */
  getEvents(filter: {
    type?: DriftAuditEventType;
    policyId?: string;
    environment?: string;
    baselineId?: string;
    findingId?: string;
    actor?: string;
  }): DriftAuditEvent[] {
    return this.events.filter((event) => {
      if (filter.type && event.type !== filter.type) return false;
      if (filter.policyId && event.policyId !== filter.policyId) return false;
      if (filter.environment && event.environment !== filter.environment) return false;
      if (filter.baselineId && event.baselineId !== filter.baselineId) return false;
      if (filter.findingId && event.findingId !== filter.findingId) return false;
      if (filter.actor && event.actor !== filter.actor) return false;
      return true;
    });
  }

  /** Get events for a specific policy */
  getEventsForPolicy(policyId: string): DriftAuditEvent[] {
    return this.getEvents({ policyId });
  }

  /** Get events for a specific environment */
  getEventsForEnvironment(environment: string): DriftAuditEvent[] {
    return this.getEvents({ environment });
  }

  /** Get events for a specific baseline */
  getEventsForBaseline(baselineId: string): DriftAuditEvent[] {
    return this.getEvents({ baselineId });
  }

  /** Get the latest drift detection event */
  getLatestDriftDetection(): DriftAuditEvent | null {
    const driftEvents = this.getEvents({ type: 'DRIFT_DETECTED' });
    return driftEvents.length > 0 ? driftEvents[driftEvents.length - 1] : null;
  }

  /** Get the latest resolution event */
  getLatestResolution(): DriftAuditEvent | null {
    const resolutionEvents = this.getEvents({ type: 'DRIFT_RESOLVED' });
    return resolutionEvents.length > 0 ? resolutionEvents[resolutionEvents.length - 1] : null;
  }

  /** Get all events */
  getAllEvents(): DriftAuditEvent[] {
    return this.events.map((event) => ({ ...event }));
  }

  /** Count events by type */
  countByType(): Record<DriftAuditEventType, number> {
    const counts: Record<DriftAuditEventType, number> = {} as any;
    for (const event of this.events) {
      counts[event.type] = (counts[event.type] ?? 0) + 1;
    }
    return counts;
  }

  /** Check if an event type exists */
  hasEventType(type: DriftAuditEventType): boolean {
    return this.events.some((event) => event.type === type);
  }

  /** Serialize to JSON */
  toJSON(): string {
    return JSON.stringify(this.events.map((event) => ({ ...event })), null, 2);
  }
}

export function createDriftAuditLog(): DriftAuditLog {
  return new DriftAuditLog();
}
