import { FindingError, FindingsRegistry } from './qa-findings';
import { Actor, Finding, VerificationRecord } from './types';

function cycle(f: Finding): number {
  return f.audit.filter((e) => e.toStatus === 'reopened').length;
}

/**
 * Independent verification of implemented remediation. A failure reopens the finding; every
 * verification result is kept. The verifier may not be the owner or anyone who implemented an action.
 */
export function verifyRemediation(
  reg: FindingsRegistry,
  findingId: string,
  input: { expectedOutcome: string; actualOutcome: string; evidenceRefs: string[] },
  actor: Actor,
): VerificationRecord {
  const f = reg.get(findingId);
  if (f.status !== 'remediation_implemented' && f.status !== 'verified') {
    throw new FindingError(
      'invalid_transition',
      `Finding "${findingId}" is ${f.status}; nothing to verify`,
    );
  }
  reg.authorize(actor, 'verified');
  const implementers = f.remediationActions.map((a) => a.implementedBy).filter(Boolean);
  if (actor.actorId === f.ownerId || implementers.includes(actor.actorId)) {
    throw new FindingError(
      'unauthorized_transition',
      `${actor.actorId} is not independent of the remediation`,
    );
  }
  if (!input.evidenceRefs.length) {
    throw new FindingError(
      'verification_required',
      'Verification requires documented evidence of corrective action',
    );
  }
  const failures: string[] = [];
  if (input.expectedOutcome.trim() !== input.actualOutcome.trim()) {
    failures.push(`expected "${input.expectedOutcome}" but observed "${input.actualOutcome}"`);
  }
  for (const a of f.remediationActions) {
    if (a.status !== 'completed') failures.push(`action ${a.actionId} not completed`);
    else if (!a.evidenceRefs.length) failures.push(`action ${a.actionId} has no evidence`);
  }
  const record: VerificationRecord = {
    sequence: f.verifications.length,
    verifierId: actor.actorId,
    ...input,
    evidenceRefs: [...input.evidenceRefs],
    passed: failures.length === 0,
    failures,
    cycle: cycle(f),
    at: reg.clock(),
  };
  f.verifications.push(record);
  if (!record.passed) {
    reg.transition(
      f,
      'reopened',
      actor,
      `verification ${record.sequence} failed: ${failures.join('; ')}`,
    );
  } else if (f.status === 'remediation_implemented') {
    reg.transition(f, 'verified', actor, `verification ${record.sequence} passed`);
  } else {
    reg.audit(
      f,
      actor.actorId,
      'additional_verification',
      `verification ${record.sequence} passed`,
    );
  }
  return record;
}

export function closeFinding(reg: FindingsRegistry, findingId: string, actor: Actor): Finding {
  const f = reg.get(findingId);
  if (f.status === 'closed')
    throw new FindingError('duplicate_closure', `Finding "${findingId}" is already closed`);
  const passed = f.verifications.filter((v) => v.passed && v.cycle === cycle(f)).length;
  if (f.status !== 'verified' || passed < reg.config.requiredVerifications) {
    throw new FindingError(
      'verification_required',
      `Finding "${findingId}" needs ${reg.config.requiredVerifications} passed verification(s) in this cycle (has ${passed}, status ${f.status})`,
    );
  }
  reg.transition(f, 'closed', actor, `closed after ${passed} passed verification(s)`);
  f.resolvedAt = reg.clock();
  return f;
}

export function reopenFinding(
  reg: FindingsRegistry,
  findingId: string,
  reason: string,
  actor: Actor,
): Finding {
  const f = reg.get(findingId);
  if (!reason.trim()) throw new FindingError('invalid_input', 'Reopening requires a reason');
  reg.transition(f, 'reopened', actor, reason);
  f.resolvedAt = undefined;
  return f;
}
