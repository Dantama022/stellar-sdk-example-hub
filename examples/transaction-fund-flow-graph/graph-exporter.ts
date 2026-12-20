import { FundFlowGraph } from './types';

function shortId(accountId: string): string {
  return accountId.length > 10 ? `${accountId.slice(0, 4)}..${accountId.slice(-4)}` : accountId;
}

export function exportGraphAsJson(graph: FundFlowGraph): string {
  return JSON.stringify(graph, null, 2);
}

export function exportGraphAsMermaid(graph: FundFlowGraph): string {
  const lines: string[] = ['flowchart LR'];
  for (const edge of graph.edges) {
    lines.push(
      `  ${edge.source}["${shortId(edge.source)}"] -->|"${edge.totalAmount} ${edge.assetCanonical} (${edge.transferCount}x)"| ${edge.destination}["${shortId(edge.destination)}"]`,
    );
  }
  return lines.join('\n');
}

export function formatGraphSummaryAsConsole(graph: FundFlowGraph): string {
  const lines: string[] = [
    '=== Transaction Fund Flow Graph ===',
    `Origin:    ${graph.originAccount}`,
    `Nodes:     ${graph.nodes.length}`,
    `Edges:     ${graph.edges.length}`,
    `Evidence:  ${graph.evidence.length} observed transfer(s)`,
    `Cycles:    ${graph.cycles.length}`,
    '',
    'Mermaid Diagram:',
    exportGraphAsMermaid(graph),
  ];

  if (graph.coverageWarnings.length > 0) {
    lines.push('', 'Coverage Warnings:');
    for (const w of graph.coverageWarnings) {
      lines.push(`  ! ${w}`);
    }
  }

  return lines.join('\n');
}
