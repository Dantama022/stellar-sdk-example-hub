import type { AuditDatasetInput } from './audit-validation-types';
import type { ValidationSeverity } from './audit-validation-types';

export interface StructuralIssue { recordId: string; ruleId: string; severity: ValidationSeverity; description: string; relatedRecordIds?: string[]; suggestedRemediation: string; }

const VALID_OUTCOMES = new Set(['approved', 'rejected', 'pending', 'appealed', 'remediated', 'unknown', 'closed']);
const VALID_EVENT_TYPES = new Set(['decision_created','initial_verification','evidence_review','human_approval','revalidation','appeal_submission','appeal_reconsideration','appeal_withdrawal','outcome_implementation','closure','correction','created']);

function isBlank(v: unknown): boolean { return v === null || v === undefined || (typeof v === 'string' && v.trim() === ''); }
function isIso(ts: string): boolean { return !Number.isNaN(Date.parse(ts)); }

export function validateStructure(dataset: AuditDatasetInput): StructuralIssue[] {
  const issues: StructuralIssue[] = [];
  const seenDecisionIds = new Set<string>();
  for (const d of dataset.decisions ?? []) {
    const id = d?.decisionId ?? '(missing-decision-id)';
    if (isBlank(d.decisionId)) issues.push({ recordId: id, ruleId: 'STRUCT_REQUIRED_FIELD', severity: 'error', description: 'Decision is missing decisionId.', suggestedRemediation: 'Provide a non-empty decisionId.' });
    if (isBlank(d.outcome)) issues.push({ recordId: id, ruleId: 'STRUCT_REQUIRED_FIELD', severity: 'error', description: `Decision ${id} is missing outcome.`, suggestedRemediation: 'Set outcome to a supported value.' });
    if (isBlank(d.state)) issues.push({ recordId: id, ruleId: 'STRUCT_REQUIRED_FIELD', severity: 'error', description: `Decision ${id} is missing state.`, suggestedRemediation: 'Set state to a supported value.' });
    if (isBlank(d.timestamp)) issues.push({ recordId: id, ruleId: 'STRUCT_REQUIRED_FIELD', severity: 'error', description: `Decision ${id} is missing timestamp.`, suggestedRemediation: 'Provide an ISO timestamp.' });
    else if (!isIso(d.timestamp)) issues.push({ recordId: id, ruleId: 'STRUCT_TIMESTAMP_FORMAT', severity: 'error', description: `Decision ${id} has invalid timestamp ${d.timestamp}.`, suggestedRemediation: 'Use an ISO-8601 timestamp.' });
    if (d.outcome && !VALID_OUTCOMES.has(d.outcome)) issues.push({ recordId: id, ruleId: 'STRUCT_ENUM_VALUE', severity: 'warning', description: `Decision ${id} has non-standard outcome '${d.outcome}'.`, suggestedRemediation: 'Use a documented outcome enum value.' });
    if (d.decisionId) {
      if (seenDecisionIds.has(d.decisionId)) issues.push({ recordId: id, ruleId: 'STRUCT_DUPLICATE_ID', severity: 'error', description: `Duplicate decisionId ${d.decisionId}.`, suggestedRemediation: 'Ensure decision identifiers are unique.' });
      seenDecisionIds.add(d.decisionId);
    }
  }

  const seenEventIds = new Set<string>();
  for (const e of dataset.events ?? []) {
    const id = e?.eventId ?? '(missing-event-id)';
    if (isBlank(e.eventId)) issues.push({ recordId: id, ruleId: 'STRUCT_REQUIRED_FIELD', severity: 'error', description: 'Event is missing eventId.', suggestedRemediation: 'Provide a non-empty eventId.' });
    if (isBlank(e.decisionId)) issues.push({ recordId: id, ruleId: 'STRUCT_REQUIRED_FIELD', severity: 'error', description: `Event ${id} is missing decisionId.`, suggestedRemediation: 'Reference an existing decisionId.' });
    if (isBlank(e.eventType)) issues.push({ recordId: id, ruleId: 'STRUCT_REQUIRED_FIELD', severity: 'error', description: `Event ${id} is missing eventType.`, suggestedRemediation: 'Provide a supported event type.' });
    if (isBlank(e.resultingState)) issues.push({ recordId: id, ruleId: 'STRUCT_REQUIRED_FIELD', severity: 'error', description: `Event ${id} is missing resultingState.`, suggestedRemediation: 'Provide resultingState.' });
    if (isBlank(e.timestamp)) issues.push({ recordId: id, ruleId: 'STRUCT_REQUIRED_FIELD', severity: 'error', description: `Event ${id} is missing timestamp.`, suggestedRemediation: 'Provide an ISO timestamp.' });
    else if (!isIso(e.timestamp)) issues.push({ recordId: id, ruleId: 'STRUCT_TIMESTAMP_FORMAT', severity: 'error', description: `Event ${id} has invalid timestamp ${e.timestamp}.`, suggestedRemediation: 'Use an ISO-8601 timestamp.' });
    if (e.eventType && !VALID_EVENT_TYPES.has(e.eventType)) issues.push({ recordId: id, ruleId: 'STRUCT_EVENT_TYPE', severity: 'warning', description: `Event ${id} has unsupported event type '${e.eventType}'.`, suggestedRemediation: 'Use a documented event type.' });
    if (e.eventId) {
      if (seenEventIds.has(e.eventId)) issues.push({ recordId: id, ruleId: 'STRUCT_DUPLICATE_ID', severity: 'error', description: `Duplicate eventId ${e.eventId}.`, suggestedRemediation: 'Ensure event identifiers are unique.' });
      seenEventIds.add(e.eventId);
    }
  }
  return issues;
}
