import { SimulationRecord } from './types';

export class StaleSimulationError extends Error {
  constructor(recordedFingerprint: string, currentFingerprint: string) {
    super(
      `Simulation result is stale: recorded for fingerprint "${recordedFingerprint}", but current envelope is "${currentFingerprint}".`,
    );
    this.name = 'StaleSimulationError';
  }
}

export function recordSimulationResult(
  envelopeFingerprint: string,
  status: SimulationRecord['status'],
  options: {
    minResourceFeeStroops?: string;
    cpuInstructions?: string;
    memBytes?: string;
    diagnostics?: string;
    simulatedAt?: string;
  } = {},
): SimulationRecord {
  return {
    status,
    simulatedAt: options.simulatedAt ?? new Date().toISOString(),
    envelopeFingerprint,
    ...(options.minResourceFeeStroops
      ? { minResourceFeeStroops: options.minResourceFeeStroops }
      : {}),
    ...(options.cpuInstructions ? { cpuInstructions: options.cpuInstructions } : {}),
    ...(options.memBytes ? { memBytes: options.memBytes } : {}),
    ...(options.diagnostics ? { diagnostics: options.diagnostics } : {}),
  };
}

export function assertSimulationValidForEnvelope(
  simulation: SimulationRecord,
  currentEnvelopeFingerprint: string,
): void {
  if (simulation.envelopeFingerprint !== currentEnvelopeFingerprint) {
    throw new StaleSimulationError(simulation.envelopeFingerprint, currentEnvelopeFingerprint);
  }
}
