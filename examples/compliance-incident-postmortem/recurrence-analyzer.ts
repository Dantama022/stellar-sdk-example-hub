import {
  PostmortemRecord,
  RecurrenceIndicator,
  RootCauseCategory,
} from './types';

function extractWorkflowComponents(pm: PostmortemRecord): string[] {
  return Array.from(
    new Set(
      pm.timeline.events
        .map((e) => e.workflowComponent)
        .filter((c): c is string => Boolean(c)),
    ),
  );
}

function extractFailedControls(pm: PostmortemRecord): string[] {
  return pm.controlAssessment.findings
    .filter((f) => f.status === 'failed' || f.status === 'bypassed' || f.status === 'unavailable')
    .map((f) => f.controlId);
}

function extractConfirmedOrProbableCategories(pm: PostmortemRecord): RootCauseCategory[] {
  return Array.from(
    new Set(
      pm.rootCauseCandidates
        .filter((c) => c.conclusion === 'confirmed' || c.conclusion === 'probable')
        .map((c) => c.category),
    ),
  );
}

/**
 * Compares a postmortem against previously published postmortems using
 * structured attributes (root cause categories, failed control IDs, workflow
 * components) rather than text similarity.
 */
export function analyzeRecurrence(
  current: PostmortemRecord,
  previousPublished: PostmortemRecord[],
): RecurrenceIndicator[] {
  const currCategories = new Set(extractConfirmedOrProbableCategories(current));
  const currFailedControls = new Set(extractFailedControls(current));
  const currComponents = new Set(extractWorkflowComponents(current));

  const indicators: RecurrenceIndicator[] = [];

  for (const prev of previousPublished) {
    if (prev.postmortemId === current.postmortemId) continue;

    const prevCategories = extractConfirmedOrProbableCategories(prev);
    const prevFailedControls = extractFailedControls(prev);
    const prevComponents = extractWorkflowComponents(prev);

    const sharedRootCauseCategories = prevCategories.filter((c) => currCategories.has(c));
    const repeatedFailedControlIds = prevFailedControls.filter((id) =>
      currFailedControls.has(id),
    );
    const sharedWorkflowComponents = prevComponents.filter((comp) =>
      currComponents.has(comp),
    );

    if (
      sharedRootCauseCategories.length === 0 &&
      repeatedFailedControlIds.length === 0 &&
      sharedWorkflowComponents.length === 0
    ) {
      continue;
    }

    const prevCompletedCorrective = prev.actions.some(
      (a) =>
        a.kind === 'corrective' &&
        (a.status === 'completed' || a.status === 'verified'),
    );
    const recurrenceAfterCorrectiveAction =
      prevCompletedCorrective &&
      (sharedRootCauseCategories.length > 0 || repeatedFailedControlIds.length > 0);

    indicators.push({
      currentIncidentId: current.incidentId,
      previousPostmortemId: prev.postmortemId,
      previousIncidentId: prev.incidentId,
      sharedRootCauseCategories,
      repeatedFailedControlIds,
      sharedWorkflowComponents,
      recurrenceAfterCorrectiveAction,
      note: recurrenceAfterCorrectiveAction
        ? `Structured overlap with ${prev.postmortemId} occurred despite completed corrective action(s); review effectiveness.`
        : `Structured attribute overlap detected with ${prev.postmortemId}.`,
    });
  }

  return indicators;
}
