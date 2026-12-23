/**
 * Synthetic local fixtures for ISSUE-546 backup and recovery workflows.
 * Contains no real customer records, private keys, or credentials.
 */
import * as fs from 'fs';
import * as path from 'path';
import { LifecycleEvent } from '../decision-lifecycle/types';
import { ComplianceDataset, datasetFileName } from '../backup-recovery-types';

const BASE_TIME = '2026-12-20T08:00:00.000Z';

export function buildSyntheticLifecycleEvents(): LifecycleEvent[] {
  return [
    {
      eventId: 'evt-001',
      decisionId: 'dec-synthetic-001',
      type: 'decision_created',
      previousState: null,
      resultingState: 'created',
      timestamp: '2026-12-20T07:00:00.000Z',
      actorId: 'system-intake',
      references: {
        transactionHash: 'synthetic-tx-hash-0001',
      },
      sequence: 1,
      previousDigest: null,
      digest: 'sha256-synthetic-evt-001',
    },
    {
      eventId: 'evt-002',
      decisionId: 'dec-synthetic-001',
      type: 'initial_verification',
      previousState: 'created',
      resultingState: 'verification_complete',
      timestamp: '2026-12-20T07:10:00.000Z',
      actorId: 'verifier-bot',
      references: {
        evidence: [{ evidenceId: 'ev-001', revisionId: 'rev-1' }],
      },
      sequence: 2,
      previousDigest: 'sha256-synthetic-evt-001',
      digest: 'sha256-synthetic-evt-002',
    },
    {
      eventId: 'evt-003',
      decisionId: 'dec-synthetic-001',
      type: 'evidence_review',
      previousState: 'verification_complete',
      resultingState: 'evidence_review',
      timestamp: '2026-12-20T07:20:00.000Z',
      actorId: 'reviewer-alice',
      sequence: 3,
      previousDigest: 'sha256-synthetic-evt-002',
      digest: 'sha256-synthetic-evt-003',
    },
    {
      eventId: 'evt-004',
      decisionId: 'dec-synthetic-001',
      type: 'human_approval',
      previousState: 'evidence_review',
      resultingState: 'approved',
      timestamp: '2026-12-20T07:30:00.000Z',
      actorId: 'compliance-lead-carol',
      sequence: 4,
      previousDigest: 'sha256-synthetic-evt-003',
      digest: 'sha256-synthetic-evt-004',
    },
    {
      eventId: 'evt-005',
      decisionId: 'dec-synthetic-001',
      type: 'closure',
      previousState: 'approved',
      resultingState: 'closed',
      timestamp: '2026-12-20T07:40:00.000Z',
      actorId: 'compliance-lead-carol',
      sequence: 5,
      previousDigest: 'sha256-synthetic-evt-004',
      digest: 'sha256-synthetic-evt-005',
    },
  ];
}

