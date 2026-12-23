import {
  DriftDetectionEngine,
  DriftFinding,
  DriftComplianceReport,
  ObservedPolicyConfiguration,
  DriftMonitoringConfig,
  RemediationRecommendation,
  DriftSeverity,
} from './types';
import { createDriftDetectionEngine } from './drift-detector';
import { PolicyBaseline } from './types';

export class InstanceMonitor {
  private readonly engine: DriftDetectionEngine;
  private readonly instanceIds: Set<string>;

  constructor(engine: DriftDetectionEngine, instanceIds: string[]) {
    this.engine = engine;
    this.instanceIds = new Set(instanceIds);
  }

  /** Monitor a single instance */
  monitorInstance(
    policyId: string,
    environment: string,
    instanceId: string,
    configuration: ObservedPolicyConfiguration,
  ): DriftFinding | null {
    this.engine.registerObservedConfiguration(configuration);
    return this.engine.detectDriftForConfiguration(configuration);
  }

  /** Monitor all instances */
  monitorAll(configurations: ObservedPolicyConfiguration[]): DriftFinding[] {
    // Register all configurations first
    for (const config of configurations) {
      if (this.instanceIds.has(config.instanceId)) {
        this.engine.registerObservedConfiguration(config);
      }
    }
    return this.engine.detectAllDrift();
  }

  /** Get compliance report for environment */
  generateReport(environment: string): DriftComplianceReport {
    return this.engine.generateComplianceReport(environment);
  }
}

export function createInstanceMonitor(
  engine: DriftDetectionEngine,
  instanceIds: string[],
): InstanceMonitor {
  return new InstanceMonitor(engine, instanceIds);
}
