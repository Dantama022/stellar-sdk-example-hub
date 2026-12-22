import { evidenceKey } from './appeal-evidence-normalizer';
import {
  AssessmentConfig,
  ClaimBasis,
  NetworkObservationSource,
  NormalizedEvidence,
  ReliabilityResult,
  TransactionObservation,
  VerificationState,
} from './types';
import { ReviewDecision } from '../appeals/types';

/** Claim fields a transaction lookup can confirm. Everything else stays an assertion. */
const OBSERVABLE: Record<
  string,
  (o: Extract<TransactionObservation, { status: 'found' }>) => string
> = {
  source_account: (o) => o.sourceAccount,
  successful: (o) => String(o.successful),
  ledger: (o) => String(o.ledger),
};

async function observe(
  record: NormalizedEvidence,
  source: NetworkObservationSource | undefined,
): Promise<{ verification: VerificationState; claims: ClaimBasis[] }> {
  const supplied = record.submitted.claims.map<ClaimBasis>((c) => ({
    field: c.field,
    basis: 'externally_supplied',
  }));
  if (!source || !record.transactionHash || !record.network) {
    return { verification: 'not_independently_verifiable', claims: supplied };
  }
  let observation: TransactionObservation;
  try {
    observation = await source.lookupTransaction(record.network, record.transactionHash);
  } catch {
    observation = { status: 'unavailable' };
  }
  if (observation.status !== 'found') {
    return {
      verification:
        observation.status === 'not_found' ? 'not_found_on_network' : 'observation_unavailable',
      claims: supplied,
    };
  }
  const found = observation;
  const claims = record.submitted.claims.map<ClaimBasis>((c) =>
    Object.prototype.hasOwnProperty.call(OBSERVABLE, c.field)
      ? {
          field: c.field,
          basis: 'network_observed',
          matches: OBSERVABLE[c.field](found) === c.value.trim(),
        }
      : { field: c.field, basis: 'externally_supplied' },
  );
  const checked = claims.filter((c) => c.basis === 'network_observed');
  if (checked.some((c) => !c.matches)) {
    return { verification: 'contradicted_by_network_observation', claims };
  }
  return {
    verification:
      checked.length > 0 ? 'matches_network_observation' : 'not_independently_verifiable',
    claims,
  };
}

export async function checkReliability(
  records: readonly NormalizedEvidence[],
  decision: ReviewDecision,
  config: AssessmentConfig,
  source?: NetworkObservationSource,
): Promise<ReliabilityResult[]> {
  const results: ReliabilityResult[] = [];
  for (const record of records) {
    const { submitted } = record;
    const flags: ReliabilityResult['flags'] = [];
    const flag = (code: string, explanation: string): void => {
      flags.push({ code, explanation });
    };
    const p = submitted.provenance;
    if (!p?.submittedBy || !p.sourceSystem || !p.collectionMethod) {
      flag('missing_provenance', 'Submitter, source system or collection method is missing.');
    }
    if (!submitted.sourceRef || !config.trustedSourceSystems.includes(p?.sourceSystem ?? '')) {
      flag('unverifiable_source', 'No source reference from a configured source system.');
    }
    for (const issue of record.issues) {
      flag('malformed_reference', `${issue.field} is ${issue.code}.`);
    }
    if (record.network && record.network !== decision.network) {
      flag('wrong_network', `Evidence is for ${record.network}; decision is ${decision.network}.`);
    }
    if (
      record.transactionHash &&
      decision.transactionHash &&
      record.transactionHash !== decision.transactionHash.toLowerCase()
    ) {
      flag('inconsistent_transaction', 'Cites a different transaction from the decision.');
    }
    const reused = records.filter(
      (o) =>
        o !== record &&
        !!submitted.sourceRef &&
        o.submitted.sourceRef === submitted.sourceRef &&
        o.submitted.evidenceId !== submitted.evidenceId,
    );
    if (reused.length > 0) {
      flag(
        'suspicious_duplicate_reference',
        `Source reference also used by ${reused.map((o) => evidenceKey(o.submitted)).join(', ')}.`,
      );
    }
    const observed = await observe(record, source);
    results.push({
      evidenceKey: evidenceKey(submitted),
      ...observed,
      flags,
      requiresManualReview:
        flags.length > 0 || observed.verification !== 'matches_network_observation',
    });
  }
  return results;
}