export function buildValidAuditDatasets(): ComplianceDataset[] {
  return [
    {
      datasetId: 'ds-schemas',
      datasetVersion: '1.0.0',
      datasetType: 'schema_definitions',
      schemaVersion: '1.0.0',
      updatedAt: BASE_TIME,
      provenance: {
        sourceSystem: 'compliance-schema-registry',
        derivedFromDatasetIds: [],
        network: 'TESTNET',
      },
      dependencies: [],
      records: [{ schemaId: 'compliance-decision-v1', version: '1.0.0' }],
    },
    {
      datasetId: 'ds-migrations',
      datasetVersion: '1.0.0',
      datasetType: 'migration_manifests',
      schemaVersion: '1.0.0',
      updatedAt: BASE_TIME,
      provenance: {
        sourceSystem: 'compliance-migrator',
        derivedFromDatasetIds: ['ds-schemas'],
        network: 'TESTNET',
      },
      dependencies: [
        {
          datasetId: 'ds-schemas',
          datasetType: 'schema_definitions',
          requiredVersion: '1.0.0',
          relationship: 'validates_against',
          required: true,
        },
      ],
      records: [{ migrationId: 'mig-001', targetSchema: '1.0.0' }],
    },
    {
      datasetId: 'ds-config',
      datasetVersion: '1.0.0',
      datasetType: 'configuration_metadata',
      schemaVersion: '1.0.0',
      updatedAt: BASE_TIME,
      provenance: {
        sourceSystem: 'compliance-config-store',
        derivedFromDatasetIds: [],
        network: 'TESTNET',
      },
      dependencies: [],
      records: [{ key: 'retentionMode', value: 'audit-strict' }],
    },
    {
      datasetId: 'ds-transforms',
      datasetVersion: '1.0.0',
      datasetType: 'transformation_provenance',
      schemaVersion: '1.0.0',
      updatedAt: BASE_TIME,
      provenance: {
        sourceSystem: 'evidence-normalizer',
        derivedFromDatasetIds: ['ds-schemas'],
        network: 'TESTNET',
      },
      dependencies: [
        {
          datasetId: 'ds-schemas',
          datasetType: 'schema_definitions',
          requiredVersion: '1.0.0',
          relationship: 'uses_schema',
          required: true,
        },
      ],
      records: [{ transformId: 'norm-tx-v1', deterministic: true }],
    },
    {
      datasetId: 'ds-policies',
      datasetVersion: '1.0.0',
      datasetType: 'policy_versions',
      schemaVersion: '1.0.0',
      updatedAt: BASE_TIME,
      provenance: {
        sourceSystem: 'policy-engine',
        derivedFromDatasetIds: ['ds-config'],
        network: 'TESTNET',
      },
      dependencies: [
        {
          datasetId: 'ds-config',
          datasetType: 'configuration_metadata',
          requiredVersion: '1.0.0',
          relationship: 'configured_by',
          required: true,
        },
      ],
      records: [{ policyId: 'pol-aml-001', version: '1.0.0', status: 'active' }],
    },
    {
      datasetId: 'ds-evidence',
      datasetVersion: '1.0.0',
      datasetType: 'evidence_references',
      schemaVersion: '1.0.0',
      updatedAt: BASE_TIME,
      provenance: {
        sourceSystem: 'stellar-evidence-collector',
        derivedFromDatasetIds: ['ds-transforms'],
        transformationManifestId: 'ds-transforms',
        network: 'TESTNET',
      },
      dependencies: [
        {
          datasetId: 'ds-transforms',
          datasetType: 'transformation_provenance',
          requiredVersion: '1.0.0',
          relationship: 'transformed_by',
          required: true,
        },
      ],
      records: [
        {
          evidenceId: 'ev-001',
          transactionHash: 'synthetic-tx-hash-0001',
          network: 'TESTNET',
        },
      ],
    },
    {
      datasetId: 'ds-decisions',
      datasetVersion: '1.0.0',
      datasetType: 'compliance_decisions',
      schemaVersion: '1.0.0',
      updatedAt: BASE_TIME,
      provenance: {
        sourceSystem: 'compliance-decision-engine',
        derivedFromDatasetIds: ['ds-evidence', 'ds-policies'],
        network: 'TESTNET',
      },
      dependencies: [
        {
          datasetId: 'ds-evidence',
          datasetType: 'evidence_references',
          requiredVersion: '1.0.0',
          relationship: 'supported_by',
          required: true,
        },
        {
          datasetId: 'ds-policies',
          datasetType: 'policy_versions',
          requiredVersion: '1.0.0',
          relationship: 'evaluated_under',
          required: true,
        },
        {
          datasetId: 'ds-migrations',
          datasetType: 'migration_manifests',
          requiredVersion: '1.0.0',
          relationship: 'migrated_with',
          required: true,
        },
      ],
      records: [
        {
          decisionId: 'dec-synthetic-001',
          policyId: 'pol-aml-001',
          evidenceIds: ['ev-001'],
          transactionHash: 'synthetic-tx-hash-0001',
          outcome: 'approved',
        },
      ],
    },
    {
      datasetId: 'ds-lifecycle',
      datasetVersion: '1.0.0',
      datasetType: 'lifecycle_events',
      schemaVersion: '1.0.0',
      updatedAt: BASE_TIME,
      provenance: {
        sourceSystem: 'decision-lifecycle-store',
        derivedFromDatasetIds: ['ds-decisions'],
        network: 'TESTNET',
      },
      dependencies: [
        {
          datasetId: 'ds-decisions',
          datasetType: 'compliance_decisions',
          requiredVersion: '1.0.0',
          relationship: 'tracks_lifecycle_of',
          required: true,
        },
      ],
      records: buildSyntheticLifecycleEvents() as unknown as Record<string, unknown>[],
    },
  ];
}

export function writeDatasetsToDirectory(
  targetDir: string,
  datasets: readonly ComplianceDataset[],
): void {
  fs.mkdirSync(targetDir, { recursive: true });
  for (const ds of datasets) {
    fs.writeFileSync(path.join(targetDir, datasetFileName(ds.datasetId)), JSON.stringify(ds, null, 2));
  }
}