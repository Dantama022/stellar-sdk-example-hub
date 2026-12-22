/**
 * Post-restoration consistency verification: structural integrity, digests,
 * referential integrity, provenance lineage, and decision lifecycle reconstruction
 * reusing ISSUE-540's `reconstructState` (ISSUE-546).
 */
import * as fs from 'fs';
import * as path from 'path';
import { reconstructState } from './decision-lifecycle/state-reconstructor';
import { LifecycleEvent, TransitionRule } from './decision-lifecycle/types';
import {
  BackupBundleManifest,
  ComplianceDataset,
  LifecycleReconstructionSummary,
  RecoveryValidationFinding,
  RecoveryValidationResult,
  computeDatasetDigest,
} from './backup-recovery-types';

/** Explicit transition rules passed to ISSUE-540 `reconstructState`. */
export const AUDIT_LIFECYCLE_RULES: readonly TransitionRule[] = [
  { type: 'decision_created', from: [null], to: ['created'] },
  { type: 'initial_verification', from: ['created'], to: ['verification_complete'] },
  { type: 'evidence_review', from: ['verification_complete'], to: ['evidence_review'] },
  { type: 'human_approval', from: ['evidence_review'], to: ['approved', 'rejected'] },
  { type: 'revalidation', from: ['approved', 'rejected'], to: ['revalidation_required'] },
  { type: 'appeal_submission', from: ['approved', 'rejected'], to: ['appeal_submitted'] },
  { type: 'appeal_reconsideration', from: ['appeal_submitted'], to: ['appeal_under_review'] },
  { type: 'appeal_withdrawal', from: ['appeal_submitted'], to: ['appeal_resolved'] },
  {
    type: 'outcome_implementation',
    from: ['approved', 'rejected', 'appeal_resolved'],
    to: ['outcome_implemented'],
  },
  { type: 'closure', from: ['approved', 'rejected', 'outcome_implemented'], to: ['closed'] },
];

export interface ValidateRecoveryOptions {
  recoveryId: string;
  validatedAt: string;
  transitionRules?: readonly TransitionRule[];
}

