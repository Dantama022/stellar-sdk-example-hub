import { classifySeverity, hasBlockingDiscrepancy, summarizeDiscrepancies } from './discrepancy-classifier';
import {
  EvidenceRecord,
  EvidenceSource,
  NormalizedEvidenceRecord,
  normalizeEvidenceRecords,
} from './evidence-normalizer';
import { ComparisonRule, compareRecords, DiscrepancyRecord, FieldComparisonResult } from './source-comparison';

export interface NetworkObservation {
  source: 'stellar-network';
  retrievedAt: string;
  network: string;
  transactionHash?: string;
  transactionFound?: boolean;
  transactionSuccessful?: boolean;
  sourceAccount?: string;
  operationCount?: number;
  operationTypes?: string[];
  ledger?: number;
  accountId?: string;
  accountExists?: boolean;
  balances?: Array<{ asset: string; balance: string }>;
  error?: string;
}

export interface NetworkObservationProvider {
  observeTransaction(hash: string, network: string): Promise<NetworkObservation>;
  observeAccount(accountId: string, network: string): Promise<NetworkObservation>;
}

export interface CrossValidationReport {
  reportId: string;
  timestamp: string;
  evidenceSources: EvidenceSource[];
  records: NormalizedEvidenceRecord[];
  fieldsCompared: string[];
  fieldResults: FieldComparisonResult[];
  independentObservations: NetworkObservation[];
  matchingRecords: string[];
  conflictingRecords: string[];
  discrepancies: DiscrepancyRecord[];
  unavailableEvidence: Array<{ evidenceId: string; reason: string }>;
  overallStatus: 'verified' | 'conflicted' | 'inconclusive' | 'manual_review_required';
  summary: ReturnType<typeof summarizeDiscrepancies>;
  recommendedInvestigationSteps: string[];
}

export class HorizonObservationProvider implements NetworkObservationProvider {
  constructor(private readonly horizonUrl: string) {}

