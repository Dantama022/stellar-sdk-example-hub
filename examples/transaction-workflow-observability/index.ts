/**
 * Observability demo. Run: npx ts-node examples/transaction-workflow-observability/index.ts
 * Pure collection and calculation: nothing here signs or submits transactions.
 */
import { buildDashboardSummary } from './dashboard-summary';
import { EventCollector } from './event-collector';
import { calculateMetrics } from './metrics-calculator';
import { renderPrometheus } from './prometheus-exporter';
import { generateReport, reportToText } from './report-generator';

export * from './types';
export * from './event-collector';
export * from './metrics-calculator';
export * from './performance-analyzer';
export * from './error-classifier';
export * from './prometheus-exporter';
export * from './dashboard-summary';
export * from './report-generator';

function main(): void {
  const c = new EventCollector();
  const t0 = Date.parse('2026-01-01T00:00:00Z');
  const at = (s: number) => new Date(t0 + s * 1000).toISOString();
  const stages = ['preparation', 'validation', 'submission', 'confirmation'] as const;
  stages.forEach((stage, i) => {
    c.record({ workflowId: 'wf-1', stage, status: 'started', timestamp: at(i * 3) });
    c.record({ workflowId: 'wf-1', stage, status: 'completed', timestamp: at(i * 3 + 2) });
  });
  c.record({ workflowId: 'wf-2', stage: 'submission', status: 'started', timestamp: at(1) });
  c.record({
    workflowId: 'wf-2',
    stage: 'submission',
    status: 'failed',
    timestamp: at(4),
    errorMessage: 'connect ETIMEDOUT',
  });

  const window = { fromMs: t0, toMs: t0 + 3600_000 };
  console.log(renderPrometheus(calculateMetrics(c.getEvents(), window)));
  console.log(reportToText(generateReport(c.getEvents(), window)));
  console.log(
    JSON.stringify(buildDashboardSummary(c.getEvents(), window, 1800_000).statusDistribution),
  );
}

if (require.main === module) main();
