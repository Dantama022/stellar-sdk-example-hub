import { EnvironmentConfigurationRegistry } from './environment-config';
import {
  ApprovalState,
  DeploymentEnvironment,
  PolicyApprovalDecision,
} from './types';

export class ApprovalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApprovalError';
  }
}

export class ApprovalNotRequiredError extends ApprovalError {
  constructor() {
    super('This environment does not require deployment approval.');
    this.name = 'ApprovalNotRequiredError';
  }
}

export class UnauthorizedApprovalError extends ApprovalError {
  constructor(approverId: string) {
    super(`Approver "${approverId}" is not authorized for this environment.`);
    this.name = 'UnauthorizedApprovalError';
  }
}

export class SeparationOfDutiesError extends ApprovalError {
  constructor(approverId: string) {
    super(`Policy author "${approverId}" cannot approve their own deployment.`);
    this.name = 'SeparationOfDutiesError';
  }
}

export class DuplicateApprovalError extends ApprovalError {
  constructor(approverId: string) {
    super(`Approver "${approverId}" has already recorded a decision for this deployment.`);
    this.name = 'DuplicateApprovalError';
  }
}

export class ApprovalReasonRequiredError extends ApprovalError {
  constructor() {
    super('A rejection reason is required.');
    this.name = 'ApprovalReasonRequiredError';
  }
}

export class ApprovalStateError extends ApprovalError {
  constructor(message: string) {
    super(message);
    this.name = 'ApprovalStateError';
  }
}

export interface RecordApprovalDecisionInput {
  deploymentId: string;
  policyId: string;
  policyVersion: string;
  environment: DeploymentEnvironment;
  policyAuthor: string;
  approverId: string;
  decision: 'approved' | 'rejected';
  reason?: string;
  timestamp?: string;
}

function cloneState(state: ApprovalState): ApprovalState {
  return {
    ...state,
    eligibleApprovers: [...state.eligibleApprovers],
    decisions: state.decisions.map((decision) => ({ ...decision })),
  };
}

export class ApprovalManager {
  private readonly states = new Map<string, ApprovalState>();
  private readonly environments: EnvironmentConfigurationRegistry;
  private readonly clock: () => string;

  constructor(environments: EnvironmentConfigurationRegistry, clock?: () => string) {
    this.environments = environments;
    this.clock = clock ?? (() => new Date().toISOString());
  }

  private createState(input: RecordApprovalDecisionInput): ApprovalState {
    const config = this.environments.getConfiguration(input.environment);
    return {
      deploymentId: input.deploymentId,
      policyId: input.policyId,
      policyVersion: input.policyVersion,
      environment: input.environment,
      policyAuthor: input.policyAuthor,
      required: config.approval.required,
      minimumApprovals: config.approval.minimumApprovals,
      eligibleApprovers: [...config.approval.eligibleApprovers],
      enforceSeparationOfDuties: config.approval.enforceSeparationOfDuties,
      decisions: [],
      status: config.approval.required ? 'pending' : 'not_required',
    };
  }

  recordDecision(input: RecordApprovalDecisionInput): ApprovalState {
    if (!input.approverId || !input.approverId.trim()) {
      throw new ApprovalError('approverId is required.');
    }
    if (input.decision !== 'approved' && input.decision !== 'rejected') {
      throw new ApprovalError('decision must be "approved" or "rejected".');
    }

    const config = this.environments.getConfiguration(input.environment);
    if (!config.approval.required) {
      throw new ApprovalNotRequiredError();
    }
    if (!config.approval.eligibleApprovers.includes(input.approverId)) {
      throw new UnauthorizedApprovalError(input.approverId);
    }
    if (
      config.approval.enforceSeparationOfDuties &&
      input.approverId === input.policyAuthor
    ) {
      throw new SeparationOfDutiesError(input.approverId);
    }

    const existing = this.states.get(input.deploymentId);
    const state = existing ? cloneState(existing) : this.createState(input);

    if (state.status === 'approved' || state.status === 'rejected') {
      throw new ApprovalStateError(
        `Approval state for deployment "${input.deploymentId}" is already ${state.status}.`,
      );
    }
    if (state.decisions.some((decision) => decision.approverId === input.approverId)) {
      throw new DuplicateApprovalError(input.approverId);
    }
    if (
      input.decision === 'rejected' &&
      (typeof input.reason !== 'string' || !input.reason.trim())
    ) {
      throw new ApprovalReasonRequiredError();
    }

    const timestamp = input.timestamp ?? this.clock();
    const decision: PolicyApprovalDecision = {
      approverId: input.approverId,
      decision: input.decision,
      ...(input.reason ? { reason: input.reason } : {}),
      timestamp,
    };
    state.decisions.push(decision);

    if (input.decision === 'rejected') {
      state.status = 'rejected';
      state.rejectedAt = timestamp;
      state.rejectionReason = input.reason;
    } else {
      const approvedCount = new Set(
        state.decisions
          .filter((entry) => entry.decision === 'approved')
          .map((entry) => entry.approverId),
      ).size;
      if (approvedCount >= state.minimumApprovals) {
        state.status = 'approved';
        state.approvedAt = timestamp;
      }
    }

    this.states.set(input.deploymentId, cloneState(state));
    return cloneState(state);
  }

  getState(deploymentId: string): ApprovalState | null {
    const state = this.states.get(deploymentId);
    return state ? cloneState(state) : null;
  }

  isSatisfied(deploymentId: string, environment: DeploymentEnvironment): boolean {
    const config = this.environments.getConfiguration(environment);
    if (!config.approval.required) {
      return true;
    }
    return this.states.get(deploymentId)?.status === 'approved';
  }

  listStates(): ApprovalState[] {
    return Array.from(this.states.values()).map((state) => cloneState(state));
  }
}
