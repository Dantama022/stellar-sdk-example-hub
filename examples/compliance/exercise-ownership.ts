/**
 * Tracks recovery exercise ownership assignments, transfers, history,
 * and unassigned governance findings (ISSUE-550).
 */
import { parseTimestampMs } from './dr-readiness-types';
import {
  ExerciseDefinition,
  ExerciseOwner,
  GovernanceFinding,
} from './exercise-governance-types';

function assertValidOwner(owner: ExerciseOwner): void {
  if (!owner.ownerId?.trim() || !owner.name?.trim() || !owner.role?.trim()) {
    throw new Error('Exercise owner requires non-empty ownerId, name, and role.');
  }
}

/** Assigns or updates the responsible owner on an exercise with full audit history. */
export function assignExerciseOwner(
  exercise: ExerciseDefinition,
  owner: ExerciseOwner,
  changedBy: string,
  changedAt: string,
  reason: string,
): ExerciseDefinition {
  assertValidOwner(owner);
  if (!changedBy?.trim()) {
    throw new Error('Ownership change requires changedBy.');
  }
  if (!reason?.trim()) {
    throw new Error('Ownership change requires a reason.');
  }
  parseTimestampMs(changedAt);

  return {
    ...exercise,
    owner: { ...owner },
    ownershipHistory: [
      ...exercise.ownershipHistory,
      {
        previousOwnerId: exercise.owner?.ownerId ?? null,
        newOwnerId: owner.ownerId,
        changedAt,
        changedBy,
        reason,
      },
    ],
  };
}

/** Transfers ownership from the current owner to a new owner. */
export function transferExerciseOwnership(
  exercise: ExerciseDefinition,
  newOwner: ExerciseOwner,
  transferredBy: string,
  transferredAt: string,
  reason: string,
): ExerciseDefinition {
  if (exercise.owner?.ownerId === newOwner.ownerId) {
    throw new Error(
      `Exercise "${exercise.exerciseId}" is already owned by "${newOwner.ownerId}".`,
    );
  }
  return assignExerciseOwner(exercise, newOwner, transferredBy, transferredAt, reason);
}

/** Returns exercises with no assigned owner. */
export function findUnassignedExercises(
  exercises: readonly ExerciseDefinition[],
): ExerciseDefinition[] {
  return exercises
    .filter((e) => e.owner === null)
    .sort((a, b) => a.exerciseId.localeCompare(b.exerciseId));
}

/** Validates ownership coverage across registered exercises. */
export function validateOwnershipAssignments(
  exercises: readonly ExerciseDefinition[],
): GovernanceFinding[] {
  const findings: GovernanceFinding[] = [];
  for (const exercise of [...exercises].sort((a, b) =>
    a.exerciseId.localeCompare(b.exerciseId),
  )) {
    if (!exercise.owner) {
      findings.push({
        findingId: `own-missing-${exercise.exerciseId}`,
        code: 'exercise_unassigned',
        category: 'ownership',
        severity: exercise.tier === 'critical' ? 'critical' : 'high',
        exerciseId: exercise.exerciseId,
        message: `Exercise "${exercise.exerciseId}" (${exercise.tier}) has no assigned owner.`,
        recommendedAction: 'Assign a named responsible owner before scheduling execution.',
      });
    } else if (!exercise.owner.contact?.trim()) {
      findings.push({
        findingId: `own-nocontact-${exercise.exerciseId}`,
        code: 'owner_missing_contact',
        category: 'ownership',
        severity: 'low',
        exerciseId: exercise.exerciseId,
        message: `Owner "${exercise.owner.ownerId}" for "${exercise.exerciseId}" has no contact metadata.`,
        recommendedAction: 'Add an email or escalation handle to the owner record.',
      });
    }
  }
  return findings;
}