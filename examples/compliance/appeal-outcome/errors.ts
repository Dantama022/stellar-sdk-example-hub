export type ImplementationErrorCode =
  'invalid_outcome' | 'unauthorized' | 'invalid_transition' | 'revision_conflict' | 'not_found';

export class ImplementationError extends Error {
  constructor(
    readonly code: ImplementationErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ImplementationError';
  }
}
