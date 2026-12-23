import { CoverageAnalysis } from './evidence-coverage-analyzer';

export interface EvidenceGapReport {
  reportId: string;
  findingId: string;
  timestamp: string;
  overallStatus: CoverageAnalysis['overallStatus'];
  overallCoveragePercent: number;
  requiredEvidence: Array<{ requirementId: string; requiredEvidenceTypes: string[] }>;
  availableEvidenceIds: string[];
  missingRequirements: string[];
  staleOrInvalidEvidence: string[];
  conflictingRecords: string[];
  recommendedActions: string[];
  manualReviewRequirements: string[];
  limitations: string[];
  analysis: CoverageAnalysis;
}

export function buildEvidenceGapReport(analysis: CoverageAnalysis, reportId?: string): EvidenceGapReport {
  const missingRequirements = analysis.requirements
    .filter((r) => r.status === 'missing' || r.status === 'partial')
    .map((r) => r.requirementId);

  const staleOrInvalidEvidence = Array.from(new Set(
    analysis.requirements.flatMap((r) => [...r.staleEvidenceIds, ...r.invalidEvidenceIds]),
  ));

  const conflictingRecords = Array.from(new Set(
    analysis.requirements.flatMap((r) => r.conflictingEvidenceIds),
  ));

  const manualReviewRequirements = analysis.requirements
    .filter((r) => r.status === 'requires_manual_review' || r.manualReviewEvidenceIds.length > 0)
    .map((r) => r.requirementId);

  const recommendedActions: string[] = [];
  for (const req of analysis.requirements) {
    if (req.status === 'missing' || req.status === 'partial') {
      recommendedActions.push(
        `Collect evidence for ${req.requirementId}: missing types [${req.missingRequiredTypes.join(', ') || 'count shortfall'}].`,
      );
    }
    if (req.status === 'stale') {
      recommendedActions.push(`Refresh stale evidence for ${req.requirementId} (${req.staleEvidenceIds.join(', ')}).`);
    }
    if (req.status === 'invalid') {
      recommendedActions.push(`Replace invalid evidence for ${req.requirementId} (${req.invalidEvidenceIds.join(', ')}).`);
    }
    if (req.status === 'conflicting') {
      recommendedActions.push(`Resolve conflicting evidence for ${req.requirementId} (${req.conflictingEvidenceIds.join(', ')}).`);
    }
    if (req.status === 'requires_manual_review') {
      recommendedActions.push(`Manual review required for ${req.requirementId}.`);
    }
  }
  if (analysis.mapping.unmappedEvidenceIds.length > 0) {
    recommendedActions.push(`Review unmapped evidence: ${analysis.mapping.unmappedEvidenceIds.join(', ')}.`);
  }
  for (const err of analysis.configErrors) {
    recommendedActions.push(`Fix configuration: ${err}`);
  }

  const availableEvidenceIds = Array.from(
    new Set(analysis.requirements.flatMap((r) => r.presentEvidenceIds)),
  );

  return {
    reportId: reportId || `evidence-gap:${analysis.findingId}:${Date.now()}`,
    findingId: analysis.findingId,
    timestamp: analysis.timestamp,
    overallStatus: analysis.overallStatus,
    overallCoveragePercent: analysis.overallCoveragePercent,
    requiredEvidence: analysis.requirements.map((r) => ({
      requirementId: r.requirementId,
      requiredEvidenceTypes: r.requiredEvidenceTypes,
    })),
    availableEvidenceIds,
    missingRequirements,
    staleOrInvalidEvidence,
    conflictingRecords,
    recommendedActions,
    manualReviewRequirements,
    limitations: [
      'Coverage percentages are operational indicators, not legal or regulatory conclusions.',
      'Automated checks do not prove that evidence is authentic or sufficient for every jurisdiction.',
      'Unverifiable sources are flagged but may still require human investigation.',
    ],
    analysis,
  };
}

export function formatEvidenceGapReportJson(report: EvidenceGapReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatEvidenceGapReportTerminal(report: EvidenceGapReport): string {
  const lines: string[] = [];
  lines.push('=== Evidence Coverage Gap Report ===');
  lines.push(`Report: ${report.reportId}`);
  lines.push(`Finding: ${report.findingId}`);
  lines.push(`Timestamp: ${report.timestamp}`);
  lines.push(`Overall status: ${report.overallStatus.toUpperCase()}`);
  lines.push(`Overall coverage: ${report.overallCoveragePercent}%`);
  lines.push('');
  lines.push('Requirements:');
  for (const req of report.analysis.requirements) {
    lines.push(`- [${req.status}] ${req.requirementId} score=${req.score} evidence=${req.presentEvidenceIds.length}`);
    for (const note of req.notes) lines.push(`  - ${note}`);
  }
  if (report.recommendedActions.length > 0) {
    lines.push('');
    lines.push('Recommended actions:');
    for (const action of report.recommendedActions) lines.push(`- ${action}`);
  }
  if (report.limitations.length > 0) {
    lines.push('');
    lines.push('Limitations:');
    for (const l of report.limitations) lines.push(`- ${l}`);
  }
  return lines.join('\n');
}
