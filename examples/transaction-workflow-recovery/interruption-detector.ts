import { Interruption, SIDE_EFFECT_STAGES, STAGES, WorkflowCheckpoint } from './types';

/** Works only from persisted state; never touches the network. */
export function detectInterruption(cp: WorkflowCheckpoint): Interruption {
  if (cp.finalStatus) {
    return {
      interrupted: false,
      kind: 'none',
      note: `Workflow already reached terminal status "${cp.finalStatus}"`,
    };
  }
  const last = cp.stages[cp.stages.length - 1];
  if (!last) {
    return {
      interrupted: true,
      kind: 'between_stages',
      stage: STAGES[0],
      note: 'No stage was recorded; workflow never started',
    };
  }
  if (last.status === 'started') {
    const sideEffect = SIDE_EFFECT_STAGES.includes(last.stage) || last.stage === 'confirmation';
    const lastDone = [...cp.stages].reverse().find((s) => s.status === 'completed');
    return {
      interrupted: true,
      kind: sideEffect ? 'result_unpersisted_possible' : 'incomplete_stage',
      stage: last.stage,
      lastCompletedStage: lastDone?.stage,
      note: sideEffect
        ? `"${last.stage}" started but no completion was persisted; it may have completed without being recorded`
        : `"${last.stage}" started but never completed`,
    };
  }
  if (last.status === 'failed') {
    return {
      interrupted: true,
      kind: 'incomplete_stage',
      stage: last.stage,
      note: `"${last.stage}" failed and was not retried`,
    };
  }
  const idx = STAGES.indexOf(last.stage);
  if (idx === STAGES.length - 1) {
    return {
      interrupted: false,
      kind: 'none',
      lastCompletedStage: last.stage,
      note: 'All stages completed',
    };
  }
  return {
    interrupted: true,
    kind: 'between_stages',
    stage: STAGES[idx + 1],
    lastCompletedStage: last.stage,
    note: `"${last.stage}" completed; "${STAGES[idx + 1]}" never started`,
  };
}
