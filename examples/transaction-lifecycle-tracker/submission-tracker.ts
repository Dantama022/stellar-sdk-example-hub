import { SubmissionAttempt } from './types';

export class DuplicateSubmissionError extends Error {
  constructor(idempotencyKey: string) {
    super(`Duplicate submission blocked for idempotency key "${idempotencyKey}".`);
    this.name = 'DuplicateSubmissionError';
  }
}

export class SubmissionTracker {
  private readonly attempts: SubmissionAttempt[] = [];
  private readonly seenKeys = new Set<string>();

  recordAttempt(input: {
    idempotencyKey: string;
    status: SubmissionAttempt['status'];
    retryable: boolean;
    transactionHash?: string;
    networkResponseSummary: string;
    submittedAt?: string;
  }): SubmissionAttempt {
    const alreadyAccepted = this.attempts.some((a) => a.status === 'accepted');
    if (alreadyAccepted || this.seenKeys.has(input.idempotencyKey)) {
      throw new DuplicateSubmissionError(input.idempotencyKey);
    }

    const attempt: SubmissionAttempt = {
      attemptNumber: this.attempts.length + 1,
      submittedAt: input.submittedAt ?? new Date().toISOString(),
      idempotencyKey: input.idempotencyKey,
      status: input.status,
      retryable: input.retryable,
      networkResponseSummary: input.networkResponseSummary,
      ...(input.transactionHash ? { transactionHash: input.transactionHash } : {}),
    };

    this.seenKeys.add(input.idempotencyKey);
    this.attempts.push(attempt);
    return attempt;
  }

  getAttempts(): SubmissionAttempt[] {
    return [...this.attempts];
  }
}
