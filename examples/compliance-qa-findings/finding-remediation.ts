import { FindingError, FindingsRegistry } from './qa-findings';
import { Actor, Finding, FindingStatus, RecurrenceGroup } from './types';

const OPEN_FOR_REASSIGNMENT: FindingStatus[] = [
  'assigned',
  'investigating',
  'remediation_proposed',
  'remediation_approved',
];

function requireOwner(f: Finding, actor: Actor): void {
  if (!f.ownerId)
    throw new FindingError('missing_owner', `Finding "${f.findingId}" has no remediation owner`);
  if (actor.actorId !== f.ownerId) {
    throw new FindingError(
      'unauthorized_transition',
      `${actor.actorId} is not the owner (${f.ownerId}) of "${f.findingId}"`,
    );
  }
}

/** Assigns an owner, or reassigns one while remediation is still open. */
export function assignOwner(
  reg: FindingsRegistry,
  findingId: string,
  ownerId: string,
  actor: Actor,
  reason = 'initial assignment',
): Finding {
  const f = reg.get(findingId);
  if (!ownerId?.trim()) throw new FindingError('missing_owner', 'ownerId is required');
  if (f.status === 'classified' || f.status === 'reopened') {
    if (!f.category)
      throw new FindingError(
        'invalid_transition',
        `Finding "${findingId}" must be classified first`,
      );
    f.ownerId = ownerId;
    reg.transition(f, 'assigned', actor, `owner ${ownerId}: ${reason}`);
    return f;
  }
  if (!OPEN_FOR_REASSIGNMENT.includes(f.status)) {
    throw new FindingError('invalid_transition', `Cannot assign an owner in status ${f.status}`);
  }
  reg.authorize(actor, 'assigned');
  if (f.ownerId === ownerId)
    throw new FindingError('invalid_input', `${ownerId} already owns "${findingId}"`);
  reg.audit(f, actor.actorId, 'reassigned', `${f.ownerId} -> ${ownerId}: ${reason}`);
  f.ownerId = ownerId;
  return f;
}

export function setTargetDate(
  reg: FindingsRegistry,
  findingId: string,
  targetDate: string,
  actor: Actor,
): Finding {
  const f = reg.get(findingId);
  if (!Number.isFinite(Date.parse(targetDate)))
    throw new FindingError('invalid_input', 'Invalid target date');
  reg.authorize(actor, 'assigned');
  reg.audit(f, actor.actorId, 'target_date_set', `${f.targetDate ?? 'none'} -> ${targetDate}`);
  f.targetDate = targetDate;
  return f;
}

export function addDependency(
  reg: FindingsRegistry,
  findingId: string,
  dependencyId: string,
  description: string,
  actor: Actor,
): Finding {
  const f = reg.get(findingId);
  requireOwner(f, actor);
  if (f.dependencies.some((d) => d.dependencyId === dependencyId)) {
    throw new FindingError('invalid_input', `Dependency "${dependencyId}" already recorded`);
  }
  f.dependencies.push({ dependencyId, description, resolved: false });
  reg.audit(f, actor.actorId, 'dependency_added', `${dependencyId}: ${description}`);
  return f;
}

export function resolveDependency(
  reg: FindingsRegistry,
  findingId: string,
  dependencyId: string,
  actor: Actor,
): Finding {
  const f = reg.get(findingId);
  requireOwner(f, actor);
  const d = f.dependencies.find((x) => x.dependencyId === dependencyId);
  if (!d) throw new FindingError('not_found', `Unknown dependency "${dependencyId}"`);
  d.resolved = true;
  reg.audit(f, actor.actorId, 'dependency_resolved', dependencyId);
  return f;
}

export function startInvestigation(
  reg: FindingsRegistry,
  findingId: string,
  actor: Actor,
): Finding {
  const f = reg.get(findingId);
  requireOwner(f, actor);
  reg.transition(f, 'investigating', actor, 'investigation started');
  return f;
}

export function proposeRemediation(
  reg: FindingsRegistry,
  findingId: string,
  actions: { actionId: string; description: string }[],
  actor: Actor,
): Finding {
  const f = reg.get(findingId);
  requireOwner(f, actor);
  if (!actions.length)
    throw new FindingError('invalid_input', 'At least one remediation action is required');
  reg.transition(
    f,
    'remediation_proposed',
    actor,
    `proposed ${actions.map((a) => a.actionId).join(', ')}`,
  );
  for (const a of actions) f.remediationActions.push({ ...a, status: 'planned', evidenceRefs: [] });
  return f;
}

