export const states = [
  'created',
  'prepared',
  'validated',
  'simulated',
  'awaiting_approval',
  'approved',
  'partially_signed',
  'ready_to_submit',
  'submitted',
  'confirmed',
  'failed',
  'interrupted',
  'recovery_pending',
] as const;
export type State = (typeof states)[number];

const stop: State[] = ['failed', 'interrupted'];
export const transitions: Record<State, readonly State[]> = {
  created: ['prepared', ...stop],
  prepared: ['validated', ...stop],
  validated: ['simulated', 'awaiting_approval', ...stop],
  simulated: ['awaiting_approval', ...stop],
  awaiting_approval: ['approved', ...stop],
  approved: ['partially_signed', 'ready_to_submit', ...stop],
  partially_signed: ['partially_signed', 'ready_to_submit', ...stop],
  ready_to_submit: ['submitted', ...stop],
  submitted: ['confirmed', 'recovery_pending', ...stop],
  interrupted: ['recovery_pending', 'failed'],
  recovery_pending: ['prepared', 'confirmed', 'failed'],
  confirmed: [],
  failed: [],
};

export function transition(from: State | undefined, to: State, submitted: boolean) {
  const allowed = from ? transitions[from] : ['created'];
  if (!allowed.includes(to))
    return (
      'Invalid transition from ' +
      (from ?? 'start') +
      ' to ' +
      to +
      '. Expected ' +
      (allowed.join(', ') || 'no more events')
    );
  if (to === 'confirmed' && !submitted) return 'Missing prerequisite submission';
  if (to === 'prepared' && submitted)
    return 'Reconcile the previous submission before starting a new workflow';
  return undefined;
}

export function advise(state?: State) {
  if (state === 'submitted' || state === 'confirmed')
    return 'Independently verify the recorded hash and ledger outcome';
  if (state === 'interrupted' || state === 'recovery_pending')
    return 'Review the last valid event and check for prior submission before recovery';
  if (state === 'failed') return 'Inspect failure evidence before opening another workflow';
  return 'Review pending prerequisites. Replay performs no transaction actions';
}