  async observeTransaction(hash: string, network: string): Promise<NetworkObservation> {
    const retrievedAt = new Date().toISOString();
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const sdk = require('@stellar/stellar-sdk');
      const server = new sdk.Horizon.Server(this.horizonUrl);
      const tx = await server.transactions().transaction(hash).call();
      const opsPage = await server.operations().forTransaction(hash).call();
      const opTypes = (opsPage.records || []).map((op: { type: string }) => op.type);
      return {
        source: 'stellar-network',
        retrievedAt,
        network,
        transactionHash: hash,
        transactionFound: true,
        transactionSuccessful: Boolean(tx.successful),
        sourceAccount: tx.source_account,
        operationCount: tx.operation_count,
        operationTypes: opTypes,
        ledger: tx.ledger_attr,
      };
    } catch (error) {
      return {
        source: 'stellar-network',
        retrievedAt,
        network,
        transactionHash: hash,
        transactionFound: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async observeAccount(accountId: string, network: string): Promise<NetworkObservation> {
    const retrievedAt = new Date().toISOString();
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const sdk = require('@stellar/stellar-sdk');
      const server = new sdk.Horizon.Server(this.horizonUrl);
      const account = await server.loadAccount(accountId);
      return {
        source: 'stellar-network',
        retrievedAt,
        network,
        accountId,
        accountExists: true,
        balances: (account.balances || []).map((b: Record<string, string>) => ({
          asset: b.asset_type === 'native' ? 'XLM' : `${b.asset_code}:${b.asset_issuer}`,
          balance: b.balance,
        })),
      };
    } catch (error) {
      return {
        source: 'stellar-network',
        retrievedAt,
        network,
        accountId,
        accountExists: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}

function observationToRecord(obs: NetworkObservation, index: number): EvidenceRecord | null {
  if (obs.error) return null;
  if (obs.transactionHash) {
    return {
      evidenceId: `network-observation:tx:${index}`,
      sourceId: 'stellar-network',
      evidenceType: 'transaction_observation',
      transactionHash: obs.transactionHash,
      network: obs.network,
      timestamp: obs.retrievedAt,
      fields: {
        successful: obs.transactionSuccessful,
        sourceAccount: obs.sourceAccount,
        operationCount: obs.operationCount,
        operationTypes: obs.operationTypes || [],
        ledger: obs.ledger,
      },
    };
  }
  if (obs.accountId) {
    return {
      evidenceId: `network-observation:acct:${index}`,
      sourceId: 'stellar-network',
      evidenceType: 'account_observation',
      accountId: obs.accountId,
      network: obs.network,
      timestamp: obs.retrievedAt,
      fields: {
        exists: obs.accountExists,
        balances: obs.balances || [],
      },
    };
  }
  return null;
}

export async function crossValidateEvidence(options: {
  sources: EvidenceSource[];
  records: EvidenceRecord[];
  rules: ComparisonRule[];
  network?: string;
  observationProvider?: NetworkObservationProvider;
  reportId?: string;
}): Promise<CrossValidationReport> {
  const timestamp = new Date().toISOString();
  const normalized = normalizeEvidenceRecords(options.records);
  const discrepancies: DiscrepancyRecord[] = [];

  // Normalization errors.
  for (const rec of normalized) {
    for (const err of rec.validationErrors) {
      discrepancies.push({
        discrepancyId: `invalid:${rec.evidenceId}:${err}`,
        category: err.toLowerCase().includes('network') ? 'network_mismatch' : 'inconsistent_reference',
        severity: 'high',
        blocking: true,
        evidenceIds: [rec.evidenceId],
        explanation: `Record ${rec.evidenceId} is malformed: ${err}`,
      });
    }
    const source = options.sources.find((s) => s.sourceId === rec.sourceId);
    if (!source) {
      discrepancies.push({
        discrepancyId: `unverifiable-source:${rec.evidenceId}`,
        category: 'unverifiable_source',
        severity: 'medium',
        blocking: false,
        evidenceIds: [rec.evidenceId],
        explanation: `Evidence ${rec.evidenceId} references unknown source ${rec.sourceId}.`,
      });
    }
  }

  // Independent network observations (authoritative on-chain facts when available).
  const observations: NetworkObservation[] = [];
  if (options.observationProvider && options.network) {
    const txHashes = Array.from(new Set(normalized.map((r) => r.normalized.transactionHash).filter((v): v is string => !!v)));
    const accountIds = Array.from(new Set(normalized.map((r) => r.normalized.accountId).filter((v): v is string => !!v)));
    for (const hash of txHashes) {
      observations.push(await options.observationProvider.observeTransaction(hash, options.network));
    }
    for (const accountId of accountIds) {
      observations.push(await options.observationProvider.observeAccount(accountId, options.network));
    }
  }

  const unavailableEvidence: Array<{ evidenceId: string; reason: string }> = [];
  for (const obs of observations) {
    if (obs.error) {
      unavailableEvidence.push({
        evidenceId: obs.transactionHash ? `tx:${obs.transactionHash}` : `acct:${obs.accountId}`,
        reason: obs.error,
      });
      discrepancies.push({
        discrepancyId: `unavailable:${obs.transactionHash || obs.accountId}`,
        category: 'manual_review_required',
        severity: 'medium',
        blocking: false,
        evidenceIds: [],
        explanation: `Independent network observation unavailable for ${obs.transactionHash || obs.accountId}: ${obs.error}`,
      });
    }
  }

  // Compare application/external records against each other and against network observations.
  const comparableRecords: NormalizedEvidenceRecord[] = [...normalized];
  observations.forEach((obs, idx) => {
    const synthetic = observationToRecord(obs, idx);
    if (synthetic) comparableRecords.push(normalizeEvidenceRecords([synthetic])[0]);
  });

  const { fieldResults, discrepancies: comparisonDiscrepancies } = compareRecords(comparableRecords, options.rules);
  discrepancies.push(...comparisonDiscrepancies);

  const classified = discrepancies.map(classifySeverity);
  const summary = summarizeDiscrepancies(classified);

  const conflictingIds = new Set(classified.flatMap((d) => d.evidenceIds));
  const matchingRecords = normalized.filter((r) => !conflictingIds.has(r.evidenceId)).map((r) => r.evidenceId);
  const conflictingRecords = normalized.filter((r) => conflictingIds.has(r.evidenceId)).map((r) => r.evidenceId);

  let overallStatus: CrossValidationReport['overallStatus'];
  if (classified.length === 0) {
    overallStatus = 'verified';
  } else if (hasBlockingDiscrepancy(classified)) {
    overallStatus = 'conflicted';
  } else if (unavailableEvidence.length > 0) {
    overallStatus = 'inconclusive';
  } else {
    overallStatus = 'manual_review_required';
  }

  const recommendedInvestigationSteps: string[] = [];
  if (unavailableEvidence.length > 0) recommendedInvestigationSteps.push('Retry unavailable independent network observations.');
  if (classified.some((d) => d.category === 'network_mismatch')) recommendedInvestigationSteps.push('Confirm evidence network context against intended transaction network.');
  if (classified.some((d) => d.category === 'value_mismatch' || d.category === 'inconsistent_reference')) {
    recommendedInvestigationSteps.push('Compare conflicting source records against authoritative on-chain data.');
  }
  if (classified.some((d) => d.category === 'missing_evidence')) recommendedInvestigationSteps.push('Collect missing evidence fields from the responsible source.');
  if (classified.some((d) => d.category === 'unverifiable_source')) recommendedInvestigationSteps.push('Verify source provenance and authority configuration.');
  if (recommendedInvestigationSteps.length === 0) recommendedInvestigationSteps.push('No action required; retain report for audit trail.');

  return {
    reportId: options.reportId || `cross-validation:${Date.now()}`,
    timestamp,
    evidenceSources: options.sources,
    records: normalized,
    fieldsCompared: options.rules.map((r) => r.field),
    fieldResults,
    independentObservations: observations,
    matchingRecords,
    conflictingRecords,
    discrepancies: classified,
    unavailableEvidence,
    overallStatus,
    summary,
    recommendedInvestigationSteps,
  };
}
