import { assessmentById } from './freshness-evaluator';
import { fieldPresence, stableStringify } from './normalizer';
import {
  ConsistencyFinding,
  ConsistencyRule,
  ConsistencyRuleId,
  EvidenceRecord,
  EvidenceRecordId,
  FieldPresence,
  FieldValueObservation,
  FreshnessResult,
  MatchResult,
  ReconciliationStatus,
} from './types';

export const CONSISTENCY_RULE_VERSION = '1.0.0';

export const DEFAULT_CONSISTENCY_RULES: ConsistencyRule[] = [
  {
    ruleId: 'transaction_hash_agreement',
    description: 'Transaction hashes across sources must refer to the same normalized hash.',
    field: 'transactionHash',
    categories: [
      'transaction_record',
      'transaction_operation_result',
      'contract_invocation_result',
      'compliance_evaluation_record',
    ],
    strategies: ['transaction_hash', 'ledger_sequence'],
    enabled: true,
  },
  {
    ruleId: 'network_identity_agreement',
    description: 'Evidence associated with one match must identify the same normalized network.',
    field: 'network',
    enabled: true,
  },
  {
    ruleId: 'ledger_sequence_agreement',
    description: 'Ledger sequence references for related evidence must agree.',
    field: 'ledgerSequence',
    enabled: true,
  },
  {
    ruleId: 'account_identifier_agreement',
    description: 'Account references for related evidence must agree.',
    field: 'accountRef',
    enabled: true,
  },
  {
    ruleId: 'balance_snapshot_consistency',
    description: 'Account balance snapshots from multiple sources must agree when sufficiently fresh.',
    field: 'balance',
    categories: ['account_balance'],
    strategies: ['account_snapshot', 'ledger_sequence'],
    minFreshnessMs: 6 * 60 * 60 * 1000,
    maxObservationDeltaMs: 30 * 60 * 1000,
    enabled: true,
  },
  {
    ruleId: 'asset_identifier_consistency',
    description: 'Asset identifiers must preserve identical code and issuer across sources.',
    field: 'asset',
    categories: ['account_balance', 'asset_metadata', 'trustline_authorization'],
    enabled: true,
  },
  {
    ruleId: 'transaction_outcome_consistency',
    description: 'Transaction success or failure outcome must agree across sources.',
    field: 'successful',
    categories: ['transaction_record', 'transaction_operation_result'],
    strategies: ['transaction_hash', 'ledger_sequence'],
    enabled: true,
  },
  {
    ruleId: 'contract_state_observation_consistency',
    description: 'Contract state observations for the same key and ledger must agree.',
    field: 'value',
    categories: ['soroban_contract_state'],
    strategies: ['contract_state', 'ledger_sequence'],
    enabled: true,
  },
  {
    ruleId: 'evidence_timestamp_compatibility',
    description: 'Observation timestamps must fall within an acceptable comparison window.',
    field: 'observedAt',
    maxObservationDeltaMs: 60 * 1000,
    enabled: true,
  },
];

export function extractFieldValue(
  record: EvidenceRecord,
  field: string,
): { value: unknown; presence: FieldPresence } {
  if (field === 'successful') {
    const direct = fieldPresence(record.payload, 'successful');
    if (direct !== 'missing') {
      return { value: record.payload.successful, presence: direct };
    }
    const status = fieldPresence(record.payload, 'status');
    if (status !== 'missing') {
      return {
        value: record.payload.status === 'SUCCESS' || record.payload.status === 'success',
        presence: status,
      };
    }
    return { value: undefined, presence: 'missing' };
  }

  const topLevel = record as unknown as Record<string, unknown>;
  const topPresence = fieldPresence(topLevel, field);
  if (topPresence !== 'missing') {
    return { value: topLevel[field], presence: topPresence };
  }

  const payloadPresence = fieldPresence(record.payload, field);
  return { value: record.payload[field], presence: payloadPresence };
}

function actionsFor(classification: ReconciliationStatus, ruleId: ConsistencyRuleId): string[] {
  switch (classification) {
    case 'inconsistent':
      return [
        `Review ${ruleId} conflict with preserved source-specific values`,
        'Request additional retrieval or an explicit manual resolution decision',
        'Do not silently select an authoritative source',
      ];
    case 'stale':
      return [`Re-fetch evidence before applying ${ruleId}`, 'Keep stale evidence separated from conflicts'];
    case 'incomplete':
      return ['Retrieve missing evidence fields from the identified sources'];
    case 'ambiguous':
      return ['Disambiguate entity identity or observation window before comparison'];
    case 'unverifiable':
      return ['Obtain comparable evidence from at least two available sources'];
    case 'consistent':
      return ['No remediation required'];
  }
}

