export type TaskPriority = 'low' | 'medium' | 'high' | 'critical';
export type AvailabilityStatus = 'available' | 'limited' | 'unavailable' | 'departed';

export interface Reviewer {
  reviewerId: string;
  role: string;
  /** Review categories this reviewer may handle, e.g. "retention", "sanctions". */
  categories: string[];
  qualifications: string[];
  /** Effort points the reviewer can carry at once. */
  capacityPoints: number;
  /** Hard cap on concurrently active tasks, independent of effort. */
  maxActiveTasks: number;
  availability: AvailabilityStatus;
}

export interface ReviewTask {
  taskId: string;
  /** Opaque reference only: evidence contents never enter this engine. */
  evidenceId: string;
  category: string;
  priority: TaskPriority;
  /** 1 (routine) to 5 (very complex). */
  complexity: number;
  estimatedEffortPoints: number;
  requiredQualifications: string[];
  deadline: string;
}

export type AssignmentStatus = 'active' | 'in_review' | 'completed' | 'reassigned' | 'released';

export interface AssignmentEvent {
  sequence: number;
  at: string;
  actorId: string;
  action: 'assigned' | 'review_started' | 'completed' | 'reassigned' | 'released';
  reviewerId: string;
  reason: string;
  approvedBy?: string;
}

export interface Assignment {
  assignmentId: string;
  taskId: string;
  reviewerId: string;
  status: AssignmentStatus;
  effortPoints: number;
  assignedAt: string;
  /** Store version at which this assignment was committed. */
  committedAtVersion: number;
  approvedBy?: string;
}

export interface CategoryRequirement {
  qualifications?: string[];
  roles?: string[];
}

export type StrategyName =
  | 'least_loaded'
  | 'weighted'
  | 'priority_aware'
  | 'deadline_aware'
  | 'category_based'
  | 'capacity_constrained';

export interface WorkloadConfig {
  /** Multiplier on effort per complexity step above 1. */
  complexityWeight: number;
  priorityWeights: Record<TaskPriority, number>;
  deadlinePressureWindowHours: number;
  /** Utilization percentage above which a reviewer counts as overloaded. */
  overloadThresholdPct: number;
  /** Weights for the `weighted` strategy score. */
  strategyWeights: { utilization: number; highPriority: number; deadlinePressure: number };
  categoryRequirements: Record<string, CategoryRequirement>;
  /** When true, explicit approval from `approvers` is needed to commit. */
  requireApproval: boolean;
  approvers: string[];
  /** When true, a recommendation computed on an older version is rejected instead of re-evaluated. */
  rejectStaleRecommendations: boolean;
}

export interface ReviewerWorkload {
  reviewerId: string;
  activeTaskIds: string[];
  activeTasks: number;
  totalEffort: number;
  remainingCapacity: number;
  highPriorityEffort: number;
  overdueAssignments: number;
  /** Active tasks due inside the configured deadline window. */
  upcomingDeadlines: number;
  /** Capped at 999 (MAX_UTILIZATION_PCT). */
  utilizationPct: number;
  overCapacity: boolean;
}

export interface EligibilityResult {
  reviewerId: string;
  eligible: boolean;
  reasons: string[];
}

export interface AssignmentRecommendation {
  taskId: string;
  reviewerId: string | null;
  strategy: StrategyName;
  effortPoints: number;
  explanation: string[];
  candidates: EligibilityResult[];
  basedOnVersion: number;
}

export interface UnassignableTask {
  taskId: string;
  reasons: string[];
}

export interface AssignmentPlan {
  strategy: StrategyName;
  recommendations: AssignmentRecommendation[];
  unassignable: UnassignableTask[];
}

export interface CapacityRecoveryResult {
  reassigned: { taskId: string; from: string; to: string }[];
  skippedActiveReview: { taskId: string; reviewerId: string }[];
  unassigned: UnassignableTask[];
}

export interface SpecializedBottleneck {
  category: string;
  pendingEffort: number;
  eligibleReviewers: string[];
  eligibleRemainingCapacity: number;
}

export interface CapacityReport {
  generatedAt: string;
  notice: string;
  totalPendingTasks: number;
  totalCapacity: number;
  availableCapacity: number;
  workloads: ReviewerWorkload[];
  overloadedReviewers: string[];
  unassignedTasks: UnassignableTask[];
  specializedBottlenecks: SpecializedBottleneck[];
  predictedShortage: { unassignedEffort: number; availableCapacity: number; shortfall: number };
  recommendedAdjustments: string[];
}
