/**
 * Core types for the Compliance Evidence Lifecycle & Retention Policy Enforcement Engine (ISSUE-511).
 */

export type LifecycleState =
  | 'ACTIVE'
  | 'RETENTION_PENDING'
  | 'ELIGIBLE_FOR_ARCHIVAL'
  | 'ARCHIVED'
  | 'UNDER_LEGAL_HOLD'
  | 'ELIGIBLE_FOR_DISPOSAL'
  | 'DISPOSED'
  | 'EXPIRED'
  | 'REVIEW_REQUIRED';

export interface RetentionPolicy {
  readonly policyId: string;
  readonly version: string;
  readonly category: string;
  readonly retentionDays: number;
  readonly archiveAfterDays: number;
  readonly priority: number;
}

export interface LifecycleTransition {
  readonly fromState: LifecycleState;
  readonly toState: LifecycleState;
  readonly timestamp: string;
  readonly actor: string;
  readonly reason: string;
}

export interface LegalHoldRecord {
  readonly holdId: string;
  readonly evidenceId: string;
  readonly reason: string;
  readonly authorizedBy: string;
  readonly active: boolean;
  readonly createdAt: string;
  readonly releasedAt?: string;
}

export interface EvidenceLifecycleRecord {
  readonly evidenceId: string;
  readonly category: string;
  readonly createdAt: string;
  readonly retentionPolicyId: string;
  readonly retentionPolicyVersion: string;
  readonly retentionStartAt: string;
  readonly retentionExpiresAt: string;
  readonly state: LifecycleState;
  readonly archived: boolean;
  readonly archiveDestination?: string;
  readonly legalHoldActive: boolean;
  readonly unresolvedInvestigation: boolean;
  readonly transitionHistory: readonly LifecycleTransition[];
}

export interface LifecycleAuditEvent {
  readonly eventId: string;
  readonly evidenceId: string;
  readonly action: string;
  readonly actor: string;
  readonly allowed: boolean;
  readonly reason: string;
  readonly timestamp: string;
}

export interface LifecycleComplianceReport {
  readonly reportId: string;
  readonly generatedAt: string;
  readonly totalRecords: number;
  readonly activeCount: number;
  readonly underLegalHoldCount: number;
  readonly archivedCount: number;
  readonly eligibleForDisposalCount: number;
  readonly disposedCount: number;
  readonly auditEvents: readonly LifecycleAuditEvent[];
}
