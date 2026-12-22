import { EvidenceQualityInput } from './types';

export interface CompletenessResult {
  score: number;
  missingFieldRefs: string[];
  details: string[];
}

function lookupField(input: EvidenceQualityInput, field: string): { present: boolean; nullValue: boolean } {
  const parts = field.split('.');
  let current: unknown = input.metadata;
  for (const part of parts) {
    if (current === null || typeof current !== 'object' || Array.isArray(current)) {
      return { present: false, nullValue: false };
    }
    const record = current as Record<string, unknown>;
    if (!Object.prototype.hasOwnProperty.call(record, part)) {
      return { present: false, nullValue: false };
    }
    current = record[part];
  }
  if (current === null) {
    return { present: true, nullValue: true };
  }
  if (current === undefined || (typeof current === 'string' && current.trim() === '')) {
    return { present: false, nullValue: false };
  }
  return { present: true, nullValue: false };
}

export function assessCompleteness(input: EvidenceQualityInput): CompletenessResult {
  const required = input.requiredMetadataFields;
  if (required.length === 0) {
    return {
      score: 100,
      missingFieldRefs: [],
      details: ['No required metadata fields configured for this evidence category'],
    };
  }

  const missingFieldRefs: string[] = [];
  const details: string[] = [];
  let presentCount = 0;
  for (const field of required) {
    const found = lookupField(input, field);
    if (!found.present) {
      missingFieldRefs.push(`${input.evidenceId}.metadata.${field}`);
      details.push(`Missing required field: ${field}`);
    } else if (found.nullValue) {
      missingFieldRefs.push(`${input.evidenceId}.metadata.${field} (explicit_null)`);
      details.push(`Explicit null value for required field: ${field}`);
    } else {
      presentCount += 1;
    }
  }

  return {
    score: (presentCount / required.length) * 100,
    missingFieldRefs,
    details,
  };
}
