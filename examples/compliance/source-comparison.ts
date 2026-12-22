import { NormalizedEvidenceRecord } from './evidence-normalizer';

export type ComparisonStrategy = 'exact' | 'numeric' | 'timestamp_tolerance' | 'set';

export interface ComparisonRule {
  field: string;
  required: boolean;
  strategy: ComparisonStrategy;
  toleranceMs?: number;
  blocking: boolean;
}

export type DiscrepancyCategory =
  | 'missing_evidence'
  | 'value_mismatch'
  | 'network_mismatch'
  | 'timestamp_mismatch'
  | 'duplicate_evidence'
  | 'unverifiable_source'
  | 'inconsistent_reference'
  | 'manual_review_required';

export interface FieldComparisonResult {
  field: string;
  status: 'match' | 'mismatch' | 'missing' | 'inconclusive';
  blocking: boolean;
  comparedEvidenceIds: string[];
  values: Record<string, unknown>;
  message: string;
}

export interface DiscrepancyRecord {
  discrepancyId: string;
  category: DiscrepancyCategory;
  severity: 'low' | 'medium' | 'high';
  blocking: boolean;
  field?: string;
  evidenceIds: string[];
  explanation: string;
}

function getField(record: NormalizedEvidenceRecord, field: string): unknown {
  if (field === 'transactionHash') return record.normalized.transactionHash;
  if (field === 'accountId') return record.normalized.accountId;
  if (field === 'network') return record.normalized.network;
  if (field === 'timestamp') return record.normalized.timestamp;
  return record.fields[field];
}

function isMissing(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

function valuesEqual(rule: ComparisonRule, a: unknown, b: unknown): boolean {
  switch (rule.strategy) {
    case 'exact':
      return String(a) === String(b);
    case 'numeric':
      return Number(a) === Number(b);
    case 'timestamp_tolerance': {
      const ta = Date.parse(String(a));
      const tb = Date.parse(String(b));
      if (Number.isNaN(ta) || Number.isNaN(tb)) return false;
      const tol = rule.toleranceMs ?? 0;
      return Math.abs(ta - tb) <= tol;
    }
    case 'set': {
      const aa = Array.isArray(a) ? a.map(String).sort() : [String(a)];
      const bb = Array.isArray(b) ? b.map(String).sort() : [String(b)];
      return JSON.stringify(aa) === JSON.stringify(bb);
    }
    default:
      return String(a) === String(b);
  }
}

export function compareRecords(
  records: NormalizedEvidenceRecord[],
  rules: ComparisonRule[],
): { fieldResults: FieldComparisonResult[]; discrepancies: DiscrepancyRecord[] } {
  const fieldResults: FieldComparisonResult[] = [];
  const discrepancies: DiscrepancyRecord[] = [];

  // Duplicate detection.
  const seen = new Map<string, string[]>();
  for (const r of records) {
    const key = `${r.sourceId}|${r.evidenceType}|${r.normalized.transactionHash || ''}|${r.normalized.accountId || ''}|${r.normalized.network || ''}`;
    const arr = seen.get(key) || [];
    arr.push(r.evidenceId);
    seen.set(key, arr);
  }
  for (const [key, ids] of seen.entries()) {
    if (ids.length > 1) {
      discrepancies.push({
        discrepancyId: `dup:${key}`,
        category: 'duplicate_evidence',
        severity: 'low',
        blocking: false,
        evidenceIds: ids,
        explanation: 'Duplicate evidence records detected for the same source and reference.',
      });
    }
  }

  for (const rule of rules) {
    const present = records.filter((r) => !isMissing(getField(r, rule.field)));
    const values: Record<string, unknown> = {};
    for (const r of records) values[r.evidenceId] = getField(r, rule.field);

    if (present.length === 0) {
      const status = rule.required ? 'missing' : 'inconclusive';
      fieldResults.push({
        field: rule.field,
        status,
        blocking: rule.required && rule.blocking,
        comparedEvidenceIds: records.map((r) => r.evidenceId),
        values,
        message: rule.required ? `Required field ${rule.field} is missing from all sources.` : `Optional field ${rule.field} is missing.`,
      });
      if (rule.required) {
        discrepancies.push({
          discrepancyId: `missing:${rule.field}`,
          category: 'missing_evidence',
          severity: rule.blocking ? 'high' : 'medium',
          blocking: rule.blocking,
          field: rule.field,
          evidenceIds: records.map((r) => r.evidenceId),
          explanation: `Required field ${rule.field} was not provided by any evidence source.`,
        });
      }
      continue;
    }

    if (present.length < records.length) {
      const missingIds = records.filter((r) => isMissing(getField(r, rule.field))).map((r) => r.evidenceId);
      discrepancies.push({
        discrepancyId: `missing:${rule.field}:${missingIds.join(',')}`,
        category: 'missing_evidence',
        severity: rule.required ? 'medium' : 'low',
        blocking: rule.required && rule.blocking,
        field: rule.field,
        evidenceIds: missingIds,
        explanation: `Field ${rule.field} is missing from some evidence sources.`,
      });
    }

    const baseline = present[0];
    const baselineValue = getField(baseline, rule.field);
    const mismatches = present.filter((r) => !valuesEqual(rule, baselineValue, getField(r, rule.field)));

    if (mismatches.length === 0) {
      fieldResults.push({
        field: rule.field,
        status: 'match',
        blocking: false,
        comparedEvidenceIds: present.map((r) => r.evidenceId),
        values,
        message: `Field ${rule.field} matches across sources.`,
      });
    } else {
      const category: DiscrepancyCategory =
        rule.field === 'network' ? 'network_mismatch'
          : rule.field === 'timestamp' ? 'timestamp_mismatch'
            : rule.field === 'transactionHash' || rule.field === 'accountId' ? 'inconsistent_reference'
              : 'value_mismatch';

      fieldResults.push({
        field: rule.field,
        status: 'mismatch',
        blocking: rule.blocking,
        comparedEvidenceIds: present.map((r) => r.evidenceId),
        values,
        message: `Field ${rule.field} differs across evidence sources.`,
      });
      discrepancies.push({
        discrepancyId: `mismatch:${rule.field}`,
        category,
        severity: rule.blocking ? 'high' : 'medium',
        blocking: rule.blocking,
        field: rule.field,
        evidenceIds: present.map((r) => r.evidenceId),
        explanation: `Conflicting values for ${rule.field} detected across independent sources.`,
      });
    }
  }

  return { fieldResults, discrepancies };
}
