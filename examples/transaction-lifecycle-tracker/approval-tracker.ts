import { ApprovalAndSignatureStatus } from './types';

export function buildApprovalAndSignatureStatus(params: {
  applicationApprovalsReceived: number;
  applicationApprovalsRequired: number;
  applicationRejected?: boolean;
  stellarWeightCollected: number;
  stellarWeightRequired: number;
  envelopeFingerprint: string;
}): ApprovalAndSignatureStatus {
  const applicationRejected = Boolean(params.applicationRejected);
  const applicationApproved =
    !applicationRejected &&
    params.applicationApprovalsReceived >= params.applicationApprovalsRequired;
  const signaturesReady = params.stellarWeightCollected >= params.stellarWeightRequired;

  return {
    applicationApprovalsReceived: params.applicationApprovalsReceived,
    applicationApprovalsRequired: params.applicationApprovalsRequired,
    applicationApproved,
    applicationRejected,
    stellarWeightCollected: params.stellarWeightCollected,
    stellarWeightRequired: params.stellarWeightRequired,
    signaturesReady,
    envelopeFingerprint: params.envelopeFingerprint,
  };
}