/** Validates restored datasets in `destinationDir` against `bundle`. */
export function validateRestoredDatasets(
  bundle: BackupBundleManifest,
  destinationDir: string,
  options: ValidateRecoveryOptions,
): RecoveryValidationResult {
  const resolvedDest = path.resolve(destinationDir);
  const findings: RecoveryValidationFinding[] = [];
  const restored = new Map<string, ComplianceDataset>();
  let digestsMatched = true;
  let structuralValid = true;
  let referentialValid = true;
  let provenanceValid = true;

  for (const manifest of [...bundle.datasets].sort((a, b) =>
    a.sourceDatasetId.localeCompare(b.sourceDatasetId),
  )) {
    const filePath = path.join(resolvedDest, manifest.fileName);
    if (!fs.existsSync(filePath)) {
      structuralValid = false;
      digestsMatched = false;
      findings.push({
        code: 'missing_restored_file',
        severity: 'error',
        datasetId: manifest.sourceDatasetId,
        message: `Expected restored dataset file missing at "${filePath}".`,
      });
      continue;
    }

    let ds: ComplianceDataset;
    try {
      ds = JSON.parse(fs.readFileSync(filePath, 'utf8')) as ComplianceDataset;
    } catch (err) {
      structuralValid = false;
      digestsMatched = false;
      findings.push({
        code: 'structural_integrity_failure',
        severity: 'error',
        datasetId: manifest.sourceDatasetId,
        message: `Restored file is invalid JSON: ${(err as Error).message}`,
      });
      continue;
    }

    if (
      !ds.datasetId ||
      !ds.datasetVersion ||
      !ds.schemaVersion ||
      !ds.datasetType ||
      !Array.isArray(ds.records) ||
      !ds.provenance
    ) {
      structuralValid = false;
      findings.push({
        code: 'structural_integrity_failure',
        severity: 'error',
        datasetId: manifest.sourceDatasetId,
        message: `Dataset "${manifest.sourceDatasetId}" is missing required structural fields.`,
      });
      continue;
    }

    const digest = computeDatasetDigest(ds, manifest.digestAlgorithm);
    if (digest !== manifest.contentDigest) {
      digestsMatched = false;
      findings.push({
        code: 'digest_mismatch',
        severity: 'error',
        datasetId: ds.datasetId,
        message:
          `Restored digest mismatch for "${ds.datasetId}": expected ${manifest.contentDigest}, ` +
          `got ${digest}.`,
      });
    }

    restored.set(ds.datasetId, ds);
  }

  // Provenance lineage check across restored datasets.
  for (const ds of restored.values()) {
    for (const parentId of ds.provenance.derivedFromDatasetIds) {
      if (!restored.has(parentId)) {
        provenanceValid = false;
        findings.push({
          code: 'missing_provenance_dependency',
          severity: 'error',
          datasetId: ds.datasetId,
          recordRef: parentId,
          message: `Provenance parent dataset "${parentId}" referenced by "${ds.datasetId}" was not restored.`,
        });
      }
    }
    const transformId = ds.provenance.transformationManifestId;
    if (transformId && !restored.has(transformId)) {
      provenanceValid = false;
      findings.push({
        code: 'missing_provenance_dependency',
        severity: 'warning',
        datasetId: ds.datasetId,
        recordRef: transformId,
        message: `Transformation manifest "${transformId}" referenced by "${ds.datasetId}" was not restored.`,
      });
    }
  }

  // Collect known IDs for referential integrity verification.
  const evidenceIds = new Set<string>();
  const decisionIds = new Set<string>();
  const policyIds = new Set<string>();
  const lifecycleByDecision = new Map<string, { datasetId: string; events: LifecycleEvent[] }>();

  for (const ds of restored.values()) {
    if (ds.datasetType === 'evidence_references') {
      for (const rec of ds.records) {
        if (typeof rec.evidenceId === 'string') {
          evidenceIds.add(rec.evidenceId);
        }
      }
    } else if (ds.datasetType === 'compliance_decisions') {
      for (const rec of ds.records) {
        if (typeof rec.decisionId === 'string') {
          decisionIds.add(rec.decisionId);
        }
      }
    } else if (ds.datasetType === 'policy_versions') {
      for (const rec of ds.records) {
        if (typeof rec.policyId === 'string') {
          policyIds.add(rec.policyId);
        }
      }
    } else if (ds.datasetType === 'lifecycle_events') {
      for (const rec of ds.records) {
        const event = rec as unknown as LifecycleEvent;
        if (typeof event.decisionId === 'string') {
          const entry = lifecycleByDecision.get(event.decisionId) ?? {
            datasetId: ds.datasetId,
            events: [],
          };
          entry.events.push(event);
          lifecycleByDecision.set(event.decisionId, entry);
        }
      }
    }
  }

  const missingEvidenceRefs = new Set<string>();

  for (const ds of restored.values()) {
    if (ds.datasetType !== 'compliance_decisions') {
      continue;
    }
    for (const rec of ds.records) {
      const decId = typeof rec.decisionId === 'string' ? rec.decisionId : 'unknown';
      const evRefs = Array.isArray(rec.evidenceIds) ? (rec.evidenceIds as string[]) : [];
      for (const evId of evRefs) {
        if (!evidenceIds.has(evId)) {
          referentialValid = false;
          missingEvidenceRefs.add(evId);
          findings.push({
            code: 'missing_evidence_reference',
            severity: 'error',
            datasetId: ds.datasetId,
            recordRef: `${decId}:${evId}`,
            message: `Decision "${decId}" references missing evidence "${evId}".`,
          });
        }
      }
      if (typeof rec.policyId === 'string' && !policyIds.has(rec.policyId)) {
        referentialValid = false;
        findings.push({
          code: 'missing_policy_reference',
          severity: 'error',
          datasetId: ds.datasetId,
          recordRef: `${decId}:${rec.policyId}`,
          message: `Decision "${decId}" references missing policy "${rec.policyId}".`,
        });
      }
    }
  }

  // Reconstruct decision lifecycle histories with ISSUE-540's state reconstructor.
  const lifecycleReconstructions: LifecycleReconstructionSummary[] = [];
  const rules = options.transitionRules ?? AUDIT_LIFECYCLE_RULES;

  for (const [decisionId, entry] of [...lifecycleByDecision.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    if (!decisionIds.has(decisionId)) {
      referentialValid = false;
      findings.push({
        code: 'missing_decision_reference',
        severity: 'error',
        datasetId: entry.datasetId,
        recordRef: decisionId,
        message: `Lifecycle events exist for missing decision "${decisionId}".`,
      });
    }

    const recon = reconstructState(entry.events, {}, rules);
    lifecycleReconstructions.push({
      decisionId,
      safe: recon.safe,
      finalState: recon.state,
      lastSafeState: recon.lastSafeState,
      eventCount: entry.events.length,
      problems: recon.problems.map((p) => `${p.code}@seq${p.sequence}: ${p.explanation}`),
      warnings: recon.warnings,
    });

    if (!recon.safe) {
      referentialValid = false;
      findings.push({
        code: 'lifecycle_reconstruction_failure',
        severity: 'error',
        datasetId: entry.datasetId,
        recordRef: decisionId,
        message:
          `Decision "${decisionId}" lifecycle reconstruction failed: ` +
          recon.problems.map((p) => p.code).join(', '),
      });
    }
    for (const warning of recon.warnings) {
      findings.push({
        code: 'lifecycle_warning',
        severity: 'warning',
        datasetId: entry.datasetId,
        recordRef: decisionId,
        message: warning,
      });
    }
  }

  const valid =
    structuralValid &&
    referentialValid &&
    provenanceValid &&
    digestsMatched &&
    !findings.some((f) => f.severity === 'error');

  return {
    recoveryId: options.recoveryId,
    backupId: bundle.backupId,
    validatedAt: options.validatedAt,
    valid,
    structuralValid,
    referentialValid,
    provenanceValid,
    digestsMatched,
    lifecycleReconstructions,
    missingEvidenceRefs: [...missingEvidenceRefs].sort((a, b) => a.localeCompare(b)),
    findings,
  };
}