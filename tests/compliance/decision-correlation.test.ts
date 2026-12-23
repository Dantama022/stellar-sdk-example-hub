import { correlateDecisions } from '../../examples/compliance/decision-correlation';
import { buildInvestigationGraph, getIsolatedNodeIds } from '../../examples/compliance/investigation-graph';
import { findOutcomeInconsistencies } from '../../examples/compliance/outcome-consistency-check';
import { generateInvestigationReport, exportInvestigationReportJson } from '../../examples/compliance/investigation-report';
import { sampleAuditDataset } from '../../examples/compliance/fixtures/audit-correlation.fixture';

describe('ISSUE-541 correlation and graph', () => {
  test('identifies shared transaction/account/asset/evidence/policy/reviewer/appeal relationships with explanations', () => {
    const results = correlateDecisions(sampleAuditDataset);
    const types = new Set(results.map((r) => r.relationship));
    expect(types.has('shared_transaction')).toBe(true);
    expect(types.has('shared_account')).toBe(true);
    expect(types.has('shared_asset')).toBe(true);
    expect(types.has('shared_evidence')).toBe(true);
    expect(types.has('shared_policy_version')).toBe(true);
    expect(types.has('shared_reviewer')).toBe(true);
    expect(types.has('related_appeal')).toBe(true);
    for (const r of results) {
      expect(r.explanation).toContain(r.relationship);
      expect(r.sourceEventIds.length).toBeGreaterThan(0);
      expect(r.matches.length).toBeGreaterThan(0);
    }
  });

  test('graph supports relationship filters, depth limits, isolated nodes', () => {
    const graph = buildInvestigationGraph(sampleAuditDataset, { relationshipTypes: ['shared_transaction'], includeIsolated: true });
    expect(graph.edges.every((e) => e.type === 'shared_transaction' || e.type === 'references')).toBe(true);
    const depth0 = buildInvestigationGraph(sampleAuditDataset, { seedDecisionIds: ['dec-1'], depth: 0, includeIsolated: false });
    expect(depth0.nodes.some((n) => n.id === 'decision:dec-1')).toBe(true);
    // depth 0 should not pull in correlated decision nodes via edge traversal
    expect(depth0.nodes.some((n) => n.id === 'decision:dec-2')).toBe(false);

    const isolatedGraph = buildInvestigationGraph({ decisions: [{ ...sampleAuditDataset.decisions[2], accounts: [], assets: [], evidence: [], reviewers: [], approvals: [], transaction: undefined, policy: undefined }], events: [] }, { includeIsolated: true });
    expect(getIsolatedNodeIds(isolatedGraph)).toEqual(['decision:dec-3']);
  });

  test('detects potential inconsistencies without asserting violations', () => {
    const inconsistencies = findOutcomeInconsistencies(sampleAuditDataset);
    expect(inconsistencies.length).toBeGreaterThan(0);
    for (const i of inconsistencies) {
      expect(i.caveat.toLowerCase()).toContain('not proof');
      expect(i.decisionIds.length).toBeGreaterThan(0);
    }
  });

  test('report is deterministic and exportable as JSON', () => {
    const report = generateInvestigationReport(sampleAuditDataset, { filters: { transactionHash: 'HASH_A' }, operator: 'AND' }, { now: '2026-01-01T00:00:00Z' });
    const json = exportInvestigationReportJson(report);
    const parsed = JSON.parse(json);
    expect(parsed.queryResult.matchedDecisionIds).toEqual(['dec-1','dec-2']);
    expect(parsed.limitations.length).toBeGreaterThan(0);
    expect(parsed.generatedAt).toBe('2026-01-01T00:00:00Z');
  });
});
