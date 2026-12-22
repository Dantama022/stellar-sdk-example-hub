import { AuditTimeline } from './types';

export function formatTimelineAsJson(timeline: AuditTimeline): string {
  return JSON.stringify(timeline, null, 2);
}

export function formatTimelineAsMarkdown(timeline: AuditTimeline): string {
  const lines: string[] = [
    '# Stellar Compliance Evidence Lifecycle Audit Timeline',
    '',
    `- Generated At: ${timeline.generatedAt}`,
    `- Networks: ${timeline.networkIdentifiers.join(', ') || 'none'}`,
    `- Evidence Records: ${timeline.evidenceIds.length}`,
    `- Timeline Entries: ${timeline.entries.length}`,
    `- Ledger-Verified Facts: ${timeline.entries.filter((e) => e.authenticatedByStellarLedger).length}`,
    `- Application / External Entries: ${timeline.entries.filter((e) => !e.authenticatedByStellarLedger).length}`,
    '',
    '## Chronological Timeline',
    '',
    '| # | Occurred At | Entry ID | Kind | Origin | Evidence ID | Lifecycle Status | Summary | Ledger Authenticated |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...timeline.entries.map(
      (e) =>
        `| ${e.sequence} | ${e.occurredAt} | ${e.entryId} | ${e.kind} | ${e.origin} | ${e.evidenceId ?? '-'} | ${e.lifecycleStatus ?? '-'} | ${e.summary.replace(/\|/g, '\\|')} | ${e.authenticatedByStellarLedger ? 'Yes (ledger proof)' : 'No (application/external)'} |`,
    ),
    '',
    '## Correlation Bases',
    '',
    ...timeline.entries.map((e) => `- ${e.entryId}: ${e.correlationBasis.join(', ')}`),
    '',
    '## Warnings',
    '',
    ...(timeline.warnings.length > 0 ? timeline.warnings.map((w) => `- ${w}`) : ['- None']),
    '',
    `> ${timeline.disclaimer}`,
    '',
  ];
  return lines.join('\n');
}
