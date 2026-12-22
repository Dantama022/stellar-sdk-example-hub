import { ConsistencyMetrics, ReplayExecutionResult } from './types';

export function analyzeConsistency(
  results: readonly ReplayExecutionResult[]
): ConsistencyMetrics {
  let exactMatches = 0;
  let explanationDifferences = 0;
  let outcomeMismatches = 0;
  let incompleteReplays = 0;
  let unverifiableDecisions = 0;

  for (const r of results) {
    switch (r.status) {
      case 'EXACT_MATCH':
        exactMatches++;
        break;
      case 'OUTCOME_MATCH_EXPLANATION_DIFF':
        explanationDifferences++;
        break;
      case 'OUTCOME_MISMATCH':
        outcomeMismatches++;
        break;
      case 'INCOMPLETE_REPLAY':
        incompleteReplays++;
        break;
      case 'UNVERIFIABLE_HISTORICAL_DECISION':
        unverifiableDecisions++;
        break;
    }
  }

  const totalReplayed = results.length;
  const reproducible = exactMatches + explanationDifferences;
  return {
    totalReplayed,
    exactMatches,
    explanationDifferences,
    outcomeMismatches,
    incompleteReplays,
    unverifiableDecisions,
    reproducibilityRate: totalReplayed > 0 ? reproducible / totalReplayed : 0,
  };
}
