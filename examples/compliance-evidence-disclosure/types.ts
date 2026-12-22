export interface DisclosureRequest {
  id: string;
  evidenceId: string;
  recipientId: string;
  purpose: string;
  requestedFields: string[];
  status?: string;
}

export interface RedactionRule {
  id: string;
  operation: 'remove' | 'mask' | 'replace';
  targetFields: string[];
  recipientTypes: string[];
}

export interface Recipient {
  id: string;
  name: string;
  classification: string;
  permissions: string[];
}

export interface ApprovalWorkflow {
  requestId: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewerId: string;
  reason: string;
  timestamp: Date;
}
