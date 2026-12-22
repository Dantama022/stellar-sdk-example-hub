/**
 * Minimal policy conflict check (ISSUE-507).
 *
 * Flags a genuine conflict only when two policies share the same scope and
 * produce contradictory actions (e.g. one permits, one blocks) for the same
 * condition. Policies applying to different scopes are not conflicts. A
 * small, representative slice of the full conflict analysis engine
 * described in the issue.
 */
export interface Policy {
  policyId: string;
  scope: string;
  condition: string;
  action: 'allow' | 'block';
}

export function findConflict(a: Policy, b: Policy): string | null {
  if (a.scope !== b.scope || a.condition !== b.condition) {
    return null;
  }
  if (a.action !== b.action) {
    return `Conflict between ${a.policyId} and ${b.policyId} on scope "${a.scope}"`;
  }
  return null;
}
