import { AppealError } from './errors';
import { AppealStatus } from './types';

export const APPEAL_TRANSITIONS: Readonly<Record<AppealStatus, readonly AppealStatus[]>> = {
  submitted: ['eligibility_check', 'withdrawn'],
  eligibility_check: ['accepted', 'rejected_as_ineligible', 'withdrawn'],
  accepted: ['under_review', 'withdrawn'],
  rejected_as_ineligible: ['closed'],
  under_review: [
    'additional_evidence_requested',
    'upheld',
    'overturned',
    'modified',
    'returned_for_verification',
    'withdrawn',
  ],
  additional_evidence_requested: ['under_review', 'withdrawn'],
  upheld: ['closed'],
  overturned: ['closed'],
  modified: ['closed'],
  returned_for_verification: ['closed'],
  withdrawn: ['closed'],
  closed: [],
};

/** Statuses in which an appeal still awaits a result. */
export const ACTIVE_STATUSES: readonly AppealStatus[] = [
  'submitted',
  'eligibility_check',
  'accepted',
  'under_review',
  'additional_evidence_requested',
];

export function assertTransition(from: AppealStatus, to: AppealStatus): void {
  if (!APPEAL_TRANSITIONS[from].includes(to)) {
    throw new AppealError('invalid_transition', `Appeal cannot move from ${from} to ${to}.`);
  }
}
