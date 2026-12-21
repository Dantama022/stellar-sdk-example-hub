import { SLA_STAGES, SlaPolicy } from './types';

/** Returns problems; an empty array means the policy may be used. */
export function validatePolicy(p: unknown): string[] {
  const errors: string[] = [];
  if (!p || typeof p !== 'object') return ['policy must be an object'];
  const policy = p as Partial<SlaPolicy>;
  if (
    !policy.policyId ||
    typeof policy.policyId !== 'string' ||
    !/^[A-Za-z0-9_.-]{1,64}$/.test(policy.policyId)
  )
    errors.push('policyId must match [A-Za-z0-9_.-]{1,64}');
  if (!Number.isInteger(policy.version) || (policy.version as number) < 1)
    errors.push('version must be a positive integer');
  if (!policy.workflowType || typeof policy.workflowType !== 'string')
    errors.push('workflowType is required');
  if (typeof policy.enabled !== 'boolean') errors.push('enabled must be a boolean');
  if (policy.measure !== 'wall_clock') errors.push('measure must be "wall_clock"');
  const stages = policy.stages;
  if (!stages || typeof stages !== 'object' || Object.keys(stages).length === 0) {
    errors.push('at least one stage SLA is required');
    return errors;
  }
  for (const [name, sla] of Object.entries(stages)) {
    if (!SLA_STAGES.includes(name as never)) {
      errors.push(`unknown stage "${name}"`);
      continue;
    }
    if (!sla || !Number.isFinite(sla.maxDurationMs) || sla.maxDurationMs <= 0)
      errors.push(`${name}: maxDurationMs must be a positive finite number`);
    const w = sla?.warnAtRatio;
    if (w !== undefined && !(Number.isFinite(w) && w > 0 && w <= 1))
      errors.push(`${name}: warnAtRatio must be in (0, 1]`);
  }
  return errors;
}
