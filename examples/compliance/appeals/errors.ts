export type AppealErrorCode =
  | 'not_found'
  | 'invalid_submission'
  | 'duplicate_appeal'
  | 'invalid_transition'
  | 'unauthorized'
  | 'reviewer_ineligible'
  | 'invalid_reconsideration';

export class AppealError extends Error {
  constructor(
    readonly code: AppealErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AppealError';
  }
}
