import { randomUUID } from 'crypto';
import { evaluateTransactionBeforeSigning } from '../transaction-policy-engine/decision-engine';
import { PolicyEvaluationReport } from '../transaction-policy-engine/types';
import { serializeDeterministically, verifyPolicyIntegrity } from './integrity-verifier';
import { PolicyStoreAdapter } from './policy-store';
import { EvaluationHistoryRecord, ReproductionResult } from './types';

export interface RecordEvaluationOptions {
  envelopeXdr?: string;
  networkPassphrase?: string;
  recordId?: string;
}

export class EvaluationHistoryManager {
  constructor(private readonly store: PolicyStoreAdapter) {}

  recordEvaluation(
    report: PolicyEvaluationReport,
    policyVersionId: string,
    policyContentHash: string,
    options: RecordEvaluationOptions = {},
  ): EvaluationHistoryRecord {
    const state = this.store.load();
    const record: EvaluationHistoryRecord = {
      recordId: options.recordId ?? randomUUID(),
      transactionHash: report.transactionHash,
      envelopeFingerprint: report.envelopeFingerprint,
      policyVersionId,
      policyContentHash,
      evaluatedAt: report.evaluatedAt,
      overallDecision: report.decision,
      ruleOutcomes: report.ruleResults,
      warnings: report.warningChecks.map((w) => `${w.ruleId}: ${w.reason}`),
      errors: report.errors,
      ...(options.envelopeXdr ? { envelopeXdr: options.envelopeXdr } : {}),
      ...(options.networkPassphrase ? { networkPassphrase: options.networkPassphrase } : {}),
    };

    state.evaluations.push(record);
    this.store.save(state);
    return record;
  }

  listEvaluations(): EvaluationHistoryRecord[] {
    return this.store.load().evaluations;
  }

  getEvaluation(recordId: string): EvaluationHistoryRecord | null {
    return this.store.load().evaluations.find((e) => e.recordId === recordId) ?? null;
  }

  reproduceEvaluation(
    recordId: string,
    overrideEnvelopeXdr?: string,
    overrideNetworkPassphrase?: string,
  ): ReproductionResult {
    const state = this.store.load();
    const record = state.evaluations.find((e) => e.recordId === recordId);
    if (!record) {
      return {
        recordId,
        mode: 'unavailable_evidence',
        policyIntegrityValid: false,
        recordedDecision: 'deny',
        reproducedDecision: null,
        differences: [`Evaluation record "${recordId}" was not found.`],
      };
    }

    const policyRecord = state.versions[record.policyVersionId];
    if (!policyRecord) {
      return {
        recordId,
        mode: 'unavailable_evidence',
        policyIntegrityValid: false,
        recordedDecision: record.overallDecision,
        reproducedDecision: null,
        differences: [`Referenced policy version "${record.policyVersionId}" is unavailable.`],
      };
    }

    const integrity = verifyPolicyIntegrity(policyRecord);
    const differences: string[] = [];
    if (!integrity.valid) {
      differences.push(integrity.note);
    }
    if (policyRecord.contentHash !== record.policyContentHash) {
      differences.push(
        `Policy hash mismatch: recorded ${record.policyContentHash}, stored ${policyRecord.contentHash}.`,
      );
    }

    const xdr = overrideEnvelopeXdr ?? record.envelopeXdr;
    const passphrase = overrideNetworkPassphrase ?? record.networkPassphrase;
    if (!xdr || !passphrase) {
      return {
        recordId,
        mode: 'unavailable_evidence',
        policyIntegrityValid: integrity.valid,
        recordedDecision: record.overallDecision,
        reproducedDecision: null,
        differences: [
          ...differences,
          'Transaction envelope XDR or network passphrase is unavailable for exact reproduction.',
        ],
      };
    }

    const reproducedReport = evaluateTransactionBeforeSigning(
      xdr,
      passphrase,
      policyRecord.policy,
      { evaluatedAt: record.evaluatedAt },
    );

    if (reproducedReport.decision !== record.overallDecision) {
      differences.push(
        `Decision changed: recorded "${record.overallDecision}", reproduced "${reproducedReport.decision}".`,
      );
    }
    if (
      serializeDeterministically(reproducedReport.ruleResults) !==
      serializeDeterministically(record.ruleOutcomes)
    ) {
      differences.push('Individual rule evaluation outcomes differ from recorded history.');
    }

    return {
      recordId,
      mode: differences.length === 0 ? 'exact_match' : 'difference_detected',
      policyIntegrityValid: integrity.valid,
      recordedDecision: record.overallDecision,
      reproducedDecision: reproducedReport.decision,
      differences,
      reproducedReport,
    };
  }
}
