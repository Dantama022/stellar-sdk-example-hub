import { PostmortemValidationError } from './postmortem-model';
import {
  ActionKind,
  ActionPriority,
  ActionStatus,
  PostmortemAction,
  RootCauseCandidate,
} from './types';

export interface CreateActionInput {
  kind: ActionKind;
  title: string;
  description: string;
  owner: string;
  priority: ActionPriority;
  deadline: string;
  linkedRootCauseIds: string[];
}

export class ActionTracker {
  private seq = 0;

  private nextId(kind: ActionKind): string {
    this.seq += 1;
    const prefix = kind === 'corrective' ? 'cap' : 'pap';
    return `${prefix}-${String(this.seq).padStart(4, '0')}`;
  }

  createAction(input: CreateActionInput): PostmortemAction {
    if (!input.title.trim() || !input.owner.trim()) {
      throw new PostmortemValidationError('PostmortemAction requires title and owner');
    }
    if (!Number.isFinite(Date.parse(input.deadline))) {
      throw new PostmortemValidationError(`Invalid action deadline "${input.deadline}"`);
    }
    return {
      actionId: this.nextId(input.kind),
      kind: input.kind,
      title: input.title,
      description: input.description,
      owner: input.owner,
      priority: input.priority,
      deadline: input.deadline,
      status: 'open',
      linkedRootCauseIds: [...input.linkedRootCauseIds],
      completionEvidenceRefs: [],
    };
  }

  /**
   * Generates corrective action recommendations only for confirmed (evidence-backed)
   * root causes.
   */
  generateCorrectiveRecommendations(
    candidates: RootCauseCandidate[],
    defaultOwner: string,
    deadline: string,
  ): PostmortemAction[] {
    return candidates
      .filter((c) => c.verifiedFact && c.conclusion === 'confirmed')
      .map((c) =>
        this.createAction({
          kind: 'corrective',
          title: `Remediate ${c.category} (${c.candidateId})`,
          description: `Address confirmed root cause: ${c.explanation}`,
          owner: defaultOwner,
          priority: 'P2',
          deadline,
          linkedRootCauseIds: [c.candidateId],
        }),
      );
  }

  updateStatus(
    action: PostmortemAction,
    status: ActionStatus,
    completionEvidenceRefs: string[] = [],
  ): PostmortemAction {
    if (status === 'completed' && completionEvidenceRefs.length === 0 && action.completionEvidenceRefs.length === 0) {
      throw new PostmortemValidationError(
        `Completing action "${action.actionId}" requires completionEvidenceRefs`,
      );
    }
    action.status = status;
    for (const ref of completionEvidenceRefs) {
      if (!action.completionEvidenceRefs.includes(ref)) {
        action.completionEvidenceRefs.push(ref);
      }
    }
    return action;
  }

  verifyAction(
    action: PostmortemAction,
    verifierId: string,
    now: string,
  ): PostmortemAction {
    if (action.status !== 'completed') {
      throw new PostmortemValidationError(
        `Action "${action.actionId}" must be completed before verification`,
      );
    }
    if (!verifierId.trim() || verifierId === action.owner) {
      throw new PostmortemValidationError(
        `Action "${action.actionId}" requires an independent verifier different from owner "${action.owner}"`,
      );
    }
    action.status = 'verified';
    action.verifiedBy = verifierId;
    action.verifiedAt = now;
    return action;
  }

  detectOverdueActions(actions: PostmortemAction[], now: string): PostmortemAction[] {
    const nowMs = Date.parse(now);
    return actions.filter(
      (a) =>
        a.status !== 'completed' &&
        a.status !== 'verified' &&
        a.status !== 'cancelled' &&
        Date.parse(a.deadline) < nowMs,
    );
  }
}
