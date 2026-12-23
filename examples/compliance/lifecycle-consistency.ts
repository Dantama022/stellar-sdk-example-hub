import type { AuditDatasetInput } from './audit-validation-types';
import type { ValidationSeverity } from './audit-validation-types';

export interface LifecycleIssue { recordId: string; ruleId: string; severity: ValidationSeverity; description: string; relatedRecordIds?: string[]; suggestedRemediation: string; }

const ALLOWED: Record<string, Set<string>> = {
  'null->created': new Set(['decision_created', 'created']),
  'created->verification_complete': new Set(['initial_verification']),
  'verification_complete->evidence_review': new Set(['evidence_review']),
  'evidence_review->approved': new Set(['human_approval']),
  'evidence_review->rejected': new Set(['human_approval']),
  'approved->outcome_implemented': new Set(['outcome_implementation']),
  'rejected->outcome_implemented': new Set(['outcome_implementation']),
  'outcome_implemented->closed': new Set(['closure']),
  'rejected->appeal_submitted': new Set(['appeal_submission']),
  'approved->appeal_submitted': new Set(['appeal_submission']),
  'appeal_submitted->appeal_under_review': new Set(['appeal_reconsideration']),
  'appeal_under_review->appeal_resolved': new Set(['appeal_reconsideration']),
  'appeal_resolved->outcome_implemented': new Set(['outcome_implementation']),
  'appeal_resolved->revalidation_required': new Set(['revalidation']),
  'revalidation_required->evidence_review': new Set(['evidence_review']),
};

export function validateLifecycleConsistency(dataset: AuditDatasetInput): LifecycleIssue[] {
  const issues: LifecycleIssue[] = [];
  const byDecision = new Map<string, typeof dataset.events>();
  for (const e of dataset.events ?? []) {
    const arr = byDecision.get(e.decisionId) ?? [];
    arr.push(e);
    byDecision.set(e.decisionId, arr);
  }

  for (const [decisionId, events] of [...byDecision.entries()].sort()) {
    const sorted = [...events].sort((a, b) => {
      const t = Date.parse(a.timestamp) - Date.parse(b.timestamp);
      return t !== 0 ? t : a.eventId.localeCompare(b.eventId);
    });

    // duplicate transitions
    const seen = new Set<string>();
    for (const e of sorted) {
      const key = `${e.eventType}|${e.previousState}|${e.resultingState}|${e.timestamp}`;
      if (seen.has(key)) {
        issues.push({ recordId: e.eventId, ruleId: 'LIFE_DUPLICATE_TRANSITION', severity: 'warning', description: `Duplicate transition detected for event ${e.eventId} in decision ${decisionId}.`, suggestedRemediation: 'Remove duplicate events or confirm the repeated transition is intentional.' });
      }
      seen.add(key);
    }

    let prev: string | null = null;
    for (const e of sorted) {
      if (e.previousState !== prev && !(e.previousState == null && prev == null)) {
        issues.push({ recordId: e.eventId, ruleId: 'LIFE_PREVIOUS_STATE_MISMATCH', severity: 'error', description: `Event ${e.eventId} previousState ${String(e.previousState)} does not match expected ${String(prev)}.`, relatedRecordIds: [decisionId], suggestedRemediation: 'Rebuild the event chain so previousState matches the prior resultingState.' });
      }
      const transitionKey = `${String(e.previousState)}->${e.resultingState}`;
      const allowedTypes = ALLOWED[transitionKey];
      if (allowedTypes && !allowedTypes.has(e.eventType) && e.eventType !== 'correction') {
        issues.push({ recordId: e.eventId, ruleId: 'LIFE_INVALID_TRANSITION', severity: 'warning', description: `Event ${e.eventId} has unexpected type ${e.eventType} for transition ${transitionKey}.`, suggestedRemediation: 'Verify the event type and state transition are correct.' });
      }
      if (e.previousState === e.resultingState && e.eventType !== 'correction') {
        issues.push({ recordId: e.eventId, ruleId: 'LIFE_NOOP_TRANSITION', severity: 'warning', description: `Event ${e.eventId} does not change state (${e.resultingState}).`, suggestedRemediation: 'Confirm no-op transitions are intended or record the actual state change.' });
      }
      prev = e.resultingState;
    }

    const decision = (dataset.decisions ?? []).find((d) => d.decisionId === decisionId);
    if (decision && sorted.length > 0) {
      const finalState = sorted[sorted.length - 1].resultingState;
      if (decision.state !== finalState) {
        issues.push({ recordId: decisionId, ruleId: 'LIFE_STATE_DISAGREEMENT', severity: 'error', description: `Decision ${decisionId} state '${decision.state}' disagrees with final event state '${finalState}'.`, suggestedRemediation: 'Update decision state or append the missing lifecycle event.' });
      }
      // events outside recorded lifecycle (event before decision timestamp by a large margin) - use a simple check
      for (const e of sorted) {
        if (Date.parse(e.timestamp) < Date.parse(decision.timestamp) && e.eventType !== 'decision_created' && e.eventType !== 'created') {
          issues.push({ recordId: e.eventId, ruleId: 'LIFE_EVENT_OUTSIDE_LIFECYCLE', severity: 'warning', description: `Event ${e.eventId} occurs before decision ${decisionId} timestamp.`, suggestedRemediation: 'Confirm event timestamp and decision creation timestamp.' });
        }
      }
      // missing lifecycle transitions heuristic: created but jumps to closed
      const hasCreated = sorted.some((e) => e.resultingState === 'created');
      const hasClosed = sorted.some((e) => e.resultingState === 'closed');
      if (hasClosed && !hasCreated) {
        issues.push({ recordId: decisionId, ruleId: 'LIFE_MISSING_TRANSITION', severity: 'warning', description: `Decision ${decisionId} has closure but no creation event.`, suggestedRemediation: 'Add the missing lifecycle events for a complete audit trail.' });
      }
    }
  }
  return issues;
}
