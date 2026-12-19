import { Operation, Transaction } from '@stellar/stellar-sdk';
import { assertNotExpired, authorize, build, ExternalSigner, signUnchanged, Submitter, submitConfirmed } from '../../../_shared/execution';
import { JsonFetcher } from '../../../_shared/horizon';
import { acknowledgeDependencies, auditMerge } from './report';

export async function executeMerge(options: {
  source: string; destination: string; fee: bigint;
  confirm: (report: Awaited<ReturnType<typeof auditMerge>>) => Promise<string>;
  sign: ExternalSigner<Transaction>; server: Submitter; fetcher?: JsonFetcher;
}) {
  const audit = await auditMerge(options.source, options.destination, options.fee, options.fetcher);
  if (audit.status !== 'requires_review') throw new Error(`Merge rejected: ${audit.status}; ${audit.blockers.join('; ')}`);
  const phrase = `MERGE ${options.source} INTO ${options.destination} ON TESTNET`;
  if (await options.confirm(audit) !== phrase) throw new Error('Explicit confirmation and dependency review required');
  acknowledgeDependencies(audit);
  const fresh = await auditMerge(options.source, options.destination, options.fee, options.fetcher);
  if (fresh.status !== 'requires_review' || !fresh.source) throw new Error('Fresh audit rejected merge');
  if (JSON.stringify(fresh.source) !== JSON.stringify(audit.source) || JSON.stringify(fresh.destination) !== JSON.stringify(audit.destination)) throw new Error('Accounts changed; review a new audit');
  const tx = build(fresh.source.account, [Operation.accountMerge({ destination: options.destination })], options.fee);
  const signed = await signUnchanged(tx, options.sign);
  const final = await auditMerge(options.source, options.destination, options.fee, options.fetcher);
  if (final.status !== 'requires_review' || !final.source || JSON.stringify(final.source) !== JSON.stringify(fresh.source) || JSON.stringify(final.destination) !== JSON.stringify(fresh.destination)) throw new Error('State changed while signing; new confirmation required');
  assertNotExpired(signed);
  authorize(signed, final.source.account, 'high');
  // Network validation is authoritative; any failed/ambiguous submission must be reconciled by hash.
  return submitConfirmed(options.server, signed);
}
