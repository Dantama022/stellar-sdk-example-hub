import { EvidenceQualityInput, IntegrityVerificationResult } from './types';

export interface IntegrityResult {
  result: IntegrityVerificationResult;
  score: number;
  explanation: string;
}

export function verifyIntegrity(input: EvidenceQualityInput): IntegrityResult {
  const integrity = input.integrity;
  const hashMismatch =
    integrity.expectedHash !== undefined &&
    integrity.actualHash !== undefined &&
    integrity.expectedHash.toLowerCase() !== integrity.actualHash.toLowerCase();

  if (hashMismatch) {
    return {
      result: 'failed',
      score: 0,
      explanation:
        'Integrity hash mismatch: expected hash and actual hash differ; ' +
        'override of declared integrity result to failed',
    };
  }

  switch (integrity.result) {
    case 'verified':
      return {
        result: 'verified',
        score: 100,
        explanation: integrity.reason ?? 'Source hash or signature verification succeeded',
      };
    case 'not_applicable':
      return {
        result: 'not_applicable',
        score: 100,
        explanation: integrity.reason ?? 'Integrity verification not applicable to this evidence type',
      };
    case 'unavailable':
      return {
        result: 'unavailable',
        score: 40,
        explanation: integrity.reason ?? 'Integrity verifier unavailable; verification pending',
      };
    case 'failed':
      return {
        result: 'failed',
        score: 0,
        explanation: integrity.reason ?? 'Integrity verification failed',
      };
  }
}
