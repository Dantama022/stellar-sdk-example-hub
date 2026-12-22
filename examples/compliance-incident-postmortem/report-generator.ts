import { PostmortemRecord } from './types';

export function exportPostmortemAsJson(record: PostmortemRecord): string {
  return JSON.stringify(record, null, 2);
}

export function formatPostmortemAsMarkdown(record: PostmortemRecord): string {
  const confirmedFindings = record.rootCauseCandidates.filter((c) => c.verifiedFact);
  const hypotheses = record.rootCauseCandidates.filter((c) => !c.verifiedFact);
  const corrective = record.actions.filter((a) => a.kind === 'corrective');
  const preventive = record.actions.filter((a) => a.kind === 'preventive');

  const lines: string[] = [
    `# Postmortem Report: ${record.postmortemId}`,
    '',
    `- **Incident ID:** ${record.incidentId}`,
    `- **Status:** ${record.status}`,
    `- **Updated At:** ${record.updatedAt}`,
    '',
    `> **Disclaimer:** ${record.applicationOnlyDisclaimer}`,
    '',
    '## 1. Executive Summary',
    record.executiveSummary,
    '',
    '## 2. Incident Scope',
    record.incidentScope,
    '',
    '## 3. Reconstructed Timeline',
    ...record.timeline.events.map(
      (e) =>
        `- **#${e.sequence}** \`${e.occurredAtNormalized}\` (orig: \`${e.originalOccurredAt}\`) [${e.sourceKind}/${e.sourceRecordId}]: ${e.summary}`,
    ),
    ...(record.timeline.missingIntervals.length > 0
      ? [
          '',
          '**Missing Timeline Intervals:**',
          ...record.timeline.missingIntervals.map((m) => `- ${m.note}`),
        ]
      : []),
    '',
    '## 4. Confirmed Findings',
    ...(confirmedFindings.length > 0
      ? confirmedFindings.map(
          (c) =>
            `- **${c.category}** (${c.candidateId}): ${c.explanation} [evidence: ${c.supportingEvidenceRefs.join(', ')}]`,
        )
      : ['- None confirmed with sufficient supporting evidence.']),
    '',
    '## 5. Root Cause Analysis (Including Hypotheses)',
    ...(hypotheses.length > 0
      ? hypotheses.map(
          (c) =>
            `- **${c.category}** (${c.candidateId}, conclusion=${c.conclusion}, verifiedFact=${c.verifiedFact}): ${c.explanation}`,
        )
      : ['- No unconfirmed hypotheses remaining.']),
    '',
    '## 6. Contributing Factors',
    ...(record.contributingFactors.length > 0
      ? record.contributingFactors.map(
          (f) => `- **${f.kind}** (isDirectCause=${f.isDirectCause}): ${f.description} — _${f.correlationNote}_`,
        )
      : ['- None identified.']),
    '',
    '## 7. Control Effectiveness Assessment',
    `- Evaluated: ${record.controlAssessment.totalControlsEvaluated} | Operated Correctly: ${record.controlAssessment.operatedCorrectly} | Failed: ${record.controlAssessment.failed} | Bypassed: ${record.controlAssessment.bypassed} | Unavailable: ${record.controlAssessment.unavailable} | Insufficient Evidence: ${record.controlAssessment.insufficientEvidence}`,
    ...record.controlAssessment.findings.map(
      (f) => `- \`${f.controlId}\` (${f.status}): ${f.observedBehavior}`,
    ),
    '',
    '## 8. Impact Assessment',
    `_${record.impactAssessment.ledgerImpactDisclaimer}_`,
    ...record.impactAssessment.findings.map(
      (f) => `- **${f.dimension}** [${f.certainty}]: ${f.summary}`,
    ),
    '',
    '## 9. Corrective Actions',
    ...(corrective.length > 0
      ? corrective.map(
          (a) => `- [${a.status}] **${a.actionId}** (${a.priority}, owner=${a.owner}, due=${a.deadline}): ${a.title}`,
        )
      : ['- None.']),
    '',
    '## 10. Preventive Actions',
    ...(preventive.length > 0
      ? preventive.map(
          (a) => `- [${a.status}] **${a.actionId}** (${a.priority}, owner=${a.owner}, due=${a.deadline}): ${a.title}`,
        )
      : ['- None.']),
    '',
    '## 11. Outstanding Risks',
    ...(record.outstandingRisks.length > 0
      ? record.outstandingRisks.map((r) => `- ${r}`)
      : ['- None recorded.']),
    '',
    '## 12. Supporting Evidence References',
    record.supportingEvidenceRefs.length > 0
      ? record.supportingEvidenceRefs.map((ref) => `- \`${ref}\``).join('\n')
      : '- None.',
    '',
    '## 13. Review and Approval History',
    ...(record.reviewHistory.length > 0
      ? record.reviewHistory.map(
          (r) => `- \`${r.decidedAt}\` **${r.reviewerId}** (${r.role}): ${r.decision} — ${r.comment}`,
        )
      : ['- Pending review.']),
  ];

  return lines.join('\n');
}