export function approveRemediation(
  reg: FindingsRegistry,
  findingId: string,
  actor: Actor,
): Finding {
  const f = reg.get(findingId);
  if (actor.actorId === f.ownerId) {
    throw new FindingError(
      'unauthorized_transition',
      'Owner cannot approve their own remediation plan',
    );
  }
  reg.transition(f, 'remediation_approved', actor, 'remediation plan approved');
  return f;
}

export function completeAction(
  reg: FindingsRegistry,
  findingId: string,
  actionId: string,
  evidenceRefs: string[],
  actor: Actor,
): Finding {
  const f = reg.get(findingId);
  requireOwner(f, actor);
  if (f.status !== 'remediation_approved') {
    throw new FindingError(
      'invalid_transition',
      `Actions can only be completed after approval (status ${f.status})`,
    );
  }
  const a = f.remediationActions.find((x) => x.actionId === actionId);
  if (!a) throw new FindingError('not_found', `Unknown action "${actionId}"`);
  a.status = 'completed';
  a.implementedBy = actor.actorId;
  a.evidenceRefs = [...evidenceRefs];
  a.completedAt = reg.clock();
  reg.audit(
    f,
    actor.actorId,
    'action_completed',
    `${actionId} (${evidenceRefs.length} evidence ref(s))`,
  );
  return f;
}

/** Marks remediation implemented. This does NOT close the finding: independent verification must follow. */
export function markImplemented(reg: FindingsRegistry, findingId: string, actor: Actor): Finding {
  const f = reg.get(findingId);
  requireOwner(f, actor);
  const open = f.dependencies.filter((d) => !d.resolved).map((d) => d.dependencyId);
  if (open.length)
    throw new FindingError('invalid_transition', `Outstanding dependencies: ${open.join(', ')}`);
  if (!f.remediationActions.some((a) => a.status === 'completed')) {
    throw new FindingError('invalid_transition', 'No remediation action has been completed');
  }
  reg.transition(
    f,
    'remediation_implemented',
    actor,
    'remediation implemented; awaiting independent verification',
  );
  return f;
}

export function overdueFindings(reg: FindingsRegistry, now: string): Finding[] {
  const t = Date.parse(now);
  return reg
    .list()
    .filter((f) => f.targetDate && Date.parse(f.targetDate) < t && f.status !== 'closed');
}

/** Flags overdue findings as escalated; each finding is escalated (and audited) once. */
export function escalateOverdue(reg: FindingsRegistry, now: string, actor: Actor): string[] {
  const escalated: string[] = [];
  for (const f of overdueFindings(reg, now)) {
    if (f.escalated) continue;
    f.escalated = true;
    reg.audit(
      f,
      actor.actorId,
      'escalated_overdue',
      `target ${f.targetDate} passed; status ${f.status}, owner ${f.ownerId ?? 'none'}`,
    );
    escalated.push(f.findingId);
  }
  return escalated;
}

/**
 * Groups classified findings by category and policy version. `possibleSystemicWeakness` marks
 * recurring groups spanning several evidence records where one workflow also recurs. It points at
 * controls to examine and is not evidence of misconduct.
 */
export function analyzeRecurrence(findings: Finding[], threshold: number): RecurrenceGroup[] {
  const classified = findings.filter((f) => f.category);
  const groups = new Map<string, Finding[]>();
  for (const f of classified) {
    const key = `${f.category}@${f.policyId}:${f.policyVersion}`;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  return [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, fs]) => {
      const workflowCounts: Record<string, number> = {};
      for (const f of fs)
        if (f.workflowId) workflowCounts[f.workflowId] = (workflowCounts[f.workflowId] ?? 0) + 1;
      const evidenceIds = [...new Set(fs.map((f) => f.evidenceId))].sort();
      const recurring = fs.length >= threshold;
      return {
        key,
        category: fs[0].category!,
        policyVersion: `${fs[0].policyId}:${fs[0].policyVersion}`,
        count: fs.length,
        frequency: Math.round((fs.length / classified.length) * 1000) / 1000,
        findingIds: fs.map((f) => f.findingId).sort(),
        evidenceIds,
        workflowCounts,
        recurring,
        possibleSystemicWeakness:
          recurring &&
          evidenceIds.length > 1 &&
          Object.values(workflowCounts).some((n) => n >= threshold),
      };
    });
}
