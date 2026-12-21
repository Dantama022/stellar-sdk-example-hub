import { NetworkLookup, Reconciliation, WorkflowCheckpoint } from './types';

/**
 * Compares stored state with what the network reports. Lookup errors are
 * treated as UNCERTAINTY ("unavailable"), never as proof that nothing was submitted.
 */
export async function reconcile(
  cp: WorkflowCheckpoint,
  lookup: NetworkLookup,
  nowUnix: number = Math.floor(Date.now() / 1000),
): Promise<Reconciliation> {
  const hashes = [
    ...new Set([...(cp.txHash ? [cp.txHash] : []), ...cp.submissionAttempts.map((a) => a.txHash)]),
  ];
  const evidence: string[] = [];
  const expired = !!cp.timeBounds && cp.timeBounds.maxTime > 0 && nowUnix > cp.timeBounds.maxTime;
  if (expired)
    evidence.push(`time bounds expired (maxTime ${cp.timeBounds?.maxTime} < now ${nowUnix})`);

  let sequenceConflict = false;
  let status: Reconciliation['status'] = hashes.length ? 'not_found' : 'no_hash';
  let anyError = false;

  for (const hash of hashes) {
    try {
      const r = await lookup.getTransaction(hash);
      evidence.push(
        `${hash.slice(0, 12)}…: ${r.status}${r.ledger ? ` in ledger ${r.ledger}` : ''}`,
      );
      if (r.status === 'SUCCESS') status = 'confirmed';
      else if (r.status === 'FAILED' && status !== 'confirmed') status = 'failed_on_network';
    } catch (e) {
      anyError = true;
      evidence.push(`${hash.slice(0, 12)}…: lookup unavailable (${(e as Error).message})`);
    }
  }
  if (anyError && status !== 'confirmed' && status !== 'failed_on_network') status = 'unavailable';

  if (status !== 'confirmed' && cp.txSequence) {
    try {
      const accountSeq = BigInt(await lookup.getAccountSequence(cp.sourceAccount));
      if (accountSeq >= BigInt(cp.txSequence)) {
        sequenceConflict = true;
        evidence.push(
          `account sequence ${accountSeq} >= transaction sequence ${cp.txSequence}: that sequence is already consumed`,
        );
      }
    } catch (e) {
      evidence.push(`account sequence unavailable (${(e as Error).message})`);
    }
  }
  return { status, hashesChecked: hashes, sequenceConflict, expired, evidence };
}
