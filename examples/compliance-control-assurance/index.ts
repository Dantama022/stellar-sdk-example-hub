/**
 * Minimal control assurance check (ISSUE-504).
 *
 * Compares a control's expected behavior against an observed evaluation
 * result and classifies the outcome. This is a small, representative slice
 * of the full continuous assurance monitor described in the issue, not the
 * whole feature.
 */
export type ControlEvaluationResult = 'passed' | 'failed' | 'not_evaluated';

export interface ControlDefinition {
  controlId: string;
  category: string;
  expectedBehavior: string;
}

export interface ControlObservation {
  controlId: string;
  observedBehavior?: string;
  evaluatedAt?: Date;
}

export function evaluateControl(
  control: ControlDefinition,
  observation: ControlObservation,
): ControlEvaluationResult {
  if (
    control.controlId !== observation.controlId ||
    !observation.evaluatedAt ||
    observation.observedBehavior === undefined
  ) {
    return 'not_evaluated';
  }
  return observation.observedBehavior === control.expectedBehavior ? 'passed' : 'failed';
}