export function evaluateConsistency(
  records: EvidenceRecord[],
  matchResult: MatchResult,
  freshness: FreshnessResult,
  rules: ConsistencyRule[] = DEFAULT_CONSISTENCY_RULES,
  ruleVersion: string = CONSISTENCY_RULE_VERSION,
): ConsistencyFinding[] {
  const recordById = new Map(records.map((r) => [r.evidenceId, r]));
  const freshnessById = assessmentById(freshness);
  const findings: ConsistencyFinding[] = [];
  let counter = 0;

  for (const rule of rules) {
    if (!rule.enabled) {
      continue;
    }
    for (const group of matchResult.groups) {
      if (rule.strategies && !rule.strategies.includes(group.strategyId)) {
        continue;
      }
      const groupRecords = Array.from(
        new Set(group.evidenceIds.map((id) => recordById.get(id)).filter((r): r is EvidenceRecord => !!r)),
      );
      if (rule.categories && !groupRecords.some((r) => rule.categories?.includes(r.category))) {
        continue;
      }
      const filteredRecords = rule.categories
        ? groupRecords.filter((r) => rule.categories?.includes(r.category))
        : groupRecords;
      if (new Set(filteredRecords.map((r) => r.sourceSystem)).size < 2) {
        continue;
      }

      const observations: FieldValueObservation[] = filteredRecords.map((record) => {
        const extracted = extractFieldValue(record, rule.field);
        return {
          sourceSystem: record.sourceSystem,
          evidenceId: record.evidenceId,
          value: extracted.value,
          presence: extracted.presence,
          observedAt: record.observedAt,
        };
      });

      const present = observations.filter((o) => o.presence === 'present' && o.value !== undefined);
      const missingOrNull = observations.filter(
        (o) => o.presence === 'missing' || o.presence === 'explicit_null',
      );
      const distinctPresent = Array.from(
        new Map(present.map((o) => [stableStringify(o.value), o])).values(),
      );
      const observationTimes = filteredRecords.map((r) => Date.parse(r.observedAt));
      const observationSpreadMs =
        observationTimes.length > 0 ? Math.max(...observationTimes) - Math.min(...observationTimes) : 0;
      const staleRecords = filteredRecords.filter(
        (r) => freshnessById.get(r.evidenceId)?.status !== 'fresh',
      );

      let classification: ReconciliationStatus;
      let explanation: string;

      if (rule.maxObservationDeltaMs !== undefined && observationSpreadMs > rule.maxObservationDeltaMs) {
        classification = 'stale';
        explanation =
          `${rule.description} Observation timestamps differ by ${observationSpreadMs}ms, ` +
          `exceeding the ${rule.maxObservationDeltaMs}ms rule window; treat as timing divergence rather than a value conflict.`;
      } else if (distinctPresent.length > 1) {
        if (rule.minFreshnessMs !== undefined && staleRecords.length > 0) {
          classification = 'stale';
          explanation =
            `${rule.description} Conflicting values exist, but ${staleRecords.length} record(s) are stale ` +
            `and below the ${rule.minFreshnessMs}ms freshness requirement for ${rule.ruleId}; ` +
            're-fetch before classifying as inconsistent.';
        } else if (group.ambiguous) {
          classification = 'ambiguous';
          explanation =
            `${rule.description} Conflicting values were found in an ambiguous match: ` +
            group.ambiguityReasons.join('; ');
        } else {
          classification = 'inconsistent';
          explanation =
            `${rule.description} Found ${distinctPresent.length} distinct values for ${rule.field}: ` +
            distinctPresent.map((o) => `${o.sourceSystem}=${String(o.value)}`).join(', ');
        }
      } else if (missingOrNull.length > 0 && distinctPresent.length === 1) {
        classification = 'incomplete';
        explanation =
          `${rule.description} Comparable sources agree on ${String(distinctPresent[0].value)}, ` +
          `but ${missingOrNull.length} record(s) have missing or explicit null ${rule.field} values.`;
      } else if (missingOrNull.length > 0) {
        classification = 'unverifiable';
        explanation = `${rule.description} No present ${rule.field} values to compare across sources.`;
      } else if (distinctPresent.length === 0) {
        classification = 'unverifiable';
        explanation = `${rule.description} No comparable ${rule.field} values available.`;
      } else {
        classification = 'consistent';
        explanation =
          `${rule.description} All ${present.length} source observations agree on ${String(distinctPresent[0].value)}.`;
      }

      counter += 1;
      findings.push({
        findingId: `finding-${String(counter).padStart(3, '0')}-${rule.ruleId}`,
        ruleId: rule.ruleId,
        ruleVersion,
        matchId: group.matchId,
        classification,
        field: rule.field,
        affectedEvidenceIds: filteredRecords.map((r) => r.evidenceId),
        observedValues: observations,
        explanation,
        recommendedActions: actionsFor(classification, rule.ruleId),
      });
    }
  }

  return findings;
}

const STATUS_SEVERITY: Record<ReconciliationStatus, number> = {
  consistent: 0,
  unverifiable: 1,
  stale: 2,
  incomplete: 3,
  ambiguous: 4,
  inconsistent: 5,
};

export function annotateEvidenceStatuses(
  records: EvidenceRecord[],
  findings: ConsistencyFinding[],
): EvidenceRecord[] {
  const statuses = new Map<EvidenceRecordId, ReconciliationStatus>();
  for (const record of records) {
    statuses.set(record.evidenceId, 'unverifiable');
  }
  for (const finding of findings) {
    for (const evidenceId of finding.affectedEvidenceIds) {
      const current = statuses.get(evidenceId) ?? 'unverifiable';
      if (STATUS_SEVERITY[finding.classification] > STATUS_SEVERITY[current]) {
        statuses.set(evidenceId, finding.classification);
      }
    }
  }
  return records.map((record) => ({
    ...record,
    reconciliationStatus: statuses.get(record.evidenceId) ?? 'unverifiable',
  }));
}
